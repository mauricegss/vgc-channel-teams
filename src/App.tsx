import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Channel, ReceivedTeam, SyncMeta } from './types';
import TeamPanel from './components/TeamPanel';
import ChannelManager from './components/ChannelManager';
import TeamDetailModal from './components/TeamDetailModal';

const POLL_INTERVAL_MS = 5 * 60 * 1000; // 5 minutos

/**
 * Lê a resposta da API. Com a API fora do ar o proxy do Vite devolve um
 * 502 com corpo vazio e o `Response.json()` estoura com um erro técnico
 * ("Unexpected end of JSON input") — aqui vira uma mensagem acionável.
 */
async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text) {
    throw new Error(
      `A API não respondeu (HTTP ${res.status}). Rode \`npm run dev\` — ela sobe na porta 3001 junto com o site.`
    );
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(
      `Resposta inválida da API (HTTP ${res.status}). Confira se \`npm run dev\` está rodando.`
    );
  }
}

function App() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [teams, setTeams] = useState<ReceivedTeam[]>([]);
  const [favorites, setFavorites] = useState<ReceivedTeam[]>([]);
  const [meta, setMeta] = useState<SyncMeta>({});
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [viewingTeam, setViewingTeam] = useState<ReceivedTeam | null>(null);

  const favoriteIds = useMemo(
    () => new Set(favorites.map(fav => fav.id)),
    [favorites]
  );

  const refresh = useCallback(async () => {
    try {
      const [channelsRes, teamsRes, favoritesRes] = await Promise.all([
        fetch('/api/channels'),
        fetch('/api/teams'),
        fetch('/api/favorites'),
      ]);
      const channelsData = await readJson<{
        channels?: Channel[];
        meta?: SyncMeta;
        error?: string;
      }>(channelsRes);
      const teamsData = await readJson<{ teams?: ReceivedTeam[]; error?: string }>(teamsRes);
      const favoritesData = await readJson<{ favorites?: ReceivedTeam[]; error?: string }>(
        favoritesRes
      );

      if (!channelsRes.ok) throw new Error(channelsData.error ?? 'Falha ao carregar os canais.');
      if (!teamsRes.ok) throw new Error(teamsData.error ?? 'Falha ao carregar os times.');
      if (!favoritesRes.ok) throw new Error(favoritesData.error ?? 'Falha ao carregar os favoritos.');

      setChannels(channelsData.channels ?? []);
      setMeta(channelsData.meta ?? {});
      setTeams(teamsData.teams ?? []);
      setFavorites(favoritesData.favorites ?? []);
      setError(null);
    } catch (e) {
      setError(
        e instanceof TypeError
          ? 'Não consegui acessar o servidor. Confira se `npm run dev` está rodando.'
          : e instanceof Error
            ? e.message
            : 'Erro desconhecido ao carregar os dados.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const runSync = useCallback(async () => {
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/sync', { method: 'POST' });
      const data = await readJson<{
        added?: number;
        total?: number;
        locked?: boolean;
        error?: string;
      }>(res);
      if (!res.ok && !data.locked) throw new Error(data.error ?? 'Falha na sincronização.');
      setNotice(
        data.locked
          ? 'Já existe uma sincronização em andamento — tente de novo em instantes.'
          : `Sincronizado: +${data.added ?? 0} time(s) novo(s), ${data.total ?? 0} no feed.`
      );
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro na sincronização.');
    } finally {
      setSyncing(false);
    }
  }, [refresh]);

  const addChannel = useCallback(
    async (input: string) => {
      setError(null);
      setNotice(null);
      try {
        const res = await fetch('/api/channels', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ input }),
        });
        const data = await readJson<{
          channels?: Channel[];
          alreadyExists?: boolean;
          error?: string;
        }>(res);
        if (!res.ok) throw new Error(data.error ?? 'Falha ao adicionar o canal.');
        setChannels(data.channels ?? []);
        if (data.alreadyExists) {
          setNotice('Esse canal já está na lista.');
          return;
        }
        setNotice('Canal adicionado! Buscando os times mais recentes…');
        await runSync();
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Erro ao adicionar o canal.');
      }
    },
    [runSync]
  );

  const removeChannel = useCallback(async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/channels?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await readJson<{
        channels?: Channel[];
        removedTeams?: number;
        error?: string;
      }>(res);
      if (!res.ok) throw new Error(data.error ?? 'Falha ao remover o canal.');
      setChannels(data.channels ?? []);
      const removed = data.removedTeams ?? 0;
      setNotice(
        removed > 0
          ? `Canal removido — ${removed} time(s) dele saíram do feed (favoritos mantidos).`
          : 'Canal removido.'
      );
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao remover o canal.');
    }
  }, [refresh]);

  const toggleFavorite = useCallback(
    async (team: ReceivedTeam) => {
      setError(null);
      try {
        const isFavorite = favoriteIds.has(team.id);
        const res = isFavorite
          ? await fetch(`/api/favorites?id=${encodeURIComponent(team.id)}`, { method: 'DELETE' })
          : await fetch('/api/favorites', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ team }),
            });
        const data = await readJson<{ favorites?: ReceivedTeam[]; error?: string }>(res);
        if (!res.ok) throw new Error(data.error ?? 'Falha ao atualizar os favoritos.');
        setFavorites(data.favorites ?? []);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Erro ao favoritar o time.');
      }
    },
    [favoriteIds]
  );

  return (
    <div className="flex h-screen overflow-hidden">
      {/* Painel esquerdo: feed de times novos */}
      <TeamPanel
        variant="feed"
        teams={teams}
        loading={loading}
        favoriteIds={favoriteIds}
        onSelect={setViewingTeam}
        onToggleFavorite={toggleFavorite}
      />

      {/* Coluna central: canais + status */}
      <main className="flex-1 min-w-0 overflow-y-auto custom-scrollbar">
        <div className="max-w-2xl mx-auto px-5 py-6 space-y-5">
          <header>
            <h1 className="text-xl font-extrabold tracking-tight">
              <span className="text-gradient">VGC Channel Teams</span>
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Receba automaticamente os times publicados na descrição dos vídeos dos canais VGC
              que você acompanha — via RSS + PokéPaste.
            </p>
          </header>

          {error && (
            <div className="rounded-lg border border-red-900/60 bg-red-950/40 px-4 py-3 text-xs text-red-300">
              ⚠ {error}
              {error.includes('Redis') && (
                <div className="mt-1 text-red-400/80">
                  Configure as variáveis de ambiente do Upstash e use{' '}
                  <code className="bg-red-950/60 px-1 rounded">vercel dev</code> ou faça deploy.
                </div>
              )}
            </div>
          )}

          {notice && (
            <div className="rounded-lg border border-emerald-900/60 bg-emerald-950/40 px-4 py-3 text-xs text-emerald-300">
              ✓ {notice}
            </div>
          )}

          <ChannelManager
            channels={channels}
            meta={meta}
            syncing={syncing}
            onAdd={addChannel}
            onRemove={removeChannel}
            onSync={runSync}
          />

          {/* Como funciona */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/30 p-4 text-[11px] text-slate-500 leading-relaxed">
            <span className="font-semibold text-slate-400">Como funciona:</span> a cada sincronização
            (manual ou via cron a cada hora) o app lê o feed RSS dos canais, procura na descrição
            links <span className="text-sky-400">PokéPaste</span> e{' '}
            <span className="text-indigo-300">códigos de réplica</span> — sem assumir um formato
            fixo de descrição, já que cada canal escreve do seu jeito — baixa os pastes novos e
            adiciona os times ao feed. Use <span className="text-amber-300">☆</span> para guardar
            um time nos favoritos (direita).
            <div className="mt-2 text-slate-600">
              Janela de datas do feed e outros ajustes ficam em{' '}
              <code className="bg-slate-900/70 px-1 rounded">lib/config.ts</code>. Código de réplica
              sem PokéPaste fica no card com a flag “sem composição” (não existe API pública para
              resolver código em time).
            </div>
          </div>

          <footer className="text-[10px] text-slate-700 pb-4">
            vgc-channel-teams • atualiza a cada 5 min com o site aberto e a cada hora via cron
          </footer>
        </div>
      </main>

      {/* Painel direito: favoritos */}
      <TeamPanel
        variant="favorites"
        teams={favorites}
        loading={loading}
        favoriteIds={favoriteIds}
        onSelect={setViewingTeam}
        onToggleFavorite={toggleFavorite}
      />

      {/* Modal de detalhe do time */}
      {viewingTeam && (
        <TeamDetailModal
          team={viewingTeam}
          isFavorite={favoriteIds.has(viewingTeam.id)}
          onClose={() => setViewingTeam(null)}
          onToggleFavorite={toggleFavorite}
        />
      )}
    </div>
  );
}

export default App;
