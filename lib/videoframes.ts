/**
 * Descoberta automática das telas do time direto do vídeo — 100% grátis,
 * sem API paga e sem limite de cota.
 *
 * Nos vídeos SEM PokéPaste, o criador mostra a tela
 * "Replicate This Battle Team?" ( Scarlet/Violet ) com DUAS abas:
 *
 *     [ Moves & More ] [ Stats ]      ← a aba ATIVA fica VERDE
 *
 * Estratégia (tudo local, binários já no repo):
 *   1. yt-dlp pega a URL do stream do vídeo (cacheada por vídeo)
 *   2. a descrição é lida para achar os trechos de time:
 *        - vídeo normal → capítulo "Team Breakdown/Replica" (senão 240s iniciais)
 *        - compilação ("10 times") → um trecho por capítulo, na ordem do vídeo
 *   3. cada trecho é varrido atrás da PÍLULA VERDE da aba ativa:
 *        - a pílula verde precisa ter tamanho de aba (nem ícone, nem grama/fundo)
 *        - a aba INATIVA (cinza-azulada) fica de um lado: verde à esquerda
 *          dela = Moves & More; à direita = Stats
 *        - funciona também em capturas recortadas/zoom (sem título/Yes)
 *   4. 1 frame em alta resolução por aba encontrada → public/frames/
 *      (URLs /frames/<videoId>-moves.jpg e -stats.jpg; em compilação,
 *      /frames/<videoId>-<n>-moves.jpg com n = capítulo/time)
 *
 * Se nada for encontrado, o chamador cai para a thumbnail (degradação suave).
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import ffmpegPath from 'ffmpeg-static';

const execFileAsync = promisify(execFile);

const YT_DLP = resolve(process.cwd(), 'scripts/bin/yt-dlp.exe');
const FRAMES_DIR = resolve(process.cwd(), 'public/frames');
const STREAM_TTL_MS = 30 * 60_000;

/** Passagem única de varredura: 1 frame a cada 3s, reduzido a 320x180. */
const SCAN_STEP_S = 3;
const SCAN_W = 320;
const SCAN_H = 180;
/** Janela padrão quando a descrição não tem capítulos. */
const DEFAULT_WINDOW_S = 240;
/** Teto da janela varrida (protege o sync de vídeos gigantes). */
const MAX_WINDOW_S = 600;
/** Tentativas de frame por aba (caso a extração em um instante falhe). */
const MAX_TRIES_PER_TAB = 3;
/** Teto de capítulos/time varridos num vídeo de compilação ("10 times"). */
const MAX_TEAM_WINDOWS = 12;

/**
 * Faixa vertical onde ficam as abas (proporcional à tela) e limites de
 * tamanho da pílula verde — calibrados em 640x360 e estáveis em 1080p:
 * pílula ≈ 0.195w x 0.047h; frames de transição (pílulas se misturando)
 * ficam largos demais e são descartados.
 */
const BAND_Y0 = 0.145;
const BAND_Y1 = 0.285;
const PILL_W_MIN = 0.1;
const PILL_W_MAX = 0.3;
const PILL_H_MIN = 0.015;
const PILL_H_MAX = 0.09;
/** Pílula verde densa na faixa (evita verde de gameplay/ícones). */
const GREEN_MIN_FRACTION = 0.0015;
/** Janela dos lados onde procuramos a aba INATIVA (cinza-azulada). */
const SIDE_W = 0.07;

export type TeamTab = 'moves' | 'stats';

export interface TeamWindow {
  start: number;
  end: number;
}

/** Capítulo da descrição (timestamp + título), em segundos. */
export interface Chapter {
  start: number;
  title: string;
}

/**
 * Um time mostrado no vídeo: prints da aba Moves & More e/ou Stats.
 * `images` pode vir vazio quando o capítulo não mostrou a tela.
 */
export interface TeamFramePair {
  images: string[];
  label?: string;
}

/* ------------------------------------------------------------------ */
/* Capítulos da descrição                                              */
/* ------------------------------------------------------------------ */

