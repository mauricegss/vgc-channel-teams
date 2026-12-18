import type { ApiRequest, ApiResponse } from '../lib/http';
import { requireUser } from './_auth';
import { activeFrameMisses, pendingFrameJobs } from '../lib/framejobs';
import { refreshFrameIndex } from '../lib/framestore';
import {
  loadFrameMisses,
  loadFrameProgress,
  loadMeta,
  saveFrameMisses,
  saveFrameProgress,
} from '../lib/redis';

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const MAX_SCAN_TIME_S = 24 * 60 * 60;

/**
 * Fila de captura de prints assistida pelo navegador.
 *
 * GET  — devolve os vídeos pendentes (fila + sondas) com os trechos onde a
 *        tela do time pode aparecer. O navegador do usuário (IP residencial)
 *        baixa o vídeo pelo relay e envia os JPEGs validados.
 * POST — o navegador relata que não achou a tela do time num vídeo; fica como
 *        "miss" por 7 dias (mesma janela da extração antiga no servidor).
 */
export default async function handler(req: ApiRequest, res: ApiResponse) {
  const method = req.method ?? 'GET';
  if (method !== 'GET' && method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido.' });
  }

  const user = await requireUser(req, res);
  if (!user) return;
  const username = user.username;

  try {
    if (method === 'GET') {
      await refreshFrameIndex();
      const [meta, storedMisses, progress] = await Promise.all([
        loadMeta(username),
        loadFrameMisses(username),
        loadFrameProgress(username),
      ]);
      const misses = activeFrameMisses(storedMisses);
      const jobs = pendingFrameJobs(meta, misses, progress).filter(
        job => !misses[job.videoId]
      );
      return res.status(200).json({ jobs });
    }

    const body = (req.body ?? {}) as {
      videoId?: unknown;
      miss?: unknown;
      progress?: unknown;
      clearProgress?: unknown;
    };
    const videoId = typeof body.videoId === 'string' ? body.videoId : '';
    if (!VIDEO_ID_RE.test(videoId)) {
      return res.status(400).json({ error: 'videoId inválido.' });
    }
    const meta = await loadMeta(username);
    const backlog = meta.frameBacklog?.[videoId];
    const probe = meta.frameProbes?.[videoId];
    if (!backlog && !probe) {
      return res.status(200).json({ ok: true, ignored: true });
    }

    // Progresso parcial da varredura (o navegador retoma daqui na próxima
    // rodada em vez de recomeçar o vídeo do zero).
    if (body.progress && typeof body.progress === 'object') {
      const progress = body.progress as { index?: unknown; nextTime?: unknown };
      const index = typeof progress.index === 'number' ? progress.index : -1;
      const validIndex =
        Number.isInteger(index) &&
        (probe
          ? index === 0
          : Boolean(backlog?.windows[index] && !backlog.windows[index].skip));
      const nextTime = progress.nextTime;
      const validTime =
        nextTime === null ||
        (typeof nextTime === 'number' &&
          Number.isFinite(nextTime) &&
          nextTime >= 0 &&
          nextTime <= MAX_SCAN_TIME_S);
      if (!validIndex || !validTime) {
        return res.status(400).json({ error: 'Progresso de varredura inválido.' });
      }
      const stored = await loadFrameProgress(username);
      const entry = { ...(stored[videoId] ?? {}) };
      if (nextTime === null) delete entry[String(index)];
      else entry[String(index)] = nextTime;
      const next = { ...stored };
      if (Object.keys(entry).length === 0) delete next[videoId];
      else next[videoId] = entry;
      await saveFrameProgress(username, next);
      return res.status(200).json({ ok: true });
    }

    if (body.clearProgress) {
      const stored = await loadFrameProgress(username);
      if (stored[videoId]) {
        const next = { ...stored };
        delete next[videoId];
        await saveFrameProgress(username, next);
      }
      return res.status(200).json({ ok: true });
    }

    // Relato de "miss": não achou a tela do time nesta tentativa.
    const misses = await loadFrameMisses(username);
    misses[videoId] = new Date().toISOString();
    const storedProgress = await loadFrameProgress(username);
    if (storedProgress[videoId]) {
      const next = { ...storedProgress };
      delete next[videoId];
      await saveFrameProgress(username, next);
    }
    await saveFrameMisses(username, misses);
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Erro em /api/frame-jobs:', error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Erro ao processar a fila de prints.',
    });
  }
}
