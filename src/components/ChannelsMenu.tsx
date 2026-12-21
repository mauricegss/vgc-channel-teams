import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Channel, SyncMeta } from '../types';
import { formatDateTime, formatRelative } from '../utils';
import {
  AlertIcon,
  ChevronDownIcon,
  CloseIcon,
  PlusIcon,
  TvIcon,
} from './icons';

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
          ? 'custom-scrollbar absolute right-0 top-[calc(100%+8px)] z-50 max-h-[calc(100vh-5rem)] w-[min(92vw,380px)] overflow-y-auto rounded-xl border border-ink-700 bg-ink-900 p-3'
          : 'custom-scrollbar fixed inset-x-0 bottom-0 z-[60] max-h-[85dvh] w-full overflow-y-auto overscroll-contain rounded-t-xl border-t border-ink-700 bg-ink-900 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-2'
      }
    >
      {!isDesktop && (
        <div aria-hidden="true" className="mx-auto mb-2 h-1 w-10 rounded-full bg-ink-600" />
      )}

      <div className="mb-3 flex items-center justify-between gap-3 sm:mb-2.5">
        <div className="min-w-0">
          <p className="font-display text-lg font-semibold leading-none text-paper">
            Canais monitorados
          </p>
          <p className="mt-1 text-[11px] text-muted">
            {channels.length === 0
              ? 'Nenhum canal conectado'
              : `${channels.length} canal${channels.length > 1 ? 'is' : ''} no feed`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-md text-muted transition-colors hover:bg-ink-800 hover:text-paper sm:h-8 sm:w-8"
          title="Fechar"
          aria-label="Fechar menu de canais"
        >
          <CloseIcon className="h-4 w-4" />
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
          className="h-11 w-full min-w-0 rounded-md border border-ink-600 bg-ink-950 px-3 text-base text-paper transition-colors placeholder:text-faint focus:border-accent focus:outline-none sm:h-9 sm:flex-1 sm:px-2.5 sm:text-xs"
        />
        <button
          type="submit"
          disabled={adding || !input.trim()}
          className="inline-flex h-11 w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md bg-accent px-3 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-40 sm:h-9 sm:w-auto sm:px-2.5 sm:text-xs"
        >
          {adding ? (
            <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-on-accent/30 border-t-on-accent" />
          ) : (
            <PlusIcon className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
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
        <ul className="custom-scrollbar mt-2.5 max-h-56 divide-y divide-ink-800 overflow-y-auto pr-0.5 sm:mt-2 sm:max-h-52">
          {channels.map(channel => (
            <li key={channel.id} className="flex items-center gap-2 py-2 sm:py-1.5">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-ink-800 text-paper-dim sm:h-6 sm:w-6">
                <TvIcon className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <a
                  href={channel.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block truncate text-xs font-semibold text-paper transition-colors hover:text-accent-soft sm:text-[11px]"
                  title={channel.url}
                >
                  {channel.name}
                </a>
                <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10px] text-muted sm:text-[9.5px]">
                  <span className="truncate">{channel.handle ?? channel.id}</span>
                  {channel.lastCheckedAt && (
                    <span className="shrink-0 text-faint">
                      {formatRelative(channel.lastCheckedAt)}
                    </span>
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleRemove(channel.id)}
                disabled={removing === channel.id}
                className="grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-md text-muted transition-colors hover:bg-danger/10 hover:text-danger disabled:opacity-40 sm:h-7 sm:w-7"
                title="Remover canal"
                aria-label={`Remover ${channel.name}`}
              >
                {removing === channel.id ? (
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-ink-600 border-t-muted" />
                ) : (
                  <CloseIcon className="h-3.5 w-3.5" />
                )}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 rounded-md border border-ink-700 bg-ink-850 px-3 py-3 text-center text-[11px] leading-relaxed text-muted">
          Cole o link ou o @ de um canal para começar a receber os times dos vídeos.
        </p>
      )}

      {/* Status do sync */}
      <div className="mt-2.5 border-t border-ink-800 pt-2 text-[11px] leading-relaxed text-muted sm:text-[10px]">
        <div className="flex items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              syncing ? 'bg-accent' : errorCount > 0 ? 'bg-warn' : 'bg-ok'
            }`}
          />
          <span>
            {syncing ? 'Sincronizando agora…' : `Última sincronização: ${formatDateTime(meta.lastSyncAt)}`}
          </span>
        </div>
        {result && (
          <div className="mt-1 flex flex-wrap gap-x-2 pl-3">
            <span className="text-ok">+{result.added} novo(s)</span>
            <span>{result.total} no feed</span>
            {errorCount > 0 && <span className="text-warn">{errorCount} aviso(s)</span>}
          </div>
        )}
        {errorCount > 0 && (
          <ul className="mt-1 space-y-0.5 text-warn">
            {result?.errors.slice(0, 3).map((err, i) => (
              <li key={i} className="flex items-start gap-1 pl-3" title={err}>
                <AlertIcon className="mt-0.5 h-3 w-3 shrink-0" />
                <span className="min-w-0 truncate">{err}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Como funciona */}
      <details className="group mt-2 border-t border-ink-800 pt-1.5">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-md px-1 py-1.5 text-[11px] font-semibold text-paper-dim transition-colors hover:text-paper sm:text-[10.5px] [&::-webkit-details-marker]:hidden">
          Como funciona o feed
          <ChevronDownIcon className="h-3.5 w-3.5 shrink-0 text-faint transition-transform group-open:rotate-180" />
        </summary>
        <p className="px-1 pb-1 text-[10.5px] leading-relaxed text-muted">
          A sincronização, manual ou de hora em hora, lê o RSS dos canais e procura links do
          PokéPaste e códigos de réplica na descrição dos vídeos. Quando não há paste, o app extrai
          os prints do próprio vídeo. A janela de datas fica em{' '}
          <code className="rounded-sm bg-ink-800 px-1 font-mono text-[10px] text-paper-dim">
            lib/config.ts
          </code>
          .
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
          className={`inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1 rounded-md border px-1.5 text-[11px] font-semibold transition-colors sm:h-8 sm:w-auto sm:flex-none sm:gap-1.5 sm:px-2 ${
            open
              ? 'border-ink-600 bg-ink-800 text-paper'
              : 'border-ink-700 bg-ink-850 text-paper-dim hover:border-ink-600 hover:bg-ink-800 hover:text-paper'
          }`}
        >
          <TvIcon className="h-4 w-4 shrink-0" />
          <span className="truncate">Canais</span>
          <span
            className={`rounded-sm px-1 py-px text-[10px] font-semibold tabular-nums sm:px-1.5 ${
              open ? 'bg-accent/20 text-accent-soft' : 'bg-ink-900 text-muted'
            }`}
          >
            {channels.length}
          </span>
          <span className="hidden min-[360px]:block">
            <ChevronDownIcon
              className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
            />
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
              className="fixed inset-0 z-[55] bg-black/65"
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
