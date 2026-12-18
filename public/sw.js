/**
 * Relay same-origin dos bytes do vídeo para a captura de prints.
 *
 * O YouTube bloqueia o IP de datacenter da Vercel, então quem baixa o stream é
 * o navegador do usuário. Para o canvas não ficar "tainted" (o que impede
 * `getImageData`/`toDataURL`) o <video> precisa receber bytes same-origin.
 *
 * Este Service Worker intercepta `${base}/gvrelay?u=<url>&n=<bytes>` e busca
 * o trecho no Invidious (que responde com CORS aberto nos hosts de proxy
 * `yt-compN.chocolatemoo53.com`). Dois detalhes importantes:
 *
 *  1. o proxy só aceita intervalos Range FECHADOS (`bytes=0-1023`); um
 *     `bytes=0-` aberto devolve 403. Por isso todo pedido do player é
 *     convertido em um bloco de até 1 MiB com início/fim explícitos;
 *  2. como o navegador precisa receber a resposta já same-origin com
 *     `Content-Range`/`206`, sintetizamos esses cabeçalhos a partir do bloco
 *     planejado (o CORS do Invidious não expõe `Content-Range`).
 *
 * A URL alvo é restrita a hosts de vídeo/Invidious conhecidos para o worker
 * não virar um proxy aberto.
 */
const CHUNK_BYTES = 1024 * 1024;
const HEADER_TIMEOUT_MS = 12_000;
const RETRY_DELAY_MS = 150;
const RELAY_SUFFIX = '/gvrelay';
const MAX_PASSES = 2;

/** Último espelho que respondeu 206: evita começar sempre pelo que está lento. */
let preferredHost = '';

const ALLOWED_HOSTS = new Set([
  'inv.nadeko.net',
  'invidious.nerdvpn.de',
  'invidious.protokolla.fi',
  'invidious.f5.si',
]);

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function isAllowedHost(hostname) {
  const host = hostname.toLowerCase();
  if (ALLOWED_HOSTS.has(host)) return true;
  return (
    /(^|\.)googlevideo\.com$/.test(host) ||
    /(^|\.)chocolatemoo53\.com$/.test(host)
  );
}

/**
 * Monta as URLs candidatas: para o Invidious `yt.chocolatemoo53.com` (ou um
 * `yt-compN`), os espelhos `yt-comp1..6` evitam o redirect 307 e permitem
 * tentar outro espelho quando um devolve 403/erro transitório.
 */
function candidateUrls(raw) {
  let target;
  try {
    target = new URL(raw);
  } catch {
    return [];
  }
  if (target.protocol !== 'https:' || !isAllowedHost(target.hostname)) return [];

  const links = [];
  const add = link => {
    if (!links.includes(link)) links.push(link);
  };

  if (/^(?:yt(?:-comp\d+)?)\.chocolatemoo53\.com$/i.test(target.hostname)) {
    for (let n = 1; n <= 6; n++) {
      const mirror = new URL(target.toString());
      mirror.hostname = `yt-comp${n}.chocolatemoo53.com`;
      add(mirror.toString());
    }
  }
  add(target.toString());
  return links;
}

function parseRangeHeader(raw, total) {
  const known = Number.isFinite(total) && total > 0;
  const limit = known ? total : Infinity;
  let start = 0;
  let end = Math.min(CHUNK_BYTES - 1, limit - 1);

  if (raw) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(raw.trim());
    if (match) {
      if (match[1] === '' && match[2] !== '') {
        if (known) {
          const suffix = Number(match[2]);
          start = Math.max(0, total - suffix);
          end = Math.min(total - 1, start + CHUNK_BYTES - 1);
        }
      } else {
        start = Number(match[1] || '0');
        const requestedEnd =
          match[2] === '' ? start + CHUNK_BYTES - 1 : Number(match[2]);
        end = Math.min(requestedEnd, start + CHUNK_BYTES - 1, limit - 1);
      }
    }
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return null;
  }
  return { start, end };
}

function orderedLinks(links) {
  if (!preferredHost) return links;
  const index = links.findIndex(link => {
    try {
      return new URL(link).hostname === preferredHost;
    } catch {
      return false;
    }
  });
  if (index <= 0) return links;
  return [links[index], ...links.slice(0, index), ...links.slice(index + 1)];
}

async function openUpstream(links, rangeHeader, requestSignal) {
  const ordered = orderedLinks(links);
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    for (const link of ordered) {
      if (requestSignal?.aborted) return null;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), HEADER_TIMEOUT_MS);
      const onAbort = () => controller.abort();
      requestSignal?.addEventListener('abort', onAbort, { once: true });
      try {
        const upstream = await fetch(link, {
          headers: { range: rangeHeader },
          mode: 'cors',
          credentials: 'omit',
          cache: 'no-store',
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (upstream.status !== 206 || !upstream.body) {
          await upstream.body?.cancel().catch(() => {});
          continue;
        }
        try {
          preferredHost = new URL(link).hostname;
        } catch {
          preferredHost = '';
        }
        return {
          body: upstream.body,
          contentType: (upstream.headers.get('content-type') || 'video/mp4').split(';')[0],
        };
      } catch {
        clearTimeout(timer);
        if (requestSignal?.aborted) return null;
      } finally {
        clearTimeout(timer);
        requestSignal?.removeEventListener('abort', onAbort);
      }
      if (requestSignal?.aborted) return null;
      await sleep(RETRY_DELAY_MS);
    }
  }
  return null;
}

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.endsWith(RELAY_SUFFIX)) return;

  event.respondWith(
    (async () => {
      const raw = url.searchParams.get('u');
      const links = raw ? candidateUrls(raw) : [];
      if (links.length === 0) {
        return new Response('relay inválido', {
          status: 400,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        });
      }

      let total = Number(url.searchParams.get('n') || '0');
      if (!(total > 0)) {
        try {
          total = Number(new URL(raw).searchParams.get('clen') || '0');
        } catch {
          total = 0;
        }
      }
      if (!(total > 0)) total = 0;

      const plan = parseRangeHeader(event.request.headers.get('range'), total);
      if (!plan) {
        return new Response('range inválido', {
          status: 416,
          headers: total > 0 ? { 'content-range': `bytes */${total}` } : {},
        });
      }
      if (total > 0 && plan.start >= total) {
        return new Response('', {
          status: 416,
          headers: { 'content-range': `bytes */${total}` },
        });
      }

      const hit = await openUpstream(
        links,
        `bytes=${plan.start}-${plan.end}`,
        event.request.signal
      );
      if (!hit) {
        if (event.request.signal.aborted) {
          return new Response(null, { status: 499 });
        }
        return new Response('stream indisponível no Invidious', {
          status: 502,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        });
      }

      const length = plan.end - plan.start + 1;
      const duration = total > 0 ? String(total) : '*';
      const headers = {
        'content-type': hit.contentType,
        'content-length': String(length),
        'content-range': `bytes ${plan.start}-${plan.end}/${duration}`,
        'accept-ranges': 'bytes',
        'cache-control': 'no-store',
      };
      if (event.request.method === 'HEAD') {
        return new Response(null, { status: 206, headers });
      }
      return new Response(hit.body, { status: 206, headers });
    })()
  );
});
