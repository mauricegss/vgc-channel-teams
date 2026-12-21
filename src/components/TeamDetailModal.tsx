import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { ReceivedTeam } from '../types';
import PokemonCard from './PokemonCard';
import {
  AlertIcon,
  CheckIcon,
  CloseIcon,
  ExternalIcon,
  StarIcon,
} from './icons';
import { formatDate, frameLabel, frameUrl } from '../utils';

interface TeamDetailModalProps {
  team: ReceivedTeam;
  isFavorite: boolean;
  onClose: () => void;
  onToggleFavorite: (team: ReceivedTeam) => void;
}

interface SectionHeadProps {
  title: string;
  hint?: string;
  right?: ReactNode;
}

const SectionHead = ({ title, hint, right }: SectionHeadProps) => (
  <div className="mb-1.5 flex shrink-0 items-end justify-between gap-3">
    <div>
      <h3 className="text-[13px] font-semibold leading-tight text-paper">{title}</h3>
      {hint && <p className="mt-0.5 text-[11px] text-muted">{hint}</p>}
    </div>
    {right}
  </div>
);

/**
 * Detalhes do time.
 *
 * O painel ocupa a altura da tela no mobile (rolagem única e cards do time em
 * 2 colunas) e se ajusta ao espaço livre no desktop: prints usam
 * `object-contain` no espaço restante (1 ou 2 lado a lado) e a composição do
 * PokéPaste fica em grade de 2 linhas — sem rolagem na visualização normal.
 */
