import { Redis } from '@upstash/redis';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Channel, ReceivedTeam, SyncMeta } from './types';

/**
 * Abstração de armazenamento com dois backends:
 *
 *  - PRODUÇÃO: se UPSTASH_REDIS_REST_URL/TOKEN estiverem definidos → Upstash Redis.
 *  - LOCAL:   sem configuração → arquivo `.local-store.json` na raiz do projeto
 *             (perfeito para testar sem conta, sem deploy — dados ficam só na sua máquina).
 *
 * A troca é automática: é só definir as env vars (ou removê-las) e reiniciar.
 *
 * Todos os registros são isolados por usuário (`vgc_channel:<usuário>:<campo>`).
 * A conta `mauricegss` (dona do Hub) herda os dados legados `vgc_new_*` na
 * primeira leitura, sem apagar o registro antigo (migração não destrutiva).
 */
interface KeyValueStore {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, opts?: { nx?: boolean; ex?: number }): Promise<'OK' | null>;
  del(key: string): Promise<void>;
}

// ------------------------------------------------------------------ Upstash

let upstashClient: Redis | null = null;

function getUpstash(): Redis {
  if (!upstashClient) {
    const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
    if (!url || !token) {
      throw new Error(
        'Upstash Redis não configurado (UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN).'
      );
    }
    upstashClient = new Redis({ url, token });
  }
  return upstashClient;
}

const upstashStore: KeyValueStore = {
  async get<T>(key: string) {
    return (await getUpstash().get<T>(key)) ?? null;
  },
  async set<T>(key: string, value: T, opts?: { nx?: boolean; ex?: number }) {
    const redis = getUpstash();
    if (opts?.nx) {
      const result = opts.ex
        ? await redis.set(key, value, { nx: true, ex: opts.ex })
        : await redis.set(key, value, { nx: true });
      return result === 'OK' ? 'OK' : null;
    }
    await redis.set(key, value, opts?.ex ? { ex: opts.ex } : undefined);
    return 'OK';
  },
  async del(key: string) {
    await getUpstash().del(key);
  },
};

// ------------------------------------------------------------------- Local

interface StoredEntry {
  value: unknown;
  expiresAt?: number;
}

const localFilePath = path.join(process.cwd(), '.local-store.json');
let localData: Map<string, StoredEntry> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

async function ensureLocalData(): Promise<Map<string, StoredEntry>> {
  if (localData) return localData;
  try {
    const raw = await readFile(localFilePath, 'utf8');
    localData = new Map(Object.entries(JSON.parse(raw) as Record<string, StoredEntry>));
  } catch {
    localData = new Map();
  }
  // descarta entradas expiradas (ex.: lock de sincronização)
  const now = Date.now();
  for (const [key, entry] of localData) {
    if (entry.expiresAt && entry.expiresAt <= now) localData.delete(key);
  }
  return localData;
}

/** Grava o arquivo inteiro de forma serializada (última escrita vence). */
function persistLocal(): Promise<void> {
  const json = JSON.stringify(Object.fromEntries(localData ?? []), null, 2);
  writeQueue = writeQueue
    .then(() => writeFile(localFilePath, json, 'utf8'))
    .catch(error => console.error('Falha ao gravar .local-store.json:', error));
  return writeQueue;
}

const localStore: KeyValueStore = {
  async get<T>(key: string) {
    const data = await ensureLocalData();
    const entry = data.get(key);
    if (!entry) return null;
    if (entry.expiresAt && entry.expiresAt <= Date.now()) {
      data.delete(key);
      await persistLocal();
      return null;
    }
    return entry.value as T;
  },
  async set<T>(key: string, value: T, opts?: { nx?: boolean; ex?: number }) {
    const data = await ensureLocalData();
    const existing = data.get(key);
    const alive = existing && (!existing.expiresAt || existing.expiresAt > Date.now());
    if (opts?.nx && alive) return null;
    data.set(key, {
      value,
      ...(opts?.ex ? { expiresAt: Date.now() + opts.ex * 1000 } : {}),
    });
    await persistLocal();
    return 'OK';
  },
  async del(key: string) {
    const data = await ensureLocalData();
    data.delete(key);
    await persistLocal();
  },
};

// ------------------------------------------------------------- Store efetivo

let warnedLocal = false;

/** Upstash configurado? Sem isso o app roda em modo local (`.local-store.json`). */
export function isUpstashConfigured(): boolean {
  return (
    Boolean(process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL) &&
    Boolean(process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN)
  );
}

/** Cliente Upstash (usado também pelo armazenamento de prints). */
export function getUpstashClient(): Redis {
  return getUpstash();
}

function getStore(): KeyValueStore {
  if (isUpstashConfigured()) return upstashStore;

  if (!warnedLocal) {
    warnedLocal = true;
    console.log('⚠️  Sem UPSTASH configurado — usando armazenamento local (.local-store.json).');
  }
  return localStore;
}

const LEGACY_OWNER = 'mauricegss';

