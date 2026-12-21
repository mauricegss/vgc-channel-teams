import { XMLParser } from 'fast-xml-parser';
import { FEED_CONFIG } from './config';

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
  /** true para transmissões ao vivo e VODs de live (YouTube: isLiveContent). */
  isLiveContent?: boolean;
}

export interface ResolvedChannel {
  id: string;
  name: string;
  handle?: string;
}

const RETRYABLE_HTTP = new Set([429, 500, 502, 503, 504]);
const FETCH_TEXT_ATTEMPTS = 3;

async function fetchText(url: string): Promise<string> {
  for (let attempt = 1; attempt <= FETCH_TEXT_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    let retry = false;
    try {
      const res = await fetch(url, {
        headers: HEADERS,
        redirect: 'follow',
        signal: controller.signal,
      });
      if (res.ok) return await res.text();
      const error = new Error(`HTTP ${res.status} ao buscar ${url}`);
      if (!RETRYABLE_HTTP.has(res.status) || attempt === FETCH_TEXT_ATTEMPTS) throw error;
      // YouTube (principalmente o RSS) devolve 503/429 esporádico para IPs de
      // datacenter; vale tentar de novo após uma pausa curta antes de desistir.
      await res.body?.cancel().catch(() => {});
      retry = true;
    } finally {
      clearTimeout(timer);
    }
    if (retry) {
      await new Promise(resolve => setTimeout(resolve, attempt * 400 + Math.random() * 250));
    }
  }
  throw new Error(`Falha ao buscar ${url}`);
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

// ============================================================================
//  Profundidade além do RSS (o RSS só traz ~15 vídeos)
// ============================================================================
//
//  Estratégia em duas camadas:
//   1) Aba "Vídeos" do canal (HTML + continuação via API innertube/browse)
//      → descobre os IDs de vídeos mais antigos, com data relativa ("2d ago").
//   2) API innertube /player para cada ID fora do RSS
//      → devolve descrição COMPLETA + data exata de publicação.

const DEFAULT_CLIENT_VERSION = '2.20261209.09.00';
const DEEP_CONCURRENCY = 6;

interface InnertubeCreds {
  apiKey: string;
  clientVersion: string;
}

/**
 * Extrai as credenciais innertube (API key + versão do client) do HTML
 * de qualquer página do YouTube — nada hardcoded: a chave é pública e
 * muda de contexto, por isso é lida da própria página em tempo de execução.
 */
function parseInnertubeCreds(html: string): Partial<InnertubeCreds> {
  const apiKey = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1];
  const clientVersion = html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1];
  return {
    ...(apiKey ? { apiKey } : {}),
    ...(clientVersion ? { clientVersion } : {}),
  };
}

let cachedCreds: InnertubeCreds | null = null;

/** Busca as credenciais numa página do YouTube (cache por processo). */
export async function fetchInnertubeCreds(): Promise<InnertubeCreds> {
  if (cachedCreds) return cachedCreds;
  const html = await fetchText('https://www.youtube.com/');
  const parsed = parseInnertubeCreds(html);
  if (!parsed.apiKey) {
    throw new Error('Não foi possível obter a credencial innertube do YouTube.');
  }
  cachedCreds = {
    apiKey: parsed.apiKey,
    clientVersion: parsed.clientVersion ?? DEFAULT_CLIENT_VERSION,
  };
  return cachedCreds;
}

/**
 * Índice do `}` que fecha o objeto JSON aberto em `start` (ou -1 se o texto
 * ainda está incompleto).
 */
