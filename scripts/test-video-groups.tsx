/**
 * Teste do agrupamento de times por vídeo: um vídeo com vários times vira
 * um bloco (thumb/título uma vez) com blocos clicáveis de cada time.
 * Uso: npx tsx --tsconfig tsconfig.app.json scripts/test-video-groups.tsx
 * (o --tsconfig é obrigatório: só o tsconfig.app.json define "jsx": "react-jsx")
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import TeamPanel from '../src/components/TeamPanel';
import type { ReceivedTeam } from '../src/types';

const makeTeam = (id: string, videoId: string, title: string): ReceivedTeam => ({
  id,
  videoId,
  videoTitle: title,
  videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
  thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  channelName: 'Canal Teste',
  channelId: 'UC123',
  publishedAt: '2026-12-11T17:00:00+00:00',
  rentalCode: `CODE${id}`,
  team: [{ name: 'Tatsugiri-Curly', item: '', ability: '', moves: [], evs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 } }],
  extractedAt: '2026-12-11T17:00:00+00:00',
});

const teams: ReceivedTeam[] = [
  makeTeam('t1', 'videoA', 'Video A — multi'),
  makeTeam('t2', 'videoA', 'Video A — multi'),
  makeTeam('t3', 'videoA', 'Video A — multi'),
  makeTeam('t4', 'videoB', 'Video B — single'),
];

const html = renderToStaticMarkup(
  createElement(TeamPanel, {
    variant: 'feed',
    teams,
    loading: false,
    favoriteIds: new Set<string>(['t2']),
    onSelect: () => {},
    onToggleFavorite: () => {},
  })
);

const count = (needle: string) => html.split(needle).length - 1;
const checks: [string, boolean, string][] = [
  ['título do vídeo multi aparece 1x', count('Video A — multi') === 1, `=${count('Video A — multi')}`],
  ['título do vídeo single aparece 1x', count('Video B — single') === 1, `=${count('Video B — single')}`],
  ['badge "3 times"', html.includes('3 times'), ''],
  ['3 blocos de time no vídeo', count('CODEt1') === 1 && count('CODEt2') === 1 && count('CODEt3') === 1, ''],
  ['favorito ⭐ no bloco t2', html.includes('⭐'), ''],
  ['card único continua com thumb', count('i.ytimg.com/vi/videoB') === 1, ''],
  ['thumb do vídeo multi só 1x', count('i.ytimg.com/vi/videoA') === 1, `=${count('i.ytimg.com/vi/videoA')}`],
];

let failed = 0;
for (const [label, ok, extra] of checks) {
  if (!ok) failed++;
  console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : ` ${extra}`}`);
}
console.log('─'.repeat(50));
console.log(failed === 0 ? 'Todos os testes passaram ✓' : `${failed} teste(s) falharam`);
if (failed > 0) {
  console.log(html.slice(0, 2000));
  process.exit(1);
}
