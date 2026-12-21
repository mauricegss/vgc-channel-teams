import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Channel, ReceivedTeam, SyncMeta } from './types';
import { runFrameCapture } from './framecapture';
import TopBar from './components/TopBar';
import TeamList from './components/TeamList';
import TeamDetailModal from './components/TeamDetailModal';
import { AuthGate } from './components/AuthGate';
import type { AuthUser } from './components/AuthGate';
import { AlertIcon, CheckIcon, CloseIcon } from './components/icons';

const POLL_INTERVAL_MS = 5 * 60 * 1000; // 5 minutos

/**
 * Cada sync varre no máximo 3 vídeos novos (limite do servidor, para não
 * estourar timeout). A interface encadeia rodadas automaticamente enquanto
 * houver prints na fila — um clique resolve tudo, carregando aos poucos.
 */
const MAX_SYNC_ROUNDS = 20;
const SYNC_ROUND_DELAY_MS = 800;

const wait = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));

/**
 * Lê a resposta da API. Com a API fora do ar o proxy do Vite devolve um
 * 502 com corpo vazio e o `Response.json()` estoura com um erro técnico
 * ("Unexpected end of JSON input") — aqui vira uma mensagem acionável.
 */
async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text) {
    throw new Error(
      import.meta.env.DEV
        ? `A API não respondeu (HTTP ${res.status}). Rode \`npm run dev\` — ela sobe na porta 3001 junto com o site.`
        : `A API não respondeu (HTTP ${res.status}). Tente novamente em alguns instantes.`
    );
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(
      import.meta.env.DEV
        ? `Resposta inválida da API (HTTP ${res.status}). Confira se \`npm run dev\` está rodando.`
        : `Resposta inválida da API (HTTP ${res.status}). Tente novamente em alguns instantes.`
    );
  }
}

interface NoticeProps {
  tone: 'error' | 'success';
  onClose: () => void;
  children: ReactNode;
}

