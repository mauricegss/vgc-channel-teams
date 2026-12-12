/**
 * Teste da saída antecipada da busca profunda (rssCoversWindow).
 * Uso: npx tsx scripts/test-window.ts
 */
import { rssCoversWindow } from '../lib/youtube';
import { buildTeamWindows, buildTeamWindowsForRefs } from '../lib/videoframes';

let failed = 0;
const expect = (label: string, actual: unknown, wanted: unknown) => {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed++;
  console.log(
    `${ok ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${ok ? '' : ` (esperado ${JSON.stringify(wanted)})`}`
  );
};

const SINCE = '2026-12-02';

// RSS vai até antes do início da janela → cobre tudo (caso CybertronVGC)
expect(
  'RSS cobre a janela → pula busca profunda',
  rssCoversWindow(
    [
      { publishedAt: '2026-12-11T01:15:21+00:00' },
      { publishedAt: '2026-12-05T00:19:42+00:00' },
      { publishedAt: '2026-11-25T12:00:00+00:00' }, // mais antigo < since
    ],
    SINCE
  ),
  true
);

// RSS para NOVO da janela (canal de muito volume) → busca profunda roda
expect(
  'RSS não cobre → busca profunda roda',
  rssCoversWindow(
    [
      { publishedAt: '2026-12-11T01:15:21+00:00' },
      { publishedAt: '2026-12-08T00:00:00+00:00' },
      { publishedAt: '2026-12-05T00:00:00+00:00' }, // mais antigo > since
    ],
    SINCE
  ),
  false
);

// Limite exato: item mais antigo == início da janela → cobre
expect(
  'limite exato (== since) → cobre',
  rssCoversWindow([{ publishedAt: '2026-12-02T00:00:00+00:00' }], SINCE),
  true
);

// Sem janela configurada → nunca pula (busca profunda é a regra)
expect(
  'since=null → não pula',
  rssCoversWindow([{ publishedAt: '2026-11-01T00:00:00+00:00' }], null),
  false
);

// RSS vazio → não pula (não dá para garantir cobertura)
expect('RSS vazio → não pula', rssCoversWindow([], SINCE), false);

// Data inválida num item é ignorada (não contamina o mínimo)
expect(
  'data inválida ignorada',
  rssCoversWindow(
    [
      { publishedAt: 'not-a-date' },
      { publishedAt: '2026-11-20T00:00:00+00:00' },
    ],
    SINCE
  ),
  true
);

// Todas as datas inválidas → não pula
expect(
  'todas inválidas → não pula',
  rssCoversWindow([{ publishedAt: 'x' }, { publishedAt: 'y' }], SINCE),
  false
);

// --- Trechos de time (lib/videoframes.ts) ---
const chapterVideo = [
  '0:00 Team Breakdown',
  '3:09 Game 1 Vs Mega Charizard Y',
  '7:17 Game 2 Vs Mega Froslass',
].join('\n');
expect(
  'capítulo "Team Breakdown" → 1 trecho que termina no próximo capítulo',
  buildTeamWindows(chapterVideo),
  [{ start: 0, end: 189, label: 'Team Breakdown' }]
);

const compilation = [
  '0:00 Introduction',
  '1:07 Mega Heatran',
  '4:13 Mega Tatsugiri',
  '8:52 Mega Baxcalibur',
].join('\n');
expect(
  'compilação → 1 trecho por capítulo (introdução ignorada)',
  buildTeamWindows(compilation),
  [
    { start: 67, end: 253, label: 'Mega Heatran' },
    { start: 253, end: 532, label: 'Mega Tatsugiri' },
    { start: 532, end: 772, label: 'Mega Baxcalibur' },
  ]
);

expect(
  'sem capítulos → começo do vídeo (240s)',
  buildTeamWindows('descrição qualquer sem timestamps'),
  [{ start: 0, end: 240 }]
);

expect(
  'poucos capítulos sem "team" → janela padrão',
  buildTeamWindows('0:00 Intro\n2:00 Jogo 1'),
  [{ start: 0, end: 240 }]
);

const mixedVideo = [
  'Teams:',
  'Specs Pult: YV6MNB8XNF',
  'Beat up Pult Terrakion: UJ2HP189U6',
  'Band Pult: https://pokepast.es/9cf9a249be2ce9b5',
  'Meganium Latias: https://pokepast.es/1e83660604e31571 (335663PKHB)',
  'Baxcalibur: GPWRJ7LGFG',
  'AV Bax Snow: https://pokepast.es/91073bf09cb99fe0',
  '',
  '0:00 Intro',
  '0:29 Dragapult',
  '4:46 Choice Specs Pult Team',
  '5:51 Beat up Pult plus Terrakion Team',
  '6:33 Choice Band Pult Team',
  '16:08 Sample Meganium Team Ft Latias',
  '25:00 Baxcalibur',
  '26:49 Sample Baxcalibur Teams',
  '30:54 Mudsdale',
].join('\n');

expect(
  'vídeo misto → cada código sem paste vai para o capítulo do seu time',
  buildTeamWindowsForRefs(mixedVideo),
  [
    { start: 286, end: 351, label: 'Choice Specs Pult Team' },
    { start: 351, end: 393, label: 'Beat up Pult plus Terrakion Team' },
    { start: 1609, end: 1854, label: 'Sample Baxcalibur Teams' },
  ]
);

const mixedWithPaired = [
  'Alpha: https://pokepast.es/1111aaaa',
  'Beta: Z9X8C7V6B5',
  'Alpha: A1S2D3F4G5',
  '',
  '0:00 Intro',
  '1:00 Alpha Team',
  '3:00 Beta Team',
  '5:00 Outro',
].join('\n');

expect(
  'código pareado mantém o índice com skip=true e só varre o time sem paste',
  buildTeamWindowsForRefs(mixedWithPaired),
  [
    { start: 180, end: 300, label: 'Beta Team' },
    { start: 0, end: 0, skip: true },
  ]
);

console.log('─'.repeat(50));
if (failed > 0) {
  console.log(`${failed} teste(s) falharam`);
  process.exit(1);
}
console.log('Todos os testes passaram ✓');
