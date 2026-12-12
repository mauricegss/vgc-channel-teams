export interface PasteRef {
  id: string;
  url: string;
  /**
   * Código de réplica encontrado na MESMA LINHA do link do paste.
   * Ex.: "His version: https://pokepast.es/xyz (8PCN0ATV5T)" → 8PCN0ATV5T
   * pertence a este time (regra genérica, vale para qualquer descrição).
   */
  code?: string;
}

export interface ExtractedRefs {
  pastes: PasteRef[];
  codes: string[];
  /** Links encurtados (t.co, bit.ly…) que podem esconder um PokéPaste. */
  shortLinks: string[];
  /**
   * Links de tweet do time (`x.com/.../status/...`) — usados só como SINAL de
   * que o vídeo tem time mesmo sem PokéPaste (os prints são extraídos do vídeo).
   */
  tweets: string[];
  creatorUrl?: string;
}

const PASTE_RE = /https?:\/\/pokepast\.es\/([A-Za-z0-9]+)/gi;

/** Encurtadores comuns em descrições (o t.co do Twitter é o mais frequente). */
const SHORT_LINK_RE =
  /https?:\/\/(?:t\.co|bit\.ly|tinyurl\.com|goo\.gl|is\.gd|buff\.ly|tiny\.cc)\/[A-Za-z0-9_-]+/gi;

