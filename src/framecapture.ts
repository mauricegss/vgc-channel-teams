/**
 * Captura de prints assistida pelo navegador.
 *
 * O YouTube bloqueia o IP de datacenter da Vercel ("sign in to confirm you're
 * not a bot"), então o próprio navegador do usuário (IP residencial):
 *
 *   1. pega os jobs pendentes em GET /api/frame-jobs;
 *   2. consulta uma instância pública do Invidious no cliente e obtém a URL
 *      assinada de um formato de vídeo MP4;
 *   3. carrega o stream pelo relay same-origin (`${BASE_URL}gvrelay` via
 *      public/sw.js);
 *   4. varre os trechos do job em busca da tela "Replicate This Battle Team?"
 *      (fundo bege + cards roxos) e classifica a aba ativa (Moves & More /
 *      Stats) com o MESMO código do servidor (lib/framepixels.ts);
 *   5. desenha o frame num canvas, exporta JPEG e envia para
 *      POST /api/frame-capture, que revalida com ffmpeg e persiste;
 *   6. relata "miss" em POST /api/frame-jobs quando não existe tela do time
 *      no vídeo (fica 7 dias sem nova tentativa).
 *
 * Nenhum cookie/login do YouTube é usado, e os vídeos nunca passam pelo IP
 * do servidor.
 */
import {
  ORPHAN_PROBE_STEP_S,
  SCAN_H,
  SCAN_W,
  TABS,
  classifyFrame,
  frameFileName,
  isTeamScreenFrame,
} from '../lib/framepixels';
import type { TeamTab } from '../lib/framepixels';

export interface CaptureWindow {
  start: number;
  end: number;
  label?: string;
  skip?: boolean;
}

export interface CaptureJob {
  videoId: string;
  title: string;
  publishedAt: string;
  windows: CaptureWindow[];
  probe?: boolean;
  probeEndSeconds?: number;
  existing: string[];
  progress?: Record<string, number>;
}

interface InvFormat {
  itag?: string | number;
  url?: string;
  type?: string;
  height?: number;
  qualityLabel?: string;
  clen?: string | number;
}

interface InvidiousVideo {
  error?: string;
  adaptiveFormats?: InvFormat[];
  formatStreams?: InvFormat[];
}

interface JobResult {
  captured: number;
  existing: number;
  missed: boolean;
  outOfTime: boolean;
  stale: boolean;
  scanned: number;
}

export interface CaptureProgress {
  videoId: string;
  captured: number;
  existing: number;
  missed: boolean;
}

export interface CaptureOptions {
  signal: AbortSignal;
  /** Teto de tempo desta rodada (o restante fica para o próximo refresh). */
  budgetMs?: number;
  maxJobs?: number;
  /** Chamado quando um job terminou com prints novos/existentes (hora de sincronizar). */
  onJobProgress?: (progress: CaptureProgress) => void | Promise<void>;
}

export interface CaptureSummary {
  processed: number;
  completed: number;
  captured: number;
  missed: number;
  /** Jobs que avançaram parcialmente e salvaram progresso para a próxima rodada. */
  partial: number;
  stoppedEarly: boolean;
}

/** Base do app (`/` em dev, `/channel-teams/` no Hub). */
const BASE_URL = import.meta.env.BASE_URL || '/';

/** Passo da varredura densa por trecho (a aba Stats pode ficar só ~6s no ar). */
const SCAN_STEP_S = 2;
/** Teto de amostras por trecho (protege contra janelas gigantes). */
const MAX_SAMPLES_PER_WINDOW = 320;
/** Formato e resolução alvo do stream de busca/captura. */
const PREFERRED_HEIGHT = 720;
const MIN_HEIGHT = 360;
const METADATA_TIMEOUT_MS = 30_000;
const SEEK_TIMEOUT_MS = 20_000;
/** Instâncias públicas do Invidious com API de vídeo + CORS aberto. */
const INVIDIOUS_HOSTS = [
  'yt.chocolatemoo53.com',
  'inv.nadeko.net',
  'invidious.nerdvpn.de',
  'invidious.protokolla.fi',
  'invidious.f5.si',
];
const ITAG_HEIGHT: Record<string, number> = {
  '160': 144,
  '133': 240,
  '134': 360,
  '135': 480,
  '136': 720,
  '137': 1080,
  '394': 144,
  '395': 240,
  '396': 360,
  '397': 480,
  '398': 720,
  '399': 1080,
};