type Field =
  | 'channels'
  | 'teams'
  | 'favorites'
  | 'meta'
  | 'seen_videos'
  | 'sync_lock'
  | 'frame_misses'
  | 'frame_progress';

const LEGACY_KEYS: Record<Field, string | null> = {
  channels: 'vgc_new_channels',
  teams: 'vgc_new_teams',
  favorites: 'vgc_new_favorites',
  meta: 'vgc_new_meta',
  seen_videos: 'vgc_new_seen_videos',
  sync_lock: 'vgc_new_sync_lock',
  frame_misses: null,
  frame_progress: null,
};

function scopedKey(username: string, field: Field): string {
  return `vgc_channel:${username}:${field}`;
}

/** Lê o registro do usuário; para o dono, migra o valor legado na primeira vez. */
async function readScoped<T>(username: string, field: Field): Promise<T | null> {
  const store = getStore();
  const key = scopedKey(username, field);
  const current = await store.get<T>(key);
  if (current !== null && current !== undefined) return current;

  if (username === LEGACY_OWNER) {
    const legacyKey = LEGACY_KEYS[field];
    if (!legacyKey) return null;
    const legacy = await store.get<T>(legacyKey);
    if (legacy !== null && legacy !== undefined) {
      await store.set(key, legacy);
      return legacy;
    }
  }
  return null;
}

async function writeScoped<T>(username: string, field: Field, value: T): Promise<void> {
  await getStore().set(scopedKey(username, field), value);
}

/** Limite de IDs guardados (evita crescimento infinito do registro). */
const MAX_SEEN_VIDEOS = 800;

export async function loadChannels(username: string): Promise<Channel[]> {
  return (await readScoped<Channel[]>(username, 'channels')) ?? [];
}

export async function saveChannels(username: string, channels: Channel[]): Promise<void> {
  await writeScoped(username, 'channels', channels);
}

export async function loadTeams(username: string): Promise<ReceivedTeam[]> {
  return (await readScoped<ReceivedTeam[]>(username, 'teams')) ?? [];
}

export async function saveTeams(username: string, teams: ReceivedTeam[]): Promise<void> {
  await writeScoped(username, 'teams', teams);
}

export async function loadFavorites(username: string): Promise<ReceivedTeam[]> {
  return (await readScoped<ReceivedTeam[]>(username, 'favorites')) ?? [];
}

export async function saveFavorites(username: string, favorites: ReceivedTeam[]): Promise<void> {
  await writeScoped(username, 'favorites', favorites);
}

/**
 * IDs de vídeos cujas descrições já foram processadas — evita baixar
 * de novo a descrição de vídeos antigos que saíram do RSS.
 */
export async function loadSeenVideos(username: string): Promise<string[]> {
  return (await readScoped<string[]>(username, 'seen_videos')) ?? [];
}

export async function saveSeenVideos(username: string, ids: string[]): Promise<void> {
  const unique = [...new Set(ids)].slice(0, MAX_SEEN_VIDEOS);
  await writeScoped(username, 'seen_videos', unique);
}

export async function loadMeta(username: string): Promise<SyncMeta> {
  return (await readScoped<SyncMeta>(username, 'meta')) ?? {};
}

export async function saveMeta(username: string, meta: SyncMeta): Promise<void> {
  await writeScoped(username, 'meta', meta);
}

/**
 * "Misses" do pipeline de prints (vídeo + instante ISO da tentativa sem
 * sucesso). Vivem numa chave separada do meta para o endpoint que recebe o
 * relato do navegador não disputar gravação com um sync em andamento.
 */
export async function loadFrameMisses(username: string): Promise<Record<string, string>> {
  return (await readScoped<Record<string, string>>(username, 'frame_misses')) ?? {};
}

export async function saveFrameMisses(
  username: string,
  misses: Record<string, string>
): Promise<void> {
  await writeScoped(username, 'frame_misses', misses);
}

/**
 * Progresso parcial da varredura de prints feito pelo navegador:
 * videoId → índice do trecho (em texto) → próximo instante (segundos) a
 * escanear. Fica em chave separada do meta para o endpoint de captura não
 * disputar gravação com um sync em andamento.
 */
export type FrameProgressMap = Record<string, Record<string, number>>;

export async function loadFrameProgress(username: string): Promise<FrameProgressMap> {
  return (await readScoped<FrameProgressMap>(username, 'frame_progress')) ?? {};
}

export async function saveFrameProgress(
  username: string,
  progress: FrameProgressMap
): Promise<void> {
  await writeScoped(username, 'frame_progress', progress);
}

/** Lock simples por usuário para impedir syncs concorrentes (expira em 3 min). */
export async function acquireSyncLock(username: string): Promise<boolean> {
  return (
    (await getStore().set(scopedKey(username, 'sync_lock'), Date.now(), { nx: true, ex: 180 })) ===
    'OK'
  );
}

export async function releaseSyncLock(username: string): Promise<void> {
  await getStore().del(scopedKey(username, 'sync_lock'));
}
