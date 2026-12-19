/**
 * Descoberta automática das telas do time direto do vídeo — 100% grátis,
 * sem API paga e sem limite de cota.
 *
 * Nos vídeos SEM PokéPaste, o criador mostra a tela
 * "Replicate This Battle Team?" ( Champions ) com DUAS abas:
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
 * Se nada for encontrado, o time fica só com o código de réplica (sem print).
 */
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { chmod, writeFile } from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import ffmpegPath from 'ffmpeg-static';
import { decode as decodeJpeg } from 'jpeg-js';
import { extractRefs, normalizeLabel, pairCodesWithPastes } from './extract';
import type { ExtractedRefs } from './extract';
import {
  commitFrameFile,
  deleteFrame,
  ensureFrameIndexLoaded,
  frameExists,
  frameImageUrl,
  framesWorkDir,
  readFrame,
} from './framestore';
import {
  SESSION_GAP_S,
  SCAN_H,
  SCAN_STEP_S,
  SCAN_W,
  TABS,
  ORPHAN_PROBE_STEP_S,
  ORPHAN_PROBE_END_S,
  classifyFrame,
  frameFileName,
  isTeamScreenFrame,
} from './framepixels';
import type { TeamTab } from './framepixels';

export type { TeamTab } from './framepixels';
export { TABS, classifyFrame, isTeamScreenFrame } from './framepixels';

const execFileAsync = promisify(execFile);

/** URL oficial do binário Linux do yt-dlp (baixado sob demanda para `/tmp`). */
const YT_DLP_LINUX_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';
/** Tamanho mínimo plausível do binário (protege contra download truncado/HTML). */
const YT_DLP_MIN_BYTES = 5_000_000;
const STREAM_TTL_MS = 30 * 60_000;

/** Janela padrão quando a descrição não tem capítulos. */
const DEFAULT_WINDOW_S = 240;
/** Teto da janela varrida (protege o sync de vídeos gigantes). */
const MAX_WINDOW_S = 600;
/** Tentativas de frame por aba (caso a extração em um instante falhe). */
const MAX_TRIES_PER_TAB = 3;
/** Teto de capítulos/time varridos num vídeo de compilação ("10 times"). */
const MAX_TEAM_WINDOWS = 12;

/**
 * Verdadeiro quando TODOS os prints do vídeo já estão no armazenamento de
 * prints (mesmo critério do cache de `extractTeamFrameGroups`). O sync usa
 * isso para não gastar a cota de varredura com vídeos que nem vão à rede.
 * O índice de prints precisa estar carregado antes (`refreshFrameIndex`).
 */
export function hasCachedTeamFrames(videoId: string, description: string): boolean {
  return hasCachedTeamFramesForWindows(videoId, buildTeamWindowsForRefs(description));
}

function activeCacheComplete(
  counts: number[],
  activeCount: number
): boolean {
  if (activeCount === 0) return true;
  if (activeCount === 1) return counts[0] === TABS.length;
  return counts.every(count => count > 0) && new Set(counts).size === 1;
}

/** Mesma checagem de cache, mas a partir dos trechos já persistidos na fila. */
export function hasCachedTeamFramesForWindows(
  videoId: string,
  windows: Pick<TeamSegment, 'start' | 'end' | 'label' | 'skip'>[]
): boolean {
  const multi = windows.length > 1;
  const activeCounts = windows
    .map((window, i) => ({ window, i }))
    .filter(({ window }) => !window.skip)
    .map(({ i }) =>
      TABS.filter(tab => frameExists(frameFileName(videoId, i, tab, multi))).length
    );
  return activeCacheComplete(activeCounts, activeCounts.length);
}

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

  const idx = chapters.findIndex(chapter => RE_TEAM_CHAPTER.test(chapter.title));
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
  /** Código pareado com PokéPaste — mantém o índice, mas não varre. */
  skip?: boolean;
}

const RE_INTRO_CHAPTER = /^(intro|introduction|overview|in[íi]cio|welcome|come[çc]o)\b/i;
/** Capítulo que agrupa a exibição das telas dos times (plural incluso). */
const RE_TEAM_CHAPTER =
  /\b(teams?|replicas?|r[eé]plicas?|breakdown|rentals?|codes?|builds?)\b/i;