class StopSession extends Error {}
class UnavailableError extends Error {}
class InfraError extends Error {}

function abortError(): StopSession {
  return new StopSession('captura cancelada');
}

function waitForEvent(
  target: EventTarget,
  event: string,
  timeoutMs: number,
  signal: AbortSignal
): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer = 0;
    const cleanup = () => {
      window.clearTimeout(timer);
      target.removeEventListener(event, onOk);
      target.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
    };
    const onOk = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('video_error'));
    };
    const onAbort = () => {
      cleanup();
      reject(abortError());
    };
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('timeout'));
    }, timeoutMs);
    target.addEventListener(event, onOk, { once: true });
    target.addEventListener('error', onError, { once: true });
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function formatHeight(format: InvFormat): number {
  if (typeof format.height === 'number' && format.height > 0) return format.height;
  const label = String(format.qualityLabel ?? '');
  const fromLabel = Number(label.replace(/[^0-9]/g, ''));
  if (fromLabel > 0) return fromLabel;
  return ITAG_HEIGHT[String(format.itag ?? '')] ?? 0;
}

function pickFormats(data: InvidiousVideo): InvFormat[] {
  const all = [...(data.adaptiveFormats ?? []), ...(data.formatStreams ?? [])];
  const videos = all.filter(
    format =>
      Boolean(format.url) && String(format.type ?? '').toLowerCase().startsWith('video/mp4')
  );
  const seen = new Set<string>();
  const unique = videos.filter(format => {
    const key = `${format.itag ?? ''}|${format.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const rank = (format: InvFormat): number => {
    const height = formatHeight(format);
    const codec = /avc1/i.test(String(format.type ?? '')) ? 2 : 1;
    const fit =
      height >= MIN_HEIGHT && height <= PREFERRED_HEIGHT ? 2 : height > 0 && height <= PREFERRED_HEIGHT ? 1 : 0;
    const quality = height <= PREFERRED_HEIGHT ? height : 10_000 - height;
    return fit * 1_000_000 + codec * 100_000 + quality;
  };
  return unique.sort((a, b) => rank(b) - rank(a));
}

/**
 * Busca os formatos numa instância pública do Invidious.
 *
 * Algumas instâncias respondem 200 com `adaptiveFormats: []` na primeira
 * chamada (cache frio) e só devolvem os formatos na tentativa seguinte — por
 * isso o host principal é tentado repetidamente (com teto de tempo) antes de
 * cair nos hosts alternativos. Falha transitória nunca vira "miss".
 */
const FORMATS_ATTEMPT_TIMEOUT_MS = 8_000;
const FORMATS_RETRY_DELAY_MS = 400;
const FORMATS_PRIMARY_BUDGET_MS = 12_000;

type FormatAttempt =
  | { kind: 'ok'; formats: InvFormat[] }
  | { kind: 'empty' }
  | { kind: 'retry' }
  | { kind: 'permanent'; error: string }
  | { kind: 'fatal' };

interface FormatsResult {
  formats: InvFormat[];
  responded: boolean;
  permanentError: boolean;
  error: string | null;
}

const PERMANENT_VIDEO_ERROR =
  /unavailable|private|members[- ]only|membership|not found|removed|terminated|deleted|does not exist/i;

async function attemptFormats(
  host: string,
  videoId: string,
  signal: AbortSignal
): Promise<FormatAttempt> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), FORMATS_ATTEMPT_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(
      `https://${host}/api/v1/videos/${encodeURIComponent(videoId)}?local=true`,
      {
        headers: { accept: 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
      }
    );
    if (res.status === 404 || res.status === 410) {
      return { kind: 'permanent', error: `HTTP ${res.status}` };
    }
    if (!res.ok) {
      return res.status >= 500 || res.status === 429
        ? { kind: 'retry' }
        : { kind: 'fatal' };
    }
    const data = (await res.json()) as InvidiousVideo;
    if (data.error) {
      return PERMANENT_VIDEO_ERROR.test(data.error)
        ? { kind: 'permanent', error: data.error }
        : { kind: 'retry' };
    }
    const formats = pickFormats(data);
    if (formats.length > 0) return { kind: 'ok', formats };
    // resposta oca (cache frio/erro temporário): espera e tenta o mesmo host
    return { kind: 'empty' };
  } catch (error) {
    if (signal.aborted) throw abortError();
    if (error instanceof StopSession) throw error;
    return { kind: 'retry' };
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

async function fetchFormats(
  videoId: string,
  signal: AbortSignal,
  deadline: number
): Promise<FormatsResult> {
  let responded = false;
  for (let hostIndex = 0; hostIndex < INVIDIOUS_HOSTS.length; hostIndex++) {
    if (Date.now() > deadline) break;
    const host = INVIDIOUS_HOSTS[hostIndex];
    const primary = hostIndex === 0;
    const maxAttempts = primary ? 40 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (signal.aborted) throw abortError();
      if (Date.now() > deadline) break;
      const result = await attemptFormats(host, videoId, signal);
      if (result.kind === 'ok') {
        return { formats: result.formats, responded: true, permanentError: false, error: null };
      }
      if (result.kind === 'permanent') {
        return { formats: [], responded: true, permanentError: true, error: result.error };
      }
      if (result.kind === 'empty') responded = true;
      if (result.kind === 'fatal') break;
      if (attempt < maxAttempts - 1) await delay(FORMATS_RETRY_DELAY_MS, signal);
    }
  }
  return { formats: [], responded, permanentError: false, error: null };
}

/**
 * Testa uma URL de stream com um Range fechado nos últimos 32 KiB do arquivo.
 *
 * O YouTube às vezes emite uma URL assinada (token `pot`) que só aceita
 * faixas até ~2,3 MB e devolve 403 no resto do arquivo. A URL "ruim" falha
 * nessa sondagem; uma URL nova do mesmo formato responde 206 normalmente.
 * O Range é simples (`bytes=a-b`), permitido pelo CORS do ytproxy sem
 * preflight; 403 sem CORS vira reject e também é tratado como URL ruim.
 */
const FORMAT_PROBE_BYTES = 32 * 1024;
const FORMAT_PROBE_TIMEOUT_MS = 5_000;
const FORMAT_RESOLVE_BUDGET_MS = 30_000;

function probeUrls(raw: string): string[] {
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return [];
  }
  if (target.protocol !== 'https:') return [];
  if (/^yt(?:-comp\d+)?\.chocolatemoo53\.com$/i.test(target.hostname)) {
    return [1, 2, 3, 4, 5, 6].map(n => {
      const url = new URL(target.toString());
      url.hostname = `yt-comp${n}.chocolatemoo53.com`;
      return url.toString();
    });
  }
  if (/(^|\.)(chocolatemoo53\.com|googlevideo\.com)$/i.test(target.hostname)) {
    return [target.toString()];
  }
  return [];
}

async function probeFormat(
  format: InvFormat,
  signal: AbortSignal,
  mirrorIndex: number
): Promise<boolean> {
  const raw = String(format.url ?? '');
  if (!raw) return false;
  const total = Number(format.clen ?? 0);
  if (!(Number.isFinite(total) && total > 0)) return true;
  const start = Math.max(0, total - FORMAT_PROBE_BYTES);
  const end = total - 1;
  const urls = probeUrls(raw);
  if (urls.length === 0) return false;
  // Uma sondagem por rodada, alternando o espelho: URL ruim (token limitado)
  // devolve 403 rápido em qualquer espelho; assim não gastamos 3 timeouts
  // por rodada. Se um espelho específico estiver fora, a rodada seguinte usa
  // outro e também refaz a consulta (nova URL/token).
  const url = urls[mirrorIndex % urls.length];
  if (signal.aborted) throw abortError();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), FORMAT_PROBE_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(url, {
      headers: { range: `bytes=${start}-${end}` },
      cache: 'no-store',
      signal: controller.signal,
    });
    const ok = res.status === 206;
    await res.body?.cancel().catch(() => undefined);
    if (ok) return true;
  } catch {
    if (signal.aborted) throw abortError();
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
  return false;
}

