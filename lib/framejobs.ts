/**
 * Fila de captura de prints assistida pelo navegador.
 *
 * O YouTube bloqueia o runtime da Vercel (IP de datacenter) para baixar o
 * stream dos vídeos. O navegador do usuário (IP residencial) consegue:
 *  1. pegar as URLs assinadas dos formatos numa instância pública Invidious;
 *  2. carregar o vídeo pelo relay same-origin (`/api/gvrelay/...`);
 *  3. procurar a tela do time e enviar os JPEGs capturados.
 *
 * Este módulo é o lado servidor: monta os jobs pendentes a partir do meta e
 * valida para qual arquivo um frame capturado pode ser gravado.
 */
import { frameExists, frameImageUrl } from './framestore';
import { ORPHAN_PROBE_END_S, TABS, frameFileName } from './framepixels';
import type { TeamTab } from './framepixels';
import type { FrameProbeItem, FrameWindow, SyncMeta } from './types';

/** Quanto tempo esperar antes de re-varrer um vídeo que não tinha as telas. */
export const FRAME_MISS_RETRY_MS = 7 * 24 * 60 * 60_000;

export interface FrameJob {
  videoId: string;
  title: string;
  publishedAt: string;
  /** Trechos (capítulos) onde a tela do time pode aparecer. Vazio na sonda. */
  windows: FrameWindow[];
  /** Vídeo sem refs: procurar a tela do time nos primeiros minutos. */
  probe?: boolean;
  probeEndSeconds?: number;
  /** Arquivos já capturados (o navegador não precisa refazer). */
  existing: string[];
  /** Progresso parcial da varredura: índice do trecho → próximo instante (s). */
  progress?: Record<string, number>;
}

/** Misses ainda válidos (dentro da janela de 7 dias). */
export function activeFrameMisses(
  misses: Record<string, string> | undefined,
  now = Date.now()
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(misses ?? {}).filter(
      ([, at]) => now - Date.parse(at) < FRAME_MISS_RETRY_MS
    )
  );
}

/** Imagens já persistidas para cada trecho (na ordem dos trechos). */
export function storedImagesForWindows(
  videoId: string,
  windows: Pick<FrameWindow, 'start' | 'end' | 'label' | 'skip'>[]
): string[][] {
  const multi = windows.length > 1;
  return windows.map((window, i) =>
    window.skip
      ? []
      : TABS.filter(tab => frameExists(frameFileName(videoId, i, tab, multi))).map(tab =>
          frameImageUrl(frameFileName(videoId, i, tab, multi))
        )
  );
}

function existingNames(videoId: string, windows: FrameWindow[]): string[] {
  const multi = windows.length > 1;
  const names: string[] = [];
  windows.forEach((window, i) => {
    if (window.skip) return;
    for (const tab of TABS) {
      const name = frameFileName(videoId, i, tab, multi);
      if (frameExists(name)) names.push(name);
    }
  });
  return names;
}

/** Todos os vídeos que ainda precisam de captura no navegador. */
export function pendingFrameJobs(
  meta: SyncMeta,
  misses: Record<string, string> = {},
  progress: Record<string, Record<string, number>> = {}
): FrameJob[] {
  const jobs: FrameJob[] = [];
  const jobProgress = (videoId: string): Record<string, number> | undefined => {
    const entry = progress[videoId];
    return entry && Object.keys(entry).length > 0 ? entry : undefined;
  };

  for (const [videoId, item] of Object.entries(meta.frameBacklog ?? {})) {
    if (misses[videoId]) continue;
    const multi = item.windows.length > 1;
    const missing = item.windows.some(
      (window, i) =>
        !window.skip &&
        TABS.some(tab => !frameExists(frameFileName(videoId, i, tab, multi)))
    );
    // Tudo capturado: só falta o próximo sync montar o card — não é job.
    if (!missing) continue;
    const saved = jobProgress(videoId);
    jobs.push({
      videoId,
      title: item.videoTitle,
      publishedAt: item.publishedAt,
      windows: item.windows,
      existing: existingNames(videoId, item.windows),
      ...(saved ? { progress: saved } : {}),
    });
  }

  for (const [videoId, probe] of Object.entries(meta.frameProbes ?? {})) {
    if (misses[videoId]) continue;
    const existing = existingNames(videoId, [{ start: 0, end: ORPHAN_PROBE_END_S }]);
    // A sonda só termina com as duas abas (Moves & More + Stats). Um print
    // isolado pode ser resultado de uma rodada interrompida no meio da varredura.
    const complete = TABS.every(tab =>
      existing.includes(frameFileName(videoId, 0, tab, false))
    );
    if (complete) continue;
    const saved = jobProgress(videoId);
    jobs.push({
      videoId,
      title: probe.videoTitle,
      publishedAt: probe.publishedAt,
      windows: [],
      probe: true,
      probeEndSeconds: ORPHAN_PROBE_END_S,
      existing,
      ...(saved ? { progress: saved } : {}),
    });
  }

  // Primeiro os trechos conhecidos (cards que já estão no feed sem prints),
  // depois as sondas especulativas; dentro de cada grupo, mais recentes antes.
  return jobs.sort((a, b) => {
    const group = Number(Boolean(a.probe)) - Number(Boolean(b.probe));
    if (group !== 0) return group;
    return (b.publishedAt || '').localeCompare(a.publishedAt || '');
  });
}

export interface CaptureTarget {
  name: string;
  multi: boolean;
}

/**
 * Valida um pedido de gravação vindo do navegador contra a fila real:
 * só aceita arquivos de vídeos que estão na fila/sonda e no trecho/aba
 * permitidos. Devolve null quando o alvo não é válido.
 */
export function resolveCaptureTarget(
  meta: SyncMeta,
  input: { videoId: string; index: number; tab: TeamTab; multi: boolean }
): CaptureTarget | null {
  const { videoId, index, tab, multi } = input;
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;
  if (!TABS.includes(tab)) return null;
  if (!Number.isInteger(index) || index < 0 || index > 49) return null;

  const backlog = meta.frameBacklog?.[videoId];
  if (backlog) {
    const backlogMulti = backlog.windows.length > 1;
    if (backlogMulti !== multi) return null;
    const window = backlog.windows[index];
    if (!window || window.skip) return null;
    return { name: frameFileName(videoId, index, tab, backlogMulti), multi: backlogMulti };
  }

  const probe = meta.frameProbes?.[videoId];
  if (probe) {
    if (index !== 0 || multi) return null;
    return { name: frameFileName(videoId, 0, tab, false), multi: false };
  }
  return null;
}

/** Vídeo da sonda (sem refs) a partir da fila atual. */
export function probeOf(meta: SyncMeta, videoId: string): FrameProbeItem | null {
  return meta.frameProbes?.[videoId] ?? null;
}
