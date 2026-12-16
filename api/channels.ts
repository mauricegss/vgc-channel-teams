import type { ApiRequest, ApiResponse } from '../lib/http';
import { requireUser } from './_auth';
import {
  loadChannels,
  loadMeta,
  loadSeenVideos,
  loadTeams,
  saveChannels,
  saveSeenVideos,
  saveTeams,
} from '../lib/redis';
import { resolveChannel } from '../lib/youtube';
import type { Channel } from '../lib/types';

/**
 * GET    — lista canais + metadados da última sincronização do usuário logado
 * POST   — adiciona um canal (aceita URL completa, /channel/UC... ou @handle)
 * DELETE — remove um canal (?id=UC...) e os vídeos/times vindos dele
 *          (os favoritos do usuário são mantidos)
 */
export default async function handler(req: ApiRequest, res: ApiResponse) {
  try {
    if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'DELETE') {
      return res.status(405).json({ error: 'Method not allowed' });
    }

    const user = await requireUser(req, res);
    if (!user) return;
    const username = user.username;

    if (req.method === 'GET') {
      const [channels, meta] = await Promise.all([loadChannels(username), loadMeta(username)]);
      return res.status(200).json({ channels, meta });
    }

    if (req.method === 'POST') {
      const body = (req.body ?? {}) as { input?: unknown };
      const input = typeof body.input === 'string' ? body.input.trim() : '';
      if (!input) {
        return res.status(400).json({ error: 'Informe a URL ou @handle do canal.' });
      }

      const resolved = await resolveChannel(input);
      const channels = await loadChannels(username);

      if (channels.some(channel => channel.id === resolved.id)) {
        return res.status(200).json({ channels, alreadyExists: true });
      }

      const channel: Channel = {
        id: resolved.id,
        name: resolved.name,
        ...(resolved.handle ? { handle: resolved.handle } : {}),
        url: resolved.handle
          ? `https://www.youtube.com/${resolved.handle}`
          : `https://www.youtube.com/channel/${resolved.id}`,
        addedAt: new Date().toISOString(),
      };
      channels.push(channel);
      await saveChannels(username, channels);

      return res.status(200).json({ channels });
    }

    const rawId = req.query?.id;
    const id = typeof rawId === 'string' ? rawId : '';
    if (!id) {
      return res.status(400).json({ error: 'Informe o id do canal.' });
    }
    const channels = (await loadChannels(username)).filter(channel => channel.id !== id);
    await saveChannels(username, channels);

    // Apaga também os vídeos/times extraídos deste canal
    const teams = await loadTeams(username);
    const removed = teams.filter(team => team.channelId === id);
    if (removed.length > 0) {
      await saveTeams(
        username,
        teams.filter(team => team.channelId !== id)
      );

      // Libera os ids desses vídeos para que, se o canal voltar,
      // as descrições sejam processadas de novo do zero
      const removedVideoIds = new Set(removed.map(team => team.videoId));
      const seen = await loadSeenVideos(username);
      const keptSeen = seen.filter(videoId => !removedVideoIds.has(videoId));
      if (keptSeen.length !== seen.length) await saveSeenVideos(username, keptSeen);
    }

    return res.status(200).json({ channels, removedTeams: removed.length });
  } catch (error) {
    console.error('Erro em /api/channels:', error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Erro interno ao processar o canal.',
    });
  }
}
