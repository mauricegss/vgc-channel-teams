import type { ApiRequest, ApiResponse } from '../../lib/http';
import { isValidFrameName, readFrame } from '../../lib/framestore';

/**
 * Entrega um print extraído do vídeo.
 *
 * GET /api/frames/<arquivo> (no Hub: /api/channel-teams/frames/<arquivo>)
 *
 * Os bytes ficam no armazenamento persistente (Upstash em produção;
 * `public/frames` no modo local). É público de propósito: os prints são
 * telas públicas de vídeos do YouTube e são carregados por `<img>`/links
 * diretos do feed, que não carregam o cookie de sessão em todos os contextos.
 */
function paramName(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  const method = req.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    return res.status(405).json({ error: 'Método não permitido.' });
  }

  const raw = paramName(req.query?.name) ?? paramName(req.query?.file);
  let name = raw;
  if (name) {
    try {
      name = decodeURIComponent(name);
    } catch {
      // mantém como veio; a validação abaixo rejeita nomes inválidos
    }
  }
  if (!name || !isValidFrameName(name)) {
    return res.status(404).json({ error: 'Print não encontrado.' });
  }

  try {
    const buffer = await readFrame(name);
    if (!buffer) return res.status(404).json({ error: 'Print não encontrado.' });
    res.setHeader?.('Content-Type', 'image/jpeg');
    res.setHeader?.('Content-Length', String(buffer.length));
    res.setHeader?.('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader?.('X-Content-Type-Options', 'nosniff');
    return res.status(200).send(method === 'HEAD' ? Buffer.alloc(0) : buffer);
  } catch (error) {
    console.error('Erro ao carregar print:', error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Erro ao carregar print.',
    });
  }
}