const MATCH_STOPWORDS = new Set([
  'sample', 'samples', 'plus', 'ft', 'feat', 'featuring', 'breakdown',
  'guide', 'pokemon', 'vgc', 'regulation', 'reg', 'new', 'best', 'full',
  'vs', 'part', 'partes', 'video',
]);

function matchTokens(text: string | undefined): string[] {
  const normalized = normalizeLabel(text);
  if (!normalized) return [];
  return normalized.split(' ').filter(token => token && !MATCH_STOPWORDS.has(token));
}

function chapterSegments(chapters: Chapter[]): TeamSegment[] {
  const segments: TeamSegment[] = [];
  for (let i = 0; i < chapters.length; i++) {
    const { start, title } = chapters[i];
    const next = chapters[i + 1];
    const end = next && next.start > start ? next.start : start + DEFAULT_WINDOW_S;
    if (end - start < 20) continue;
    if (RE_INTRO_CHAPTER.test(title)) continue;
    segments.push({ start, end: Math.min(end, start + MAX_WINDOW_S), label: title });
  }
  return segments;
}

function scoreSegment(entryTokens: string[], chapterTitle: string): number {
  if (entryTokens.length === 0) return 0;
  const titleTokens = new Set(matchTokens(chapterTitle));
  if (titleTokens.size === 0) return 0;
  const hits = entryTokens.filter(token => titleTokens.has(token)).length;
  const coverage = hits / entryTokens.length;
  if (coverage < 0.6) return 0;
  let score = coverage === 1 ? 4 : 2;
  if (titleTokens.size === entryTokens.length) score += 0.5;
  if (RE_TEAM_CHAPTER.test(chapterTitle)) {
    score += 1;
  }
  return score;
}

function bestMatchingSegment(label: string | undefined, segments: TeamSegment[]): TeamSegment | undefined {
  const tokens = matchTokens(label);
  if (tokens.length === 0 || segments.length === 0) return undefined;
  let best: { seg: TeamSegment; score: number } | undefined;
  for (const seg of segments) {
    const score = scoreSegment(tokens, seg.label ?? '');
    if (score <= 0) continue;
    if (!best || score > best.score) best = { seg, score };
  }
  return best?.seg;
}

/**
 * Planeja os trechos de vídeo alinhados aos códigos de réplica da descrição:
 * - Em vídeos mistos/rotulados ("Specs Pult: YV6..."), casa cada código não
 *   pareado com um PokéPaste ao capítulo correspondente pelo nome do time.
 * - Em compilações sem rótulos ("Code: X" + capítulos por time), mantém o
 *   pareamento por ordem dos capítulos.
 * - Em vídeos simples (1 código sem rótulo ou só tweet), usa `buildTeamWindows`.
 */
export function buildTeamWindowsForRefs(
  description: string,
  refs: ExtractedRefs = extractRefs(description)
): TeamSegment[] {
  if (refs.codes.length === 0) return buildTeamWindows(description);

  const paired = pairCodesWithPastes(refs.pastes, refs.codeEntries);
  const pairedSet = new Set(paired.filter((code): code is string => Boolean(code)));
  const unpaired = refs.codeEntries.filter(entry => !pairedSet.has(entry.code));
  if (unpaired.length === 0) return [];

  const hasLabels = unpaired.some(entry => Boolean(entry.label));
  const baseWindows = buildTeamWindows(description);

  // Sem rótulos e 1 código só (ou compilação com mesmo nº de capítulos):
  // preserva exatamente o comportamento clássico.
  if (!hasLabels) {
    if (unpaired.length === 1 && refs.codes.length === 1) return baseWindows;
    if (baseWindows.length >= unpaired.length && refs.codes.length === unpaired.length) {
      return baseWindows.slice(0, unpaired.length);
    }
  }

  const segments = chapterSegments(parseChapters(description));
  const fallback = baseWindows[0] ?? { start: 0, end: DEFAULT_WINDOW_S };
  let unpairedCursor = 0;

  return refs.codeEntries.map(entry => {
    if (pairedSet.has(entry.code)) {
      return { start: 0, end: 0, skip: true };
    }
    const orderIdx = unpairedCursor++;
    const matched = bestMatchingSegment(entry.label, segments);
    if (matched) return matched;
    if (segments.length === unpaired.length && segments[orderIdx]) return segments[orderIdx];
    if (baseWindows.length === unpaired.length && baseWindows[orderIdx]) return baseWindows[orderIdx];
    return fallback;
  });
}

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

  const teamIdx = chapters.findIndex(chapter => RE_TEAM_CHAPTER.test(chapter.title));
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

