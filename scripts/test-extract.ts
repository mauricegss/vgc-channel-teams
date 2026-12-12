/**
 * Teste da extração genérica de referências + pareamento paste ↔ código.
 * Uso: npx tsx scripts/test-extract.ts
 */
import { extractRefs, pairCodesWithPastes, unpairedCodeEntries } from '../lib/extract';

let failed = 0;
const expect = (label: string, actual: unknown, wanted: unknown) => {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed++;
  console.log(
    `${ok ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${ok ? '' : ` (esperado ${JSON.stringify(wanted)})`}`
  );
};

// ---------------------------------------------------------------------------
// Caso real: "I won a lot of games with Mega Heatran" (CybertronVGC)
// 2 times — o segundo com o PRÓPRIO código na linha do paste (8PCN0ATV5T)
// ---------------------------------------------------------------------------
const HEATRAN = `W9GY2UQ8G6
Team Creator: Me!
Paste: https://pokepast.es/0f23b87d1b8ea5f5
Inspiration from: https://x.com/_Ghira_
His version: https://pokepast.es/e6d09992e712298b (8PCN0ATV5T)
Thumbnail credits: https://x.com/OmgItsBarry_`;

const heatran = extractRefs(HEATRAN);
console.log('— Mega Heatran (2 times) —');
expect('qtd de pastes', heatran.pastes.length, 2);
expect('paste 1 id', heatran.pastes[0]?.id, '0f23b87d1b8ea5f5');
expect('paste 1 sem código na linha', heatran.pastes[0]?.code, undefined);
expect('paste 2 id', heatran.pastes[1]?.id, 'e6d09992e712298b');
expect('paste 2 com código próprio', heatran.pastes[1]?.code, '8PCN0ATV5T');
expect('código órfão (linha isolada)', heatran.codes, ['W9GY2UQ8G6']);
expect('criador da equipe', heatran.creatorUrl, undefined); // "Team Creator: Me!" não é URL
expect(
  'pareamento final',
  pairCodesWithPastes(heatran.pastes, heatran.codes),
  ['W9GY2UQ8G6', '8PCN0ATV5T']
);

// ---------------------------------------------------------------------------
// Caso clássico: 1 paste + 1 código isolado
// ---------------------------------------------------------------------------
const DONDOZO = `Dondozo team used in today's video!

Rental Code: J71RJ9N7D8

Team Creator: https://x.com/queirozeco
Paste: https://pokepast.es/9002e5c63c4bc0ba`;

const dondozo = extractRefs(DONDOZO);
console.log('\n— Dondozo (1 time) —');
expect('qtd de pastes', dondozo.pastes.length, 1);
expect('código órfão', dondozo.codes, ['J71RJ9N7D8']);
expect('pareamento', pairCodesWithPastes(dondozo.pastes, dondozo.codes), ['J71RJ9N7D8']);

// ---------------------------------------------------------------------------
// Vídeo com código no topo + 2 pastes (1º time usa o código isolado)
// ---------------------------------------------------------------------------
const MULTI = `8M0BTF
Paste A: https://pokepast.es/aaaa1111
Paste B: https://pokepast.es/bbbb2222 (ZZ9K8M7N6L)`;

const multi = extractRefs(MULTI);
console.log('\n— 2 times, código no topo + código embutido —');
expect('qtd de pastes', multi.pastes.length, 2);
expect('paste B com código', multi.pastes[1]?.code, 'ZZ9K8M7N6L');
expect('código órfão', multi.codes, ['8M0BTF']);
expect(
  'pareamento',
  pairCodesWithPastes(multi.pastes, multi.codes),
  ['8M0BTF', 'ZZ9K8M7N6L']
);

// ---------------------------------------------------------------------------
// Linha com keyword não pode duplicar o código do paste
// ---------------------------------------------------------------------------
const KEYWORD = `Rental code for his version: https://pokepast.es/cccc3333 (QQ11WW22EE)`;

const keyword = extractRefs(KEYWORD);
console.log('\n— linha com keyword + paste —');
expect('paste com código embutido', keyword.pastes[0]?.code, 'QQ11WW22EE');
expect('sem código duplicado', keyword.codes, []);
expect(
  'pareamento',
  pairCodesWithPastes(keyword.pastes, keyword.codes),
  ['QQ11WW22EE']
);