/**
 * Obtém um formato cuja URL foi validada no fim do arquivo. Se a URL sorteada
 * vier com o token limitado, refaz a consulta ao Invidious para pegar outra.
 */
async function resolvePlayableFormat(
  videoId: string,
  signal: AbortSignal
): Promise<InvFormat> {
  const deadline = Date.now() + FORMAT_RESOLVE_BUDGET_MS;
  let lastError = 'sem formatos de vídeo';
  for (let round = 0; round < 6; round++) {
    if (signal.aborted) throw abortError();
    const result = await fetchFormats(
      videoId,
      signal,
      Math.min(deadline, Date.now() + FORMATS_PRIMARY_BUDGET_MS)
    );
    if (result.permanentError) {
      throw new UnavailableError(result.error ?? 'vídeo indisponível');
    }
    if (result.formats.length === 0) {
      lastError = result.responded
        ? 'Invidious retornou sem formatos de vídeo'
        : 'Invidious inacessível';
      if (!result.responded) throw new InfraError(lastError);
      if (Date.now() > deadline) break;
      await delay(FORMATS_RETRY_DELAY_MS, signal);
      continue;
    }
    const format = result.formats[0];
    if (await probeFormat(format, signal, round)) return format;
    lastError = 'URL do stream rejeitada pelo YouTube (faixa final)';
    if (Date.now() > deadline) break;
  }
  throw new InfraError(lastError);
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * URL same-origin do stream, servida pelo Service Worker (public/sw.js).
 *
 * O worker busca o trecho no Invidious com Range fechado e devolve 206
 * same-origin — sem redirect cross-origin o canvas continua limpo para
 * `getImageData`/`toDataURL`.
 */
function relayUrl(format: InvFormat): string {
  const raw = String(format.url ?? '');
  const total = Number(format.clen ?? 0);
  const params = new URLSearchParams({ u: raw });
  if (Number.isFinite(total) && total > 0) params.set('n', String(total));
  return `${BASE_URL}gvrelay?${params.toString()}`;
}

function canvasContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  return canvas.getContext('2d', { willReadFrequently: true });
}