/** Links de redirecionamento do próprio YouTube (/redirect?q=...). */
const YT_REDIRECT_RE = /https?:\/\/www\.youtube\.com\/redirect\?[^\s"']+/gi;

/** Links de TWEET específico (com /status/) — onde criadores postam os prints. */
const TWEET_RE = /https?:\/\/(?:www\.)?(?:twitter\.com|x\.com)\/[A-Za-z0-9_]+\/status\/\d+[^\s"')\]]*/gi;

/**
 * Desembrulha links do YouTube (youtube.com/redirect?...&q=<url real>)
 * devolvendo as URLs alvo — o RSS costuma entregar os links externos assim.
 */
function unwrapYoutubeRedirects(description: string): string[] {
  const targets: string[] = [];
  for (const match of description.matchAll(YT_REDIRECT_RE)) {
    try {
      const url = new URL(match[0]);
      const target = url.searchParams.get('q') ?? url.searchParams.get('url');
      if (target) targets.push(target);
    } catch {
      // URL malformada — ignora
    }
  }
  return targets;
}

/**
 * Palavras comuns em CAIXA ALTA que aparecem sozinhas em descrições mas
 * nunca são um código de rental (os códigos reais são tipo 8M0BTF / J71RJ9N7D8).
 */
const CODE_BLOCKLIST = new Set([
  'SUBSCRIBE', 'SUBSCRIBERS', 'THANKS', 'POKEMON', 'SWITCH', 'NINTENDO',
  'DISCORD', 'TWITTER', 'INSTAGRAM', 'YOUTUBE', 'PATREON', 'REGULATION',
  'STREAM', 'STREAMLABS', 'MERCH', 'TIKTOK', 'FACEBOOK', 'TWITCH',
  'SHOPIFY', 'AMAZON', 'GITHUB', 'SPONSORED', 'POKEPASTE', 'RENTAL',
  'RENTALS', 'TEAMS', 'VIDEO', 'MATCHUP', 'MATCHUPS', 'GUIDE', 'GUIDES',
  'REGIONALS', 'CHAMPION', 'WORLDCHAMPION', 'VGC', 'SINGLES', 'DOUBLES',
  'CREATOR', 'VERSION', 'CREDITS', 'CREDIT', 'THUMBNAIL', 'INSPIRATION',
  'SHOWDOWN', 'TOURNAMENT', 'RESULTS', 'TWITCH', 'STREAM', 'GAME',
]);

const isValidCode = (value: string): boolean =>
  /^[A-Z0-9]{6,10}$/.test(value) && !CODE_BLOCKLIST.has(value);

/**
 * Procura a linha de crédito do criador do time ("Criador da Equipe: https://x.com/...")
 * sem confundir com crédito de miniatura/arte.
 */
const CREATOR_LINE_RE = /\b(?:criador(?:\s+da\s+equipe)?|criad[oa](?:\s+por)?|creator|created\s+by|team\s+by|feito\s+por|autor(?:\s+do\s+time)?)\b\s*[:\-–]?\s*(https?:\/\/[^\s]+)/i;

/**
 * Extrai de uma descrição de vídeo:
 * - links de PokéPaste (composição completa do time), incluindo o código de
 *   réplica que apareça na MESMA LINHA do link (quando houver)
 * - códigos de rental do SV (metadado)
 * - links encurtados (t.co…) que podem esconder um PokéPaste
 * - link do criador do time, se houver
 */
export function extractRefs(description: string): ExtractedRefs {
  const redirectTargets = unwrapYoutubeRedirects(description);
  // Inclui URLs alvo de redirecionamentos do YouTube na busca
  const effective = [description, ...redirectTargets].join('\n');

  // --- PokéPaste (ordem preservada, deduplicado por id) ---
  // Varre linha a linha para capturar um código na MESMA LINHA do link:
  //   "His version: https://pokepast.es/xyz (8PCN0ATV5T)" → code: 8PCN0ATV5T
  const pastes: PasteRef[] = [];
  const seenPastes = new Set<string>();
  const lines = [...description.split(/\r?\n/), ...redirectTargets];
  for (const line of lines) {
    for (const match of line.matchAll(PASTE_RE)) {
      const id = match[1];
      if (seenPastes.has(id)) continue;
      seenPastes.add(id);

      // Candidatos a código: a linha sem as URLs (evita pegar trecho da URL)
      const withoutUrls = line.replace(/https?:\/\/\S+/g, ' ');
      let code: string | undefined;
      for (const token of withoutUrls.matchAll(/\b([A-Z0-9]{6,10})\b/g)) {
        if (isValidCode(token[1])) {
          code = token[1];
          break;
        }
      }
      pastes.push({ id, url: `https://pokepast.es/${id}`, ...(code ? { code } : {}) });
    }
  }

  // --- Links encurtados (t.co etc.) — resolvidos depois, em sync ---
  const shortLinks: string[] = [];
  const seenShort = new Set<string>();
  for (const match of effective.matchAll(SHORT_LINK_RE)) {
    const url = match[0];
    if (seenShort.has(url)) continue;
    seenShort.add(url);
    shortLinks.push(url);
  }

  // --- Códigos de rental (órfãos: sem PokéPaste na linha) ---
  const codes: string[] = [];
  const seenCodes = new Set<string>();
  const pushCode = (code: string) => {
    if (!isValidCode(code) || seenCodes.has(code)) return;
    seenCodes.add(code);
    codes.push(code);
  };

  for (const rawLine of description.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    // Linha com PokéPaste: o código dela (se houver) já foi atribuído ao paste
    if (line.includes('pokepast.es')) continue;

    // Linha inteira é um código (ex.: "8M0BTF" sozinho na linha)
    if (/^[A-Z0-9]{6,10}$/.test(line)) {
      pushCode(line);
      continue;
    }

    // Linha menciona rental/código/réplica (ex.: "Rental Code: 8M0BTF", "Réplica: J71RJ9N7D8")
    if (/(?:rental|código|codigo|code|réplica|replica)/i.test(line)) {
      for (const m of line.matchAll(/\b([A-Z0-9]{6,10})\b/g)) {
        pushCode(m[1]);
      }
    }
  }

  // --- Tweets (prints do time: folha do HOME com ataques/spreads) ---
  const tweets: string[] = [];
  const seenTweets = new Set<string>();
  for (const match of effective.matchAll(TWEET_RE)) {
    const url = match[0].replace(/[.,;:!?]+$/, '');
    if (seenTweets.has(url)) continue;
    seenTweets.add(url);
    tweets.push(url);
  }

  // --- Criador do time ---
  let creatorUrl: string | undefined;
  for (const rawLine of description.split(/\r?\n/)) {
    const m = rawLine.match(CREATOR_LINE_RE);
    if (m && m[1]) {
      creatorUrl = m[1];
      break;
    }
  }

  return {
    pastes,
    codes,
    shortLinks,
    tweets,
    ...(creatorUrl ? { creatorUrl } : {}),
  };
}

/**
 * Pareia códigos de rental com os PokéPastes de forma genérica:
 *
 *  1. Código da MESMA LINHA do paste (PasteRef.code) já pertence àquele time.
 *  2. Códigos "órfãos" (linha isolada / "Rental Code: …") vão para os pastes
 *     que ainda estão sem código, na ordem de aparição (1:1 quando bate).
 *
 * Vale para qualquer descrição, sem assumir estrutura fixa.
 */
export function pairCodesWithPastes(
  pastes: PasteRef[],
  codes: string[]
): (string | undefined)[] {
  const embedded = new Set(
    pastes.map(paste => paste.code).filter((code): code is string => Boolean(code))
  );
  const orphans = codes.filter(code => !embedded.has(code));

  const result: (string | undefined)[] = pastes.map(paste => paste.code);
  const withoutCode: number[] = [];
  pastes.forEach((paste, index) => {
    if (!paste.code) withoutCode.push(index);
  });

  // Atribui na ordem enquanto houver órfãos disponíveis
  withoutCode.forEach((index, position) => {
    if (position < orphans.length) result[index] = orphans[position];
  });

  return result;
}