// ---------------------------------------------------------------------------
// Link encurtado escondendo um PokéPaste (caso Regirock)
// ---------------------------------------------------------------------------
const REGIROCK = `YG2WQAS7NM
Criador da Equipe: https://x.com/MattyiVGC
Colar: https://t.co/qjVs4XsDkx
Resultados do Torneio: https://play.limitlesstcg.com/tournam...
Créditos da Miniatura: https://x.com/OmgItsBarry_`;

const regirock = extractRefs(REGIROCK);
console.log('\n— Regirock (t.co) —');
expect('sem paste direto', regirock.pastes.length, 0);
expect('código isolado', regirock.codes, ['YG2WQAS7NM']);
expect('link encurtado capturado', regirock.shortLinks, ['https://t.co/qjVs4XsDkx']);
expect('criador', regirock.creatorUrl, 'https://x.com/MattyiVGC');

// ---------------------------------------------------------------------------
// Tweet com prints do time (caso TheBattleRoom: "Team: <tweet>" + código)
// ---------------------------------------------------------------------------
const BATTLE = `Team: https://x.com/zeen172M/status/2128448375624454474
Code: JSNQBK3FW6`;

const battle = extractRefs(BATTLE);
console.log('\n— TheBattleRoom (tweet prints) —');
expect('tweet capturado', battle.tweets, ['https://x.com/zeen172M/status/2128448375624454474']);
expect('código isolado', battle.codes, ['JSNQBK3FW6']);
expect('sem paste direto', battle.pastes.length, 0);
expect('linha "Team:" não vira criador', battle.creatorUrl, undefined);

// Tweet duplicado + tweet com pontuação final
const DUP = `Team: https://x.com/zeen172M/status/2128448375624454474
Veja também: https://x.com/outro/status/1234567890123456789.`;
const dup = extractRefs(DUP);
console.log('\n— tweets deduplicados + pontuação —');
expect('sem duplicata', dup.tweets, [
  'https://x.com/zeen172M/status/2128448375624454474',
  'https://x.com/outro/status/1234567890123456789',
]);

// ---------------------------------------------------------------------------
// Descrição mista (pastes + times "Nome: CÓDIGO" + código embutido)
// Não pode roubar códigos de times separados para preencher outros pastes
// ---------------------------------------------------------------------------
const MIXED = `Teams:
Specs Pult: YV6MNB8XNF
Beat up Pult Terrakion: UJ2HP189U6
Band Pult: https://pokepast.es/9cf9a249be2ce9b5
Mamoswine: https://pokepast.es/c60eeb3654954ce1
Meganium Latias: https://pokepast.es/1e83660604e31571 (335663PKHB)
Baxcalibur: GPWRJ7LGFG
AV Bax Snow: https://pokepast.es/91073bf09cb99fe0
Thumbnail: https://x.com/KUREIRO_Natsuhi
Sponsor: STREAMLABS`;

const mixed = extractRefs(MIXED);
console.log('\n— descrição mista (pastes + códigos rotulados) —');
expect('qtd de pastes', mixed.pastes.length, 4);
expect('códigos só de times sem paste', mixed.codes, ['YV6MNB8XNF', 'UJ2HP189U6', 'GPWRJ7LGFG']);
expect(
  'pareamento preserva só o código embutido (não rouba os outros)',
  pairCodesWithPastes(mixed.pastes, mixed.codeEntries),
  [undefined, undefined, '335663PKHB', undefined]
);
expect(
  'códigos não pareados mantêm os nomes',
  unpairedCodeEntries(mixed),
  [
    { code: 'YV6MNB8XNF', label: 'specs pult' },
    { code: 'UJ2HP189U6', label: 'beat up pult terrakion' },
    { code: 'GPWRJ7LGFG', label: 'baxcalibur' },
  ]
);

// Código rotulado com o MESMO nome de um paste sem código → pareia pelo nome
const LABELED_MATCH = `Team Alpha: https://pokepast.es/1111aaaa
Team Beta: Z9X8C7V6B5
Alpha: A1S2D3F4G5`;
const labeled = extractRefs(LABELED_MATCH);
console.log('\n— pareamento por nome exato —');
expect(
  'casa Alpha com Team Alpha e preserva Team Beta separado',
  pairCodesWithPastes(labeled.pastes, labeled.codeEntries),
  ['A1S2D3F4G5']
);
expect('sobra só Beta sem paste', unpairedCodeEntries(labeled), [{ code: 'Z9X8C7V6B5', label: 'beta' }]);

console.log('─'.repeat(50));
if (failed > 0) {
  console.log(`${failed} teste(s) falharam`);
  process.exit(1);
}
console.log('Todos os testes passaram ✓');
