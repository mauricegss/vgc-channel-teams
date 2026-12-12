import type { ReceivedTeam } from '../types';

interface TeamBadgesProps {
  team: ReceivedTeam;
}

/**
 * Linha de badges de um time: código de réplica, PokéPaste e prints
 * das 2 abas (Moves & More + Stats). Usada no card completo e nos blocos
 * de time dentro de um vídeo com vários times.
 */
const TeamBadges = ({ team }: TeamBadgesProps) => {
  return (
    <div className="flex items-center gap-1 flex-wrap">
      {team.rentalCode && (
        <span
          className="text-[10px] text-indigo-300 font-mono bg-indigo-900/40 px-1.5 py-[1px] rounded select-all"
          title="Código de réplica (SV)"
        >
          🎮 {team.rentalCode}
        </span>
      )}
      {team.pokepasteUrl && (
        <a
          href={team.pokepasteUrl}
          target="_blank"
          rel="noreferrer"
          onClick={e => e.stopPropagation()}
          className="text-[10px] text-sky-300 bg-sky-950/60 border border-sky-900/50 px-1.5 py-[1px] rounded hover:bg-sky-900/40 transition-colors"
          title="Abrir PokéPaste (time completo)"
        >
          PokéPaste ↗
        </a>
      )}
      {!team.pokepasteUrl && team.rentalCode && (
        <span className="text-[10px] text-amber-300/80 bg-amber-950/40 border border-amber-900/40 px-1.5 py-[1px] rounded">
          {team.teamImages && team.teamImages.length > 0 ? 'prints do time' : 'sem composição'}
        </span>
      )}
      {!team.pokepasteUrl && team.teamImages && team.teamImages.length > 0 && (
        <span
          className="text-[10px] text-sky-300/90 bg-sky-950/50 border border-sky-900/50 px-1.5 py-[1px] rounded"
          title="Prints das abas Moves & More / Stats extraídos do vídeo"
        >
          🖼️ {team.teamImages.length}
        </span>
      )}
    </div>
  );
};

export default TeamBadges;
