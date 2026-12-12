export interface PasteRef {
  id: string;
  url: string;
  /**
   * Código de réplica encontrado na MESMA LINHA do link do paste.
   * Ex.: "His version: https://pokepast.es/xyz (8PCN0ATV5T)" → 8PCN0ATV5T
   * pertence a este time (regra genérica, vale para qualquer descrição).
   */
  code?: string;
  /** Nome do time na descrição ("Specs Pult", "Magania Latias"…). */
  label?: string;
}

/** Código de réplica solto na descrição, com o nome do time quando houver. */
export interface CodeEntry {
  code: string;
  label?: string;
}

export interface ExtractedRefs {
  pastes: PasteRef[];
  /** Códigos soltos (sem PokéPaste na mesma linha), na ordem da descrição. */
  codes: string[];
  /** Mesma lista de `codes`, com o nome do time de cada linha. */
  codeEntries: CodeEntry[];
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
const PASTE_TEST_RE = /pokepast\.es\//i;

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
  'SHOWDOWN', 'TOURNAMENT', 'RESULTS', 'GAME',
]);

const isValidCode = (value: string): boolean =>
  /^[A-Z0-9]{6,10}$/.test(value) && !CODE_BLOCKLIST.has(value);

/**
 * Palavras que descrevem a LINHA ("Rental Code", "Paste", "His version"…),
 * não o time. Elas são removidas do rótulo para sobrar só o nome do time.
 */
const GENERIC_LABEL_WORDS = new Set([
  'team', 'teams', 'time', 'times', 'rental', 'rentals', 'code', 'codes',
  'replica', 'replicas', 'código', 'codigo', 'códigos', 'codigos', 'paste',
  'pastes', 'pokepaste', 'version', 'versão', 'versao', 'build', 'my', 'his',
  'her', 'their', 'our', 'your', 'the', 'a', 'an', 'of', 'for', 'with', 'and',
]);

/**
 * Nome do time que veio antes de um link/código na mesma linha.
 * Ex.: "Specs Pult: YV6MNB8XNF" → "Specs Pult"
 *      "Rental Code: 8M0BTF"   → undefined (só descreve a linha)
 */
function cleanLabel(raw: string): string | undefined {
  const label = raw
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[[\]{}]/g, ' ')
    .replace(/[:\-–—=]+\s*$/, '')
    .trim();
  if (!label) return undefined;
  const words = label
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(word => word && !GENERIC_LABEL_WORDS.has(word));
  return words.length > 0 ? words.join(' ') : undefined;
}

/** Normaliza um nome de time para comparação ("Beat up Pult" → "beat pult"). */
export function normalizeLabel(label: string | undefined): string {
  if (!label) return '';
  return label
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(word => word && !GENERIC_LABEL_WORDS.has(word))
    .join(' ');
}

/**
 * Procura a linha de crédito do criador do time ("Criador da Equipe: https://x.com/...")
 * sem confundir com crédito de miniatura/arte.
 */
const CREATOR_LINE_RE = /\b(?:criador(?:\s+da\s+equipe)?|criad[oa](?:\s+por)?|creator|created\s+by|team\s+by|feito\s+por|autor(?:\s+do\s+time)?)\b\s*[:\-–]?\s*(https?:\/\/[^\s]+)/i;

