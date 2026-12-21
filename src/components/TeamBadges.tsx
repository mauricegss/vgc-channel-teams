import { useState } from 'react';
import type { ReceivedTeam } from '../types';
import { CheckIcon, ExternalIcon } from './icons';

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
          className="inline-flex cursor-pointer items-center gap-1 truncate font-mono text-accent-soft transition-colors hover:text-accent"
          title={copied ? 'Copiado' : 'Clique para copiar o código de réplica'}
        >
          {copied ? (
            <>
              <CheckIcon className="h-3 w-3 shrink-0" />
              copiado
            </>
          ) : (
            `#${team.rentalCode}`
          )}
        </button>
      )}
      {team.pokepasteUrl && (
        <a
          href={team.pokepasteUrl}
          target="_blank"
          rel="noreferrer"
          onClick={e => e.stopPropagation()}
          className="inline-flex shrink-0 items-center gap-0.5 text-link transition-colors hover:text-link-soft hover:underline"
          title="Abrir o time completo no PokéPaste"
        >
          PokéPaste
          <ExternalIcon className="h-3 w-3" />
        </a>
      )}
    </span>
  );
};

export default TeamBadges;
