import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Channel, SyncMeta } from '../types';
import { formatDateTime, formatRelative } from '../utils';

interface ChannelsMenuProps {
  channels: Channel[];
  meta: SyncMeta;
  syncing: boolean;
  onAdd: (input: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  className?: string;
}

const DESKTOP_QUERY = '(min-width: 640px)';

/** Acompanha o breakpoint `sm` para escolher entre dropdown (desktop) e bottom sheet (mobile). */
const useIsDesktop = () => {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window === 'undefined' ? true : window.matchMedia(DESKTOP_QUERY).matches
  );
  useEffect(() => {
    const mql = window.matchMedia(DESKTOP_QUERY);
    const onChange = () => setIsDesktop(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);
  return isDesktop;
};

const TvIcon = () => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    className="h-4 w-4 shrink-0"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="3" y="4.5" width="18" height="12.5" rx="2" />
    <path d="M8 21h8M12 17v4" />
    <path d="M10.4 8.6l3.9 2.3-3.9 2.3z" fill="currentColor" stroke="none" />
  </svg>
);

const ChevronIcon = ({ open }: { open: boolean }) => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    className={`h-3.5 w-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M6 9l6 6 6-6" />
  </svg>
);

/**
 * Menu de canais na topbar: adicionar, remover, ver o status do último sync e
 * a explicação de como o feed funciona. No desktop é um dropdown ancorado no
 * botão; no mobile vira bottom sheet, sempre dentro da tela e fácil de tocar.
 */
const ChannelsMenu = ({
  channels,
  meta,
  syncing,
  onAdd,
  onRemove,
  className = '',
}: ChannelsMenuProps) => {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const isDesktop = useIsDesktop();

  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    // No mobile não foca automaticamente: abrir o teclado na hora esconderia o painel.
    const focusTimer = isDesktop ? window.setTimeout(() => inputRef.current?.focus(), 40) : null;
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
      if (focusTimer !== null) window.clearTimeout(focusTimer);
    };
  }, [open, isDesktop]);

  const handleAdd = async () => {
    const value = input.trim();
    if (!value || adding) return;
    setAdding(true);
    try {
      await onAdd(value);
      setInput('');
      setOpen(false);
    } catch {
      // O App já mostra o erro no aviso flutuante; mantém o painel e o texto para corrigir.
    } finally {
      setAdding(false);
    }
  };

  const handleRemove = async (id: string) => {
    setRemoving(id);
    try {
      await onRemove(id);
    } finally {
      setRemoving(null);
    }
  };

  const result = meta.lastSyncResult;
  const errorCount = result?.errors.length ?? 0;

  const panel = (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Canais monitorados"
      aria-modal={isDesktop ? undefined : true}
      className={
        isDesktop
          ? 'custom-scrollbar absolute right-0 top-[calc(100%+10px)] z-50 max-h-[calc(100vh-5rem)] w-[min(92vw,380px)] overflow-y-auto rounded-2xl border border-ink-700/80 bg-ink-900 p-3 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.85)]'
          : 'custom-scrollbar fixed inset-x-0 bottom-0 z-[60] max-h-[85dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl border-t border-ink-700/80 bg-ink-900 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-2 shadow-[0_-20px_50px_-15px_rgba(0,0,0,0.85)]'
      }
    >
      {!isDesktop && (
        <div aria-hidden="true" className="mx-auto mb-2 h-1 w-10 rounded-full bg-ink-600" />
      )}

      <div className="mb-3 flex items-center justify-between gap-3 sm:mb-2.5">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">
            Canais monitorados
          </p>
          <p className="text-[11px] text-slate-400">
            {channels.length === 0
              ? 'Nenhum canal conectado'
              : `${channels.length} canal${channels.length > 1 ? 'is' : ''} no feed`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-lg text-slate-500 transition-colors hover:bg-ink-800 hover:text-slate-200 sm:h-7 sm:w-7"
          title="Fechar"
          aria-label="Fechar menu de canais"
        >
          ✕
        </button>
      </div>

      {/* Adicionar canal */}
      <form
        onSubmit={e => {
          e.preventDefault();
          void handleAdd();
        }}
        className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-1.5"
      >
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={e => setInput(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          placeholder="youtube.com/@canal ou @handle"
          className="h-11 w-full min-w-0 rounded-lg border border-ink-600/70 bg-ink-950/80 px-3 text-base text-slate-200 transition-colors placeholder:text-slate-600 focus:border-accent/60 focus:outline-none sm:h-9 sm:flex-1 sm:px-2.5 sm:text-[11px]"
        />
        <button
          type="submit"
          disabled={adding || !input.trim()}
          className="inline-flex h-11 w-full shrink-0 cursor-pointer items-center justify-center gap-1 rounded-lg bg-accent px-3 text-sm font-bold text-ink-950 transition-colors hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-40 sm:h-9 sm:w-auto sm:px-2.5 sm:text-[11px]"
        >
          {adding ? (
            <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-white/40 border-t-white" />
          ) : (
            '+'
          )}
          {adding ? (
            'Buscando'
          ) : (
            <>
              Adicionar<span className="hidden sm:inline">&nbsp;canal</span>
            </>
          )}
        </button>
      </form>

      {/* Lista */}
      {channels.length > 0 ? (
        <ul className="custom-scrollbar mt-2.5 max-h-56 space-y-1 overflow-y-auto pr-0.5 sm:mt-2 sm:max-h-52">
          {channels.map(channel => (
            <li
              key={channel.id}
              className="flex items-center gap-2 rounded-lg border border-ink-700/60 bg-ink-850/70 px-2.5 py-2 sm:py-1.5"
            >
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-ink-800 text-[10px] font-bold uppercase text-accent-soft sm:h-6 sm:w-6 sm:text-[9px]">
                {channel.name.trim().charAt(0) || '▶'}
              </span>
              <div className="min-w-0 flex-1">
                <a
                  href={channel.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block truncate text-xs font-semibold text-slate-200 transition-colors hover:text-accent-soft sm:text-[11px]"
                  title={channel.url}
                >
                  {channel.name}
                </a>
                <span className="block truncate text-[10px] text-slate-500 sm:text-[9px]">
                  {channel.handle ?? channel.id}
                  {channel.lastCheckedAt ? ` · ${formatRelative(channel.lastCheckedAt)}` : ''}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleRemove(channel.id)}
                disabled={removing === channel.id}
                className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-md text-slate-500 transition-colors hover:bg-red-950/40 hover:text-red-400 disabled:opacity-40 sm:h-6 sm:w-6"
                title="Remover canal"
                aria-label={`Remover ${channel.name}`}
              >
                {removing === channel.id ? '…' : '✕'}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 rounded-lg border border-dashed border-ink-700/80 px-3 py-3 text-center text-[10px] leading-relaxed text-slate-500">
          Cole a URL de um canal VGC acima para começar a receber os times dos vídeos.
        </p>
      )}

      {/* Status do sync */}
      <div className="mt-2.5 border-t border-ink-700/60 pt-2 text-[11px] leading-relaxed text-slate-500 sm:text-[10px]">
        <div className="flex items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              syncing ? 'animate-pulse bg-accent-2' : errorCount > 0 ? 'bg-amber-400' : 'bg-emerald-400'
            }`}
          />
          <span>
            {syncing ? 'Sincronizando agora…' : `Última sincronização: ${formatDateTime(meta.lastSyncAt)}`}
          </span>
        </div>
        {result && (
          <div className="mt-1 pl-3">
            <span className="text-emerald-400">+{result.added} novo(s)</span>
            <span className="text-slate-600"> · </span>
            <span>{result.total} no feed</span>
            {errorCount > 0 && (
              <>
                <span className="text-slate-600"> · </span>
                <span className="text-amber-400">{errorCount} aviso(s)</span>
              </>
            )}
          </div>
        )}
        {errorCount > 0 && (
          <ul className="mt-1 space-y-0.5 text-amber-400/80">
            {result?.errors.slice(0, 3).map((err, i) => (
              <li key={i} className="truncate pl-3" title={err}>
                ⚠ {err}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Como funciona */}
      <details className="group mt-2 rounded-lg border border-ink-700/60 bg-ink-850/60">
        <summary className="flex cursor-pointer list-none items-center justify-between px-2.5 py-2 text-[11px] font-semibold text-slate-400 transition-colors hover:text-slate-200 sm:py-1.5 sm:text-[10px] [&::-webkit-details-marker]:hidden">
          Como funciona o feed
          <span className="transition-transform group-open:rotate-180">
            <ChevronIcon open={false} />
          </span>
        </summary>
        <p className="px-2.5 pb-2 text-[10px] leading-relaxed text-slate-500">
          A cada sincronização (manual ou via cron de hora em hora) o app lê o RSS dos canais,
          procura links <span className="text-sky-400">PokéPaste</span> e{' '}
          <span className="text-indigo-300">códigos de réplica</span> na descrição dos vídeos e,
          quando não há paste, extrai os prints do próprio vídeo. A janela de datas fica em{' '}
          <code className="rounded bg-ink-800 px-1 text-slate-400">lib/config.ts</code>.
        </p>
      </details>
    </div>
  );

  return (
    <>
      <div ref={rootRef} className={`relative ${className}`}>
        <button
          type="button"
          onClick={() => setOpen(value => !value)}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label="Canais monitorados"
          className={`inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1 rounded-lg border px-1.5 text-[10px] font-semibold transition-colors sm:h-8 sm:w-auto sm:flex-none sm:gap-1.5 sm:px-2 ${
            open
              ? 'border-ink-600 bg-ink-800 text-white'
              : 'border-ink-700/80 bg-ink-800/50 text-slate-300 hover:border-ink-600 hover:bg-ink-800 hover:text-white'
          }`}
        >
          <TvIcon />
          <span className="truncate">Canais</span>
          <span
            className={`rounded-full px-1 py-px text-[10px] font-bold tabular-nums sm:px-1.5 ${
              open ? 'bg-accent/25 text-accent-soft' : 'bg-ink-700/80 text-slate-400'
            }`}
          >
            {channels.length}
          </span>
          <span className="hidden min-[360px]:block">
            <ChevronIcon open={open} />
          </span>
        </button>

        {open && isDesktop && panel}
      </div>

      {open &&
        !isDesktop &&
        createPortal(
          <>
            <div
              aria-hidden="true"
              className="fixed inset-0 z-[55] bg-black/60 backdrop-blur-sm"
              onClick={() => setOpen(false)}
            />
            {panel}
          </>,
          document.body
        )}
    </>
  );
};

export default ChannelsMenu;