function createHiddenVideo(): HTMLVideoElement {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.setAttribute('aria-hidden', 'true');
  video.style.cssText =
    'position:fixed;left:0;top:0;width:160px;height:90px;opacity:0.01;pointer-events:none;z-index:-1;';
  document.body.appendChild(video);
  return video;
}

function closeVideo(video: HTMLVideoElement) {
  video.pause();
  video.removeAttribute('src');
  video.load();
  video.remove();
}

async function seekVideo(
  video: HTMLVideoElement,
  time: number,
  signal: AbortSignal
): Promise<void> {
  const duration = Number.isFinite(video.duration) ? video.duration : 0;
  const target = Math.max(0, Math.min(time, Math.max(0, duration - 0.05)));
  if (Math.abs(video.currentTime - target) < 0.03) {
    if (video.readyState >= 2) return;
    await waitForEvent(video, 'loadeddata', SEEK_TIMEOUT_MS, signal);
    if (Math.abs(video.currentTime - target) < 0.03) return;
  }
  const seeked = waitForEvent(video, 'seeked', SEEK_TIMEOUT_MS, signal);
  video.currentTime = target;
  await seeked;
}

interface FrameSample {
  team: boolean;
  tab: TeamTab | null;
}

function createFrameAnalyzer() {
  const scanCanvas = document.createElement('canvas');
  scanCanvas.width = SCAN_W;
  scanCanvas.height = SCAN_H;
  const scanCtx = canvasContext(scanCanvas);
  const rgb = new Uint8Array(SCAN_W * SCAN_H * 3);
  return (video: HTMLVideoElement): FrameSample => {
    if (!scanCtx || video.videoWidth === 0 || video.videoHeight === 0) {
      return { team: false, tab: null };
    }
    scanCtx.drawImage(video, 0, 0, SCAN_W, SCAN_H);
    const data = scanCtx.getImageData(0, 0, SCAN_W, SCAN_H).data;
    for (let i = 0, j = 0; i < data.length; i += 4) {
      rgb[j++] = data[i];
      rgb[j++] = data[i + 1];
      rgb[j++] = data[i + 2];
    }
    if (!isTeamScreenFrame(rgb, 0)) return { team: false, tab: null };
    return { team: true, tab: classifyFrame(rgb, 0) };
  };
}

