import { useEffect, useRef, useState } from 'react';
import type { Channel, SyncMeta } from '../types';
import { formatDateTime, formatRelative } from '../utils';

interface ChannelsMenuProps {
  channels: Channel[];
  meta: SyncMeta;
  syncing: boolean;
  onAdd: (input: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
}

const TvIcon = () => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    className="h-4 w-4"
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
    className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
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
 * a explicação de como o feed funciona. Substitui o antigo painel central.
 */
const ChannelsMenu = ({ channels, meta, syncing, onAdd, onRemove }: ChannelsMenuProps) => {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
      window.clearTimeout(focusTimer);
    };
  }, [open]);

  const handleAdd = async () => {
    const value = input.trim();
    if (!value || adding) return;
    setAdding(true);
    try {
      await onAdd(value);
      setInput('');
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

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen(value => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Canais monitorados"
        className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-[10px] font-semibold transition-colors ${
          open
            ? 'border-ink-600 bg-ink-800 text-white'
            : 'border-ink-700/80 bg-ink-800/50 text-slate-300 hover:border-ink-600 hover:bg-ink-800 hover:text-white'
        }`}
      >
        <TvIcon />
        <span className="hidden sm:inline">Canais</span>
        <span
          className={`rounded-full px-1.5 py-px text-[10px] font-bold ${
            open ? 'bg-accent/25 text-accent-soft' : 'bg-ink-700/80 text-slate-400'
          }`}
        >
          {channels.length}
        </span>
        <ChevronIcon open={open} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Canais monitorados"
          className="absolute right-0 top-[calc(100%+10px)] z-50 max-h-[calc(100vh-5rem)] w-[min(92vw,380px)] overflow-y-auto rounded-2xl border border-ink-700/80 bg-ink-900 p-3 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.85)] custom-scrollbar"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <div>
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
              className="grid h-7 w-7 cursor-pointer place-items-center rounded-lg text-slate-500 transition-colors hover:bg-ink-800 hover:text-slate-200"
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
            className="flex items-center gap-1.5"
          >
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={e => setInput(e.target.value)}
              placeholder="youtube.com/@canal ou @handle"
              className="h-9 min-w-0 flex-1 rounded-lg border border-ink-600/70 bg-ink-950/80 px-2.5 text-[11px] text-slate-200 transition-colors placeholder:text-slate-600 focus:border-accent/60 focus:outline-none"
            />
            <button
              type="submit"
              disabled={adding || !input.trim()}
              className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-accent px-2.5 text-[11px] font-bold text-ink-950 transition-colors hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-40"
            >
              {adding ? (
                <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-white/40 border-t-white" />
              ) : (
                '+'
              )}
              {adding ? 'Buscando' : 'Adicionar'}
            </button>
          </form>

          {/* Lista */}
          {channels.length > 0 ? (
            <ul className="custom-scrollbar mt-2 max-h-52 space-y-1 overflow-y-auto pr-0.5">
              {channels.map(channel => (
                <li
                  key={channel.id}
                  className="flex items-center gap-2 rounded-lg border border-ink-700/60 bg-ink-850/70 px-2.5 py-1.5"
                >
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-ink-800 text-[9px] font-bold uppercase text-accent-soft">
                    {channel.name.trim().charAt(0) || '▶'}
                  </span>
                  <div className="min-w-0 flex-1">
                    <a
                      href={channel.url}
                      target="_blank"
                      rel="noreferrer"
                      className="block truncate text-[11px] font-semibold text-slate-200 transition-colors hover:text-accent-soft"
                      title={channel.url}
                    >
                      {channel.name}
                    </a>
                    <span className="block truncate text-[9px] text-slate-500">
                      {channel.handle ?? channel.id}
                      {channel.lastCheckedAt ? ` · ${formatRelative(channel.lastCheckedAt)}` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRemove(channel.id)}
                    disabled={removing === channel.id}
                    className="grid h-6 w-6 shrink-0 cursor-pointer place-items-center rounded-md text-slate-500 transition-colors hover:bg-red-950/40 hover:text-red-400 disabled:opacity-40"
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
          <div className="mt-2.5 border-t border-ink-700/60 pt-2 text-[10px] leading-relaxed text-slate-500">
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
            <summary className="flex cursor-pointer list-none items-center justify-between px-2.5 py-1.5 text-[10px] font-semibold text-slate-400 transition-colors hover:text-slate-200 [&::-webkit-details-marker]:hidden">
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
      )}
    </div>
  );
};

export default ChannelsMenu;
