import type { ApiRequest, ApiResponse } from '../lib/http';
import { loadFavorites, saveFavorites } from '../lib/redis';
import type { ReceivedTeam } from '../lib/types';

/**
 * GET    → lista de times favoritados
 * POST   → favorita um time (envia o objeto ReceivedTeam completo — cópia
 *          independente do feed, nunca é afetada por limpeza do feed)
 * DELETE → remove dos favoritos (?id=)
 */
export default async function handler(req: ApiRequest, res: ApiResponse) {
  try {
    if (req.method === 'GET') {
      const favorites = await loadFavorites();
      return res.status(200).json({ favorites });
    }

    if (req.method === 'POST') {
      const body = (req.body ?? {}) as { team?: ReceivedTeam };
      const team = body.team;
      if (!team || typeof team.id !== 'string' || !Array.isArray(team.team)) {
        return res.status(400).json({ error: 'Payload inválido: informe um time válido.' });
      }

      const favorites = await loadFavorites();
      if (!favorites.some(fav => fav.id === team.id)) {
        favorites.push(team);
        favorites.sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''));
        await saveFavorites(favorites);
      }
      return res.status(200).json({ favorites });
    }

    if (req.method === 'DELETE') {
      const rawId = req.query?.id;
      const id = typeof rawId === 'string' ? rawId : '';
      if (!id) {
        return res.status(400).json({ error: 'Informe o id do time.' });
      }
      const favorites = (await loadFavorites()).filter(fav => fav.id !== id);
      await saveFavorites(favorites);
      return res.status(200).json({ favorites });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    console.error('Erro em /api/favorites:', error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Erro interno nos favoritos.',
    });
  }
}