const TS_TOKEN = '(?:\\d{1,2}:)?\\d{1,2}:\\d{2}';
const RE_TS_FIRST = new RegExp(`^(${TS_TOKEN})\\s+(.+)$`);
const RE_TS_LAST = new RegExp(`^(.+?)\\s+(${TS_TOKEN})$`);

function toSeconds(ts: string): number {
  const parts = ts.split(':').map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return parts[0] * 60 + parts[1];
}

/**
 * Lista os capítulos da descrição. Aceita os dois formatos comuns:
 *   "0:00 Team Breakdown"        (timestamp primeiro)
 *   "Team Explanation 0:00"      (timestamp no fim)
 */
export function parseChapters(description: string): Chapter[] {
  if (!description) return [];
  const chapters: Chapter[] = [];
  const seen = new Set<number>();
  for (const rawLine of description.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^[-•*\s]+/, '');
    if (!line) continue;
    const first = line.match(RE_TS_FIRST);
    const last = !first ? line.match(RE_TS_LAST) : null;
    const ts = first ? first[1] : last ? last[2] : null;
    const title = first ? first[2] : last ? last[1] : null;
    if (!ts || !title) continue;
    // Só linhas de capítulo: título curto, sem pontuação de frase
    if (title.length > 60 || /[.!?]/.test(title)) continue;
    const start = toSeconds(ts);
    if (seen.has(start)) continue;
    seen.add(start);
    chapters.push({ start, title: title.trim() });
  }
  chapters.sort((a, b) => a.start - b.start);
  return chapters;
}

/** Janela do "team breakdown" a partir dos capítulos da descrição. */
export function parseTeamWindow(description: string): TeamWindow {
  const fallback: TeamWindow = { start: 0, end: DEFAULT_WINDOW_S };
  const chapters = parseChapters(description);
  if (chapters.length === 0) return fallback;

  const idx = chapters.findIndex(chapter => /\b(team|replica|breakdown)\b/i.test(chapter.title));
  if (idx === -1) return fallback;

  const start = chapters[idx].start;
  const next = chapters[idx + 1];
  let end = next && next.start > start ? next.start : start + DEFAULT_WINDOW_S;
  if (end - start > MAX_WINDOW_S) end = start + MAX_WINDOW_S;
  if (end - start < 30) end = Math.min(start + DEFAULT_WINDOW_S, start + MAX_WINDOW_S);
  return { start, end };
}

/** Trecho do vídeo que mostra UM time (capítulo de compilação). */
export interface TeamSegment extends TeamWindow {
  label?: string;
}

const RE_INTRO_CHAPTER = /^(intro|introduction|overview|in[íi]cio|welcome|come[çc]o)\b/i;

/**
 * Trechos do vídeo onde podem aparecer telas de time.
 *
 * - Vídeo normal: um trecho só — o capítulo "Team Breakdown/Replica"
 *   (ex.: "0:00 Team Explanation and Replica" → "Game 1").
 * - Compilação com capítulos por time (nenhum capítulo com "team/replica/
 *   breakdown" e 3+ capítulos, ex.: "Mega Heatran", "Mega Tatsugiri"…):
 *   cada capítulo vira um trecho, na ordem do vídeo (o capítulo de
 *   introdução é ignorado).
 * - Sem capítulos: começo do vídeo (janela padrão).
 */
export function buildTeamWindows(description: string): TeamSegment[] {
  const fallback: TeamSegment[] = [{ start: 0, end: DEFAULT_WINDOW_S }];
  const chapters = parseChapters(description);
  if (chapters.length === 0) return fallback;

  const teamIdx = chapters.findIndex(chapter => /\b(team|replica|breakdown)\b/i.test(chapter.title));
  if (teamIdx !== -1) {
    const start = chapters[teamIdx].start;
    const next = chapters[teamIdx + 1];
    let end = next && next.start > start ? next.start : start + DEFAULT_WINDOW_S;
    if (end - start > MAX_WINDOW_S) end = start + MAX_WINDOW_S;
    if (end - start < 30) end = Math.min(start + DEFAULT_WINDOW_S, start + MAX_WINDOW_S);
    return [{ start, end, label: chapters[teamIdx].title }];
  }

  if (chapters.length < 3) return fallback;

  const segments: TeamSegment[] = [];
  for (let i = 0; i < chapters.length; i++) {
    const { start, title } = chapters[i];
    const next = chapters[i + 1];
    const end = next && next.start > start ? next.start : start + DEFAULT_WINDOW_S;
    if (end - start < 20) continue;
    if (RE_INTRO_CHAPTER.test(title)) continue;
    segments.push({ start, end: Math.min(end, start + MAX_WINDOW_S), label: title });
  }
  return segments.length > 0 ? segments.slice(0, MAX_TEAM_WINDOWS) : fallback;
}

