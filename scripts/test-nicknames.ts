/**
 * Teste do parser de cabeçalho de Pokémon (apelidos + espécie para ícones).
 * Uso: npx tsx scripts/test-nicknames.ts
 */
import { parsePokepaste } from '../lib/showdown';

const SAMPLE = `MALKHUT (Froslass) (F) @ Froslassite
Ability: Cursed Body
Level: 50
EVs: 4 HP / 252 SpA / 252 Spe
Timid Nature
IVs: 0 Atk
- Shadow Ball
- Icy Wind
- Destiny Bond
- Willow-Wisp

NOT FAIR (Sneasler) (F) @ Grassy Seed
Ability: Unburden
Level: 50
EVs: 4 HP / 252 Atk / 252 Spe
Jolly Nature
- Close Combat
- Dire Claw
- Fake Out
- Swords Dance

Gholdengo @ Choice Scarf
Ability: Good as Gold
Level: 50
EVs: 4 HP / 252 SpA / 252 Spe
Timid Nature
- Make It Rain
- Shadow Ball
- Dazzling Gleam
- Trick

Heatran (M) @ Leftovers
Ability: Flame Body
Level: 50
EVs: 252 HP / 4 SpD / 252 Spe
Calm Nature
- Magma Storm
- Earth Power
- Taunt
- Stealth Rock

Ogerpon-Hearthflame @ Hearthflame Mask
Ability: Mold Breaker
Level: 50
EVs: 4 HP / 252 Atk / 252 Spe
Jolly Nature
- Ivy Cudgel
- Horn Leech
- Follow Me
- Spiky Shield

Tatsugiri-Droopy @ Sitrus Berry
Ability: Commanding
Level: 50
EVs: 252 HP / 4 Def / 252 Spe
Timid Nature
- Muddy Water
- Draco Meteor
- Icy Wind
- Detect
`;

const team = parsePokepaste(SAMPLE);
let failed = 0;

const expect = (label: string, actual: unknown, wanted: unknown) => {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed++;
  console.log(`${ok ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${ok ? '' : ` (esperado ${JSON.stringify(wanted)})`}`);
};

expect('total de Pokémon', team.length, 6);
expect('apelido 1 → espécie', team[0]?.name, 'Froslass');
expect('apelido 1 → nickname', team[0]?.nickname, 'MALKHUT');
expect('apelido 1 → item', team[0]?.item, 'Froslassite');
expect('apelido 2 → espécie', team[1]?.name, 'Sneasler');
expect('apelido 2 → nickname', team[1]?.nickname, 'NOT FAIR');
expect('sem apelido → espécie', team[2]?.name, 'Gholdengo');
expect('sem apelido → sem nickname', team[2]?.nickname, undefined);
expect('só gênero → espécie', team[3]?.name, 'Heatran');
expect('só gênero → sem nickname', team[3]?.nickname, undefined);
expect('forma com hífen', team[4]?.name, 'Ogerpon-Hearthflame');
expect('forma + gênero', team[5]?.name, 'Tatsugiri-Droopy');

console.log('─'.repeat(50));
if (failed > 0) {
  console.log(`${failed} teste(s) falharam`);
  process.exit(1);
}
console.log('Todos os testes passaram ✓');
