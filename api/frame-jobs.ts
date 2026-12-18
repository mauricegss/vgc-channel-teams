import type { ApiRequest, ApiResponse } from '../lib/http';
import { requireUser } from './_auth';
import { activeFrameMisses, pendingFrameJobs } from '../lib/framejobs';
import { refreshFrameIndex } from '../lib/framestore';
import { loadFrameMisses, loadMeta, saveFrameMisses } from '../lib/redis';

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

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
      const [meta, storedMisses] = await Promise.all([
        loadMeta(username),
        loadFrameMisses(username),
      ]);
      const misses = activeFrameMisses(storedMisses);
      const jobs = pendingFrameJobs(meta, misses).filter(job => !misses[job.videoId]);
      return res.status(200).json({ jobs });
    }

    const body = (req.body ?? {}) as { videoId?: unknown };
    const videoId = typeof body.videoId === 'string' ? body.videoId : '';
    if (!VIDEO_ID_RE.test(videoId)) {
      return res.status(400).json({ error: 'videoId inválido.' });
    }
    const meta = await loadMeta(username);
    if (!meta.frameBacklog?.[videoId] && !meta.frameProbes?.[videoId]) {
      return res.status(200).json({ ok: true, ignored: true });
    }
    const misses = await loadFrameMisses(username);
    misses[videoId] = new Date().toISOString();
    await saveFrameMisses(username, misses);
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Erro em /api/frame-jobs:', error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Erro ao processar a fila de prints.',
    });
  }
}