function findJsonObjectEnd(text: string, start: number): number {
  if (text[start] !== '{') return -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Lê o player response direto da página /watch (fallback sem a API innertube).
 *
 * O endpoint `/youtubei/v1/player` pode ser bloqueado para IPs de datacenter
 * (devolve playability LOGIN_REQUIRED sem `videoDetails`), enquanto a página
 * pública do vídeo continua acessível e traz `ytInitialPlayerResponse` com
 * `videoDetails.isLiveContent` e `microformat.liveBroadcastDetails`.
 *
 * Em IPs de datacenter o player da página também pode vir sem `videoDetails`;
 * nesse caso `needInitialData` segue lendo até `ytInitialData`, que traz
 * título, descrição completa (com URLs dos `commandRuns`), data e miniaturas.
 * A página passa de 1 MB, então a leitura em streaming para assim que os
 * blocos necessários fecham.
 */
const WATCH_PLAYER_MARKER = 'ytInitialPlayerResponse = ';
const WATCH_DATA_MARKER = 'var ytInitialData = ';
const WATCH_MAX_BYTES = 6 * 1024 * 1024;

interface WatchPageData {
  player: Record<string, any> | null;
  initialData: Record<string, any> | null;
}

async function fetchWatchPage(
  videoId: string,
  needInitialData: boolean
): Promise<WatchPageData> {
  const startedAt = Date.now();
  const elapsed = () => Date.now() - startedAt;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(
      `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&hl=en`,
      { headers: HEADERS, redirect: 'follow', signal: controller.signal }
    );
    if (!res.ok) {
      console.warn('[yt-watch] status', res.status, videoId, `${elapsed()}ms`);
      await res.body?.cancel().catch(() => undefined);
      return { player: null, initialData: null };
    }
    if (!res.body) return { player: null, initialData: null };

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let html = '';
    let bytes = 0;
    let player: Record<string, any> | null = null;
    let playerChecked = false;
    let initialData: Record<string, any> | null = null;
    let dataChecked = false;

    const tryParseAt = (
      marker: string
    ): { found: boolean; checked: boolean; value: Record<string, any> | null } => {
      const markerAt = html.indexOf(marker);
      if (markerAt < 0) return { found: false, checked: false, value: null };
      const open = markerAt + marker.length;
      const end = findJsonObjectEnd(html, open);
      if (end < 0) return { found: true, checked: false, value: null };
      try {
        const parsed = JSON.parse(html.slice(open, end + 1));
        return {
          found: true,
          checked: true,
          value:
            parsed && typeof parsed === 'object'
              ? (parsed as Record<string, any>)
              : null,
        };
      } catch {
        return { found: true, checked: true, value: null };
      }
    };

    try {
      while (bytes < WATCH_MAX_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          bytes += value.byteLength;
          html += decoder.decode(value, { stream: true });
        }
        if (!playerChecked) {
          const parsed = tryParseAt(WATCH_PLAYER_MARKER);
          if (parsed.checked) {
            player = parsed.value;
            playerChecked = true;
            if (player?.videoDetails || !needInitialData) {
              console.log(
                '[yt-watch] ok',
                videoId,
                `${elapsed()}ms`,
                `${Math.round(bytes / 1024)}KB`,
                player?.videoDetails ? 'details' : 'sem-details'
              );
              return { player, initialData: null };
            }
          }
        }
        if (needInitialData && !dataChecked) {
          const parsed = tryParseAt(WATCH_DATA_MARKER);
          if (parsed.checked) {
            initialData = parsed.value;
            dataChecked = true;
            console.log(
              '[yt-watch] ok',
              videoId,
              `${elapsed()}ms`,
              `${Math.round(bytes / 1024)}KB`,
              'ytInitialData'
            );
            return { player, initialData };
          }
        }
      }
      console.warn(
        '[yt-watch] sem player',
        videoId,
        `${elapsed()}ms`,
        `${Math.round(bytes / 1024)}KB`,
        `player=${playerChecked ? (player ? 'sim' : 'vazio') : 'nao'}`,
        `data=${dataChecked ? (initialData ? 'sim' : 'vazio') : 'nao'}`
      );
      return { player, initialData };
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  } catch (error) {
    console.warn(
      '[yt-watch] erro',
      videoId,
      error instanceof Error ? error.message : error,
      `${elapsed()}ms`
    );
    return { player: null, initialData: null };
  } finally {
    clearTimeout(timer);
  }
}

export interface TabVideo {
  videoId: string;
  /** Data relativa exibida na aba ("2d ago", "1 week ago") */
  relativeDate?: string;
}

export interface DeepFetchOptions {
  /** Páginas da aba "Vídeos" (30 vídeos por página). */
  maxPages: number;
  /** Máximo de descrições buscadas fora do RSS por sincronização. */
  maxDeepVideos: number;
  /** Dias de folga ao estimar a data pela label relativa (é aproximada). */
  dateMarginDays: number;
}

/** Extrai um objeto JSON balanceado que segue um marcador no HTML. */
function extractBalancedJson(html: string, marker: string): unknown | null {
  const start = html.indexOf(marker);
  if (start < 0) return null;
  const jsonStart = start + marker.length;
  if (html[jsonStart] !== '{') return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = jsonStart; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(jsonStart, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** Data relativa ("2d ago") dentro do lockupMetadataViewModel (layout novo). */
function findRelativeDate(lockup: Record<string, unknown>): string | undefined {
  const meta = lockup.metadata as Record<string, unknown> | undefined;
  const contentMeta = (meta?.contentMetadataViewModel ?? {}) as Record<string, unknown>;
  const rows = contentMeta.metadataRows;
  if (!Array.isArray(rows)) return undefined;
  for (const row of rows) {
    const parts = (row as Record<string, unknown> | null)?.metadataParts;
    if (!Array.isArray(parts)) continue;
    for (const part of parts) {
      const text = (part as Record<string, unknown> | null)?.text as
        | Record<string, unknown>
        | undefined;
      const content = text?.content;
      if (typeof content === 'string' && /\bago\b/i.test(content)) return content;
    }
  }
  return undefined;
}

/** Percorre o ytInitialData coletando os vídeos da aba (layout novo e antigo). */
function collectTabVideos(node: unknown, out: TabVideo[]): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectTabVideos(item, out);
    return;
  }
  const obj = node as Record<string, unknown>;

  // Layout novo (2024+): lockupViewModel com contentId
  const metadata = obj.metadata as Record<string, unknown> | undefined;
  if (
    typeof obj.contentId === 'string' &&
    obj.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' &&
    metadata?.lockupMetadataViewModel
  ) {
    const lockup = metadata.lockupMetadataViewModel as Record<string, unknown>;
    const tab: TabVideo = { videoId: obj.contentId };
    const relative = findRelativeDate(lockup);
    if (relative) tab.relativeDate = relative;
    out.push(tab);
  }

  // Layout antigo: videoRenderer
  const renderer = obj.videoRenderer as Record<string, unknown> | undefined;
  if (renderer && typeof renderer.videoId === 'string') {
    const published = (renderer.publishedTimeText as Record<string, unknown> | undefined)
      ?.simpleText;
    out.push({
      videoId: renderer.videoId,
      ...(typeof published === 'string' ? { relativeDate: published } : {}),
    });
  }

  for (const value of Object.values(obj)) collectTabVideos(value, out);
}