const Notice = ({ tone, onClose, children }: NoticeProps) => {
  const styles =
    tone === 'error'
      ? 'border-danger/40 bg-ink-850 text-danger'
      : 'border-ok/40 bg-ink-850 text-ok';

  return (
    <div
      className={`pointer-events-auto flex items-start gap-2 rounded-md border px-3 py-2 text-[11px] ${styles}`}
    >
      <span aria-hidden="true" className="mt-0.5 shrink-0">
        {tone === 'error' ? <AlertIcon className="h-3.5 w-3.5" /> : <CheckIcon className="h-3.5 w-3.5" />}
      </span>
      <div className="min-w-0 flex-1 leading-relaxed">{children}</div>
      <button
        type="button"
        onClick={onClose}
        className="grid h-5 w-5 shrink-0 cursor-pointer place-items-center rounded-sm text-current opacity-70 transition-opacity hover:opacity-100"
        aria-label="Fechar aviso"
      >
        <CloseIcon className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};

const PanelHeader = ({ title, count }: { title: string; count: number }) => (
  <div className="flex h-9 shrink-0 items-center justify-between border-b border-ink-800 px-3">
    <h2 className="text-xs font-semibold text-paper-dim">{title}</h2>
    <span className="text-[11px] tabular-nums text-muted">{count}</span>
  </div>
);

interface ChannelSpaceProps {
  user: AuthUser;
  onLogout: () => Promise<void>;
}

function ChannelSpace({ user, onLogout }: ChannelSpaceProps) {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [teams, setTeams] = useState<ReceivedTeam[]>([]);
  const [favorites, setFavorites] = useState<ReceivedTeam[]>([]);
  const [meta, setMeta] = useState<SyncMeta>({});
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [viewingTeam, setViewingTeam] = useState<ReceivedTeam | null>(null);
  const [showFavorites, setShowFavorites] = useState(false);
  const [captureTick, setCaptureTick] = useState(0);
  const captureRunningRef = useRef(false);
  const captureAbortRef = useRef<AbortController | null>(null);

  const favoriteIds = useMemo(() => new Set(favorites.map(fav => fav.id)), [favorites]);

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
          ? import.meta.env.DEV
            ? 'Não consegui acessar o servidor. Confira se `npm run dev` está rodando.'
            : 'Não consegui acessar o servidor. Verifique sua conexão e tente novamente.'
          : e instanceof Error
            ? e.message
            : 'Erro desconhecido ao carregar os dados.'
      );
    } finally {
      setLoading(false);
      // Cada atualização dos dados é um gatilho para conferir se há prints
      // para capturar no navegador (o efeito abaixo deduplica rodadas).
      setCaptureTick(tick => tick + 1);
    }
  }, []);

  /**
   * Depois de uma captura, roda um sync silencioso para transformar os prints
   * novos em cards (sem mexer nos avisos/spinner do usuário) e recarrega o feed.
   */
  const syncAfterCapture = useCallback(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch('/api/sync', { method: 'POST' });
        if (res.ok || res.status !== 409) break;
      } catch {
        break;
      }
      await wait(2000);
    }
    await refresh();
  }, [refresh]);

  const startCapture = useCallback(async () => {
    if (captureRunningRef.current) return;
    captureRunningRef.current = true;
    const controller = new AbortController();
    captureAbortRef.current = controller;
    try {
      const summary = await runFrameCapture({
        signal: controller.signal,
        budgetMs: 120_000,
        maxJobs: 12,
        onJobProgress: async () => {
          await syncAfterCapture();
        },
      });
      const madeProgress =
        summary.completed > 0 ||
        summary.missed > 0 ||
        summary.captured > 0 ||
        summary.partial > 0;
      if (summary.stoppedEarly && madeProgress && !controller.signal.aborted) {
        // Ainda há fila além do teto desta rodada: continua logo em seguida
        // enquanto a página estiver aberta.
        window.setTimeout(() => setCaptureTick(tick => tick + 1), 1500);
      }
    } catch {
      // captura é melhor-esforço: o próximo refresh tenta de novo
    } finally {
      if (captureAbortRef.current === controller) captureAbortRef.current = null;
      captureRunningRef.current = false;
    }
  }, [syncAfterCapture]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(
    () => () => {
      captureAbortRef.current?.abort();
    },
    []
  );

  // Avisos de sucesso somem sozinhos; erros ficam até o usuário fechar.
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 7000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Fecha a gaveta de favoritos no Esc.
  useEffect(() => {
    if (!showFavorites) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowFavorites(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showFavorites]);

  const runSync = useCallback(async () => {
    setSyncing(true);
    setError(null);
    setNotice(null);
    let added = 0;
    let total = 0;
    try {
      for (let round = 1; round <= MAX_SYNC_ROUNDS; round++) {
        const res = await fetch('/api/sync', { method: 'POST' });
        const data = await readJson<{
          added?: number;
          total?: number;
          pending?: number;
          locked?: boolean;
          error?: string;
        }>(res);
        if (!res.ok && !data.locked) throw new Error(data.error ?? 'Falha na sincronização.');
        if (data.locked) {
          setNotice(
            'Já existe uma sincronização em andamento. Os prints pendentes continuam na fila.'
          );
          break;
        }

        added += data.added ?? 0;
        total = data.total ?? total;
        const pending = data.pending ?? 0;
        // Atualiza a cada rodada: os prints aparecem no feed conforme chegam.
        await refresh();

        if (pending === 0) {
          setNotice(`Sincronizado: +${added} time(s) novo(s), ${total} no feed.`);
          break;
        }
        if (round === MAX_SYNC_ROUNDS) {
          setNotice(
            `Sincronizado parcialmente: ainda há ${pending} vídeo(s) na fila. Clique em Sincronizar para continuar.`
          );
          break;
        }
        setNotice(`Buscando prints restantes… ${pending} vídeo(s) na fila.`);
        await wait(SYNC_ROUND_DELAY_MS);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro na sincronização.');
    } finally {
      setSyncing(false);
    }
  }, [refresh]);

  // Ao abrir o app (e depois de syncs/atualizações), captura no próprio
  // navegador os prints que a Vercel não consegue baixar.
  useEffect(() => {
    if (loading || syncing || channels.length === 0) return;
    void startCapture();
  }, [loading, syncing, channels.length, captureTick, startCapture]);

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
        // Fecha o painel antes do sync (que pode encadear várias rodadas).
        void runSync();
        setNotice('Canal adicionado. Buscando os times mais recentes…');
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Erro ao adicionar o canal.';
        setError(message);
        throw e instanceof Error ? e : new Error(message);
      }
    },
    [runSync]
  );

  const removeChannel = useCallback(
    async (id: string) => {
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
            ? `Canal removido. ${removed} time(s) saíram do feed; os favoritos foram mantidos.`
            : 'Canal removido.'
        );
        await refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Erro ao remover o canal.');
      }
    },
    [refresh]
  );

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
    <div className="flex h-dvh flex-col overflow-hidden">
      <TopBar
        user={user}
        onLogout={onLogout}
        favoriteCount={favorites.length}
        channels={channels}
        meta={meta}
        syncing={syncing}
        onAddChannel={addChannel}
        onRemoveChannel={removeChannel}
        onSync={runSync}
        onOpenFavorites={() => setShowFavorites(true)}
      />

      <main className="flex min-h-0 flex-1">
        {/* Feed (coluna principal) */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <PanelHeader title="Feed de times" count={teams.length} />
          <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar pb-[env(safe-area-inset-bottom)]">
            <TeamList
              variant="feed"
              teams={teams}
              loading={loading}
              favoriteIds={favoriteIds}
              hasChannels={channels.length > 0}
              onSelect={setViewingTeam}
              onToggleFavorite={toggleFavorite}
            />
          </div>
        </section>

        {/* Favoritos (coluna direita, independente do feed) */}
        <aside className="hidden min-h-0 w-[320px] shrink-0 flex-col border-l border-ink-800 bg-ink-900/40 lg:flex xl:w-[360px] 2xl:w-[400px]">
          <PanelHeader title="Favoritos" count={favorites.length} />
          <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar">
            <TeamList
              variant="favorites"
              teams={favorites}
              loading={loading}
              favoriteIds={favoriteIds}
              hasChannels={channels.length > 0}
              onSelect={setViewingTeam}
              onToggleFavorite={toggleFavorite}
            />
          </div>
        </aside>
      </main>

      {/* Favoritos no mobile: gaveta à direita */}
      {showFavorites && (
        <div
          className="fixed inset-0 z-50 bg-black/65 lg:hidden"
          onClick={() => setShowFavorites(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Favoritos"
            className="absolute inset-y-0 right-0 flex w-[min(92vw,380px)] flex-col border-l border-ink-800 bg-ink-900"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-ink-800 px-3">
              <h2 className="text-sm font-semibold text-paper">
                Favoritos <span className="ml-1 text-xs tabular-nums text-muted">{favorites.length}</span>
              </h2>
              <button
                type="button"
                onClick={() => setShowFavorites(false)}
                className="grid h-9 w-9 cursor-pointer place-items-center rounded-md text-muted transition-colors hover:bg-ink-800 hover:text-paper"
                title="Fechar"
                aria-label="Fechar favoritos"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar pb-[env(safe-area-inset-bottom)]">
              <TeamList
                variant="favorites"
                teams={favorites}
                loading={loading}
                favoriteIds={favoriteIds}
                hasChannels={channels.length > 0}
                onSelect={team => {
                  setShowFavorites(false);
                  setViewingTeam(team);
                }}
                onToggleFavorite={toggleFavorite}
              />
            </div>
          </div>
        </div>
      )}

      {/* Avisos flutuantes — não empurram o conteúdo */}
      {(error || notice) && (
        <div className="pointer-events-none fixed bottom-[calc(0.75rem+env(safe-area-inset-bottom))] left-3 right-3 z-[70] flex flex-col gap-2 sm:bottom-3 sm:left-auto sm:right-3 sm:w-[min(92vw,360px)]">
          {error && (
            <Notice tone="error" onClose={() => setError(null)}>
              {error}
              {error.includes('Redis') && (
                <div className="mt-1 text-danger/80">
                  {import.meta.env.DEV ? (
                    <>
                      Configure o Upstash e use{' '}
                      <code className="rounded-sm bg-ink-800 px-1 font-mono">vercel dev</code> ou faça
                      deploy.
                    </>
                  ) : (
                    'Armazenamento indisponível no momento. Tente novamente em instantes.'
                  )}
                </div>
              )}
            </Notice>
          )}
          {notice && (
            <Notice tone="success" onClose={() => setNotice(null)}>
              {notice}
            </Notice>
          )}
        </div>
      )}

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

function App() {
  return (
    <AuthGate appName="VGC Channel Teams">
      {({ user, logout }) => <ChannelSpace user={user} onLogout={logout} />}
    </AuthGate>
  );
}

export default App;
