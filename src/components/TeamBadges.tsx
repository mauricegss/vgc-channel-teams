import { useState } from 'react';
import type { ReceivedTeam } from '../types';

interface TeamBadgesProps {
  team: ReceivedTeam;
}

/**
 * Código de réplica (copiável) e PokéPaste, em texto discreto de uma linha.
 * Sem chips grandes: o card/linha já é compacto por si só.
 */
const TeamBadges = ({ team }: TeamBadgesProps) => {
  const [copied, setCopied] = useState(false);

  const copyCode = async () => {
    if (!team.rentalCode) return;
    try {
      await navigator.clipboard.writeText(team.rentalCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard indisponível — o código continua visível na tela
    }
  };

  if (!team.rentalCode && !team.pokepasteUrl) return null;

  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] leading-tight">
      {team.rentalCode && (
        <button
          onClick={e => {
            e.stopPropagation();
            void copyCode();
          }}
          className="cursor-pointer truncate font-mono text-indigo-300/90 transition-colors hover:text-indigo-200"
          title={copied ? 'Copiado!' : 'Clique para copiar o código de réplica'}
        >
          {copied ? 'copiado ✓' : `#${team.rentalCode}`}
        </button>
      )}
      {team.pokepasteUrl && (
        <a
          href={team.pokepasteUrl}
          target="_blank"
          rel="noreferrer"
          onClick={e => e.stopPropagation()}
          className="shrink-0 text-sky-400 transition-colors hover:text-sky-300 hover:underline"
          title="Abrir o time completo no PokéPaste"
        >
          PokéPaste ↗
        </a>
      )}
    </span>
  );
};

export default TeamBadges;