/** Primeiro token de continuação (próxima página da aba) na árvore. */
function findContinuationToken(node: unknown): string | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const token = findContinuationToken(item);
      if (token) return token;
    }
    return null;
  }
  const obj = node as Record<string, unknown>;
  const command = obj.continuationCommand as Record<string, unknown> | undefined;
  if (command && typeof command.token === 'string') return command.token;
  for (const value of Object.values(obj)) {
    const token = findContinuationToken(value);
    if (token) return token;
  }
  return null;
}

/** Coleta nós `tabRenderer` (abas do canal) de dentro do ytInitialData. */
function collectTabRenderers(node: unknown, out: Record<string, any>[]): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectTabRenderers(item, out);
    return;
  }
  const obj = node as Record<string, any>;
  if (obj.tabRenderer && typeof obj.tabRenderer === 'object') {
    out.push(obj.tabRenderer as Record<string, any>);
  }
  for (const value of Object.values(obj)) collectTabRenderers(value, out);
}

/** A aba selecionada é a de transmissões? (parâmetro estável "streams") */
function isStreamsTab(tab: Record<string, any>): boolean {
  const params = String(tab?.endpoint?.browseEndpoint?.params ?? '');
  if (params.includes('EgdzdHJlYW1z')) return true;
  const title =
    typeof tab?.title === 'string'
      ? tab.title
      : String(tab?.title?.simpleText ?? tab?.title?.content ?? '');
  return /^(live|streams|ao vivo|transmissões|directos|en directo)$/i.test(title.trim());
}

interface ChannelLiveInfo {
  /** IDs de transmissões (ao vivo/encerradas) listados na aba Live do canal. */
  ids: Set<string>;
  /** false quando não foi possível ler a aba (aí o player vira o fallback). */
  reliable: boolean;
}

/**
 * Lista os IDs de lives/VODs de live do canal pela aba "Live" (`/streams`).
 *
 * A página do canal é acessível mesmo quando o player do YouTube bloqueia IPs
 * de datacenter ("Sign in to confirm you're not a bot"). Canais sem a aba Live
 * (ex.: só vídeos gravados) recebem um conjunto vazio confiável.
 */
async function fetchChannelLiveInfo(channelId: string): Promise<ChannelLiveInfo> {
  const startedAt = Date.now();
  try {
    const html = await fetchText(`https://www.youtube.com/channel/${channelId}/streams`);
    const initialData = extractBalancedJson(html, 'var ytInitialData = ');
    if (!initialData) {
      console.warn('[yt-live-tab] sem ytInitialData', channelId, `${Date.now() - startedAt}ms`);
      return { ids: new Set(), reliable: false };
    }
    const tabs: Record<string, any>[] = [];
    collectTabRenderers(initialData, tabs);
    if (tabs.length === 0) {
      console.warn('[yt-live-tab] sem abas', channelId, `${Date.now() - startedAt}ms`);
      return { ids: new Set(), reliable: false };
    }
    const selected = tabs.find(tab => tab.selected === true);
    if (selected && isStreamsTab(selected)) {
      const videos: TabVideo[] = [];
      collectTabVideos(selected.content, videos);
      console.log(
        '[yt-live-tab] ok',
        channelId,
        `ids=${new Set(videos.map(video => video.videoId)).size}`,
        `${Date.now() - startedAt}ms`
      );
      return { ids: new Set(videos.map(video => video.videoId)), reliable: true };
    }
    // Sem aba de transmissões no canal → nenhum vídeo dele é live/VOD.
    if (!tabs.some(isStreamsTab)) {
      console.log('[yt-live-tab] sem aba live', channelId, `${Date.now() - startedAt}ms`);
      return { ids: new Set(), reliable: true };
    }
    console.warn('[yt-live-tab] aba live nao selecionada', channelId, `${Date.now() - startedAt}ms`);
    return { ids: new Set(), reliable: false };
  } catch (error) {
    console.warn(
      '[yt-live-tab] erro',
      channelId,
      error instanceof Error ? error.message : error,
      `${Date.now() - startedAt}ms`
    );
    return { ids: new Set(), reliable: false };
  }
}

const RELATIVE_UNIT_MS: Record<string, number> = {
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
  month: 2_592_000_000,
  year: 31_536_000_000,
};

const SHORT_RELATIVE_UNITS: Record<string, string> = {
  d: 'day',
  h: 'hour',
  w: 'week',
  m: 'month',
  y: 'year',
};

