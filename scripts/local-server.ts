/**
 * Servidor de API LOCAL — permite testar o app inteiro sem Upstash e sem Vercel.
 *
 * Uso:
 *   npm run dev:api          (porta 3001)
 *   npm run dev:all          (API + frontend juntos)
 *
 * O Vite (porta 5173) faz proxy de /api para cá automaticamente (vite.config.ts).
 * Os dados ficam em `.local-store.json` na raiz do projeto.
 */
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { URL } from 'node:url';

import channelsHandler from '../api/channels';
import teamsHandler from '../api/teams';
import favoritesHandler from '../api/favorites';
import syncHandler from '../api/sync';
import type { ApiRequest, ApiResponse } from '../lib/http';

const PORT = Number(process.env.API_PORT ?? 3001);

type Handler = (req: ApiRequest, res: ApiResponse) => unknown;

const routes: Record<string, Handler> = {
  '/api/channels': channelsHandler,
  '/api/teams': teamsHandler,
  '/api/favorites': favoritesHandler,
  '/api/sync': syncHandler,
};

/** Adapta o res nativo do Node à interface ApiResponse dos handlers. */
function adaptRes(res: ServerResponse): ApiResponse {
  const apiRes: ApiResponse = {
    status(code: number) {
      res.statusCode = code;
      return apiRes;
    },
    json(body: unknown) {
      if (!res.headersSent) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      res.end(JSON.stringify(body));
    },
  };
  return apiRes;
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  if (chunks.length === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return undefined;
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  const handler = routes[url.pathname];
  const apiRes = adaptRes(res);

  if (!handler) {
    apiRes.status(404).json({ error: `Rota não encontrada: ${url.pathname}` });
    return;
  }

  const query: Record<string, string | string[] | undefined> = {};
  url.searchParams.forEach((value, key) => {
    const existing = query[key];
    if (existing === undefined) query[key] = value;
    else if (Array.isArray(existing)) existing.push(value);
    else query[key] = [existing, value];
  });

  const method = req.method ?? 'GET';
  const body =
    method === 'POST' || method === 'PUT' || method === 'DELETE'
      ? await readBody(req)
      : undefined;

  const apiReq: ApiRequest = {
    method,
    query,
    body,
    headers: req.headers as Record<string, string | string[] | undefined>,
  };

  try {
    await handler(apiReq, apiRes);
  } catch (error) {
    console.error(`Erro em ${method} ${url.pathname}:`, error);
    if (!res.headersSent) {
      apiRes.status(500).json({
        error: error instanceof Error ? error.message : 'Erro interno no servidor local.',
      });
    }
  }
});

server.listen(PORT, () => {
  console.log(`🚀 API local rodando em http://localhost:${PORT}`);
  console.log('   Rotas: /api/channels · /api/teams · /api/favorites · /api/sync');
  console.log('   Armazenamento: .local-store.json (apague o arquivo para zerar os dados)');
});