let ytDlpBinary: Promise<string> | null = null;

/**
 * Resolve o binário do yt-dlp:
 *  - `YT_DLP_BIN` (override explícito), se definido;
 *  - `scripts/bin/yt-dlp.exe` (Windows) ou `scripts/bin/yt-dlp` (local);
 *  - Linux (Vercel): baixa o `yt-dlp_linux` oficial para `/tmp/yt-dlp` uma vez
 *    por instância (o runtime serverless não tem o binário do repositório).
 */
function resolveYtDlp(): Promise<string> {
  if (!ytDlpBinary) {
    ytDlpBinary = (async () => {
      const candidates = [
        process.env.YT_DLP_BIN,
        resolve(process.cwd(), 'scripts/bin/yt-dlp.exe'),
        resolve(process.cwd(), 'scripts/bin/yt-dlp'),
      ].filter((candidate): candidate is string => Boolean(candidate));
      for (const candidate of candidates) {
        if (existsSync(candidate)) return candidate;
      }
      if (process.platform !== 'linux') return 'yt-dlp';

      const dest = resolve(tmpdir(), 'yt-dlp');
      if (!existsSync(dest)) {
        const res = await fetch(YT_DLP_LINUX_URL, { redirect: 'follow' });
        if (!res.ok) throw new Error(`Falha ao baixar yt-dlp (HTTP ${res.status}).`);
        const data = Buffer.from(await res.arrayBuffer());
        if (data.length < YT_DLP_MIN_BYTES) {
          throw new Error('Download do yt-dlp retornou um arquivo inválido.');
        }
        await writeFile(dest, data, { mode: 0o755 });
        await chmod(dest, 0o755).catch(() => {});
      }
      return dest;
    })().catch((error: unknown) => {
      ytDlpBinary = null;
      throw error;
    });
  }
  return ytDlpBinary;
}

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

  const ytDlp = await resolveYtDlp();
  const { stdout } = await execFileAsync(
    ytDlp,
    [
      '--js-runtimes',
      `node:${dirname(process.execPath)}`,
      '-g',
      '-f',
      format,
      `https://www.youtube.com/watch?v=${videoId}`,
    ],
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

interface ScanHit {
  tab: TeamTab;
  t: number;
}


/**
 * Varredura densa da janela: ffmpeg decodifica em sequência amostrando 1
 * frame a cada `SCAN_STEP_S` segundos. Quando `collectAll` é falso, o processo
 * é MORTO assim que as abas pedidas aparecem (pega exibições curtas de 3–4s
 * sem baixar o trecho inteiro). Quando `collectAll` é true, coleta todas as
 * aparições para separar múltiplos times dentro de um mesmo capítulo.
 */
function runWindowScan(
  streamUrl: string,
  window: TeamWindow,
  options: { needed?: TeamTab[]; collectAll?: boolean } = {}
): Promise<ScanHit[]> {
  const needed = options.needed ?? ['moves', 'stats'];
  const collectAll = options.collectAll ?? false;
  const duration = window.end - window.start;
  const frameSize = SCAN_W * SCAN_H * 3;
  return new Promise((resolve, reject) => {
    const proc = spawn(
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
      { stdio: ['ignore', 'pipe', 'ignore'] }
    );

    const hits: ScanHit[] = [];
    let pending: Buffer = Buffer.alloc(0);
    let frameIndex = 0;
    let done = false;
    let timer: NodeJS.Timeout | undefined;

    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      // Erro de rede/processo só derruba se nada foi encontrado
      if (error && hits.length === 0) reject(error);
      else resolve(hits);
    };

    timer = setTimeout(() => {
      proc.kill();
      finish();
    }, 300_000);

    proc.stdout.on('data', (chunk: Buffer) => {
      if (done) return;
      pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
      let offset = 0;
      while (pending.length - offset >= frameSize) {
        const tab = classifyFrame(pending, offset);
        offset += frameSize;
        frameIndex++;
        if (!tab) continue;
        const t = window.start + (frameIndex - 1) * SCAN_STEP_S + 1;
        if (collectAll) {
          hits.push({ tab, t });
        } else {
          if (!hits.some(hit => hit.tab === tab)) hits.push({ tab, t });
          if (needed.every(wanted => hits.some(hit => hit.tab === wanted))) {
            proc.kill();
            finish();
            return;
          }
        }
      }
      pending = offset === 0 ? pending : pending.subarray(offset);
    });
    proc.on('error', error => finish(error as Error));
    proc.on('close', () => {
      if (process.env.DEBUG_FRAMES) {
        console.log(
          `[scan] t=${window.start}-${window.end} frames=${frameIndex} hits=${hits.map(hit => `${hit.tab}@${hit.t}s`).join(',') || '-'}`
        );
      }
      finish();
    });
  });
}