/** Estima o timestamp de publicação a partir da data relativa ("2d ago"). */
function estimateRelativeDate(relative: string): number | null {
  const word = relative.match(/(\d+)\s*(minute|hour|day|week|month|year)s?\b/i);
  if (word) {
    const unit = RELATIVE_UNIT_MS[word[2].toLowerCase()];
    if (unit) return Date.now() - Number(word[1]) * unit;
  }
  const short = relative.match(/(\d+)([dhmwy])\b/i);
  if (short) {
    const unitName = SHORT_RELATIVE_UNITS[short[2].toLowerCase()];
    const unit = unitName ? RELATIVE_UNIT_MS[unitName] : undefined;
    if (unit) return Date.now() - Number(short[1]) * unit;
  }
  if (/yesterday/i.test(relative)) return Date.now() - RELATIVE_UNIT_MS.day;
  if (/today/i.test(relative)) return Date.now();
  return null;
}

export async function postJson(url: string, body: unknown): Promise<unknown> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { ...HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ao chamar ${url}`);
  return res.json();
}

/**
 * Lista os IDs de vídeos da aba "Vídeos" do canal, paginando via API
 * innertube/browse até o limite de páginas ou até passar da janela do feed.
 */
export async function fetchChannelVideoTab(
  channelId: string,
  opts: Pick<DeepFetchOptions, 'maxPages' | 'dateMarginDays'>
): Promise<{ videos: TabVideo[]; creds: InnertubeCreds | null }> {
  const html = await fetchText(`https://www.youtube.com/channel/${channelId}/videos`);
  const initialData = extractBalancedJson(html, 'var ytInitialData = ');

  // Credenciais innertube lidas do próprio HTML (fallback: outra página do YT).
  // Sem elas ainda dá para usar a 1ª página do HTML (30 vídeos mais recentes).
  const parsed = parseInnertubeCreds(html);
  let creds: InnertubeCreds | null = parsed.apiKey
    ? { apiKey: parsed.apiKey, clientVersion: parsed.clientVersion ?? DEFAULT_CLIENT_VERSION }
    : null;
  if (!creds) {
    try {
      creds = await fetchInnertubeCreds();
    } catch {
      creds = null;
    }
  }

  const videos: TabVideo[] = [];
  const seen = new Set<string>();
  const addPage = (page: unknown) => {
    const pageVideos: TabVideo[] = [];
    collectTabVideos(page, pageVideos);
    for (const item of pageVideos) {
      if (seen.has(item.videoId)) continue;
      seen.add(item.videoId);
      videos.push(item);
    }
  };

  if (initialData) addPage(initialData);
  let token = initialData ? findContinuationToken(initialData) : null;

  // Data-limite com folga (a label relativa é aproximada)
  const sinceMs = FEED_CONFIG.since ? Date.parse(FEED_CONFIG.since) : NaN;
  const cutoffMs = Number.isNaN(sinceMs)
    ? null
    : sinceMs - opts.dateMarginDays * RELATIVE_UNIT_MS.day;

  while (token && creds && videos.length < opts.maxPages * 30) {
    // Para de paginar quando a página mais antiga já passou da janela
    if (cutoffMs !== null) {
      const oldest = [...videos]
        .reverse()
        .map(item => (item.relativeDate ? estimateRelativeDate(item.relativeDate) : null))
        .find(estimate => estimate !== null);
      if (oldest !== null && oldest !== undefined && oldest < cutoffMs) break;
    }

    const page = await postJson(
      `https://www.youtube.com/youtubei/v1/browse?key=${creds.apiKey}`,
      {
        context: { client: { clientName: 'WEB', clientVersion: creds.clientVersion, hl: 'en', gl: 'US' } },
        continuation: token,
      }
    );
    addPage(page);
    token = findContinuationToken(page);
  }

  return { videos, creds };
}

/** Depois de uma falha do player innertube (IP de datacenter), vai direto ao watch. */
let innertubePlayerUnavailable = false;

/**
 * Resposta crua do player (null quando o YouTube falha). Tenta a API innertube
 * e, se ela recusar/não trouxer `videoDetails` (comum em IPs de servidor),
 * lê a página pública `/watch`.
 */
