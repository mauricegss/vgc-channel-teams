import { useState } from 'react';
import type { Channel, SyncMeta } from '../types';
import { formatDateTime } from '../utils';

interface ChannelManagerProps {
  channels: Channel[];
  meta: SyncMeta;
  syncing: boolean;
  onAdd: (input: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onSync: () => Promise<void>;
}

const ChannelManager = ({ channels, meta, syncing, onAdd, onRemove, onSync }: ChannelManagerProps) => {
  const [input, setInput] = useState('');
  const [adding, setAdding] = useState(false);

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

  const result = meta.lastSyncResult;

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
      <div className="flex items-center justify-between gap-3 mb-3">
        <h2 className="font-bold text-sm text-slate-200 tracking-wide">
          📺 Canais monitorados
        </h2>
        <button
          onClick={() => void onSync()}
          disabled={syncing || channels.length === 0}
          className="text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white px-3 py-1.5 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5"
        >
          {syncing ? (
            <>
              <span className="inline-block w-3 h-3 border-2 border-white/40 border-t-white rounded-full animate-spin" />
              Sincronizando…
            </>
          ) : (
            <>🔄 Sincronizar agora</>
          )}
        </button>
      </div>

      {/* Adicionar canal */}
      <div className="flex gap-2 mb-3">
        <input
          type="text"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') void handleAdd();
          }}
          placeholder="https://www.youtube.com/@CybertronVGC"
          className="flex-1 min-w-0 text-xs bg-slate-900/80 border border-slate-700/70 rounded-lg px-3 py-2 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-indigo-500/70"
        />
        <button
          onClick={() => void handleAdd()}
          disabled={adding || !input.trim()}
          className="text-xs font-semibold bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 px-3 py-2 rounded-lg transition-colors cursor-pointer shrink-0"
        >
          {adding ? 'Buscando…' : '+ Adicionar'}
        </button>
      </div>

      {/* Lista de canais */}
      {channels.length === 0 ? (
        <div className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-800 rounded-lg">
          Nenhum canal ainda. Cole a URL de um canal VGC acima para começar.
        </div>
      ) : (
        <ul className="space-y-1.5 mb-3">
          {channels.map(channel => (
            <li
              key={channel.id}
              className="flex items-center gap-2 bg-slate-900/60 border border-slate-800 rounded-lg px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <a
                  href={channel.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-semibold text-slate-200 hover:text-indigo-300 truncate block transition-colors"
                  title={channel.url}
                >
                  {channel.name} ↗
                </a>
                <span className="text-[10px] text-slate-500">
                  {channel.handle ?? channel.id}
                  {channel.lastCheckedAt ? ` • verificado ${formatDateTime(channel.lastCheckedAt)}` : ''}
                </span>
              </div>
              <button
                onClick={() => void onRemove(channel.id)}
                className="text-slate-500 hover:text-red-400 text-xs px-1.5 py-1 rounded hover:bg-red-950/40 transition-colors cursor-pointer shrink-0"
                title="Remover canal"
              >
                🗑️
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Status da última sincronização */}
      <div className="text-[11px] text-slate-500 border-t border-slate-800/70 pt-2.5">
        Última sincronização: <span className="text-slate-400">{formatDateTime(meta.lastSyncAt)}</span>
        {result && (
          <>
            {' '}• <span className="text-emerald-400">+{result.added} time(s) novo(s)</span>
            {' '}• <span className="text-slate-400">{result.total} no total</span>
            {result.errors.length > 0 && (
              <>
                {' '}• <span className="text-amber-400">{result.errors.length} aviso(s)</span>
              </>
            )}
          </>
        )}
        {result && result.errors.length > 0 && (
          <ul className="mt-1.5 space-y-0.5 text-amber-400/80">
            {result.errors.slice(0, 5).map((err, i) => (
              <li key={i} className="truncate" title={err}>⚠ {err}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

export default ChannelManager;
