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
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import ffmpegPath from 'ffmpeg-static';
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

const execFileAsync = promisify(execFile);

/** URL oficial do binário Linux do yt-dlp (baixado sob demanda para `/tmp`). */
const YT_DLP_LINUX_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';
/** Tamanho mínimo plausível do binário (protege contra download truncado/HTML). */
const YT_DLP_MIN_BYTES = 5_000_000;
const STREAM_TTL_MS = 30 * 60_000;

/** Passagem densa: 1 frame a cada 2s, reduzido a 320x180. */
const SCAN_STEP_S = 2;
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

const TABS: TeamTab[] = ['moves', 'stats'];

/** Nome do arquivo de print de uma aba (compilação leva o número do time). */
function frameFileName(videoId: string, index: number, tab: TeamTab, multi: boolean): string {
  return multi ? `${videoId}-${index + 1}-${tab}.jpg` : `${videoId}-${tab}.jpg`;
}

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
  /** Código pareado com PokéPaste — mantém o índice, mas não varre. */
  skip?: boolean;
}

const RE_INTRO_CHAPTER = /^(intro|introduction|overview|in[íi]cio|welcome|come[çc]o)\b/i;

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
  if (/\b(sample|team|teams|rental|rentals|replica|r[eé]plica|code|codes|breakdown|build)\b/i.test(chapterTitle)) {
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
export function classifyFrame(frame: Buffer, offset: number): TeamTab | null {
  const y0 = Math.round(BAND_Y0 * SCAN_H);
  const y1 = Math.round(BAND_Y1 * SCAN_H);

  // Conta pixels verdes por coluna (a aba ativa é uma barra horizontal)
  const colCount = new Uint16Array(SCAN_W);
  const colMinY = new Int16Array(SCAN_W).fill(-1);
  const colMaxY = new Int16Array(SCAN_W).fill(-1);
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < SCAN_W; x++) {
      const o = offset + (y * SCAN_W + x) * 3;
      // Verde da ABA: azul baixo é o sinal mais estável (pílula verde tem
      // B≈30–70; fundo lime claro tem B≈150+; aba inativa/bege, B≈180+).
      // Assim funciona também em vídeos com cor "lavada" (ex.: R≈G, o que
      // derrubava o antigo teste G−R>20) sem pegar o fundo lime.
      const r = frame[o];
      const g = frame[o + 1];
      const b = frame[o + 2];
      if (b < 125 && g > 150 && g - b > 55 && g > r - 15) {
        colCount[x]++;
        if (colMinY[x] < 0) colMinY[x] = y;
        colMaxY[x] = y;
      }
    }
  }

  // Runs horizontais: escolhe o que tem cara de aba (largura/altura/densidade).
  // Isso separa a pílula de outros verdes na faixa (setas, decoração…).
  // Colunas com 1 pixel já contam: em vídeos comprimidos a pílula é fina e o
  // texto escuro por cima zera/diminui o verde em várias colunas.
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
    const on = x < SCAN_W && colCount[x] >= 1;
    if (on && runStart < 0) runStart = x;
    if (!on && runStart >= 0) {
      const x0 = runStart;
      const x1 = x - 1;
      runStart = -1;
      let px = 0;
      const mins: number[] = [];
      const maxs: number[] = [];
      for (let xx = x0; xx <= x1; xx++) {
        px += colCount[xx];
        if (colMinY[xx] >= 0) {
          mins.push(colMinY[xx]);
          maxs.push(colMaxY[xx]);
        }
      }
      // Medianas em vez de mínimo/máximo: 1 pixel verde solto na coluna (sprite,
      // decoração) não infla a altura da pílula e a faz ser descartada.
      mins.sort((a, b) => a - b);
      maxs.sort((a, b) => a - b);
      const mid = Math.floor(mins.length / 2);
      const minY = mins[mid] ?? SCAN_H;
      const maxY = maxs[mid] ?? -1;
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

const SESSION_GAP_S = 15;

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

/** Até onde procurar a tela do time quando a descrição não tem refs. */
const ORPHAN_PROBE_END_S = 10 * 60;
/** Intervalo da amostragem inicial (a tela do time fica minutos no ar). */
const ORPHAN_PROBE_STEP_S = 20;
/** Teto de tempo da sonda (protege de streams ao vivo/seek lento). */
const ORPHAN_PROBE_MAX_MS = 150_000;
/**
 * A tela "Replicate This Battle Team?" tem fundo bege/lavanda dominante
 * (~30–45% dos pixels) e os cards roxos dos times ocupam outros ~42%.
 * Menus, listas de times, batalhas e efeitos (explosões amarelas, barras de
 * HP verdes) podem enganar a pílula verde ou a fração bege isoladamente
 * (bege ~0.28 com roxo ~0.003). Exigir as duas frações evita transformar
 * qualquer cena em print de time.
 */
const TEAM_SCREEN_BEIGE_MIN = 0.2;
const TEAM_SCREEN_PURPLE_MIN = 0.1;

const isTeamScreenPixel = (r: number, g: number, b: number): boolean =>
  r >= 175 && g >= 165 && b >= 135 && r - b >= 12 && Math.abs(r - g) < 45;

const isTeamCardPixel = (r: number, g: number, b: number): boolean =>
  b > r + 25 && b > g + 20 && b >= 150;

function isTeamScreenFrame(frame: Buffer): boolean {
  let beige = 0;
  let purple = 0;
  for (let i = 0; i < SCAN_W * SCAN_H; i++) {
    const o = i * 3;
    const r = frame[o];
    const g = frame[o + 1];
    const b = frame[o + 2];
    if (isTeamScreenPixel(r, g, b)) beige++;
    if (isTeamCardPixel(r, g, b)) purple++;
  }
  const total = SCAN_W * SCAN_H;
  return beige / total >= TEAM_SCREEN_BEIGE_MIN && purple / total >= TEAM_SCREEN_PURPLE_MIN;
}

/** Decodifica um print já salvo em 320x180 para revalidar antes de aceitar. */
async function readFrameForCheck(path: string): Promise<Buffer | null> {
  try {
    const { stdout } = await execFileAsync(
      ffmpegPath as string,
      ['-i', path, '-frames:v', '1', '-vf', `scale=${SCAN_W}:${SCAN_H}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
      { timeout: 30_000, maxBuffer: 4 * 1024 * 1024, encoding: 'buffer' }
    );
    const frame = stdout as unknown as Buffer;
    return frame.length >= SCAN_W * SCAN_H * 3 ? frame : null;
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
