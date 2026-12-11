/**
 * Teste da saída antecipada da busca profunda (rssCoversWindow).
 * Uso: npx tsx scripts/test-window.ts
 */
import { rssCoversWindow } from '../lib/youtube';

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

console.log('─'.repeat(50));
if (failed > 0) {
  console.log(`${failed} teste(s) falharam`);
  process.exit(1);
}
console.log('Todos os testes passaram ✓');