/* ------------------------------------------------------------------ */
/* Stream (yt-dlp, cacheado)                                           */
/* ------------------------------------------------------------------ */

const streamCache = new Map<string, { url: string; at: number }>();

type StreamPurpose = 'scan' | 'extract';

/**
 * URLs de stream (cacheadas por vídeo), separadas por propósito:
 *  - 'scan'    → progressivo pequeno (360p): a varredura é dominada pela
 *                rede; 360p baixa ~3x menos bytes que 720p.
 *  - 'extract' → DASH https 720p (seek rápido); só 2 frames são baixados.
 */
const STREAM_FORMAT_SCAN = 'b[height<=360]/b[height<=720]/b';
const STREAM_FORMAT_EXTRACT =
  'bv*[height<=720][protocol=https]/bv*[height<=1080][protocol=https]/b[height<=720]/b';
const STREAM_FORMAT_BASIC = 'b[height<=720]/b';

async function getStreamUrl(videoId: string, purpose: StreamPurpose | 'basic' = 'extract'): Promise<string> {
  const key = `${videoId}#${purpose}`;
  const hit = streamCache.get(key);
  if (hit && Date.now() - hit.at < STREAM_TTL_MS) return hit.url;

  const format =
    purpose === 'scan'
      ? STREAM_FORMAT_SCAN
      : purpose === 'basic'
        ? STREAM_FORMAT_BASIC
        : STREAM_FORMAT_EXTRACT;

  const { stdout } = await execFileAsync(
    YT_DLP,
    ['--js-runtimes', 'node', '-g', '-f', format, `https://www.youtube.com/watch?v=${videoId}`],
    { timeout: 120_000, maxBuffer: 10 * 1024 * 1024 }
  );
  const url = stdout.split(/\r?\n/).find(line => line.startsWith('http'));
  if (!url) throw new Error('yt-dlp não devolveu URL de stream.');
  streamCache.set(key, { url, at: Date.now() });
  return url;
}

/* ------------------------------------------------------------------ */
/* Varredura + classificação                                           */
/* ------------------------------------------------------------------ */

/**
 * Classifica uma amostra: acha a pílula VERDE da aba ativa na faixa das abas
 * e olha de que lado está a aba inativa (cinza-azulada).
 *
 *   [ Moves & More ][ Stats ]   → aba inativa à direita → ativa = Moves
 *   [ Moves & More ][ Stats ]   → aba inativa à esquerda → ativa = Stats
 *
 * Funciona também em capturas recortadas/zoom (sem o título "Replicate This
 * Battle Team?" e sem o botão "Yes"), porque não depende de posições fixas —
 * só do tamanho da pílula e da vizinhança.
 */
