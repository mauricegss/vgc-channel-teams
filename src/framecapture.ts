/**
 * Captura de prints assistida pelo navegador.
 *
 * O YouTube bloqueia o IP de datacenter da Vercel ("sign in to confirm you're
 * not a bot"), então o próprio navegador do usuário (IP residencial):
 *
 *   1. pega os jobs pendentes em GET /api/frame-jobs;
 *   2. consulta uma instância pública do Invidious no cliente e obtém a URL
 *      assinada de um formato de vídeo MP4;
 *   3. carrega o stream pelo relay same-origin (`/api/gvrelay/...`);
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
}

interface InvFormat {
  itag?: string | number;
  url?: string;
  type?: string;
  height?: number;
  qualityLabel?: string;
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
  stoppedEarly: boolean;
}

/** Passo da varredura densa por trecho (a aba Stats pode ficar só ~6s no ar). */
const SCAN_STEP_S = 2;
/** Teto de amostras por trecho (protege contra janelas gigantes). */
const MAX_SAMPLES_PER_WINDOW = 320;
/** Formato e resolução alvo do stream de busca/captura. */
const PREFERRED_HEIGHT = 720;
const MIN_HEIGHT = 360;
const METADATA_TIMEOUT_MS = 45_000;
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
 * isso cada host é tentado 3 vezes antes de passar para o próximo.
 */
async function fetchFormats(
  videoId: string,
  signal: AbortSignal
): Promise<{ formats: InvFormat[]; responded: boolean }> {
  let responded = false;
  for (const host of INVIDIOUS_HOSTS) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal.aborted) throw abortError();
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 12_000);
      const onAbort = () => controller.abort();
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        const res = await fetch(
          `https://${host}/api/v1/videos/${encodeURIComponent(videoId)}`,
          {
            headers: { accept: 'application/json' },
            cache: 'no-store',
            signal: controller.signal,
          }
        );
        if (!res.ok) {
          if (res.status === 404 || res.status === 410) responded = true;
          break;
        }
        const data = (await res.json()) as InvidiousVideo;
        responded = true;
        if (!data.error) {
          const formats = pickFormats(data);
          if (formats.length > 0) return { formats, responded: true };
        }
        // resposta oca (cache frio/erro temporário): espera e tenta o mesmo host
        if (attempt < 2) await delay(500, signal);
      } catch (error) {
        if (error instanceof StopSession) throw error;
        if (signal.aborted) throw abortError();
        // timeout/network/CORS: próxima tentativa/host
      } finally {
        window.clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      }
    }
  }
  return { formats: [], responded };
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
 * Converte a URL assinada do googlevideo na URL do relay same-origin.
 * O redirector do Google exige o parâmetro `host` com o host original.
 */
function relayUrl(raw: string): string {
  const url = new URL(raw);
  const params = new URLSearchParams(url.search);
  params.set('host', url.hostname);
  return `/api/gvrelay${url.pathname}?${params.toString()}`;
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
    body: JSON.stringify({ videoId }),
  }).catch(() => undefined);
}

async function openVideoStream(
  video: HTMLVideoElement,
  job: CaptureJob,
  signal: AbortSignal
): Promise<void> {
  const { formats, responded } = await fetchFormats(job.videoId, signal);
  if (formats.length === 0) {
    if (responded) throw new UnavailableError('sem formatos de vídeo');
    throw new InfraError('Invidious inacessível');
  }
  let lastError: unknown = null;
  for (const format of formats.slice(0, 3)) {
    if (signal.aborted) throw abortError();
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.src = relayUrl(String(format.url));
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
    return { captured: 0, existing: existingCount, missed: false, outOfTime: false, stale: false };
  }

  await openVideoStream(video, job, signal);
  const duration = video.duration;
  let captured = 0;
  let outOfTime = false;
  let stale = false;
  const capturedByWindow = new Map<number, Set<TeamTab>>();

  for (const window of windows) {
    if (signal.aborted) throw abortError();
    if (Date.now() > deadline) {
      outOfTime = true;
      break;
    }
    const existingTabs = existingByWindow.get(window.index) ?? new Set<TeamTab>();
    const capturedTabs = capturedByWindow.get(window.index) ?? new Set<TeamTab>();
    const needed = new Set(TABS.filter(tab => !existingTabs.has(tab) && !capturedTabs.has(tab)));
    if (needed.size === 0) continue;

    const start = Math.max(0, Math.min(window.start, duration));
    const end = Math.max(start, Math.min(window.end > 0 ? window.end : duration, duration));
    const span = Math.max(0, end - start);
    const sampleCount = Math.min(
      MAX_SAMPLES_PER_WINDOW,
      Math.floor(span / SCAN_STEP_S) + 1
    );
    const step = sampleCount > 1 ? Math.max(SCAN_STEP_S, span / (sampleCount - 1)) : SCAN_STEP_S;
    let seekFailures = 0;

    for (let k = 0; k < Math.max(1, sampleCount); k++) {
      if (signal.aborted) throw abortError();
      if (Date.now() > deadline) {
        outOfTime = true;
        break;
      }
      const time = Math.min(end, start + k * step);
      try {
        await seekVideo(video, time, signal);
      } catch (error) {
        if (error instanceof StopSession) throw error;
        seekFailures++;
        if (seekFailures >= 4) {
          throw new InfraError(
            `seek falhou em ${job.videoId}: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
        continue;
      }
      seekFailures = 0;

      const sample = analyze(video);
      if (!sample.team || !sample.tab || !needed.has(sample.tab)) continue;
      const image = grabJpeg(video);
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
  }

  if (stale) {
    return { captured, existing: existingCount, missed: false, outOfTime: false, stale: true };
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
    if (missed) await reportMiss(job.videoId);
  }
  return { captured, existing: existingCount, missed, outOfTime, stale: false };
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
        if (consecutiveInfra >= 2) {
          summary.stoppedEarly = true;
          break;
        }
        continue;
      }

      summary.processed++;
      summary.captured += result.captured;
      if (result.missed) summary.missed++;
      if (result.outOfTime) summary.stoppedEarly = true;
      if (!result.outOfTime) summary.completed++;

      if (result.captured > 0 || result.existing > 0 || result.missed) {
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
