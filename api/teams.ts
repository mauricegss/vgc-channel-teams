import type { ApiRequest, ApiResponse } from '../lib/http';
import { requireUser } from './_auth';
import { loadTeams } from '../lib/redis';

/** GET — lista de times recebidos dos canais do usuário logado (mais recentes primeiro). */
export default async function handler(req: ApiRequest, res: ApiResponse) {
  try {
    const user = await requireUser(req, res);
    if (!user) return;
    const teams = await loadTeams(user.username);
    return res.status(200).json({ teams });
  } catch (error) {
    console.error('Erro em /api/teams:', error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Erro interno ao carregar os times.',
    });
  }
}
