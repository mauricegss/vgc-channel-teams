import type { Pokemon } from '../types';
import { displayNatureName, getNatureStatModifiers, getPokeIcon } from '../utils';

interface PokemonCardProps {
  poke: Pokemon;
}

const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const;

/**
 * Card de um Pokémon — visual do VGC Roster Architect:
 * sprite + nome + item, barra Ab/Nat, grade de EVs colorida pela natureza
 * (rose = stat aumentado, blue = diminuído) e os 4 movimentos em 2×2.
 */
const PokemonCard = ({ poke }: PokemonCardProps) => {
  const { plus, minus } = getNatureStatModifiers(poke.nature);

  return (
    <div className="bg-slate-950/70 border border-slate-800/90 hover:border-slate-700 rounded-xl p-2.5 flex flex-col gap-2 shadow-sm transition-colors">
      {/* Cabeçalho: sprite + nome + item */}
      <div className="flex items-center gap-2">
        <img
          src={getPokeIcon(poke.name)}
          alt={poke.name}
          className="w-8 h-8 object-contain shrink-0 filter drop-shadow-md"
          onError={e => {
            e.currentTarget.src = 'https://r2.limitlesstcg.net/pokemon/gen9/unown.png';
          }}
        />
        <div className="min-w-0 flex-1">
          <div className="font-bold text-xs text-slate-100 truncate leading-tight">
            {poke.name || '???'}
            {poke.nickname && (
              <span className="text-slate-400 font-normal"> “{poke.nickname}”</span>
            )}
          </div>
          <div className="text-[10px] text-amber-300/90 font-medium truncate leading-tight">
            {poke.item ? `@ ${poke.item}` : 'Sem item'}
          </div>
        </div>
      </div>

      {/* Habilidade & Natureza */}
      <div className="grid grid-cols-2 gap-1 bg-slate-900/90 rounded-lg px-2 py-1 border border-slate-800/60 text-[9px]">
        <div className="min-w-0 truncate">
          <span className="text-[8px] uppercase tracking-wider font-bold text-slate-500 mr-1">
            Ab:
          </span>
          <span className="text-slate-300 font-medium">{poke.ability || '-'}</span>
        </div>
        <div className="min-w-0 truncate text-right">
          <span className="text-[8px] uppercase tracking-wider font-bold text-slate-500 mr-1">
            Nat:
          </span>
          <span className="text-indigo-300 font-medium">{displayNatureName(poke.nature)}</span>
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
              className={`rounded-md py-1 px-0.5 text-center border ${
                isPlus
                  ? 'bg-rose-950/40 border-rose-700/60'
                  : isMinus
                    ? 'bg-blue-950/40 border-blue-700/60'
                    : val > 0
                      ? 'bg-slate-900/90 border-slate-700/70'
                      : 'bg-slate-900/40 border-slate-800/40'
              }`}
            >
              <div
                className={`text-[7px] uppercase font-bold leading-none ${
                  isPlus ? 'text-rose-400' : isMinus ? 'text-blue-400' : 'text-slate-500'
                }`}
              >
                {stat}
              </div>
              <div
                className={`text-[9px] font-mono leading-tight mt-0.5 font-bold ${
                  isPlus
                    ? 'text-rose-300'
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
      <div className="grid grid-cols-2 gap-1 pt-1 border-t border-slate-800/60">
        {[0, 1, 2, 3].map(slot => (
          <div
            key={slot}
            title={poke.moves[slot] || ''}
            className="bg-slate-900/90 border border-slate-800/80 rounded px-1.5 py-0.5 text-[9px] text-slate-200 font-medium truncate text-center"
          >
            {poke.moves[slot] || '-'}
          </div>
        ))}
      </div>
    </div>
  );
};

export default PokemonCard;
