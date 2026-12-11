import { XMLParser } from 'fast-xml-parser';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  // Evita a tela de consentimento de cookies em algumas regiões
  Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+678',
};

export interface FeedVideo {
  videoId: string;
  title: string;
  description: string;
  publishedAt: string;
  thumbnailUrl: string;
}

export interface ResolvedChannel {
  id: string;
  name: string;
  handle?: string;
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { headers: HEADERS, redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} ao buscar ${url}`);
  return res.text();
}

/**
 * Resolve uma entrada do usuário (URL completa, /channel/UC..., @handle ou só o handle)
 * para o Channel ID do YouTube + nome do canal.
 */
export async function resolveChannel(input: string): Promise<ResolvedChannel> {
  const trimmed = input.trim();
  const directId =
    trimmed.match(/channel\/(UC[\w-]{22})/)?.[1] ??
    (/^UC[\w-]{22}$/.test(trimmed) ? trimmed : undefined);
  const handle = trimmed.match(/@([\w.-]+)/)?.[1];

  if (!directId && !handle) {
    throw new Error('Formato inválido. Use algo como https://www.youtube.com/@CybertronVGC');
  }

  const pageUrl = directId
    ? `https://www.youtube.com/channel/${directId}`
    : `https://www.youtube.com/@${handle}`;
  const html = await fetchText(pageUrl);

  const id =
    directId ??
    html.match(/"externalId":"(UC[\w-]{22})"/)?.[1] ??
    html.match(/<meta itemprop="channelId" content="(UC[\w-]{22})"/)?.[1] ??
    html.match(/"channelId":"(UC[\w-]{22})"/)?.[1];

  if (!id) {
    throw new Error('Não consegui identificar o ID do canal. Confira a URL informada.');
  }

  const name =
    html
      .match(/<meta property="og:title" content="([^"]+)"/)?.[1]
      ?.replace(/\s*-\s*YouTube\s*$/i, '')
      .trim() || (handle ? `@${handle}` : id);

  return { id, name, ...(handle ? { handle: `@${handle}` } : {}) };
}

/**
 * Busca o feed RSS do canal (últimos ~15 vídeos) — inclui a descrição COMPLETA
 * de cada vídeo, sem precisar de API key.
 */
export async function fetchChannelFeed(channelId: string): Promise<FeedVideo[]> {
  const xml = await fetchText(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`);
  const parser = new XMLParser({
    removeNSPrefix: true,
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
  });
  const doc = parser.parse(xml) as { feed?: { entry?: unknown } };
  const rawEntries = doc.feed?.entry;
  const entries: unknown[] = Array.isArray(rawEntries)
    ? rawEntries
    : rawEntries
      ? [rawEntries]
      : [];

  return entries
    .map(entry => {
      const e = entry as Record<string, unknown>;
      const videoId = String(e.videoId ?? '');
      const group = (e.group ?? {}) as Record<string, unknown>;
      const thumb = (group.thumbnail ?? {}) as Record<string, unknown>;
      const thumbUrl = typeof thumb['@_url'] === 'string' ? thumb['@_url'] : '';
      return {
        videoId,
        title: String(e.title ?? '').trim(),
        description: typeof group.description === 'string' ? group.description : '',
        publishedAt: String(e.published ?? ''),
        thumbnailUrl: thumbUrl || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      };
    })
    .filter(video => video.videoId);
}
