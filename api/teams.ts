import type { ApiRequest, ApiResponse } from '../lib/http';
import { loadTeams } from '../lib/redis';

/** GET → lista de times recebidos dos canais (mais recentes primeiro). */
export default async function handler(_req: ApiRequest, res: ApiResponse) {
  try {
    const teams = await loadTeams();
    return res.status(200).json({ teams });
  } catch (error) {
    console.error('Erro em /api/teams:', error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Erro interno ao carregar os times.',
    });
  }
}
