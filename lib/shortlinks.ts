import type { PasteRef } from './extract';

const PASTE_URL_RE = /https?:\/\/pokepast\.es\/([A-Za-z0-9]+)/i;

/** Máximo de links encurtados resolvidos por vídeo (evita excesso de requisições). */
const MAX_LINKS_PER_VIDEO = 6;
const TIMEOUT_MS = 8000;

/**
 * Segue links encurtados (t.co, bit.ly…) e devolve os PokéPastes
 * encontrados no destino final.
 *
 * Ex.: "Colar: https://t.co/qjVs4XsDkx" → https://pokepast.es/72a08b0b6a6f3240
 *
 * - A ordem original dos links é preservada (importa para parear com códigos).
 * - Links que caem em páginas que não são PokéPaste (ex.: um tweet) são ignorados
 *   — não existe como ler o conteúdo de um tweet sem autenticação.
 */
export async function resolvePokepasteLinks(urls: string[]): Promise<PasteRef[]> {
  const targets = urls.slice(0, MAX_LINKS_PER_VIDEO);
  if (targets.length === 0) return [];

  const results = await Promise.all(
    targets.map(async url => {
      try {
        // Sem headers customizados de propósito: o t.co só redireciona
        // para o UA padrão do fetch (Node) — com UA de browser ele serve
        // a página de aviso sem redirect.
        const res = await fetch(url, {
          redirect: 'follow',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const match = res.url.match(PASTE_URL_RE);
        return match ? { id: match[1], url: `https://pokepast.es/${match[1]}` } : null;
      } catch {
        return null; // link morto ou timeout — ignora
      }
    })
  );

  const pastes: PasteRef[] = [];
  const seen = new Set<string>();
  for (const paste of results) {
    if (!paste || seen.has(paste.id)) continue;
    seen.add(paste.id);
    pastes.push(paste);
  }
  return pastes;
}