function scanWindow(
  streamUrl: string,
  window: TeamWindow,
  needed: TeamTab[] = ['moves', 'stats']
): Promise<ScanHit[]> {
  return runWindowScan(streamUrl, window, { needed });
}

/** Agrupa aparições contínuas num mesmo capítulo em sessões distintas de time. */
function groupSessions(hits: ScanHit[]): ScanHit[][] {
  const sorted = [...hits].sort((a, b) => a.t - b.t);
  const sessions: { lastT: number; tabs: ScanHit[] }[] = [];
  for (const hit of sorted) {
    const current = sessions[sessions.length - 1];
    if (!current || hit.t - current.lastT > SESSION_GAP_S) {
      sessions.push({ lastT: hit.t, tabs: [hit] });
    } else {
      current.lastT = hit.t;
      if (!current.tabs.some(existing => existing.tab === hit.tab)) {
        current.tabs.push(hit);
      }
    }
  }
  return sessions.map(session => session.tabs);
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

/* ------------------------------------------------------------------ */
/* Vídeos sem nenhuma pista na descrição                               */
/* ------------------------------------------------------------------ */

/** Teto de tempo da sonda (protege de streams ao vivo/seek lento). */
const ORPHAN_PROBE_MAX_MS = 150_000;

/** Decodifica um print já salvo em 320x180 para revalidar antes de aceitar. */
const HAS_FFMPEG = Boolean(ffmpegPath && existsSync(ffmpegPath));

async function readFrameForCheck(path: string): Promise<Buffer | null> {
  if (HAS_FFMPEG) {
    try {
      const { stdout } = await execFileAsync(
        ffmpegPath as string,
        ['-i', path, '-frames:v', '1', '-vf', `scale=${SCAN_W}:${SCAN_H}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
        { timeout: 30_000, maxBuffer: 4 * 1024 * 1024, encoding: 'buffer' }
      );
      const frame = stdout as unknown as Buffer;
      if (frame.length >= SCAN_W * SCAN_H * 3) return frame;
    } catch {
      // binário ausente/incompatível (ex.: build Windows rodando na Vercel):
      // cai no decodificador JS abaixo.
    }
  }
  try {
    return decodeJpegToScan(readFileSync(path));
  } catch {
    return null;
  }
}

/**
 * O ffmpeg-static é empacotado no build local; no Linux da Vercel o binário
 * `.exe` do Windows não executa. Para não recusar prints válidos por causa
 * disso, decodificamos o JPEG em JS puro e reduzimos para 320x180 (média de
 * área, equivalente ao `scale` do ffmpeg) antes de rodar o mesmo classificador.
 */
function decodeJpegToScan(buffer: Buffer): Buffer | null {
  try {
    const decoded = decodeJpeg(buffer, {
      useTArray: true,
      formatAsRGBA: true,
      tolerantDecoding: true,
      maxMemoryUsageInMB: 256,
    });
    const { width, height, data } = decoded;
    if (!(width > 0 && height > 0) || data.length < width * height * 4) return null;
    const out = Buffer.allocUnsafe(SCAN_W * SCAN_H * 3);
    const xRatio = width / SCAN_W;
    const yRatio = height / SCAN_H;
    for (let y = 0; y < SCAN_H; y++) {
      const sy0 = Math.floor(y * yRatio);
      const sy1 = Math.max(sy0 + 1, Math.min(height, Math.floor((y + 1) * yRatio)));
      for (let x = 0; x < SCAN_W; x++) {
        const sx0 = Math.floor(x * xRatio);
        const sx1 = Math.max(sx0 + 1, Math.min(width, Math.floor((x + 1) * xRatio)));
        let r = 0;
        let g = 0;
        let b = 0;
        let n = 0;
        for (let sy = sy0; sy < sy1; sy++) {
          let o = (sy * width + sx0) * 4;
          for (let sx = sx0; sx < sx1; sx++) {
            r += data[o];
            g += data[o + 1];
            b += data[o + 2];
            o += 4;
            n++;
          }
        }
        const o = (y * SCAN_W + x) * 3;
        out[o] = Math.round(r / n);
        out[o + 1] = Math.round(g / n);
        out[o + 2] = Math.round(b / n);
      }
    }
    return out;
  } catch {
    return null;
  }
}

/** Valida um JPEG em memória (vindo do Upstash) usando um arquivo temporário. */
async function isTeamScreenBuffer(buffer: Buffer): Promise<boolean> {
  const workDir = framesWorkDir();
  mkdirSync(workDir, { recursive: true });
  const tmp = resolve(
    workDir,
    `.check-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`
  );
  writeFileSync(tmp, buffer);
  try {
    const frame = await readFrameForCheck(tmp);
    return Boolean(frame && isTeamScreenFrame(frame));
  } finally {
    rmSync(tmp, { force: true });
  }
}

/**
 * Valida um JPEG capturado pelo navegador antes de persisti-lo:
 *  - precisa ser a tela do time (fundo bege + cards roxos), e
 *  - a aba classificada (pílula verde) precisa bater com a aba informada.
 *
 * Usa o ffmpeg (já disponível na função) para decodificar o JPEG em memória
 * para 320x180 RGB e roda o mesmo classificador do servidor.
 */
export async function validateCapturedFrame(
  buffer: Buffer,
  expectedTab: TeamTab
): Promise<boolean> {
  const workDir = framesWorkDir();
  mkdirSync(workDir, { recursive: true });
  const tmp = resolve(
    workDir,
    `.capture-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`
  );
  writeFileSync(tmp, buffer);
  try {
    const frame = await readFrameForCheck(tmp);
    if (!frame || !isTeamScreenFrame(frame)) return false;
    return classifyFrame(frame, 0) === expectedTab;
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** Instante em que uma aba da tela do time apareceu. */
export interface TeamScreenHit {
  tab: TeamTab;
  t: number;
}

/**
 * Procura a tela do time nos primeiros minutos do vídeo (vídeos SEM nenhuma
 * referência na descrição, onde o código de réplica só existe no print).
 *
 * A amostragem é barata (1 frame a cada 20s, 360p) e para assim que encontra
 * as duas abas. Devolve vazio quando o vídeo não mostra a tela nesse trecho —
 * o chamador registra o "miss" para não repetir a busca por alguns dias.
 */
export async function findTeamScreenHits(
  videoId: string,
  endSeconds = ORPHAN_PROBE_END_S
): Promise<TeamScreenHit[]> {
  const streamUrl = await getStreamUrl(videoId, 'scan');
  const hits: TeamScreenHit[] = [];
  const deadline = Date.now() + ORPHAN_PROBE_MAX_MS;
  for (let t = ORPHAN_PROBE_STEP_S; t <= endSeconds; t += ORPHAN_PROBE_STEP_S) {
    if (Date.now() >= deadline) break;
    const frame = await grabFrame(streamUrl, t);
    if (!frame) continue;
    if (!isTeamScreenFrame(frame)) continue;
    const tab = classifyFrame(frame, 0);
    if (!tab) continue;
    if (process.env.DEBUG_FRAMES) console.log(`[orphan] ${videoId} t=${t}s → ${tab}`);
    if (!hits.some(hit => hit.tab === tab)) hits.push({ tab, t });
    if (hits.length === TABS.length) break;
  }
  return hits;
}

/**
 * Baixa os prints das abas nos MESMOS instantes em que o probe as encontrou.
 * Sem varredura densa: o alvo já foi validado (aba verde + fundo bege), e um
 * vídeo sem referência tem no máximo um time para exibir.
 */
export async function extractOrphanTeamFrames(
  videoId: string,
  hits: TeamScreenHit[]
): Promise<string[]> {
  if (!ffmpegPath) throw new Error('ffmpeg-static não encontrado.');
  await ensureFrameIndexLoaded();
  const workDir = framesWorkDir();
  mkdirSync(workDir, { recursive: true });

  const nameFor = (tab: TeamTab) => frameFileName(videoId, 0, tab, false);
  // Prints antigos salvos só valem se ainda forem a tela do time.
  for (const hit of hits) {
    const name = nameFor(hit.tab);
    const existing = await readFrame(name);
    if (!existing) continue;
    if (!(await isTeamScreenBuffer(existing))) await deleteFrame(name);
  }
  const missing = hits.filter(hit => !frameExists(nameFor(hit.tab)));
  if (missing.length > 0) {
    const streamUrl = await getStreamUrl(videoId, 'extract');
    for (const hit of missing) {
      const name = nameFor(hit.tab);
      const outPath = resolve(workDir, name);
      for (let attempt = 0; attempt < MAX_TRIES_PER_TAB; attempt++) {
        try {
          await extractFrame(
            streamUrl,
            hit.t + attempt * SCAN_STEP_S,
            outPath
          );
          // O frame extraído do stream de 720p pode cair alguns segundos
          // deslocado em relação ao da sonda: só aceita se ainda for a tela
          // do time (bege + cards roxos).
          const saved = await readFrameForCheck(outPath);
          if (saved && isTeamScreenFrame(saved)) {
            await commitFrameFile(name, outPath);
            break;
          }
          rmSync(outPath, { force: true });
        } catch {
          rmSync(outPath, { force: true });
          // tenta o instante vizinho
        }
      }
    }
  }

  return TABS.filter(
    tab => hits.some(hit => hit.tab === tab) && frameExists(nameFor(tab))
  ).map(tab => frameImageUrl(nameFor(tab)));
}

/**
 * Descobre e baixa as telas dos times de um vídeo.
 *
 * Devolve um grupo por trecho, **na ordem dos trechos**, mesmo quando um
 * trecho não mostrou a tela (`images` vazio). Assim o índice do grupo sempre
 * casa com o índice do código de réplica/trecho — inclusive em compilações em
 * que um capítulo ficou sem print. Array vazio só quando o vídeo não tem
 * nenhum trecho de time.
 *
 * Lança erro quando o vídeo não pôde ser baixado/varrido (o chamador
 * decide se registra como falha).
 */
export async function extractTeamFrameGroups(
  videoId: string,
  description: string
): Promise<TeamFramePair[]> {
  return extractTeamFrameGroupsForWindows(videoId, buildTeamWindowsForRefs(description));
}

/** Mesma extração, mas usando os trechos já persistidos na fila (sem descrição). */
export async function extractTeamFrameGroupsForWindows(
  videoId: string,
  windows: TeamSegment[]
): Promise<TeamFramePair[]> {
  if (!ffmpegPath) throw new Error('ffmpeg-static não encontrado.');
  await ensureFrameIndexLoaded();
  const workDir = framesWorkDir();
  mkdirSync(workDir, { recursive: true });

  const multi = windows.length > 1;
  const tabs = TABS;
  const fileName = (index: number, tab: TeamTab) => frameFileName(videoId, index, tab, multi);
  const existingImages = (index: number): string[] =>
    tabs
      .filter(tab => frameExists(fileName(index, tab)))
      .map(tab => frameImageUrl(fileName(index, tab)));

  // Tudo já extraído num sync anterior → devolve do cache
  const cached = windows.map((window, i) => ({
    images: window.skip ? [] : existingImages(i),
  }));
  const activeCounts = windows
    .map((window, i) => ({ window, i }))
    .filter(({ window }) => !window.skip)
    .map(({ i }) => cached[i].images.length);
  if (activeCacheComplete(activeCounts, activeCounts.length)) {
    return cached.map((group, i) => ({
      images: group.images,
      ...(!windows[i].skip && windows[i].label ? { label: windows[i].label } : {}),
    }));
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

  /** Roda a varredura no stream leve; se falhar, tenta o de extração. */
  const withFallback = async <T>(run: (url: string) => Promise<T>): Promise<T> => {
    try {
      return await run(scanUrl);
    } catch (error) {
      if (scanUrl === extractUrl) throw error;
      return run(extractUrl);
    }
  };

  const mergeHits = (base: ScanHit[], extra: ScanHit[]): ScanHit[] => {
    const out = [...base];
    for (const hit of extra) {
      if (!out.some(item => item.tab === hit.tab)) out.push(hit);
    }
    return out;
  };

  /**
   * Acha os instantes das abas num trecho:
   * 1. amostragem rápida (barata) — cobre a maioria dos vídeos;
   * 2. se faltar alguma aba, varredura densa (1 frame/2s) com parada
   *    antecipada — pega exibições curtas, tipo a aba Stats por 3–4s.
   */
  const scanWindowFor = async (window: TeamWindow, needed: TeamTab[]): Promise<ScanHit[]> => {
    if (!multi) return withFallback(url => scanWindow(url, window, needed));
    let hits: ScanHit[] = [];
    try {
      hits = await withFallback(url => probeWindow(url, window));
    } catch {
      hits = [];
    }
    const stillMissing = needed.filter(tab => !hits.some(hit => hit.tab === tab));
    if (stillMissing.length > 0) {
      try {
        hits = mergeHits(
          hits,
          await withFallback(url => scanWindow(url, window, stillMissing))
        );
      } catch {
        // mantém o que a amostragem já achou
      }
    }
    return hits;
  };

  // Agrupa trechos pendentes que apontam para o mesmo intervalo (ex.: 2 times
  // no mesmo capítulo) para separar sessões em vez de repetir o mesmo print.
  const hitsByIndex = new Map<number, ScanHit[]>();
  const pendingByWindow = new Map<string, number[]>();
  for (let i = 0; i < windows.length; i++) {
    const window = windows[i];
    if (window.skip || cached[i].images.length === tabs.length) continue;
    const key = `${window.start}:${window.end}`;
    const list = pendingByWindow.get(key) ?? [];
    list.push(i);
    pendingByWindow.set(key, list);
  }

  for (const indices of pendingByWindow.values()) {
    const window = windows[indices[0]];
    if (indices.length === 1) {
      const idx = indices[0];
      const missing = tabs.filter(tab => !frameExists(fileName(idx, tab)));
      if (missing.length > 0) {
        try {
          hitsByIndex.set(idx, await scanWindowFor(window, missing));
        } catch {
          hitsByIndex.set(idx, []);
        }
      }
    } else {
      try {
        const allHits = await withFallback(url =>
          runWindowScan(url, window, { collectAll: true })
        );
        const sessions = groupSessions(allHits);
        indices.forEach((idx, pos) => {
          hitsByIndex.set(idx, sessions[pos] ?? []);
        });
      } catch {
        // um trecho com problema não derruba o vídeo inteiro
      }
    }
  }

  const groups: TeamFramePair[] = [];
  for (let i = 0; i < windows.length; i++) {
    const window = windows[i];
    if (window.skip) {
      groups.push({ images: [] });
      continue;
    }

    const hits = hitsByIndex.get(i) ?? [];
    for (const tab of tabs) {
      if (frameExists(fileName(i, tab))) continue;
      const hit = hits.find(item => item.tab === tab);
      if (!hit) continue;
      const name = fileName(i, tab);
      const outPath = resolve(workDir, name);
      // Tenta instantes vizinhos caso a extração em um deles falhe
      let extracted = false;
      for (let attempt = 0; attempt < MAX_TRIES_PER_TAB; attempt++) {
        const at = hit.t + attempt * SCAN_STEP_S;
        try {
          await extractFrame(extractUrl, at, outPath);
          extracted = true;
          break;
        } catch {
          rmSync(outPath, { force: true });
          if (scanUrl === extractUrl) continue;
          try {
            await extractFrame(scanUrl, at, outPath);
            extracted = true;
            break;
          } catch {
            rmSync(outPath, { force: true });
            // tenta o próximo instante
          }
        }
      }
      if (extracted) await commitFrameFile(name, outPath);
    }

    const found = existingImages(i);
    // Sempre devolve a posição do trecho (mesmo sem print) para manter o
    // alinhamento time ↔ grupo em compilações com capítulo sem tela.
    groups.push({ images: found, ...(window.label ? { label: window.label } : {}) });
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