/**
 * Extrai de uma descrição de vídeo:
 * - links de PokéPaste (composição completa do time), incluindo o código de
 *   réplica que apareça na MESMA LINHA do link (quando houver)
 * - códigos de rental do SV (metadado), inclusive no formato "Nome: CÓDIGO"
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
      // Nome do time = texto antes do primeiro link da linha
      const beforeLink = line.slice(0, match.index).replace(/[:\-–—=]+\s*$/, '').trim();
      const label = cleanLabel(beforeLink);
      pastes.push({
        id,
        url: `https://pokepast.es/${id}`,
        ...(code ? { code } : {}),
        ...(label ? { label } : {}),
      });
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
  const codeEntries: CodeEntry[] = [];
  const seenCodes = new Set<string>();
  const pushCode = (code: string, label?: string) => {
    if (!isValidCode(code) || seenCodes.has(code)) return;
    seenCodes.add(code);
    codeEntries.push({ code, ...(label ? { label } : {}) });
  };

  for (const rawLine of description.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    // Linha com PokéPaste: o código dela (se houver) já foi atribuído ao paste
    if (PASTE_TEST_RE.test(line)) continue;

    // Remove URLs: um token dentro de uma URL nunca é código de rental
    const withoutUrls = line.replace(/https?:\/\/\S+/g, ' ').trim();

    // Linha inteira é um código (ex.: "8M0BTF" sozinho na linha)
    if (/^[A-Z0-9]{6,10}$/.test(withoutUrls)) {
      pushCode(withoutUrls);
      continue;
    }

    // Linha menciona rental/código/réplica (ex.: "Rental Code: 8M0BTF")
    const hasKeyword = /(?:rental|r[eé]plica|c[oó]digo|code)/i.test(line);

    // Formato "Nome do time: CÓDIGO" (ex.: "Specs Pult: YV6MNB8XNF").
    // Códigos reais têm ao menos um dígito (ou 10 caracteres); isso evita
    // confundir créditos em caixa alta ("Thumbnail: KUREIRO") com código.
    for (const match of withoutUrls.matchAll(/\b([A-Z0-9]{6,10})\b/g)) {
      const token = match[1];
      if (!isValidCode(token)) continue;
      const looksLikeCode = /\d/.test(token) || token.length >= 10;
      if (!hasKeyword && !looksLikeCode) continue;

      const before = withoutUrls.slice(0, match.index);
      // Sem a palavra "code/rental", só aceita quando o código vem depois de
      // um separador de rótulo (evita pegar CAIXA ALTA no meio de uma frase).
      if (!hasKeyword && !/[:\-–—=]\s*$/.test(before)) continue;

      pushCode(token, cleanLabel(before));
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
    codes: codeEntries.map(entry => entry.code),
    codeEntries,
    shortLinks,
    tweets,
    ...(creatorUrl ? { creatorUrl } : {}),
  };
}

/**
 * Pareia códigos de rental com os PokéPastes de forma genérica:
 *
 *  1. Código da MESMA LINHA do paste (PasteRef.code) já pertence àquele time.
 *  2. Código solto com o MESMO NOME do time de um paste sem código.
 *  3. Se sobrarem apenas códigos sem nome e a quantidade bater, pareia na
 *     ordem (caso clássico: código no topo + 1 paste).
 *
 * Nunca "chuta" que um código com nome de time pertence a um paste de outro
 * time só porque a quantidade de linhas bate (ex.: descrição que mistura
 * pastes e códigos de times diferentes). Nesses casos o código continua sendo
 * um time separado.
 */
export function pairCodesWithPastes(
  pastes: PasteRef[],
  codes: (string | CodeEntry)[]
): (string | undefined)[] {
  const entries: CodeEntry[] = codes.map(entry =>
    typeof entry === 'string' ? { code: entry } : entry
  );
  const embedded = new Set(
    pastes.map(paste => paste.code).filter((code): code is string => Boolean(code))
  );
  const remaining = entries.filter(entry => !embedded.has(entry.code));

  const result: (string | undefined)[] = pastes.map(paste => paste.code);
  const withoutCode: number[] = [];
  pastes.forEach((paste, index) => {
    if (!paste.code) withoutCode.push(index);
  });

  // 1) Mesmo nome de time (quando os dois lados têm rótulo)
  for (const index of [...withoutCode]) {
    const label = normalizeLabel(pastes[index].label);
    if (!label) continue;
    const match = remaining.findIndex(entry => normalizeLabel(entry.label) === label);
    if (match === -1) continue;
    result[index] = remaining[match].code;
    remaining.splice(match, 1);
    withoutCode.splice(withoutCode.indexOf(index), 1);
  }

  // 2) Ordem apenas quando o que sobrou não tem nome (bloco "Codes:" solto)
  if (
    withoutCode.length > 0 &&
    withoutCode.length === remaining.length &&
    remaining.every(entry => !normalizeLabel(entry.label))
  ) {
    withoutCode.forEach((index, position) => {
      result[index] = remaining[position].code;
    });
  }

  return result;
}

/**
 * Códigos que NÃO pertencem a nenhum PokéPaste — os times que dependem dos
 * prints das abas extraídos do vídeo.
 */
export function unpairedCodeEntries(refs: ExtractedRefs): CodeEntry[] {
  const paired = new Set(
    pairCodesWithPastes(refs.pastes, refs.codeEntries).filter(
      (code): code is string => Boolean(code)
    )
  );
  return refs.codeEntries.filter(entry => !paired.has(entry.code));
}
