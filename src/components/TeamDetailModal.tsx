import { useState } from 'react';
import type { ReceivedTeam } from '../types';
import PokemonCard from './PokemonCard';
import { formatDate } from '../utils';

interface TeamDetailModalProps {
  team: ReceivedTeam;
  isFavorite: boolean;
  onClose: () => void;
  onToggleFavorite: (team: ReceivedTeam) => void;
}

/** Rótulo amigável do print a partir do nome do arquivo (moves/stats). */
function imageLabel(url: string): string {
  if (url.includes('-moves')) return 'Moves & More';
  if (url.includes('-stats')) return 'Stats';
  return 'Print do time';
}

/**
 * Detalhes do time — layout do VGC Roster Architect:
 *  esquerda = grade de cards dos Pokémon (spreads, natureza, moves), quando há
 *             PokéPaste na descrição;
 *  direita  = prints das 2 abas da tela "Replicate This Battle Team?"
 *             (Moves & More + Stats) extraídos do vídeo, quando não há.
 */
const TeamDetailModal = ({
  team,
  isFavorite,
  onClose,
  onToggleFavorite,
}: TeamDetailModalProps) => {
  const [copiedCode, setCopiedCode] = useState(false);

  const hasPasteLink = Boolean(team.pokepasteUrl);
  const hasImages = Boolean(team.teamImages && team.teamImages.length > 0);

  const copyCode = async () => {
    if (!team.rentalCode) return;
    try {
      await navigator.clipboard.writeText(team.rentalCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1500);
    } catch {
      // clipboard indisponível — o código já fica selecionável na tela
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="glass bg-slate-900/95 border border-slate-700/60 rounded-2xl w-full max-w-6xl max-h-[92vh] overflow-y-auto custom-scrollbar p-5 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-3 mb-1">
          <h3 className="font-bold text-slate-100 text-sm leading-snug line-clamp-2">
            📋 {team.videoTitle}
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
              {copiedCode ? '✓ copiado!' : `🎮 ${team.rentalCode}`}
            </button>
          )}
          {hasPasteLink && (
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

        {/* Corpo: cards à esquerda / prints à direita */}
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_420px] gap-4">
          {/* --- Esquerda: grade dos Pokémon (PokéPaste) --- */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[10px] uppercase tracking-wider font-bold text-slate-500">
                Time
              </span>
              {team.team.length > 0 && (
                <span
                  className={`text-[10px] font-bold px-1.5 py-[2px] rounded border ${
                    team.team.length === 6
                      ? 'text-emerald-400 bg-emerald-950/40 border-emerald-700/50'
                      : 'text-amber-400 bg-amber-950/40 border-amber-700/50'
                  }`}
                >
                  {team.team.length === 6 ? '✓ 6/6' : `⚠ ${team.team.length}/6`}
                </span>
              )}
            </div>

            {team.team.length === 0 ? (
              <div className="text-center text-xs text-slate-500 py-10 leading-relaxed border border-dashed border-slate-800 rounded-xl px-4">
                Este vídeo não tinha PokéPaste na descrição — o time está nos prints
                ao lado (abas Moves & More e Stats).
                {team.rentalCode && (
                  <>
                    <br />
                    Código de réplica:{' '}
                    <span className="font-mono text-indigo-300 select-all">{team.rentalCode}</span>
                  </>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
                {team.team.map((poke, i) => (
                  <PokemonCard key={`${poke.name}-${i}`} poke={poke} />
                ))}
              </div>
            )}
          </div>

          {/* --- Direita: prints das 2 abas --- */}
          <div className="space-y-3">
            {hasImages ? (
              <div className="bg-slate-950/70 border border-slate-800/90 rounded-xl p-2.5">
                <div className="text-[10px] uppercase tracking-wider font-bold text-slate-500 mb-2">
                  🖼️ Prints do time (extraídos do vídeo)
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {team.teamImages?.map(url => (
                    <a
                      key={url}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      title="Abrir em tamanho cheio"
                      className="block group"
                    >
                      <div className="text-[9px] uppercase tracking-wider text-slate-500 mb-1 group-hover:text-slate-300">
                        {imageLabel(url)}
                      </div>
                      <img
                        src={url}
                        alt={`Print ${imageLabel(url)}`}
                        loading="lazy"
                        className="w-full aspect-video object-cover rounded border border-slate-800 group-hover:border-slate-600 transition-colors bg-slate-900"
                        onError={e => {
                          // print indisponível (ex.: arquivo apagado) — remove o quadro
                          e.currentTarget.parentElement?.remove();
                        }}
                      />
                    </a>
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-center text-xs text-slate-500 py-10 leading-relaxed border border-dashed border-slate-800 rounded-xl px-4">
                {hasPasteLink
                  ? 'Este time tem PokéPaste — veja a composição à esquerda.'
                  : 'As telas do time não apareceram neste vídeo (o criador pode ter mostrado só parte do time).'}
              </div>
            )}

            {team.creatorUrl && (
              <p className="text-[10px] text-slate-600 leading-relaxed">
                As telas são do jogo (Pokémon Scarlet/Violet), tiradas do próprio vídeo.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default TeamDetailModal;
