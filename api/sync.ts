import type { ApiRequest, ApiResponse } from '../lib/http';
import { listUsernames, requireUser } from './_auth';
import { loadChannels } from '../lib/redis';
import { runSync } from '../lib/sync';
import type { SyncResult } from '../lib/types';

/**
 * GET  — chamado pelo cron do Vercel (ex.: uma vez por dia). Exige
 *        Authorization: Bearer ${CRON_SECRET} — o Vercel injeta esse header
 *        automaticamente quando a variável CRON_SECRET está definida.
 *        Sincroniza cada conta cadastrada que tenha canais configurados.
 * POST — disparado pelo botão "Sincronizar agora" da interface do usuário logado.
 */
export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method === 'GET') {
    const secret = process.env.CRON_SECRET;
    const auth = req.headers.authorization;
    if (!secret || auth !== `Bearer ${secret}`) {
      return res.status(401).json({ error: 'Não autorizado.' });
    }

    try {
      const results: SyncResult[] = [];
      for (const username of await listUsernames()) {
        const channels = await loadChannels(username);
        if (channels.length === 0) continue;
        results.push(await runSync(username));
      }

      if (results.length === 0) {
        return res.status(200).json({ added: 0, total: 0, errors: [], pending: 0 });
      }

      if (results.length === 1) {
        const result = results[0];
        if (result.locked) {
          return res
            .status(409)
            .json({ ...result, error: 'Já existe uma sincronização em andamento.' });
        }
        return res.status(200).json(result);
      }

      const locked = results.some(result => result.locked);
      const aggregate = {
        added: results.reduce((sum, result) => sum + (result.added ?? 0), 0),
        total: results.reduce((sum, result) => sum + (result.total ?? 0), 0),
        errors: results.flatMap(result => result.errors ?? []),
        pending: results.reduce((sum, result) => sum + (result.pending ?? 0), 0),
        ...(locked ? { locked: true } : {}),
      };
      if (locked) {
        return res
          .status(409)
          .json({ ...aggregate, error: 'Já existe uma sincronização em andamento.' });
      }
      return res.status(200).json(aggregate);
    } catch (error) {
      console.error('Erro em /api/sync:', error);
      return res.status(500).json({
        error: error instanceof Error ? error.message : 'Erro interno na sincronização.',
      });
    }
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const user = await requireUser(req, res);
    if (!user) return;
    const result = await runSync(user.username);
    if (result.locked) {
      return res
        .status(409)
        .json({ ...result, error: 'Já existe uma sincronização em andamento.' });
    }
    return res.status(200).json(result);
  } catch (error) {
    console.error('Erro em /api/sync:', error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Erro interno na sincronização.',
    });
  }
}
