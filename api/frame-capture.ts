import type { ApiRequest, ApiResponse } from '../lib/http';
import { requireUser } from './_auth';
import { resolveCaptureTarget } from '../lib/framejobs';
import { TABS, frameFileName } from '../lib/framepixels';
import type { TeamTab } from '../lib/framepixels';
import {
  frameExists,
  frameImageUrl,
  refreshFrameIndex,
  writeFrame,
} from '../lib/framestore';
import {
  loadFrameMisses,
  loadMeta,
  loadTeams,
  saveFrameMisses,
} from '../lib/redis';
import { validateCapturedFrame } from '../lib/videoframes';

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const MAX_BASE64_CHARS = 1_400_000;
const MAX_JPEG_BYTES = 700_000;
const BASE64_RE = /^[A-Za-z0-9+/=\r\n]+$/;

function decodeJpeg(input: unknown): Buffer | null {
  let raw = typeof input === 'string' ? input : '';
  if (raw.startsWith('data:')) {
    const comma = raw.indexOf(',');
    if (comma < 0) return null;
    raw = raw.slice(comma + 1);
  }
  if (raw.length === 0 || raw.length > MAX_BASE64_CHARS) return null;
  if (!BASE64_RE.test(raw)) return null;
  const buffer = Buffer.from(raw, 'base64');
  if (buffer.length < 200 || buffer.length > MAX_JPEG_BYTES) return null;
  if (!(buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)) return null;
  return buffer;
}

/**
 * Recebe um print (JPEG em base64) capturado pelo navegador do usuário.
 *
 * POST /api/frame-capture
 * body: { videoId, index, tab, multi, imageBase64 }
 *
 * O servidor confere se o alvo está mesmo na fila/sonda do usuário, valida
 * que o JPEG mostra a tela do time com a aba certa (ffmpeg + mesmo
 * classificador do pipeline antigo) e grava no armazenamento persistente.
 */
export default async function handler(req: ApiRequest, res: ApiResponse) {
  if ((req.method ?? 'GET') !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido.' });
  }

  const user = await requireUser(req, res);
  if (!user) return;
  const username = user.username;

  try {
    const body = (req.body ?? {}) as {
      videoId?: unknown;
      index?: unknown;
      tab?: unknown;
      multi?: unknown;
      imageBase64?: unknown;
    };
    const videoId = typeof body.videoId === 'string' ? body.videoId : '';
    const index = typeof body.index === 'number' ? body.index : -1;
    const tab = typeof body.tab === 'string' ? body.tab : '';
    const multi = typeof body.multi === 'boolean' ? body.multi : null;
    if (
      !VIDEO_ID_RE.test(videoId) ||
      !Number.isInteger(index) ||
      index < 0 ||
      index > 49 ||
      !TABS.includes(tab as TeamTab) ||
      multi === null
    ) {
      return res.status(400).json({ error: 'Pedido de captura inválido.' });
    }

    const buffer = decodeJpeg(body.imageBase64);
    if (!buffer) {
      return res.status(400).json({ error: 'Imagem inválida (esperado JPEG em base64).' });
    }

    await refreshFrameIndex();
    const meta = await loadMeta(username);
    let target = resolveCaptureTarget(meta, {
      videoId,
      index,
      tab: tab as TeamTab,
      multi,
    });
    if (!target && index === 0 && !multi) {
      // O sync pode ter resolvido a sonda entre o POST de uma aba e o da outra:
      // aceita completar o print que falta de um card do vídeo já existente.
      const name = frameFileName(videoId, 0, tab as TeamTab, false);
      const teams = await loadTeams(username);
      if (teams.some(team => team.videoId === videoId) && !frameExists(name)) {
        target = { name, multi: false };
      }
    }
    if (!target) {
      return res.status(409).json({ error: 'Captura não corresponde a nenhum vídeo pendente.' });
    }

    const valid = await validateCapturedFrame(buffer, tab as TeamTab);
    if (!valid) {
      return res
        .status(422)
        .json({ error: 'O print não corresponde à tela do time/aba informada.' });
    }

    const misses = await loadFrameMisses(username);
    if (misses[videoId]) {
      delete misses[videoId];
      await saveFrameMisses(username, misses);
    }
    await writeFrame(target.name, buffer);
    return res.status(200).json({
      ok: true,
      name: target.name,
      url: frameImageUrl(target.name),
    });
  } catch (error) {
    console.error('Erro em /api/frame-capture:', error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Erro ao salvar o print.',
    });
  }
}
