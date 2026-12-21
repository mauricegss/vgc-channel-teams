import type { Pokemon } from '../types';
import { displayNatureName, getNatureStatModifiers, getPokeIcon } from '../utils';

interface PokemonCardProps {
  poke: Pokemon;
}

const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const;

/**
 * Card de um Pokémon — sprite + nome + item, barra Ab/Nat, grade de EVs
 * colorida pela natureza (violeta = stat aumentado, azul = diminuído) e os
 * 4 movimentos em 2×2. Compacto no mobile para caberem 2 cards por linha e o
 * time inteiro (6) visível sem rolar um Pokémon por vez.
 */
const PokemonCard = ({ poke }: PokemonCardProps) => {
  const { plus, minus } = getNatureStatModifiers(poke.nature);
  const nature = displayNatureName(poke.nature);

  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-ink-700/70 bg-ink-850/80 p-2 transition-colors hover:border-ink-600 sm:gap-2 sm:p-3">
      {/* Cabeçalho: sprite + nome + item */}
      <div className="flex items-center gap-2 sm:gap-2.5">
        <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-ink-700/60 bg-ink-950/60 sm:h-10 sm:w-10">
          <img
            src={getPokeIcon(poke.name)}
            alt={poke.name}
            className="h-6 w-6 object-contain drop-shadow-md sm:h-8 sm:w-8"
            onError={e => {
              e.currentTarget.src = 'https://r2.limitlesstcg.net/pokemon/gen9/unown.png';
            }}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div
            className="truncate font-display text-[11.5px] font-bold leading-tight text-slate-100 sm:text-[13px]"
            title={poke.nickname ? `${poke.name} “${poke.nickname}”` : poke.name}
          >
            {poke.name || '???'}
            {poke.nickname && <span className="font-normal text-slate-400"> “{poke.nickname}”</span>}
          </div>
          <div
            className="truncate text-[9.5px] font-medium leading-tight text-amber-300/90 sm:text-[11px]"
            title={poke.item ? `@ ${poke.item}` : 'Sem item'}
          >
            {poke.item ? `@ ${poke.item}` : 'Sem item'}
          </div>
        </div>
      </div>

      {/* Habilidade & Natureza */}
      <div className="grid grid-cols-2 gap-1 rounded-lg border border-ink-700/60 bg-ink-900/80 px-1.5 py-1 text-[9px] sm:px-2 sm:text-[10px]">
        <div className="min-w-0 truncate" title={poke.ability || '-'}>
          <span className="mr-0.5 text-[7px] font-bold uppercase tracking-wider text-slate-500 sm:mr-1 sm:text-[8px]">
            Ab:
          </span>
          <span className="font-medium text-slate-300">{poke.ability || '-'}</span>
        </div>
        <div className="min-w-0 truncate text-right" title={nature}>
          <span className="mr-0.5 text-[7px] font-bold uppercase tracking-wider text-slate-500 sm:mr-1 sm:text-[8px]">
            Nat:
          </span>
          <span className="font-medium text-indigo-300">{nature}</span>
        </div>
      </div>

      {/* EVs — grade de 6 colunas com cores da natureza */}
      <div className="grid grid-cols-6 gap-0.5 sm:gap-1">
        {STATS.map(stat => {
          const isPlus = plus === stat;
          const isMinus = minus === stat;
          const val = poke.evs[stat] || 0;
          return (
            <div
              key={stat}
              className={`rounded-md border px-0 py-0.5 text-center sm:px-0.5 sm:py-1 ${
                isPlus
                  ? 'border-violet-700/60 bg-violet-950/40'
                  : isMinus
                    ? 'border-blue-700/60 bg-blue-950/40'
                    : val > 0
                      ? 'border-ink-600/80 bg-ink-900/90'
                      : 'border-ink-700/40 bg-ink-900/40'
              }`}
            >
              <div
                className={`text-[7px] font-bold uppercase leading-none ${
                  isPlus ? 'text-violet-400' : isMinus ? 'text-blue-400' : 'text-slate-500'
                }`}
              >
                {stat}
              </div>
              <div
                className={`mt-0.5 font-mono text-[9px] font-bold leading-tight sm:text-[10px] ${
                  isPlus
                    ? 'text-violet-300'
                    : isMinus
                      ? 'text-blue-300'
                      : val > 0
                        ? 'text-slate-200'
                        : 'text-slate-600'
                }`}
              >
                {val}
                {isPlus ? '+' : isMinus ? '-' : ''}
              </div>
            </div>
          );
        })}
      </div>

      {/* Movimentos — grade 2×2 */}
      <div className="grid grid-cols-2 gap-1 border-t border-ink-700/60 pt-1.5">
        {[0, 1, 2, 3].map(slot => (
          <div
            key={slot}
            title={poke.moves[slot] || ''}
            className="truncate rounded border border-ink-700/70 bg-ink-900/80 px-1 py-0.5 text-center text-[9px] font-medium leading-tight text-slate-200 sm:px-1.5 sm:py-1 sm:text-[10px]"
          >
            {poke.moves[slot] || '-'}
          </div>
        ))}
      </div>
    </div>
  );
};

export default PokemonCard;
