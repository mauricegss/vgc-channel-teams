import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { ReceivedTeam } from '../types';
import PokemonCard from './PokemonCard';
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
      <h3 className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">{title}</h3>
      {hint && <p className="mt-0.5 text-[11px] text-slate-600">{hint}</p>}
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
      className="fixed inset-0 z-50 flex bg-black/80 backdrop-blur-md sm:items-center sm:justify-center sm:p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Detalhes do time: ${team.videoTitle}`}
        className={`glass relative flex h-dvh max-h-dvh w-full max-w-6xl flex-col overflow-hidden rounded-none border-ink-700/70 bg-ink-900/95 shadow-2xl sm:max-h-[min(88dvh,820px)] sm:rounded-2xl ${
          hasImages ? 'sm:h-[min(88dvh,820px)]' : 'sm:h-auto'
        }`}
        onClick={e => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="flex shrink-0 items-start gap-3 border-b border-ink-700/60 bg-ink-900/95 px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] backdrop-blur-xl sm:px-5 sm:py-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">
              <span className="text-slate-300">{team.channelName}</span>
              <span aria-hidden="true">·</span>
              <span>{formatDate(team.publishedAt)}</span>
              <span aria-hidden="true">·</span>
              <a
                href={team.videoUrl}
                target="_blank"
                rel="noreferrer"
                className="text-sky-400 transition-colors hover:text-sky-300 hover:underline"
              >
                ver vídeo ↗
              </a>
            </div>
            <h2 className="mt-1 font-display text-sm font-bold leading-snug text-slate-100 sm:text-base">
              {team.videoTitle}
            </h2>
          </div>
          <button onClick={onClose} className="icon-btn" title="Fechar (Esc)" aria-label="Fechar">
            ✕
          </button>
        </div>

        {/* No mobile a tela inteira rola de uma vez; no desktop o espaço é dividido entre as seções */}
        <div className="custom-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:gap-4 sm:overflow-hidden sm:p-4">
          {/* Metadados / ações */}
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {team.rentalCode && (
              <button
                onClick={() => void copyCode()}
                className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-indigo-800/50 bg-indigo-950/40 px-3 py-2 font-mono text-xs text-indigo-200 transition-colors hover:border-indigo-700/70 hover:bg-indigo-900/50 sm:px-2.5 sm:py-1.5"
                title="Clique para copiar o código de réplica"
              >
                <span className="font-sans text-[8px] font-bold uppercase tracking-[0.14em] text-slate-500">
                  código
                </span>
                {copiedCode ? 'copiado ✓' : team.rentalCode}
              </button>
            )}

            {team.pokepasteUrl && (
              <a
                href={team.pokepasteUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-sky-800/50 bg-sky-950/40 px-3 py-2 text-xs font-medium text-sky-300 transition-colors hover:border-sky-700/70 hover:bg-sky-900/50 sm:px-2.5 sm:py-1.5"
              >
                PokéPaste ↗
              </a>
            )}

            {team.pokepasteAuthor && (
              <span className="rounded-lg border border-ink-700/70 bg-ink-800/70 px-3 py-2 text-xs text-slate-400 sm:px-2.5 sm:py-1.5">
                por {team.pokepasteAuthor}
              </span>
            )}

            {team.creatorUrl && (
              <a
                href={team.creatorUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-violet-900/60 bg-violet-950/40 px-3 py-2 text-xs font-medium text-violet-300 transition-colors hover:border-violet-800/70 hover:bg-violet-900/40 sm:px-2.5 sm:py-1.5"
              >
                Criador do time ↗
              </a>
            )}

            <button
              onClick={() => onToggleFavorite(team)}
              aria-pressed={isFavorite}
              className={`ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors sm:px-2.5 sm:py-1.5 ${
                isFavorite
                  ? 'border-amber-400/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                  : 'border-ink-600/70 bg-ink-800/70 text-slate-300 hover:border-amber-300/40 hover:text-amber-300'
              }`}
            >
              {isFavorite ? '★ Favoritado' : '☆ Favoritar'}
            </button>
          </div>

          {/* Composição (PokéPaste) — 2 colunas no mobile, 3 no desktop */}
          {hasTeam && (
            <section className="flex shrink-0 flex-col sm:min-h-0 sm:flex-1 sm:overflow-hidden">
              <SectionHead
                title="Composição do time"
                hint="EVs, natureza e moves extraídos do PokéPaste"
                right={
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                      team.team.length === 6
                        ? 'bg-emerald-950/50 text-emerald-400'
                        : 'bg-amber-950/50 text-amber-400'
                    }`}
                  >
                    {team.team.length === 6 ? '✓ 6/6' : `⚠ ${team.team.length}/6`}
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
                hint="Telas do jogo extraídas do vídeo — clique para ampliar"
                right={
                  <span className="rounded-md bg-ink-800/80 px-2 py-0.5 text-[10px] font-semibold text-slate-400">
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
                    className="flex flex-col overflow-hidden rounded-xl border border-ink-700/80 bg-ink-950 sm:min-h-0"
                  >
                    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink-700/60 bg-ink-900/60 px-3 py-1.5">
                      <figcaption className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
                        {frameLabel(url)}
                      </figcaption>
                      <a
                        href={frameUrl(url)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[10px] text-slate-500 transition-colors hover:text-sky-300"
                      >
                        abrir ↗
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
            <div className="shrink-0 rounded-xl border border-dashed border-ink-700/80 bg-ink-950/40 px-5 py-8 text-center text-xs leading-relaxed text-slate-500">
              Este time não tem composição nem prints disponíveis.
              {team.rentalCode ? (
                <>
                  <br />
                  Use o código de réplica <span className="select-all font-mono text-indigo-300">{team.rentalCode}</span>{' '}
                  no jogo para carregá-lo.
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
            className="max-h-full max-w-full rounded-lg border border-white/10 object-contain shadow-2xl"
          />
          <button
            onClick={() => setZoom(null)}
            className="icon-btn absolute right-4 top-[calc(1rem+env(safe-area-inset-top))] sm:top-4"
            title="Fechar (Esc)"
            aria-label="Fechar print"
          >
            ✕
          </button>
          <span className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-[10px] text-slate-400 backdrop-blur">
            clique fora ou ESC para fechar
          </span>
        </div>
      )}
    </div>
  );
};

export default TeamDetailModal;
