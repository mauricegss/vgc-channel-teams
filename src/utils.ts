export const getPokeIcon = (name: string): string => {
  if (!name) return 'https://r2.limitlesstcg.net/pokemon/gen9/unown.png';
  const sanitized = name.toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
  return `https://r2.limitlesstcg.net/pokemon/gen9/${sanitized}.png`;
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