function createFrameGrabber() {
  const canvas = document.createElement('canvas');
  const ctx = canvasContext(canvas);
  return (video: HTMLVideoElement): string | null => {
    if (!ctx || video.videoWidth === 0 || video.videoHeight === 0) return null;
    const scale = Math.min(1, 1280 / video.videoWidth, 720 / video.videoHeight);
    const width = Math.max(2, Math.round(video.videoWidth * scale));
    const height = Math.max(2, Math.round(video.videoHeight * scale));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    ctx.drawImage(video, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.86);
  };
}

let relayWorkerPromise: Promise<void> | null = null;

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  signal: AbortSignal,
  message: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let done = false;
    let timer = 0;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => finish(() => reject(abortError()));
    timer = window.setTimeout(() => finish(() => reject(new Error(message))), ms);
    if (signal.aborted) {
      finish(() => reject(abortError()));
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      value => finish(() => resolve(value)),
      error => finish(() => reject(error))
    );
  });
}

async function registerRelayWorker(signal: AbortSignal): Promise<void> {
  if (!('serviceWorker' in navigator)) {
    throw new InfraError('Service Worker indisponível neste navegador');
  }
  if (signal.aborted) throw abortError();
  await withTimeout(
    navigator.serviceWorker.register(`${BASE_URL}sw.js`, { scope: BASE_URL }),
    15_000,
    signal,
    'registro do Service Worker demorou demais'
  );
  await withTimeout(
    navigator.serviceWorker.ready,
    15_000,
    signal,
    'Service Worker não ficou pronto a tempo'
  );
  if (navigator.serviceWorker.controller) return;
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('Service Worker não assumiu o controle da página'));
    }, 12_000);
    const cleanup = () => {
      window.clearTimeout(timer);
      navigator.serviceWorker.removeEventListener('controllerchange', onController);
      signal.removeEventListener('abort', onAbort);
    };
    const onController = () => {
      cleanup();
      resolve();
    };
    const onAbort = () => {
      cleanup();
      reject(abortError());
    };
    navigator.serviceWorker.addEventListener('controllerchange', onController);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Garante que o Service Worker de relay está ativo e controlando a página
 * antes de pedir o stream do vídeo. Sem ele o <video> receberia um redirect
 * cross-origin e o canvas ficaria contaminado.
 */
