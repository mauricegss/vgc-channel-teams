import { useEffect, useState } from 'react';
import type { Channel, SyncMeta } from '../types';
import ChannelsMenu from './ChannelsMenu';
import { formatDateTime, formatRelative } from '../utils';
import { AccountButton } from './AuthGate';
import type { AuthUser } from './AuthGate';

interface TopBarProps {
  user: AuthUser;
  onLogout: () => Promise<void>;
  favoriteCount: number;
  channels: Channel[];
  meta: SyncMeta;
  syncing: boolean;
  onAddChannel: (input: string) => Promise<void>;
  onRemoveChannel: (id: string) => Promise<void>;
  onSync: () => Promise<void>;
  onOpenFavorites: () => void;
}

const RefreshIcon = () => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    className="h-3.5 w-3.5 shrink-0"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M20 6v5h-5" />
    <path d="M4 18v-5h5" />
    <path d="M6.1 9a7 7 0 0 1 11.3-1.9L20 11M4 13l2.6 3.9A7 7 0 0 0 17.9 15" />
  </svg>
);

const StarIcon = () => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    className="h-3.5 w-3.5 shrink-0"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinejoin="round"
  >
    <path d="M12 3.6l2.55 5.2 5.75.85-4.15 4.05.98 5.7L12 16.7l-5.13 2.7.98-5.7L3.7 9.65l5.75-.85L12 3.6z" />
  </svg>
);

/**
 * Topbar enxuta: no desktop tudo em uma linha; no mobile a primeira linha
 * mostra marca, status do sync e conta, e a segunda distribui as ações
 * (sincronizar, canais e favoritos) em botões de toque confortáveis.
 */
const TopBar = ({
  user,
  onLogout,
  favoriteCount,
  channels,
  meta,
  syncing,
  onAddChannel,
  onRemoveChannel,
  onSync,
  onOpenFavorites,
}: TopBarProps) => {
  const result = meta.lastSyncResult;
  const errorCount = result?.errors.length ?? 0;

  // Mantém "sync há X min" atualizado mesmo sem mudança nos dados.
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick(value => value + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const statusTitle = [
    `Última sincronização: ${formatDateTime(meta.lastSyncAt)}`,
    result ? `+${result.added} novo(s), ${result.total} no feed` : null,
    errorCount > 0 ? `${errorCount} aviso(s)` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <header className="relative z-40 grid shrink-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1.5 border-b border-ink-800/70 bg-ink-950/80 px-3 py-2 backdrop-blur-xl sm:flex sm:h-12 sm:gap-2 sm:px-4 sm:py-0">
      {/* Marca */}
      <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-2">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-linear-to-br from-accent to-accent-2">
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="h-3.5 w-3.5 text-ink-950"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          >
            <circle cx="12" cy="12" r="8.4" />
            <path d="M3.6 12h4.1M16.3 12h4.1" />
            <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" />
          </svg>
        </span>
        <span className="truncate font-display text-[13px] font-bold tracking-tight text-white">
          VGC <span className="text-gradient">Channel Teams</span>
        </span>
      </div>

      {/* Status do sync */}
      <div
        className="col-start-2 row-start-1 flex items-center gap-1.5 justify-self-end sm:order-2 sm:ml-auto"
        title={statusTitle}
      >
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
            syncing ? 'animate-pulse bg-accent-2' : errorCount > 0 ? 'bg-amber-400' : 'bg-emerald-400'
          }`}
        />
        <span className="whitespace-nowrap text-[10px] text-slate-500">
          {syncing ? 'sincronizando…' : `sync ${formatRelative(meta.lastSyncAt)}`}
        </span>
      </div>

      {/* Ações: no mobile ocupam a segunda linha; no desktop ficam inline */}
      <div className="col-span-3 row-start-2 grid grid-cols-3 gap-2 sm:contents">
        <button
          type="button"
          onClick={() => void onSync()}
          disabled={syncing || channels.length === 0}
          className="inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1 rounded-lg bg-linear-to-r from-accent via-[#6d7dff] to-accent-2 px-1.5 text-[10px] font-bold text-ink-950 transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 sm:order-3 sm:h-8 sm:w-auto sm:flex-none sm:gap-1.5 sm:px-2.5"
          title={channels.length === 0 ? 'Adicione um canal primeiro' : 'Buscar times novos agora'}
          aria-label={syncing ? 'Sincronizando' : 'Sincronizar agora'}
        >
          {syncing ? (
            <span className="inline-block h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-ink-950/30 border-t-ink-950" />
          ) : (
            <RefreshIcon />
          )}
          <span className="truncate">{syncing ? 'Buscando' : 'Sincronizar'}</span>
        </button>

        <ChannelsMenu
          className="min-w-0 sm:order-4"
          channels={channels}
          meta={meta}
          syncing={syncing}
          onAdd={onAddChannel}
          onRemove={onRemoveChannel}
        />

        <button
          type="button"
          onClick={onOpenFavorites}
          className="inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1 rounded-lg border border-ink-700/80 bg-ink-800/50 px-1.5 text-[10px] font-semibold text-slate-300 transition-colors hover:border-ink-600 hover:bg-ink-800 hover:text-white sm:order-6 sm:h-8 sm:w-auto sm:flex-none sm:gap-1.5 sm:px-2 lg:hidden"
          aria-label={`Abrir favoritos (${favoriteCount})`}
        >
          <StarIcon />
          <span className="truncate sm:hidden">Favoritos</span>
          <span className="tabular-nums">{favoriteCount}</span>
        </button>
      </div>

      {/* Conta */}
      <div className="col-start-3 row-start-1 justify-self-end sm:order-5">
        <AccountButton user={user} onLogout={onLogout} />
      </div>
    </header>
  );
};

export default TopBar;
