/**
 * Teste do mapeamento de ícones (megas → espécie base).
 * Uso: npx tsx scripts/test-icons.ts
 */
import { getPokeIcon } from '../src/utils';

const PREFIX = 'https://r2.limitlesstcg.net/pokemon/gen9/';

const cases: [name: string, expected: string][] = [
  // megas → espécie base (Limitless não tem arte de todos os megas)
  ['Charizard-Mega-Y', 'charizard.png'],
  ['Charizard-Mega-X', 'charizard.png'],
  ['Froslass-Mega', 'froslass.png'],
  ['charizard-mega-y', 'charizard.png'],
  // floette → eternal flower (floette-mega.png é placeholder 404 no Limitless)
  ['Floette-Mega', 'floette-eternal.png'],
  ['Floette', 'floette-eternal.png'],
  ['floette', 'floette-eternal.png'],
  ['Floette-Eternal', 'floette-eternal.png'],
  // nomes normais não podem ser afetados
  ['Gholdengo', 'gholdengo.png'],
  ['Ogerpon-Hearthflame', 'ogerpon-hearthflame.png'],
  ['Ninetales-Alola', 'ninetales-alola.png'],
  // Tatsugiri: tatsugiri-curly.png é 404 no Limitless → volta pro arquivo base
  ['Tatsugiri-Curly', 'tatsugiri.png'],
  ['Tatsugiri', 'tatsugiri.png'],
  ['Tatsugiri-Stretchy', 'tatsugiri-stretchy.png'],
  ['Tatsugiri-Droopy', 'tatsugiri-droopy.png'],
  // Mega-Z (Pokémon Champions) → espécie base, igual aos outros megas
  ['Absol-Mega-Z', 'absol.png'],
  ['Garchomp-Mega-Z', 'garchomp.png'],
  ['Raichu', 'raichu.png'],
];

let failed = 0;
for (const [name, expected] of cases) {
  const url = getPokeIcon(name);
  const ok = url === `${PREFIX}${expected}`;
  if (!ok) failed++;
  console.log(`${ok ? '✓' : '✗'} ${name} → ${url.replace(PREFIX, '')}${ok ? '' : ` (esperado ${expected})`}`);
}

console.log('─'.repeat(50));
if (failed > 0) {
  console.log(`${failed} teste(s) falharam`);
  process.exit(1);
}
console.log('Todos os testes passaram ✓');
