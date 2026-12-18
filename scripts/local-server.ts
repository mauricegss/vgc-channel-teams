/**
 * Servidor de API LOCAL — permite testar o app inteiro sem Upstash e sem Vercel.
 *
 * Uso:
 *   npm run dev            (API na 3001 + frontend na 5173 — o recomendado)
 *   npm run dev:api        (só a API, com --watch)
 *   npm run dev:web        (só o frontend)
 *
 * O Vite (porta 5173) faz proxy de /api para cá automaticamente (vite.config.ts).
 * Os dados ficam em `.local-store.json` na raiz do projeto.
 */
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { URL } from 'node:url';

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';

import channelsHandler from '../api/channels';
import teamsHandler from '../api/teams';
import favoritesHandler from '../api/favorites';
import syncHandler from '../api/sync';
import frameJobsHandler from '../api/frame-jobs';
import frameCaptureHandler from '../api/frame-capture';
import loginHandler from '../api/auth/login';
import registerHandler from '../api/auth/register';
import logoutHandler from '../api/auth/logout';
import meHandler from '../api/auth/me';
import passwordHandler from '../api/auth/password';
import framesHandler from '../api/frames/[name]';
import type { ApiRequest, ApiResponse } from '../lib/http';

const PORT = Number(process.env.API_PORT ?? 3001);

// Carrega `.env` da raiz (se existir) sem dependências — ex.: credenciais do
// Upstash Redis, quando o modo local for trocado para a nuvem.
const envPath = resolve(process.cwd(), '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
    }
  }
}

type Handler = (req: ApiRequest, res: ApiResponse) => unknown;

const routes: Record<string, Handler> = {
  '/api/channels': channelsHandler,
  '/api/teams': teamsHandler,
  '/api/favorites': favoritesHandler,
  '/api/sync': syncHandler,
  '/api/frame-jobs': frameJobsHandler,
  '/api/frame-capture': frameCaptureHandler,
  '/api/auth/login': loginHandler,
  '/api/auth/register': registerHandler,
  '/api/auth/logout': logoutHandler,
  '/api/auth/me': meHandler,
  '/api/auth/password': passwordHandler,
};

/** Adapta o res nativo do Node à interface ApiResponse dos handlers. */
function adaptRes(res: ServerResponse): ApiResponse {
  const apiRes: ApiResponse = {
    status(code: number) {
      res.statusCode = code;
      return apiRes;
    },
    setHeader(name: string, value: string) {
      res.setHeader(name, value);
      return apiRes;
    },
    json(body: unknown) {
      if (!res.headersSent && !res.hasHeader('Content-Type')) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      res.end(JSON.stringify(body));
    },
    send(body: Buffer | string) {
      if (!res.headersSent) res.end(body);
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

const RELAY_PREFIX = '/api/gvrelay/';
const RELAY_UPSTREAM = 'https://redirector.googlevideo.com/';

/**
 * Relay local dos bytes do vídeo (equivalente ao rewrite de borda do Hub em
 * produção): o navegador busca o stream same-origin para poder desenhar no
 * canvas e capturar os prints.
 */
async function proxyRelay(req: IncomingMessage, res: ServerResponse, url: URL) {
  const rest = url.pathname.slice(RELAY_PREFIX.length);
  if (!rest || rest.includes('..')) {
    res.writeHead(400).end('relay inválido');
    return;
  }
  const target = RELAY_UPSTREAM + rest + url.search;
  const headers: Record<string, string> = {};
  if (typeof req.headers.range === 'string') headers.range = req.headers.range;
  if (typeof req.headers['user-agent'] === 'string') {
    headers['user-agent'] = req.headers['user-agent'];
  }
  try {
    const upstream = await fetch(target, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers,
    });
    if (!upstream.ok && upstream.status !== 206) {
      const text = await upstream.text().catch(() => '');
      console.error('[relay] upstream', upstream.status, text.slice(0, 160));
      res.writeHead(upstream.status === 404 ? 404 : 502, {
        'content-type': 'text/plain; charset=utf-8',
      });
      res.end(text.slice(0, 200));
      return;
    }
    const out: Record<string, string> = {
      'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream',
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
    };
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) out['content-range'] = contentRange;
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) out['content-length'] = contentLength;
    res.writeHead(upstream.status, out);
    if (req.method === 'HEAD' || !upstream.body) {
      res.end();
      return;
    }
    const body = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
    body.on('error', () => res.destroy());
    res.on('close', () => body.destroy());
    body.pipe(res);
  } catch (error) {
    console.error('[relay] erro:', error instanceof Error ? error.message : error);
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(error instanceof Error ? error.message : 'erro no relay');
    } else {
      res.destroy();
    }
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  if (url.pathname.startsWith(RELAY_PREFIX)) {
    await proxyRelay(req, res, url);
    return;
  }
  let handler = routes[url.pathname];
  const query: Record<string, string | string[] | undefined> = {};
  const framesPrefix = '/api/frames/';
  if (!handler && url.pathname.startsWith(framesPrefix)) {
    const rest = url.pathname.slice(framesPrefix.length);
    if (rest && !rest.includes('/')) {
      let name = rest;
      try {
        name = decodeURIComponent(rest);
      } catch {
        // nome inválido: o handler devolve 404
      }
      handler = framesHandler;
      query.name = name;
    }
  }
  const apiRes = adaptRes(res);

  if (!handler) {
    apiRes.status(404).json({ error: `Rota não encontrada: ${url.pathname}` });
    return;
  }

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
  console.log('   Rotas: /api/channels · /api/teams · /api/favorites · /api/sync · /api/auth/*');
  console.log('   Armazenamento: .local-store.json (apague o arquivo para zerar os dados)');
});
