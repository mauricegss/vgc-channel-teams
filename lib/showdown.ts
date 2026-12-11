import type { Pokemon, Stats } from './types';

const emptyStats = (): Stats => ({ hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 });

const statAliases: Record<string, keyof Stats> = {
  hp: 'hp',
  atk: 'atk',
  attack: 'atk',
  def: 'def',
  defense: 'def',
  spa: 'spa',
  spatk: 'spa',
  'sp.atk': 'spa',
  'sp atk': 'spa',
  spd: 'spd',
  spdef: 'spd',
  'sp.def': 'spd',
  'sp def': 'spd',
  spe: 'spe',
  speed: 'spe',
};

const parseEvLine = (line: string): Stats => {
  const evs = emptyStats();
  const evText = line.replace(/^EVs:\s*/i, '');
  evText.split('/').forEach(part => {
    const match = part.trim().match(/^(\d+)\s+(.+)$/);
    if (!match) return;
    const value = Number(match[1]);
    const statKey = statAliases[match[2].toLowerCase().replace(/\s+/g, ' ').trim()];
    if (statKey) evs[statKey] = value;
  });
  return evs;
};

const normalizePokemonName = (name: string): string =>
  name.replace(/\s+\((M|F)\)$/i, '').trim();

/**
 * Converte o texto Showdown de um PokéPaste no formato Pokemon do app.
 * Reaproveita a lógica do projeto vgc-team-space.
 */
export const parsePokepaste = (input: string): Pokemon[] => {
  return input
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map(block => block.trim())
    .filter(Boolean)
    .map(block => {
      const lines = block.split('\n').map(line => line.trim()).filter(Boolean);
      const header = lines[0] || '';
      const [rawName, ...itemParts] = header.split('@');
      const pokemon: Pokemon = {
        name: normalizePokemonName(rawName.trim()),
        item: itemParts.join('@').trim(),
        ability: '',
        moves: [],
        evs: emptyStats(),
        nature: '',
      };

      lines.slice(1).forEach(line => {
        if (/^Ability:/i.test(line)) {
          pokemon.ability = line.replace(/^Ability:\s*/i, '').trim();
        } else if (/^EVs:/i.test(line)) {
          pokemon.evs = parseEvLine(line);
        } else if (/ Nature$/i.test(line)) {
          pokemon.nature = line.replace(/\s+Nature$/i, '').trim();
        } else if (line.startsWith('-')) {
          pokemon.moves.push(line.replace(/^-\s*/, '').trim());
        }
      });

      pokemon.moves = pokemon.moves.slice(0, 4);
      while (pokemon.moves.length < 4) pokemon.moves.push('');
      return pokemon;
    })
    .filter(pokemon => pokemon.name)
    .slice(0, 6);
};