function classifyFrame(frame: Buffer, offset: number): TeamTab | null {
  const y0 = Math.round(BAND_Y0 * SCAN_H);
  const y1 = Math.round(BAND_Y1 * SCAN_H);

  // Conta pixels verdes por coluna (a aba ativa é uma barra horizontal)
  const colCount = new Uint16Array(SCAN_W);
  const colMinY = new Int16Array(SCAN_W).fill(-1);
  const colMaxY = new Int16Array(SCAN_W).fill(-1);
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < SCAN_W; x++) {
      const o = offset + (y * SCAN_W + x) * 3;
      // Verde da ABA: G bem acima de B e também acima de R (o fundo lime
      // claro de algumas telas tem R alto e não passa; gameplay também não).
      if (
        frame[o + 1] - frame[o + 2] > 40 &&
        frame[o + 1] - frame[o] > 20 &&
        frame[o + 1] > 170
      ) {
        colCount[x]++;
        if (colMinY[x] < 0) colMinY[x] = y;
        colMaxY[x] = y;
      }
    }
  }

  // Runs horizontais: escolhe o que tem cara de aba (largura/altura/densidade).
  // Isso separa a pílula de outros verdes na faixa (setas, decoração…).
  interface Pill {
    x0: number;
    x1: number;
    minY: number;
    maxY: number;
    px: number;
  }
  let pill: Pill | null = null;
  let runStart = -1;
  for (let x = 0; x <= SCAN_W; x++) {
    const on = x < SCAN_W && colCount[x] >= 2;
    if (on && runStart < 0) runStart = x;
    if (!on && runStart >= 0) {
      const x0 = runStart;
      const x1 = x - 1;
      runStart = -1;
      let minY = SCAN_H;
      let maxY = -1;
      let px = 0;
      for (let xx = x0; xx <= x1; xx++) {
        px += colCount[xx];
        if (colMinY[xx] >= 0 && colMinY[xx] < minY) minY = colMinY[xx];
        if (colMaxY[xx] > maxY) maxY = colMaxY[xx];
      }
      const w = x1 - x0;
      const h = maxY - minY;
      if (w < PILL_W_MIN * SCAN_W || w > PILL_W_MAX * SCAN_W) continue;
      if (h < PILL_H_MIN * SCAN_H || h > PILL_H_MAX * SCAN_H) continue;
      if (px < GREEN_MIN_FRACTION * SCAN_W * SCAN_H) continue;
      if (!pill || px > pill.px) pill = { x0, x1, minY, maxY, px };
    }
  }
  if (!pill) return null;

  /** Média R−B de uma faixa lateral: bege ≈ +20; pílula cinza ≈ −30. */
  const sideScore = (xa: number, xb: number): number | null => {
    let sr = 0;
    let sb = 0;
    let n = 0;
    const from = Math.max(0, xa);
    const to = Math.min(SCAN_W, xb);
    for (let y = pill.minY; y <= pill.maxY; y++) {
      for (let x = from; x < to; x++) {
        const o = offset + (y * SCAN_W + x) * 3;
        sr += frame[o];
        sb += frame[o + 2];
        n++;
      }
    }
    return n > 0 ? sr / n - sb / n : null;
  };
  const sideW = Math.round(SIDE_W * SCAN_W);
  const left = sideScore(pill.x0 - sideW, pill.x0 - 2);
  const right = sideScore(pill.x1 + 2, pill.x1 + sideW);
  if (left === null || right === null) return null;

  // Lado da aba inativa = onde o fundo NÃO é bege (R−B menor).
  if (Math.abs(left - right) >= 4) {
    return left < right ? 'stats' : 'moves';
  }
  // Ambíguo (transição/zoom extremo) → heurística pelo centro da tela
  return (pill.x0 + pill.x1) / 2 < SCAN_W / 2 ? 'moves' : 'stats';
}

interface ScanHit {
  tab: TeamTab;
  t: number;
}

/** Amostra a janela inteira em uma passada e devolve os instantes por aba. */
async function scanWindow(
  streamUrl: string,
  window: TeamWindow
): Promise<ScanHit[]> {
  const duration = window.end - window.start;
  const frameSize = SCAN_W * SCAN_H * 3;
  const { stdout } = await execFileAsync(
    ffmpegPath as string,
    [
      '-ss',
      String(window.start),
      '-t',
      String(duration),
      '-i',
      streamUrl,
      '-vf',
      `fps=1/${SCAN_STEP_S},scale=${SCAN_W}:${SCAN_H}`,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-',
    ],
    {
      timeout: 300_000,
      maxBuffer: 128 * 1024 * 1024,
      encoding: 'buffer',
    }
  );

  const hits: ScanHit[] = [];
  const count = Math.floor(stdout.length / frameSize);
  for (let i = 0; i < count; i++) {
    const tab = classifyFrame(stdout, i * frameSize);
    if (!tab) continue;
    if (hits.some(hit => hit.tab === tab)) continue; // 1 instante chega
    hits.push({ tab, t: window.start + i * SCAN_STEP_S + 1 });
    if (hits.length === 2) break;
  }
  return hits;
}