async function fetchPlayerAndWatch(
  videoId: string,
  creds: InnertubeCreds | null,
  needInitialData = false
): Promise<WatchPageData> {
  if (creds && !innertubePlayerUnavailable) {
    try {
      const data = (await postJson(
        `https://www.youtube.com/youtubei/v1/player?key=${creds.apiKey}`,
        {
          videoId,
          context: {
            client: { clientName: 'WEB', clientVersion: creds.clientVersion, hl: 'en', gl: 'US' },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        }
      )) as Record<string, any>;
      if (data?.videoDetails) return { player: data, initialData: null };
      innertubePlayerUnavailable = true;
    } catch {
      innertubePlayerUnavailable = true;
    }
  }
  return fetchWatchPage(videoId, needInitialData);
}

async function fetchPlayerData(
  videoId: string,
  creds: InnertubeCreds | null
): Promise<Record<string, any> | null> {
  return (await fetchPlayerAndWatch(videoId, creds)).player;
}

/**
 * Live ou VOD de live (inclusive transmissão já encerrada): o YouTube marca
 * `isLiveContent: true` e/ou envia `liveBroadcastDetails`. Vídeos publicados
 * normalmente têm `isLiveContent: false` e não têm `liveBroadcastDetails`.
 */
function isLivePlayerData(data: Record<string, any>): boolean {
  const details = data?.videoDetails;
  const microformat = data?.microformat?.playerMicroformatRenderer;
  return (
    details?.isLiveContent === true ||
    details?.isLive === true ||
    Boolean(microformat?.liveBroadcastDetails)
  );
}

/** Status de live para um vídeo do RSS; null quando o YouTube não respondeu. */
export async function fetchVideoLiveStatus(
  videoId: string,
  creds: InnertubeCreds | null
): Promise<boolean | null> {
  const data = await fetchPlayerData(videoId, creds);
  if (!data?.videoDetails) return null;
  return isLivePlayerData(data);
}

/** Instâncias públicas do Invidious (fallback de descrição quando o player bloqueia). */
const INVIDIOUS_DETAIL_HOSTS = [
  'yt.chocolatemoo53.com',
  'inv.nadeko.net',
  'invidious.nerdvpn.de',
  'invidious.protokolla.fi',
  'invidious.f5.si',
];
const INVIDIOUS_DETAIL_TIMEOUT_MS = 10_000;

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith('#x')) {
      const code = parseInt(lower.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (lower.startsWith('#')) {
      const code = parseInt(lower.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    switch (lower) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      case 'nbsp':
        return ' ';
      default:
        return match;
    }
  });
}

/**
 * Converte `descriptionHtml` do Invidious em texto puro preservando os links
 * (necessários para achar PokéPastes, códigos e tweets) e as quebras de linha
 * dos capítulos.
 */
function invidiousHtmlToDescription(html: string): string {
  if (!html) return '';
  const text = html
    .replace(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>[\s\S]*?<\/a>/gi, (_match, href: string) => href)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeHtmlEntities(text)
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function attemptInvidiousVideo(
  host: string,
  videoId: string,
  externalSignal: AbortSignal
): Promise<FeedVideo | null> {
  if (externalSignal.aborted) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), INVIDIOUS_DETAIL_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  externalSignal.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(
      `https://${host}/api/v1/videos/${encodeURIComponent(videoId)}?local=true`,
      {
        headers: { accept: 'application/json', ...HEADERS },
        signal: controller.signal,
      }
    );
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    const data = (await res.json()) as Record<string, any>;
    if (!data || data.error) return null;
    const title = typeof data.title === 'string' ? data.title : '';
    if (!title) return null;
    const rawDescription =
      typeof data.description === 'string' && data.description.trim()
        ? data.description
        : invidiousHtmlToDescription(String(data.descriptionHtml ?? ''));
    const publishedRaw = Number(data.published);
    if (!Number.isFinite(publishedRaw) || publishedRaw <= 0) return null;
    const publishedDate = new Date(
      publishedRaw > 1e12 ? publishedRaw : publishedRaw * 1000
    );
    if (Number.isNaN(publishedDate.getTime())) return null;
    const thumbs = Array.isArray(data.videoThumbnails)
      ? (data.videoThumbnails as { url?: unknown; width?: unknown }[])
      : [];
    let bestThumb = '';
    let bestWidth = -1;
    for (const thumb of thumbs) {
      const url = typeof thumb?.url === 'string' ? thumb.url : '';
      const width = Number(thumb?.width ?? 0);
      if (url && width > bestWidth) {
        bestThumb = url;
        bestWidth = width;
      }
    }
    return {
      videoId,
      title,
      description: rawDescription,
      publishedAt: publishedDate.toISOString(),
      thumbnailUrl: bestThumb || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      ...(data.liveNow === true || data.isPostLiveDvr === true
        ? { isLiveContent: true }
        : {}),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    externalSignal.removeEventListener('abort', onAbort);
  }
}

/** Descrição/data via Invidious (hosts com API pública e CORS aberto). */
async function fetchInvidiousVideoDetails(videoId: string): Promise<FeedVideo | null> {
  const primary = await attemptInvidiousVideo(
    INVIDIOUS_DETAIL_HOSTS[0],
    videoId,
    new AbortController().signal
  );
  if (primary) return primary;
  const rest = INVIDIOUS_DETAIL_HOSTS.slice(1);
  if (rest.length === 0) return null;
  const controllers = rest.map(() => new AbortController());
  return new Promise<FeedVideo | null>(resolve => {
    let pending = rest.length;
    let settled = false;
    rest.forEach((host, index) => {
      attemptInvidiousVideo(host, videoId, controllers[index].signal)
        .then(video => {
          if (settled) return;
          if (video) {
            settled = true;
            for (const controller of controllers) controller.abort();
            resolve(video);
          }
        })
        .finally(() => {
          pending--;
          if (pending === 0 && !settled) {
            settled = true;
            resolve(null);
          }
        });
    });
  });
}

