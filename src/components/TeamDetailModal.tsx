import { useState } from 'react';
import type { ReceivedTeam } from '../types';
import PokemonIcon from './PokemonIcon';
import { displayNatureName, formatDate } from '../utils';

interface TeamDetailModalProps {
  team: ReceivedTeam;
  isFavorite: boolean;
  onClose: () => void;
  onToggleFavorite: (team: ReceivedTeam) => void;
}

const EV_LABELS: { key: keyof ReceivedTeam['team'][number]['evs']; label: string }[] = [
  { key: 'hp', label: 'HP' },
  { key: 'atk', label: 'Atk' },
  { key: 'def', label: 'Def' },
  { key: 'spa', label: 'SpA' },
  { key: 'spd', label: 'SpD' },
  { key: 'spe', label: 'Spe' },
];

const TeamDetailModal = ({ team, isFavorite, onClose, onToggleFavorite }: TeamDetailModalProps) => {
  const [copied, setCopied] = useState(false);

  const copyCode = async () => {
    if (!team.rentalCode) return;
    try {
      await navigator.clipboard.writeText(team.rentalCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard indisponível — o código já fica selecionável na tela
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto custom-scrollbar p-5 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-3 mb-1">
          <h3 className="font-bold text-slate-100 text-sm leading-snug line-clamp-2">
            {team.videoTitle}
          </h3>
          <button
            onClick={onClose}
            className="text-slate-500 hover:text-slate-200 text-lg leading-none shrink-0 cursor-pointer"
            title="Fechar"
          >
            ✕
          </button>
        </div>

        <div className="text-[11px] text-slate-500 mb-3">
          {team.channelName} • {formatDate(team.publishedAt)} •{' '}
          <a
            href={team.videoUrl}
            target="_blank"
            rel="noreferrer"
            className="text-sky-400 hover:underline"
          >
            ver vídeo ↗
          </a>
        </div>

        {/* Chips de metadados */}
        <div className="flex items-center gap-2 flex-wrap mb-4">
          {team.rentalCode && (
            <button
              onClick={copyCode}
              className="text-xs font-mono text-indigo-300 bg-indigo-900/40 border border-indigo-800/50 px-2 py-1 rounded hover:bg-indigo-900/70 transition-colors cursor-pointer select-all"
              title="Clique para copiar o código de rental"
            >
              {copied ? '✓ copiado!' : `🎮 ${team.rentalCode}`}
            </button>
          )}
          {team.pokepasteUrl && (
            <a
              href={team.pokepasteUrl}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-sky-300 bg-sky-950/70 border border-sky-900/60 px-2 py-1 rounded hover:bg-sky-900/50 transition-colors"
            >
              PokéPaste ↗
            </a>
          )}
          {team.pokepasteAuthor && (
            <span className="text-xs text-slate-400 bg-slate-800/70 border border-slate-700 px-2 py-1 rounded">
              por {team.pokepasteAuthor}
            </span>
          )}
          {team.creatorUrl && (
            <a
              href={team.creatorUrl}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-violet-300 bg-violet-950/60 border border-violet-900/60 px-2 py-1 rounded hover:bg-violet-900/50 transition-colors"
            >
              Criador da equipe ↗
            </a>
          )}
          <button
            onClick={() => onToggleFavorite(team)}
            className={`text-xs px-2 py-1 rounded border transition-colors cursor-pointer ${
              isFavorite
                ? 'text-amber-300 bg-amber-950/60 border-amber-900/60 hover:bg-amber-900/50'
                : 'text-slate-400 bg-slate-800/70 border-slate-700 hover:bg-slate-700/70'
            }`}
          >
            {isFavorite ? '⭐ Favoritado' : '☆ Favoritar'}
          </button>
        </div>

        {/* Time */}
        {team.team.length === 0 ? (
          <div className="text-center text-xs text-slate-500 py-8 leading-relaxed border border-dashed border-slate-800 rounded-lg">
            Este vídeo não tinha PokéPaste na descrição — apenas o código de rental
            {team.rentalCode ? (
              <>
                {' '}
                <span className="font-mono text-indigo-300 select-all">{team.rentalCode}</span>
              </>
            ) : null}
            .
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {team.team.map((poke, i) => (
              <div
                key={i}
                className="rounded-lg border border-slate-700/60 bg-slate-950/60 p-3"
              >
                <div className="flex items-center gap-2.5 mb-2">
                  <PokemonIcon name={poke.name} size={36} />
                  <div className="min-w-0">
                    <div className="font-bold text-sm text-slate-100 truncate">
                      {poke.name}
                      {poke.nickname && (
                        <span className="text-slate-500 font-normal"> “{poke.nickname}”</span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {poke.item || 'Sem item'} • {displayNatureName(poke.nature)}
                    </div>
                  </div>
                  <span className="ml-auto text-[11px] text-slate-400 text-right shrink-0 max-w-[45%] truncate" title={poke.ability}>
                    {poke.ability || '—'}
                  </span>
                </div>

                <div className="flex gap-1 flex-wrap mb-2">
                  {EV_LABELS.map(({ key, label }) => {
                    const value = poke.evs[key];
                    if (!value) return null;
                    return (
                      <span
                        key={key}
                        className="text-[10px] font-mono text-emerald-300/90 bg-emerald-950/50 border border-emerald-900/40 px-1 py-[1px] rounded"
                      >
                        {label} {value}
                      </span>
                    );
                  })}
                  {EV_LABELS.every(({ key }) => !poke.evs[key]) && (
                    <span className="text-[10px] text-slate-600">EVs não informados</span>
                  )}
                </div>

                <ul className="space-y-0.5">
                  {poke.moves.filter(Boolean).map((move, j) => (
                    <li key={j} className="text-[11px] text-slate-300 flex gap-1.5">
                      <span className="text-slate-600">•</span>
                      {move}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default TeamDetailModal;
