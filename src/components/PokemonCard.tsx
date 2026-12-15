import type { Pokemon } from '../types';
import { displayNatureName, getNatureStatModifiers, getPokeIcon } from '../utils';

interface PokemonCardProps {
  poke: Pokemon;
}

const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const;

/**
 * Card de um Pokémon — sprite + nome + item, barra Ab/Nat, grade de EVs
 * colorida pela natureza (violeta = stat aumentado, azul = diminuído) e os
 * 4 movimentos em 2×2.
 */
const PokemonCard = ({ poke }: PokemonCardProps) => {
  const { plus, minus } = getNatureStatModifiers(poke.nature);

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-ink-700/70 bg-ink-850/80 p-3 transition-colors hover:border-ink-600">
      {/* Cabeçalho: sprite + nome + item */}
      <div className="flex items-center gap-2.5">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-ink-700/60 bg-ink-950/60">
          <img
            src={getPokeIcon(poke.name)}
            alt={poke.name}
            className="h-8 w-8 object-contain drop-shadow-md"
            onError={e => {
              e.currentTarget.src = 'https://r2.limitlesstcg.net/pokemon/gen9/unown.png';
            }}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-[13px] font-bold leading-tight text-slate-100">
            {poke.name || '???'}
            {poke.nickname && <span className="font-normal text-slate-400"> “{poke.nickname}”</span>}
          </div>
          <div className="truncate text-[11px] font-medium leading-tight text-amber-300/90">
            {poke.item ? `@ ${poke.item}` : 'Sem item'}
          </div>
        </div>
      </div>

      {/* Habilidade & Natureza */}
      <div className="grid grid-cols-2 gap-1 rounded-lg border border-ink-700/60 bg-ink-900/80 px-2 py-1 text-[10px]">
        <div className="min-w-0 truncate">
          <span className="mr-1 text-[8px] font-bold uppercase tracking-wider text-slate-500">Ab:</span>
          <span className="font-medium text-slate-300">{poke.ability || '-'}</span>
        </div>
        <div className="min-w-0 truncate text-right">
          <span className="mr-1 text-[8px] font-bold uppercase tracking-wider text-slate-500">Nat:</span>
          <span className="font-medium text-indigo-300">{displayNatureName(poke.nature)}</span>
        </div>
      </div>

      {/* EVs — grade de 6 colunas com cores da natureza */}
      <div className="grid grid-cols-6 gap-1">
        {STATS.map(stat => {
          const isPlus = plus === stat;
          const isMinus = minus === stat;
          const val = poke.evs[stat] || 0;
          return (
            <div
              key={stat}
              className={`rounded-md border px-0.5 py-1 text-center ${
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
                className={`mt-0.5 font-mono text-[10px] font-bold leading-tight ${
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
            className="truncate rounded border border-ink-700/70 bg-ink-900/80 px-1.5 py-1 text-center text-[10px] font-medium text-slate-200"
          >
            {poke.moves[slot] || '-'}
          </div>
        ))}
      </div>
    </div>
  );
};

export default PokemonCard;