/** Um frame solto em 320x180 (pixels crus) do instante pedido. */
async function grabFrame(streamUrl: string, at: number): Promise<Buffer | null> {
  try {
    const { stdout } = await execFileAsync(
      ffmpegPath as string,
      [
        '-ss',
        String(at),
        '-i',
        streamUrl,
        '-frames:v',
        '1',
        '-vf',
        `scale=${SCAN_W}:${SCAN_H}`,
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-',
      ],
      { timeout: 60_000, maxBuffer: 4 * 1024 * 1024, encoding: 'buffer' }
    );
    const frame = stdout as unknown as Buffer;
    return frame.length >= SCAN_W * SCAN_H * 3 ? frame : null;
  } catch {
    return null;
  }
}

/**
 * Varre um trecho por AMOSTRAGEM (seek direto em cada instante) em vez de
 * baixar o trecho inteiro. Usado nos vídeos de compilação, onde cada
 * capítulo pode ter minutos de duração.
 *
 * Ordem das amostras: começo do capítulo (normalmente a aba "Moves & More"),
 * fim do capítulo (o criador costuma trocar para "Stats" antes do próximo
 * time) e depois uma grade uniforme. Para assim que acha as duas abas.
 */
async function probeWindow(streamUrl: string, window: TeamWindow): Promise<ScanHit[]> {
  const length = window.end - window.start;
  const step = Math.max(8, Math.min(40, Math.round((length - 8) / 8)));
  const times: number[] = [];
  const push = (t: number) => {
    const at = Math.round(t);
    if (at > window.start + 1 && at < window.end - 1 && !times.includes(at)) times.push(at);
  };
  push(window.start + 4);
  push(window.end - 8);
  push(window.end - 18);
  push(window.end - 32);
  for (let t = window.start + 4 + step / 2; t < window.end - 2; t += step) push(t);

  const hits: ScanHit[] = [];
  for (const t of times) {
    const frame = await grabFrame(streamUrl, t);
    if (frame) {
      const tab = classifyFrame(frame, 0);
      if (process.env.DEBUG_FRAMES) {
        console.log(`[probe] t=${t}s bytes=${frame.length} tab=${tab ?? '-'}`);
      }
      if (tab && !hits.some(hit => hit.tab === tab)) hits.push({ tab, t });
    } else if (process.env.DEBUG_FRAMES) {
      console.log(`[probe] t=${t}s sem frame`);
    }
    if (hits.length === 2) break;
  }
  return hits;
}

/* ------------------------------------------------------------------ */
/* Extração dos frames finais                                          */
/* ------------------------------------------------------------------ */

async function extractFrame(streamUrl: string, at: number, outPath: string): Promise<void> {
  // Busca rápida (input seek); se a stream não aceitar, decodifica do início
  try {
    await execFileAsync(
      ffmpegPath as string,
      ['-ss', String(at), '-i', streamUrl, '-frames:v', '1', '-q:v', '2', '-y', outPath],
      { timeout: 120_000 }
    );
  } catch {
    await execFileAsync(
      ffmpegPath as string,
      ['-i', streamUrl, '-ss', String(at), '-frames:v', '1', '-q:v', '2', '-y', outPath],
      { timeout: 180_000 }
    );
  }
  if (!existsSync(outPath)) throw new Error(`ffmpeg não gravou ${outPath}`);
}

/**
 * Descobre e baixa as telas dos times de um vídeo.
 *
 * Devolve um grupo por trecho que mostrou a tela (Moves & More e/ou Stats),
 * na ordem do vídeo. Vídeo normal → 1 grupo; compilação com capítulos por
 * time → 1 grupo por capítulo (para casar com o código de réplica de cada
 * time). Array vazio → nenhuma tela apareceu.
 *
 * Lança erro quando o vídeo não pôde ser baixado/varrido (o chamador
 * decide se registra como falha).
 */