const TeamDetailModal = ({ team, isFavorite, onClose, onToggleFavorite }: TeamDetailModalProps) => {
  const [copiedCode, setCopiedCode] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);

  const hasTeam = team.team.length > 0;
  const images = team.teamImages ?? [];
  const hasImages = images.length > 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (zoom) setZoom(null);
      else onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose, zoom]);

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
      className="fixed inset-0 z-50 flex bg-black/75 sm:items-center sm:justify-center sm:p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Detalhes do time: ${team.videoTitle}`}
        className={`relative flex h-dvh max-h-dvh w-full max-w-6xl flex-col overflow-hidden rounded-none border-ink-700 bg-ink-900 sm:max-h-[min(88dvh,820px)] sm:rounded-xl sm:border ${
          hasImages ? 'sm:h-[min(88dvh,820px)]' : 'sm:h-auto'
        }`}
        onClick={e => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="flex shrink-0 items-start gap-3 border-b border-ink-700/70 bg-ink-900 px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] sm:px-5 sm:py-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-tight text-muted">
              <span className="font-medium text-paper-dim">{team.channelName}</span>
              <span>{formatDate(team.publishedAt)}</span>
              <a
                href={team.videoUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 text-link transition-colors hover:text-link-soft hover:underline"
              >
                Ver vídeo
                <ExternalIcon className="h-3 w-3" />
              </a>
            </div>
            <h2 className="mt-1 text-[15px] font-semibold leading-snug text-paper sm:text-base">
              {team.videoTitle}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="icon-btn h-9 w-9"
            title="Fechar (Esc)"
            aria-label="Fechar"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        {/* No mobile a tela inteira rola de uma vez; no desktop o espaço é dividido entre as seções */}
        <div className="custom-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:gap-4 sm:overflow-hidden sm:p-4">
          {/* Metadados / ações */}
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {team.rentalCode && (
              <button
                onClick={() => void copyCode()}
                className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-ink-600 bg-ink-850 px-3 py-2 font-mono text-xs text-accent-soft transition-colors hover:border-accent/50 hover:bg-ink-800 sm:px-2.5 sm:py-1.5"
                title="Clique para copiar o código de réplica"
              >
                <span className="font-sans text-[10px] font-medium text-muted">Código</span>
                {copiedCode ? (
                  <span className="inline-flex items-center gap-1 font-sans font-semibold text-ok">
                    <CheckIcon className="h-3.5 w-3.5" />
                    Copiado
                  </span>
                ) : (
                  team.rentalCode
                )}
              </button>
            )}

            {team.pokepasteUrl && (
              <a
                href={team.pokepasteUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-link/30 bg-link/10 px-3 py-2 text-xs font-medium text-link transition-colors hover:border-link/50 hover:bg-link/15 hover:text-link-soft sm:px-2.5 sm:py-1.5"
              >
                PokéPaste
                <ExternalIcon className="h-3 w-3" />
              </a>
            )}

            {team.pokepasteAuthor && (
              <span className="rounded-md border border-ink-700 bg-ink-850 px-3 py-2 text-xs text-paper-dim sm:px-2.5 sm:py-1.5">
                por {team.pokepasteAuthor}
              </span>
            )}

            {team.creatorUrl && (
              <a
                href={team.creatorUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-ink-600 bg-ink-850 px-3 py-2 text-xs font-medium text-paper-dim transition-colors hover:border-accent/50 hover:text-accent-soft sm:px-2.5 sm:py-1.5"
              >
                Criador do time
                <ExternalIcon className="h-3 w-3" />
              </a>
            )}

            <button
              onClick={() => onToggleFavorite(team)}
              aria-pressed={isFavorite}
              className={`ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-semibold transition-colors sm:px-2.5 sm:py-1.5 ${
                isFavorite
                  ? 'border-accent/40 bg-accent/15 text-accent'
                  : 'border-ink-600 bg-ink-850 text-paper-dim hover:border-accent/40 hover:text-accent'
              }`}
            >
              <StarIcon filled={isFavorite} className="h-3.5 w-3.5" />
              {isFavorite ? 'Favoritado' : 'Favoritar'}
            </button>
          </div>

          {/* Composição (PokéPaste) — 2 colunas no mobile, 3 no desktop */}
          {hasTeam && (
            <section className="flex shrink-0 flex-col sm:min-h-0 sm:flex-1 sm:overflow-hidden">
              <SectionHead
                title="Composição do time"
                hint="EVs, natureza e golpes extraídos do PokéPaste"
                right={
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] font-medium ${
                      team.team.length === 6 ? 'text-ok' : 'text-warn'
                    }`}
                  >
                    {team.team.length === 6 ? (
                      <CheckIcon className="h-3.5 w-3.5" />
                    ) : (
                      <AlertIcon className="h-3.5 w-3.5" />
                    )}
                    {team.team.length} de 6
                  </span>
                }
              />
              <div className="custom-scrollbar grid grid-cols-2 content-start gap-2 sm:min-h-0 sm:flex-1 sm:overflow-y-auto md:grid-cols-3">
                {team.team.map((poke, i) => (
                  <PokemonCard key={`${poke.name}-${i}`} poke={poke} />
                ))}
              </div>
            </section>
          )}

          {/* Prints do vídeo — no desktop ajustam ao espaço livre; no mobile empilham na rolagem */}
          {hasImages && (
            <section className="flex shrink-0 flex-col sm:min-h-0 sm:flex-1 sm:overflow-hidden">
              <SectionHead
                title="Prints do time"
                hint="Telas extraídas do vídeo. Clique para ampliar."
                right={
                  <span className="shrink-0 whitespace-nowrap text-[11px] font-medium text-muted">
                    {images.length} {images.length === 1 ? 'print' : 'prints'}
                  </span>
                }
              />
              <div
                className={`grid grid-cols-1 gap-2.5 sm:min-h-0 sm:flex-1 ${
                  images.length > 1 ? 'sm:grid-cols-2' : ''
                }`}
              >
                {images.map(url => (
                  <figure
                    key={url}
                    className="flex flex-col overflow-hidden rounded-lg border border-ink-700 bg-ink-950 sm:min-h-0"
                  >
                    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink-700/70 bg-ink-900 px-3 py-1.5">
                      <figcaption className="text-[11px] font-medium text-paper-dim">
                        {frameLabel(url)}
                      </figcaption>
                      <a
                        href={frameUrl(url)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-0.5 text-[11px] text-link transition-colors hover:text-link-soft hover:underline"
                      >
                        Abrir
                        <ExternalIcon className="h-3 w-3" />
                      </a>
                    </div>
                    <button
                      onClick={() => setZoom(url)}
                      className="flex cursor-zoom-in items-center justify-center bg-black sm:min-h-0 sm:flex-1"
                      title="Ampliar print"
                    >
                      <img
                        src={frameUrl(url)}
                        alt={`Print ${frameLabel(url)}`}
                        loading="lazy"
                        className="block h-auto w-full object-contain sm:h-full"
                      />
                    </button>
                  </figure>
                ))}
              </div>
            </section>
          )}

          {/* Nenhum dado visual */}
          {!hasTeam && !hasImages && (
            <div className="shrink-0 rounded-lg border border-ink-700 bg-ink-850 px-5 py-8 text-center text-xs leading-relaxed text-muted">
              Este time não tem composição nem prints disponíveis.
              {team.rentalCode ? (
                <>
                  <br />
                  Use o código de réplica{' '}
                  <span className="select-all font-mono text-accent-soft">{team.rentalCode}</span> no
                  jogo para carregá-lo.
                </>
              ) : (
                <> O vídeo não mostrou as telas do time.</>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Lightbox dos prints */}
      {zoom && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/95 p-3 sm:p-8"
          onClick={() => setZoom(null)}
        >
          <img
            src={frameUrl(zoom)}
            alt={frameLabel(zoom)}
            onClick={e => e.stopPropagation()}
            className="max-h-full max-w-full rounded-md border border-ink-700 object-contain"
          />
          <button
            onClick={() => setZoom(null)}
            className="icon-btn absolute right-4 top-[calc(1rem+env(safe-area-inset-top))] sm:top-4"
            title="Fechar (Esc)"
            aria-label="Fechar print"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
          <span className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-ink-900/90 px-3 py-1 text-[11px] text-paper-dim">
            Clique fora ou pressione Esc para fechar
          </span>
        </div>
      )}
    </div>
  );
};

export default TeamDetailModal;
