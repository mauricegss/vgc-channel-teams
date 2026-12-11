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
};

export const getPokeIcon = (name: string): string => {
  if (!name) return `${ICON_PREFIX}unown.png`;
  const cleaned = name.toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
  // O Limitless não tem arte de alguns megas → espécie base
  // (ex.: Charizard-Mega-Y → charizard, Froslass-Mega → froslass)
  const withoutMega = cleaned.replace(/-mega(-[xy])?$/, '') || cleaned;
  // Aliases (ex.: floette → floette-eternal)
  const sanitized = ICON_ALIASES[withoutMega] ?? withoutMega;
  return `${ICON_PREFIX}${sanitized}.png`;
};

export const displayNatureName = (nature?: string): string => nature?.trim() || 'Neutro';

export const formatDate = (iso: string): string => {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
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