export async function extractTeamFrameGroups(
  videoId: string,
  description: string
): Promise<TeamFramePair[]> {
  if (!ffmpegPath) throw new Error('ffmpeg-static não encontrado.');

  const windows = buildTeamWindows(description);
  const multi = windows.length > 1;
  const tabs: TeamTab[] = ['moves', 'stats'];
  const fileName = (index: number, tab: TeamTab) =>
    multi ? `${videoId}-${index + 1}-${tab}.jpg` : `${videoId}-${tab}.jpg`;

  // Tudo já extraído num sync anterior → devolve do cache
  const cached = windows.map((_, i) => ({
    images: tabs
      .filter(tab => existsSync(resolve(FRAMES_DIR, fileName(i, tab))))
      .map(tab => `/frames/${fileName(i, tab)}`),
  }));
  if (cached.every(group => group.images.length === tabs.length)) {
    return cached.map((group, i) => ({ images: group.images, ...(windows[i].label ? { label: windows[i].label } : {}) }));
  }

  // As duas URLs vêm em paralelo (yt-dlp ~15s cada, executados juntos)
  const [scanSettled, extractSettled] = await Promise.allSettled([
    getStreamUrl(videoId, 'scan'),
    getStreamUrl(videoId, 'extract'),
  ]);
  const extractUrl =
    extractSettled.status === 'fulfilled'
      ? extractSettled.value
      : scanSettled.status === 'fulfilled'
        ? scanSettled.value
        : null;
  if (!extractUrl) {
    const reason = extractSettled.status === 'rejected' ? extractSettled.reason : null;
    throw reason instanceof Error ? reason : new Error('yt-dlp falhou para o vídeo.');
  }
  const scanUrl = scanSettled.status === 'fulfilled' ? scanSettled.value : extractUrl;

  const scan = async (window: TeamWindow): Promise<ScanHit[]> => {
    try {
      return multi ? await probeWindow(scanUrl, window) : await scanWindow(scanUrl, window);
    } catch (error) {
      if (scanUrl === extractUrl) throw error;
      // Stream de varredura falhou → tenta a de extração (mais pesada)
      return multi ? await probeWindow(extractUrl, window) : await scanWindow(extractUrl, window);
    }
  };

  mkdirSync(FRAMES_DIR, { recursive: true });
  const groups: TeamFramePair[] = [];

  for (let i = 0; i < windows.length; i++) {
    const window = windows[i];
    const images = cached[i].images;

    // Trecho já extraído (ex.: sync repetido) → não varre de novo
    if (images.length === tabs.length) {
      groups.push({ images, ...(window.label ? { label: window.label } : {}) });
      continue;
    }

    let hits: ScanHit[] = [];
    const missing = tabs.filter(tab => !existsSync(resolve(FRAMES_DIR, fileName(i, tab))));
    if (missing.length > 0) {
      try {
        hits = await scan(window);
      } catch {
        hits = []; // um trecho com problema não derruba o vídeo inteiro
      }
    }

    for (const tab of tabs) {
      if (existsSync(resolve(FRAMES_DIR, fileName(i, tab)))) continue;
      const hit = hits.find(item => item.tab === tab);
      if (!hit) continue;
      const outPath = resolve(FRAMES_DIR, fileName(i, tab));
      // Tenta instantes vizinhos caso a extração em um deles falhe
      for (let attempt = 0; attempt < MAX_TRIES_PER_TAB; attempt++) {
        const at = hit.t + attempt * SCAN_STEP_S;
        try {
          await extractFrame(extractUrl, at, outPath);
          break;
        } catch {
          if (scanUrl === extractUrl) continue;
          try {
            await extractFrame(scanUrl, at, outPath);
            break;
          } catch {
            // tenta o próximo instante
          }
        }
      }
    }

    const found = tabs
      .filter(tab => existsSync(resolve(FRAMES_DIR, fileName(i, tab))))
      .map(tab => `/frames/${fileName(i, tab)}`);
    if (found.length > 0) {
      groups.push({ images: found, ...(window.label ? { label: window.label } : {}) });
    }
  }

  return groups;
}

/** Compatibilidade: um único par (vídeo com um time só). */
export async function extractTeamFrames(
  videoId: string,
  description: string
): Promise<string[]> {
  const groups = await extractTeamFrameGroups(videoId, description);
  return groups.length === 1 ? groups[0].images : groups.flatMap(group => group.images);
}
