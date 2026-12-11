import type { ApiRequest, ApiResponse } from '../lib/http';
import { loadChannels, loadMeta, saveChannels } from '../lib/redis';
import { resolveChannel } from '../lib/youtube';
import type { Channel } from '../lib/types';

/**
 * GET    → lista canais + metadados da última sincronização
 * POST   → adiciona um canal (aceita URL completa, /channel/UC... ou @handle)
 * DELETE → remove um canal (?id=UC...)
 */
export default async function handler(req: ApiRequest, res: ApiResponse) {
  try {
    if (req.method === 'GET') {
      const [channels, meta] = await Promise.all([loadChannels(), loadMeta()]);
      return res.status(200).json({ channels, meta });
    }

    if (req.method === 'POST') {
      const body = (req.body ?? {}) as { input?: unknown };
      const input = typeof body.input === 'string' ? body.input.trim() : '';
      if (!input) {
        return res.status(400).json({ error: 'Informe a URL ou @handle do canal.' });
      }

      const resolved = await resolveChannel(input);
      const channels = await loadChannels();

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
      await saveChannels(channels);

      return res.status(200).json({ channels });
    }

    if (req.method === 'DELETE') {
      const rawId = req.query?.id;
      const id = typeof rawId === 'string' ? rawId : '';
      if (!id) {
        return res.status(400).json({ error: 'Informe o id do canal.' });
      }
      const channels = (await loadChannels()).filter(channel => channel.id !== id);
      await saveChannels(channels);
      return res.status(200).json({ channels });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    console.error('Erro em /api/channels:', error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Erro interno ao processar o canal.',
    });
  }
}