/** Primeiro resultado não nulo de `pick` percorrendo a árvore JSON. */
function findFirstJson<T>(
  node: unknown,
  pick: (obj: Record<string, any>) => T | null
): T | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findFirstJson(item, pick);
      if (hit !== null) return hit;
    }
    return null;
  }
  const obj = node as Record<string, any>;
  const hit = pick(obj);
  if (hit !== null) return hit;
  for (const value of Object.values(obj)) {
    const nested = findFirstJson(value, pick);
    if (nested !== null) return nested;
  }
  return null;
}

/** URL externa de um comando do YouTube (desfaz `/redirect?q=...`). */
function externalUrlFromCommand(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw || raw.startsWith('/')) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw, 'https://www.youtube.com');
  } catch {
    return null;
  }
  if (!/^https?:$/.test(parsed.protocol)) return null;
  let resolved = parsed;
  if (/(^|\.)youtube\.com$/i.test(parsed.hostname) && parsed.pathname === '/redirect') {
    const target = parsed.searchParams.get('q');
    if (!target) return null;
    try {
      resolved = new URL(target);
    } catch {
      return null;
    }
    if (!/^https?:$/.test(resolved.protocol)) return null;
    if (/(^|\.)(youtube\.com|youtu\.be)$/i.test(resolved.hostname)) return null;
    return target;
  }
  if (/(^|\.)(youtube\.com|youtu\.be)$/i.test(resolved.hostname)) return null;
  return raw;
}

/**
 * Descrição renderizada do player: o texto visível trunca links, mas os
 * `commandRuns` trazem a URL completa; substitui cada trecho pela URL real.
 */
function attributedDescriptionText(attr: Record<string, any>): string {
  const content = typeof attr?.content === 'string' ? attr.content : '';
  if (!content) return '';
  const runs = Array.isArray(attr.commandRuns) ? attr.commandRuns : [];
  const edits: Array<{ start: number; length: number; replace: string }> = [];
  for (const run of runs) {
    const start = Number(run?.startIndex);
    const length = Number(run?.length);
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(length) ||
      start < 0 ||
      length <= 0 ||
      start + length > content.length
    ) {
      continue;
    }
    const command = run?.onTap?.innertubeCommand;
    const rawUrl =
      command?.urlEndpoint?.url ??
      command?.commandMetadata?.webCommandMetadata?.url;
    const external = externalUrlFromCommand(rawUrl);
    if (external) edits.push({ start, length, replace: external });
  }
  edits.sort((a, b) => b.start - a.start);
  let out = content;
  for (const edit of edits) {
    out = out.slice(0, edit.start) + edit.replace + out.slice(edit.start + edit.length);
  }
  return out.trim();
}

