const ICON_PREFIX = 'https://r2.limitlesstcg.net/pokemon/gen9/';

/**
 * Aliases de ícones: nomes sem arte própria no Limitless apontam para
 * uma imagem existente. Adicione aqui quando aparecer outro caso.
 * (Megas entram via remoção do sufixo, ver abaixo.)
 */
const ICON_ALIASES: Record<string, string> = {
  // No VGC, "floette" e "floette-mega" em pastes são o Eternal Flower
  // (floette-mega.png do Limitless é um placeholder 404)
  floette: 'floette-eternal',
  // Tatsugiri: o Limitless só tem arte do form Curly como tatsugiri.png
  // (tatsugiri-curly.png é 404) — droopy e stretchy têm arquivo próprio
  'tatsugiri-curly': 'tatsugiri',
};

export const getPokeIcon = (name: string): string => {
  if (!name) return `${ICON_PREFIX}unown.png`;
  const cleaned = name.toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
  // O Limitless não tem arte de alguns megas → espécie base
  // (ex.: Charizard-Mega-Y → charizard, Absol-Mega-Z → absol)
  const withoutMega = cleaned.replace(/-mega(-[xyz])?$/, '') || cleaned;
  // Aliases (ex.: floette → floette-eternal)
  const sanitized = ICON_ALIASES[withoutMega] ?? withoutMega;
  return `${ICON_PREFIX}${sanitized}.png`;
};

export const displayNatureName = (nature?: string): string => nature?.trim() || 'Neutro';

export type StatKey = 'hp' | 'atk' | 'def' | 'spa' | 'spd' | 'spe';

/**
 * Naturezas Pokémon → stat aumentado (+) e diminuído (−).
 * Usado para colorir os EVs no card (rose = +, blue = −), igual ao VGC Roster.
 */
const NATURE_MODIFIERS: Record<string, { plus: StatKey; minus: StatKey }> = {
  Lonely: { plus: 'atk', minus: 'def' },
  Brave: { plus: 'atk', minus: 'spe' },
  Adamant: { plus: 'atk', minus: 'spa' },
  Naughty: { plus: 'atk', minus: 'spd' },
  Bold: { plus: 'def', minus: 'atk' },
  Relaxed: { plus: 'def', minus: 'spe' },
  Impish: { plus: 'def', minus: 'spa' },
  Lax: { plus: 'def', minus: 'spd' },
  Timid: { plus: 'spe', minus: 'atk' },
  Hasty: { plus: 'spe', minus: 'def' },
  Jolly: { plus: 'spe', minus: 'spa' },
  Naive: { plus: 'spe', minus: 'spd' },
  Modest: { plus: 'spa', minus: 'atk' },
  Mild: { plus: 'spa', minus: 'def' },
  Quiet: { plus: 'spa', minus: 'spe' },
  Rash: { plus: 'spa', minus: 'spd' },
  Calm: { plus: 'spd', minus: 'atk' },
  Gentle: { plus: 'spd', minus: 'def' },
  Sassy: { plus: 'spd', minus: 'spe' },
  Careful: { plus: 'spd', minus: 'spa' },
  // Neutras (Hardy, Docile, Serious, Bashful, Quirky) → sem modificadores
};

export const getNatureStatModifiers = (
  nature?: string
): { plus: StatKey | null; minus: StatKey | null } => {
  const key = (nature ?? '').trim();
  return NATURE_MODIFIERS[key] ?? { plus: null, minus: null };
};

export const formatDate = (iso: string): string => {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
};

/**
 * URL de entrega do print. Os dados salvos usam `/frames/<arquivo>`, mas o
 * print é servido pela API (`/api/frames/<arquivo>`), que no Hub vira
 * `/api/channel-teams/frames/<arquivo>` — funciona local e na Vercel, onde
 * arquivos em `public/frames` não persistem.
 */
export const frameUrl = (url: string): string => {
  if (/^https?:\/\//i.test(url)) return url;
  const file = url.split('/').filter(Boolean).pop() ?? '';
  return `/api/frames/${encodeURIComponent(file)}`;
};

/** Rótulo completo do print a partir do nome do arquivo (Moves & More / Stats). */
export const frameLabel = (url: string): string => {
  if (url.includes('-moves')) return 'Moves & More';
  if (url.includes('-stats')) return 'Stats';
  return 'Print do time';
};

/** Rótulo curto do print, para overlays de miniatura. */
export const frameShortLabel = (url: string): string => {
  if (url.includes('-moves')) return 'Moves';
  if (url.includes('-stats')) return 'Stats';
  return 'Print';
};

/** "há 5 min", "há 2 h", "há 3 d" — para status de sincronização. */
export const formatRelative = (iso?: string): string => {
  if (!iso) return 'nunca';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'nunca';
  const diff = Date.now() - date.getTime();
  if (diff < 0) return 'agora';
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'agora mesmo';
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `há ${days} d`;
  return formatDate(iso);
};

export const formatDateTime = (iso?: string): string => {
  if (!iso) return 'nunca';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'nunca';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
};
