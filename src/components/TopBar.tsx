import { useEffect, useState } from 'react';
import type { Channel, SyncMeta } from '../types';
import ChannelsMenu from './ChannelsMenu';
import { formatDateTime, formatRelative } from '../utils';
import { AccountButton } from './AuthGate';
import type { AuthUser } from './AuthGate';
import { BrandMark, RefreshIcon, StarIcon } from './icons';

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
    .join('; ');

  return (
    <header className="relative z-40 grid shrink-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1.5 border-b border-ink-700/80 bg-ink-950 px-3 py-2 sm:flex sm:h-12 sm:gap-2 sm:px-4 sm:py-0">
      {/* Marca */}
      <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-2">
        <BrandMark className="h-5 w-5 shrink-0 text-accent" />
        <span className="truncate font-display text-[16px] font-semibold leading-none text-paper">
          VGC <span className="font-medium text-paper-dim">Channel Teams</span>
        </span>
      </div>

      {/* Status do sync */}
      <div
        className="col-start-2 row-start-1 flex items-center gap-1.5 justify-self-end sm:order-2 sm:ml-auto"
        title={statusTitle}
      >
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
            syncing ? 'bg-accent' : errorCount > 0 ? 'bg-warn' : 'bg-ok'
          }`}
        />
        <span className="whitespace-nowrap text-[11px] leading-none text-muted">
          {syncing ? 'sincronizando…' : `sync ${formatRelative(meta.lastSyncAt)}`}
        </span>
      </div>

      {/* Ações: no mobile ocupam a segunda linha; no desktop ficam inline */}
      <div className="col-span-3 row-start-2 grid grid-cols-3 gap-2 sm:contents">
        <button
          type="button"
          onClick={() => void onSync()}
          disabled={syncing || channels.length === 0}
          className="inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1 rounded-md bg-accent px-1.5 text-[11px] font-semibold text-on-accent transition-colors hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-45 sm:order-3 sm:h-8 sm:w-auto sm:flex-none sm:gap-1.5 sm:px-2.5"
          title={channels.length === 0 ? 'Adicione um canal primeiro' : 'Buscar times novos agora'}
          aria-label={syncing ? 'Sincronizando' : 'Sincronizar agora'}
        >
          {syncing ? (
            <span className="inline-block h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-on-accent/30 border-t-on-accent" />
          ) : (
            <RefreshIcon className="h-3.5 w-3.5 shrink-0" />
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
          className="inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-center gap-1 rounded-md border border-ink-700 bg-ink-850 px-1.5 text-[11px] font-semibold text-paper-dim transition-colors hover:border-ink-600 hover:bg-ink-800 hover:text-paper sm:order-6 sm:h-8 sm:w-auto sm:flex-none sm:gap-1.5 sm:px-2 lg:hidden"
          aria-label={`Abrir favoritos (${favoriteCount})`}
        >
          <StarIcon filled={false} className="h-3.5 w-3.5 shrink-0" />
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
