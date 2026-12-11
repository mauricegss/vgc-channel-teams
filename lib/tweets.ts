/**
 * Leitura de tweets sem login — só as meta-tags/JSON embutido na página.
 *
 * A página de um tweet (x.com/.../status/...) serve as imagens embutidas
 * direto no HTML (pbs.twimg.com/media/...), sem precisar de API do X.
 * Testado: funciona com o UA padrão do Node (o UA de bot é bloqueado).
 *
 * Um tweet de time costuma ter:
 *   1) folha do HOME com itens/habilidades/moves  ("print de ataques")
 *   2) folha do HOME com EVs                      ("print de spreads")
 *   3) (às vezes) print de gameplay               — inútil, mas inofensivo
 */

/** URLs de mídia (sem query string) presentes na página do tweet. */
const TWEET_MEDIA_RE = /https?:\/\/pbs\.twimg\.com\/media\/[A-Za-z0-9]+/g;

/** Teto de imagens consideradas por tweet. */
const MAX_IMAGES_PER_TWEET = 4;
const TWEET_TIMEOUT_MS = 8_000;

/** Normaliza para o formato PNG em alta qualidade (o default é webp). */
function toLargePng(url: string): string {
  return `${url}?format=png&name=large`;
}

/**
 * Baixa a página de um tweet e devolve as URLs das imagens anexadas,
 * na ordem em que aparecem. Erro/timeout → array vazio (degradação suave).
 */
export async function fetchTweetImages(tweetUrl: string): Promise<string[]> {
  try {
    const res = await fetch(tweetUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(TWEET_TIMEOUT_MS),
    });
    if (!res.ok) return [];
    const html = await res.text();

    const ids: string[] = [];
    const seen = new Set<string>();
    for (const match of html.matchAll(TWEET_MEDIA_RE)) {
      const url = match[0];
      if (seen.has(url)) continue;
      seen.add(url);
      ids.push(url);
      if (ids.length >= MAX_IMAGES_PER_TWEET) break;
    }
    return ids.map(toLargePng);
  } catch {
    return [];
  }
}

/**
 * Busca as imagens de vários tweets (respeitando o teto por tweet),
 * deduplicando. Falhas individuais são ignoradas.
 */
export async function fetchTweetImagesAll(urls: string[]): Promise<string[]> {
  const results = await Promise.all(urls.slice(0, 3).map(url => fetchTweetImages(url)));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const list of results) {
    for (const url of list) {
      if (seen.has(url)) continue;
      seen.add(url);
      out.push(url);
    }
  }
  return out;
}

/** Prints padrão quando não há tweet: frames extraídos da thumbnail do vídeo. */
export function videoThumbnailImages(videoId: string): string[] {
  return [
    `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
    `https://i.ytimg.com/vi/${videoId}/1.jpg`,
    `https://i.ytimg.com/vi/${videoId}/2.jpg`,
    `https://i.ytimg.com/vi/${videoId}/3.jpg`,
  ];
}