function parseWatchDate(raw: string): string | null {
  if (!raw) return null;
  const exact = raw.match(/\b([A-Z][a-z]{2,8}\s+\d{1,2},\s+\d{4})\b/);
  const parsed = new Date(exact ? exact[1] : raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/**
 * Extrai título, descrição e data do `ytInitialData` da página `/watch`.
 * Usado quando o player vem sem `videoDetails` (IP de datacenter).
 */
function feedVideoFromWatchData(
  videoId: string,
  player: Record<string, any> | null,
  initialData: Record<string, any> | null
): FeedVideo | null {
  if (!initialData) return null;
  const primary = findFirstJson(initialData, obj => {
    const renderer = obj?.videoPrimaryInfoRenderer;
    if (!renderer || typeof renderer !== 'object') return null;
    const titleRuns = Array.isArray(renderer.title?.runs) ? renderer.title.runs : [];
    const title = (
      titleRuns.map((run: any) => (typeof run?.text === 'string' ? run.text : '')).join('') ||
      (typeof renderer.title?.simpleText === 'string' ? renderer.title.simpleText : '')
    ).trim();
    const dateRaw =
      typeof renderer.dateText?.simpleText === 'string' ? renderer.dateText.simpleText : '';
    if (!title && !dateRaw) return null;
    return { title, dateRaw };
  });
  if (!primary) return null;
  const publishedAt = parseWatchDate(primary.dateRaw);
  if (!primary.title || !publishedAt) return null;

  const attributed = findFirstJson(initialData, obj => {
    const attr = obj?.attributedDescription;
    if (!attr || typeof attr !== 'object' || typeof attr.content !== 'string') return null;
    return attr as Record<string, any>;
  });
  let description = attributed ? attributedDescriptionText(attributed) : '';
  if (!description) {
    const plain = findFirstJson(initialData, obj => {
      const desc = obj?.videoSecondaryInfoRenderer?.description;
      if (!desc || typeof desc !== 'object') return null;
      if (typeof desc.simpleText === 'string') return desc.simpleText as string;
      if (Array.isArray(desc.runs)) {
        return desc.runs
          .map((run: any) => (typeof run?.text === 'string' ? run.text : ''))
          .join('');
      }
      return null;
    });
    if (plain) description = plain.trim();
  }
  return {
    videoId,
    title: primary.title,
    description,
    publishedAt,
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    ...(player && isLivePlayerData(player) ? { isLiveContent: true } : {}),
  };
}

function feedVideoFromPlayer(
  videoId: string,
  data: Record<string, any>
): FeedVideo | null {
  const details = data.videoDetails;
  if (!details || typeof details.shortDescription !== 'string') return null;

  const publishDate = data?.microformat?.playerMicroformatRenderer?.publishDate;
  if (typeof publishDate !== 'string') return null;
  const publishedAt = new Date(publishDate);
  if (Number.isNaN(publishedAt.getTime())) return null;

  const thumbnails = details?.thumbnail?.thumbnails as { url?: string }[] | undefined;
  const thumbUrl =
    Array.isArray(thumbnails) && thumbnails.length > 0
      ? thumbnails[thumbnails.length - 1].url
      : undefined;

  return {
    videoId,
    title: typeof details.title === 'string' ? details.title : '',
    description: details.shortDescription,
    publishedAt: publishedAt.toISOString(),
    thumbnailUrl: thumbUrl || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    isLiveContent: isLivePlayerData(data),
  };
}

/** Uma falha do player em IP de servidor (LOGIN_REQUIRED) desliga as tentativas seguintes. */
let youtubeDetailsBlocked = false;
let youtubeDetailsFailures = 0;
const MAX_DETAILS_FAILURES = 5;

/** Extrai os detalhes do vídeo a partir do player ou do `ytInitialData` da página. */
function videoFromPlayerAndWatch(
  videoId: string,
  player: Record<string, any> | null,
  initialData: Record<string, any> | null
): FeedVideo | null {
  return (
    (player ? feedVideoFromPlayer(videoId, player) : null) ??
    feedVideoFromWatchData(videoId, player, initialData)
  );
}

/**
 * Busca título + descrição COMPLETA + data de um vídeo (inclusive fora do RSS).
 *
 * Usa o player do YouTube quando acessível; em IPs de datacenter o player
 * responde LOGIN_REQUIRED ("confirme que você não é um robô"), então cai para
 * o Invidious, que devolve descrição e data sem passar pelo player.
 */
export async function fetchVideoDetails(
  videoId: string,
  creds: InnertubeCreds | null
): Promise<FeedVideo | null> {
  const startedAt = Date.now();
  if (!youtubeDetailsBlocked) {
    try {
      let page = await fetchPlayerAndWatch(videoId, creds, true);
      let video = videoFromPlayerAndWatch(videoId, page.player, page.initialData);
      // Página incompleta (ex.: YouTube serviu variante sem player/ytInitialData)
      // → uma nova tentativa antes de cair para o Invidious.
      if (!video && !page.initialData) {
        const retry = await fetchWatchPage(videoId, true);
        page = retry;
        video = videoFromPlayerAndWatch(videoId, retry.player, retry.initialData);
      }
      if (video) {
        youtubeDetailsFailures = 0;
        return video;
      }
      youtubeDetailsFailures++;
      const status = page.player?.playabilityStatus?.status;
      console.warn(
        '[yt-details] player sem video',
        videoId,
        status ?? 'null',
        page.initialData ? 'com-data' : 'sem-data',
        `${Date.now() - startedAt}ms`
      );
      if (youtubeDetailsFailures >= MAX_DETAILS_FAILURES) youtubeDetailsBlocked = true;
    } catch (error) {
      youtubeDetailsFailures++;
      console.warn(
        '[yt-details] player erro',
        videoId,
        error instanceof Error ? error.message : error,
        `${Date.now() - startedAt}ms`
      );
      if (youtubeDetailsFailures >= MAX_DETAILS_FAILURES) youtubeDetailsBlocked = true;
    }
  }
  const fallback = await fetchInvidiousVideoDetails(videoId);
  console.warn(
    '[yt-details] invidious',
    videoId,
    fallback ? 'ok' : 'null',
    `${Date.now() - startedAt}ms`
  );
  return fallback;
}

/**
 * Verdadeiro quando o RSS mais antigo já alcança o início da janela do feed.
 *
 * O RSS é o feed COMPLETO de uploads, ordenado do mais recente para o mais
 * antigo. Se o item mais antigo já é anterior a `since`, então todo vídeo da
 * janela é mais novo que ele e obrigatoriamente está no RSS — a busca
 * profunda (aba "Vídeos" + innertube) não descobriria nada novo e pode ser
 * pulada. Economiza ~18 requests por sync em canais onde o RSS já cobre a
 * janela (ex.: CybertronVGC, com poucos vídeos desde 02/12).
 */
export function rssCoversWindow(
  videos: Pick<FeedVideo, 'publishedAt'>[],
  since: string | null
): boolean {
  if (!since || videos.length === 0) return false;
  const sinceMs = Date.parse(since);
  if (Number.isNaN(sinceMs)) return false;
  const dates = videos
    .map(video => Date.parse(video.publishedAt))
    .filter(time => !Number.isNaN(time));
  if (dates.length === 0) return false;
  return Math.min(...dates) <= sinceMs;
}

/**
 * Busca TODOS os vídeos do canal dentro da janela do feed:
 *  - RSS (descrição completa dos ~15 mais recentes)
 *  + aba "Vídeos" (descobre IDs mais antigos) + innertube (descrição deles)
 *
 * Também marca cada vídeo com `isLiveContent` (RSS não traz esse dado; player
 * innertube traz). O status fica em `liveStatusCache` para não repetir a
 * consulta nos próximos syncs.
 *
 * `seenIds` evita refazer o download de descrições já processadas.
 */
export async function fetchChannelAllVideos(
  channelId: string,
  seenIds: Set<string>,
  opts: DeepFetchOptions,
  liveStatusCache: Record<string, boolean> = {}
): Promise<FeedVideo[]> {
  const startedAt = Date.now();
  const [rss, liveInfo] = await Promise.all([
    fetchChannelFeed(channelId),
    fetchChannelLiveInfo(channelId),
  ]);

  // Saída antecipada da busca profunda: RSS já cobre a janela.
  const needsDiscovery = !rssCoversWindow(rss, FEED_CONFIG.since);

  let tab: TabVideo[] = [];
  let creds: InnertubeCreds | null = null;
  if (needsDiscovery) {
    try {
      const result = await fetchChannelVideoTab(channelId, opts);
      tab = result.videos;
      creds = result.creds;
    } catch {
      // sem a aba, seguimos apenas com o RSS (degradação suave)
    }
  }

  // Lives e VODs de live não entram no feed. A aba "Live" do canal resolve o
  // status sem depender do player (que bloqueia IPs de datacenter); quando ela
  // não está disponível, consulta o player só para os IDs ainda sem cache.
  const applyLiveStatus = (
    videoId: string,
    target: { isLiveContent?: boolean }
  ): void => {
    if (liveStatusCache[videoId] === true) {
      target.isLiveContent = true;
      return;
    }
    if (liveInfo.reliable) {
      const live = liveInfo.ids.has(videoId);
      liveStatusCache[videoId] = live;
      target.isLiveContent = live;
      return;
    }
    const cached = liveStatusCache[videoId];
    if (typeof cached === 'boolean') target.isLiveContent = cached;
  };

  const pendingLive = liveInfo.reliable
    ? []
    : rss.filter(video => liveStatusCache[video.videoId] === undefined);
  if (pendingLive.length > 0) {
    if (!creds) {
      try {
        creds = await fetchInnertubeCreds();
      } catch {
        // sem credencial innertube: o player ainda é lido da página /watch
      }
    }
    for (let i = 0; i < pendingLive.length; i += DEEP_CONCURRENCY) {
      const batch = pendingLive.slice(i, i + DEEP_CONCURRENCY);
      const results = await Promise.all(
        batch.map(video => fetchVideoLiveStatus(video.videoId, creds))
      );
      results.forEach((live, index) => {
        if (live !== null) liveStatusCache[batch[index].videoId] = live;
      });
    }
  }
  for (const video of rss) applyLiveStatus(video.videoId, video);

  if (!needsDiscovery) {
    console.log(
      '[yt-feed]',
      channelId,
      `rss=${rss.length}`,
      `deep=nao`,
      `live=${liveInfo.reliable ? liveInfo.ids.size : 'fallback'}`,
      `${Date.now() - startedAt}ms`
    );
    return rss;
  }

  const rssIds = new Set(rss.map(video => video.videoId));

  const sinceMs = FEED_CONFIG.since ? Date.parse(FEED_CONFIG.since) : NaN;
  const cutoffMs = Number.isNaN(sinceMs)
    ? null
    : sinceMs - opts.dateMarginDays * RELATIVE_UNIT_MS.day;

  const candidates: TabVideo[] = [];
  const queued = new Set<string>();
  for (const item of tab) {
    if (candidates.length >= opts.maxDeepVideos) break;
    if (rssIds.has(item.videoId) || seenIds.has(item.videoId) || queued.has(item.videoId)) {
      continue;
    }
    if (cutoffMs !== null && item.relativeDate) {
      const estimate = estimateRelativeDate(item.relativeDate);
      if (estimate !== null && estimate < cutoffMs) continue;
    }
    queued.add(item.videoId);
    candidates.push(item);
  }

  const deep: FeedVideo[] = [];
  console.log(
    '[yt-feed]',
    channelId,
    `rss=${rss.length}`,
    `deepCandidates=${candidates.length}`,
    `live=${liveInfo.reliable ? liveInfo.ids.size : 'fallback'}`,
    `${Date.now() - startedAt}ms`
  );
  if (candidates.length > 0) {
    const activeCreds = creds;
    for (let i = 0; i < candidates.length; i += DEEP_CONCURRENCY) {
      const batch = candidates.slice(i, i + DEEP_CONCURRENCY);
      const results = await Promise.all(
        batch.map(item => fetchVideoDetails(item.videoId, activeCreds))
      );
      for (const video of results) {
        if (!video) continue;
        if (liveStatusCache[video.videoId] === true) {
          video.isLiveContent = true;
        } else if (liveInfo.reliable) {
          const live = liveInfo.ids.has(video.videoId);
          video.isLiveContent = live;
          liveStatusCache[video.videoId] = live;
        } else if (typeof video.isLiveContent === 'boolean') {
          liveStatusCache[video.videoId] = video.isLiveContent;
        }
        deep.push(video);
      }
    }
  }
  console.log(
    '[yt-feed] deep',
    channelId,
    `ok=${deep.length}/${candidates.length}`,
    `${Date.now() - startedAt}ms`
  );

  return [...rss, ...deep];
}