function ensureRelayWorker(signal: AbortSignal): Promise<void> {
  if (!relayWorkerPromise) {
    relayWorkerPromise = registerRelayWorker(signal)
      .catch(error => {
        relayWorkerPromise = null;
        if (error instanceof StopSession) throw error;
        throw new InfraError(
          `relay do navegador indisponível: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      });
  }
  return relayWorkerPromise;
}

async function fetchJobs(signal: AbortSignal): Promise<CaptureJob[]> {
  const res = await fetch('/api/frame-jobs', { signal });
  if (!res.ok) throw new InfraError(`frame-jobs HTTP ${res.status}`);
  const data = (await res.json()) as { jobs?: CaptureJob[] };
  return Array.isArray(data.jobs) ? data.jobs : [];
}

async function submitCapture(
  job: CaptureJob,
  index: number,
  tab: TeamTab,
  multi: boolean,
  imageBase64: string
): Promise<'ok' | 'rejected' | 'stale'> {
  const res = await fetch('/api/frame-capture', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      videoId: job.videoId,
      index,
      tab,
      multi,
      imageBase64,
    }),
  });
  if (res.ok) return 'ok';
  if (res.status === 422) return 'rejected';
  if (res.status === 409 || res.status === 401 || res.status === 403) return 'stale';
  const detail = await res.text().catch(() => '');
  throw new InfraError(`frame-capture HTTP ${res.status} ${detail.slice(0, 120)}`);
}

async function reportMiss(videoId: string): Promise<void> {
  await fetch('/api/frame-jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ videoId, miss: true }),
  }).catch(() => undefined);
}

async function saveScanProgress(
  job: CaptureJob,
  index: number,
  nextTime: number | null
): Promise<void> {
  await fetch('/api/frame-jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ videoId: job.videoId, progress: { index, nextTime } }),
  }).catch(() => undefined);
}

async function clearScanProgress(job: CaptureJob): Promise<void> {
  await fetch('/api/frame-jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ videoId: job.videoId, clearProgress: true }),
  }).catch(() => undefined);
}

async function openVideoStream(
  video: HTMLVideoElement,
  job: CaptureJob,
  signal: AbortSignal
): Promise<void> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal.aborted) throw abortError();
    const format = await resolvePlayableFormat(job.videoId, signal);
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.src = relayUrl(format);
      video.load();
      await waitForEvent(video, 'loadedmetadata', METADATA_TIMEOUT_MS, signal);
      if (!(Number.isFinite(video.duration) && video.duration > 0)) {
        throw new Error('duração inválida');
      }
      if (video.videoWidth === 0 || video.videoHeight === 0) {
        throw new Error('vídeo sem dimensões');
      }
      return;
    } catch (error) {
      if (error instanceof StopSession) throw error;
      lastError = error;
    }
  }
  throw new InfraError(
    `não foi possível carregar o stream: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`
  );
}

async function processJob(
  job: CaptureJob,
  video: HTMLVideoElement,
  signal: AbortSignal,
  deadline: number,
  analyze: (video: HTMLVideoElement) => FrameSample,
  grabJpeg: (video: HTMLVideoElement) => string | null
): Promise<JobResult> {
  const multi = job.windows.length > 1;
  const windows = job.probe
    ? [{ index: 0, start: 0, end: job.probeEndSeconds ?? 600 }]
    : job.windows
        .map((window, index) => ({
          index,
          start: window.start,
          end: window.end,
          skip: Boolean(window.skip),
        }))
        .filter(window => !window.skip);

  const existingSet = new Set(job.existing ?? []);
  const existingByWindow = new Map<number, Set<TeamTab>>();
  let existingCount = 0;
  for (const window of windows) {
    const present = new Set<TeamTab>();
    for (const tab of TABS) {
      if (existingSet.has(frameFileName(job.videoId, window.index, tab, multi))) {
        present.add(tab);
        existingCount++;
      }
    }
    existingByWindow.set(window.index, present);
  }

  const missingSomewhere = windows.some(window => {
    const present = existingByWindow.get(window.index) ?? new Set<TeamTab>();
    return TABS.some(tab => !present.has(tab));
  });
  if (!missingSomewhere) {
    if (job.progress) await clearScanProgress(job);
    return {
      captured: 0,
      existing: existingCount,
      missed: false,
      outOfTime: false,
      stale: false,
      scanned: 0,
    };
  }

  await openVideoStream(video, job, signal);
  const duration = video.duration;
  let captured = 0;
  let outOfTime = false;
  let stale = false;
  let scanned = 0;
  const capturedByWindow = new Map<number, Set<TeamTab>>();

  for (const window of windows) {
    if (signal.aborted) throw abortError();
    const existingTabs = existingByWindow.get(window.index) ?? new Set<TeamTab>();
    const capturedTabs = capturedByWindow.get(window.index) ?? new Set<TeamTab>();
    const needed = new Set(TABS.filter(tab => !existingTabs.has(tab) && !capturedTabs.has(tab)));
    if (needed.size === 0) continue;

    const start = Math.max(0, Math.min(window.start, duration));
    const end = Math.max(start, Math.min(window.end > 0 ? window.end : duration, duration));
    const span = Math.max(0, end - start);
    // Sondas (vídeos sem descrição) usam passo espaçado de 20s: a tela do
    // time fica minutos no ar e procurar de 2 em 2s levaria minutos por vídeo.
    const baseStep = job.probe ? ORPHAN_PROBE_STEP_S : SCAN_STEP_S;
    const sampleCount = Math.min(
      MAX_SAMPLES_PER_WINDOW,
      Math.floor(span / baseStep) + 1
    );
    const step = sampleCount > 1 ? Math.max(baseStep, span / (sampleCount - 1)) : baseStep;
    const times: number[] = [];
    for (let k = 0; k < Math.max(1, sampleCount); k++) {
      times.push(Math.min(end, start + k * step));
    }

    // Retoma do ponto salvo (outra rodada pode ter parado no meio do trecho).
    const saved = job.progress?.[String(window.index)];
    let first = 0;
    if (typeof saved === 'number' && Number.isFinite(saved)) {
      const found = times.findIndex(time => time >= saved - 0.001);
      first = found < 0 ? times.length : found;
    }
    if (first >= times.length) {
      await saveScanProgress(job, window.index, null);
      continue;
    }

    if (Date.now() > deadline) {
      outOfTime = true;
      await saveScanProgress(job, window.index, times[first]);
      break;
    }

    let seekFailures = 0;
    for (let k = first; k < times.length; k++) {
      if (signal.aborted) throw abortError();
      if (Date.now() > deadline) {
        outOfTime = true;
        await saveScanProgress(job, window.index, times[k]);
        break;
      }
      const time = times[k];
      try {
        await seekVideo(video, time, signal);
      } catch (error) {
        if (error instanceof StopSession) throw error;
        seekFailures++;
        if (seekFailures >= 4) {
          await saveScanProgress(job, window.index, time);
          throw new InfraError(
            `seek falhou em ${job.videoId}: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
        continue;
      }
      seekFailures = 0;
      scanned++;

      let sample: FrameSample;
      try {
        sample = analyze(video);
      } catch (error) {
        await saveScanProgress(job, window.index, time);
        throw new InfraError(
          `análise do frame falhou em ${job.videoId}@${time.toFixed(1)}s: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
      if (!sample.team || !sample.tab || !needed.has(sample.tab)) continue;

      let image: string | null;
      try {
        image = grabJpeg(video);
      } catch (error) {
        await saveScanProgress(job, window.index, time);
        throw new InfraError(
          `captura do frame falhou em ${job.videoId}@${time.toFixed(1)}s: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
      if (!image) continue;
      const result = await submitCapture(job, window.index, sample.tab, multi, image);
      if (result === 'stale') {
        stale = true;
        outOfTime = false;
        break;
      }
      if (result !== 'ok') continue;
      captured++;
      needed.delete(sample.tab);
      capturedTabs.add(sample.tab);
      capturedByWindow.set(window.index, capturedTabs);
      if (needed.size === 0) break;
    }
    if (stale || outOfTime) break;
    await saveScanProgress(job, window.index, null);
  }

  if (stale) {
    return {
      captured,
      existing: existingCount,
      missed: false,
      outOfTime: false,
      stale: true,
      scanned,
    };
  }

  let missed = false;
  if (!outOfTime) {
    for (const window of windows) {
      const existingTabs = existingByWindow.get(window.index) ?? new Set<TeamTab>();
      const capturedTabs = capturedByWindow.get(window.index) ?? new Set<TeamTab>();
      if (existingTabs.size === 0 && capturedTabs.size === 0) {
        missed = true;
        break;
      }
    }
    // Sonda completa só com uma das abas: varreu o trecho todo e a outra aba
    // não apareceu. Registra o miss (nova tentativa em 7 dias) para não ficar
    // re-varrendo o mesmo vídeo em todas as rodadas.
    if (!missed && job.probe) {
      const existingTabs = existingByWindow.get(0) ?? new Set<TeamTab>();
      const capturedTabs = capturedByWindow.get(0) ?? new Set<TeamTab>();
      const complete = TABS.every(tab => existingTabs.has(tab) || capturedTabs.has(tab));
      if (!complete) missed = true;
    }
    if (missed) await reportMiss(job.videoId);
    else await clearScanProgress(job);
  }
  return {
    captured,
    existing: existingCount,
    missed,
    outOfTime,
    stale: false,
    scanned,
  };
}

/**
 * Executa uma rodada de captura no navegador (sequencial, com teto de tempo).
 * Deve ser chamada com o usuário autenticado (cookies same-origin).
 */
export async function runFrameCapture(options: CaptureOptions): Promise<CaptureSummary> {
  const { signal, budgetMs = 120_000, maxJobs = 12, onJobProgress } = options;
  const summary: CaptureSummary = {
    processed: 0,
    completed: 0,
    captured: 0,
    missed: 0,
    partial: 0,
    stoppedEarly: false,
  };
  if (signal.aborted) return summary;

  let jobs: CaptureJob[];
  try {
    jobs = await fetchJobs(signal);
  } catch (error) {
    if (error instanceof StopSession) return summary;
    return summary;
  }
  if (jobs.length === 0) return summary;

  try {
    await ensureRelayWorker(signal);
  } catch (error) {
    if (!(error instanceof StopSession) && !signal.aborted) {
      console.warn(
        '[frame-capture] relay do navegador indisponível:',
        error instanceof Error ? error.message : error
      );
    }
    return summary;
  }

  const deadline = Date.now() + budgetMs;
  const video = createHiddenVideo();
  const analyze = createFrameAnalyzer();
  const grabJpeg = createFrameGrabber();
  let consecutiveInfra = 0;

  try {
    for (const job of jobs) {
      if (signal.aborted) {
        summary.stoppedEarly = true;
        break;
      }
      if (summary.processed >= maxJobs || Date.now() > deadline) {
        summary.stoppedEarly = true;
        break;
      }

      let result: JobResult;
      try {
        result = await processJob(job, video, signal, deadline, analyze, grabJpeg);
        consecutiveInfra = 0;
      } catch (error) {
        if (error instanceof StopSession || signal.aborted) {
          summary.stoppedEarly = true;
          break;
        }
        if (error instanceof UnavailableError) {
          await reportMiss(job.videoId);
          summary.processed++;
          summary.completed++;
          summary.missed++;
          await onJobProgress?.({
            videoId: job.videoId,
            captured: 0,
            existing: 0,
            missed: true,
          });
          continue;
        }
        // Falha de infraestrutura (rede/relay/seek): não marca miss; tenta o
        // próximo vídeo e para a rodada se o problema for sistêmico.
        consecutiveInfra++;
        console.warn(
          `[frame-capture] falha ao capturar ${job.videoId}:`,
          error instanceof Error ? error.message : error
        );
        if (consecutiveInfra >= 2) {
          summary.stoppedEarly = true;
          break;
        }
        continue;
      }

      summary.processed++;
      summary.captured += result.captured;
      if (result.missed) summary.missed++;
      if (result.outOfTime) {
        summary.stoppedEarly = true;
        if (result.scanned > 0) summary.partial++;
      } else {
        summary.completed++;
      }

      // Só sincroniza quando o job terminou de verdade (parcial continua na
      // fila e sincronizar agora poderia resolver uma sonda com só 1 print).
      if (
        !result.outOfTime &&
        (result.captured > 0 || result.existing > 0 || result.missed)
      ) {
        await onJobProgress?.({
          videoId: job.videoId,
          captured: result.captured,
          existing: result.existing,
          missed: result.missed,
        });
      }
      if (result.outOfTime || result.stale) break;
    }
  } finally {
    closeVideo(video);
  }
  return summary;
}
