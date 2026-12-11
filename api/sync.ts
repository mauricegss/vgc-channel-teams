import type { ApiRequest, ApiResponse } from '../lib/http';
import { runSync } from '../lib/sync';

/**
 * GET  → chamado pelo cron do Vercel (ex.: a cada hora). Exige
 *        Authorization: Bearer ${CRON_SECRET} — o Vercel injeta esse header
 *        automaticamente quando a variável CRON_SECRET está definida.
 * POST → disparado pelo botão "Sincronizar agora" da interface.
 */
export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method === 'GET') {
    const secret = process.env.CRON_SECRET;
    const auth = req.headers.authorization;
    if (!secret || auth !== `Bearer ${secret}`) {
      return res.status(401).json({ error: 'Não autorizado.' });
    }
  } else if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const result = await runSync();
    if (result.locked) {
      return res.status(409).json({ ...result, error: 'Já existe uma sincronização em andamento.' });
    }
    return res.status(200).json(result);
  } catch (error) {
    console.error('Erro em /api/sync:', error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Erro interno na sincronização.',
    });
  }
}
