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

function getStore(): KeyValueStore {
  const hasUpstash =
    Boolean(process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL) &&
    Boolean(process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN);

  if (hasUpstash) return upstashStore;

  if (!warnedLocal) {
    warnedLocal = true;
    console.log('ℹ️  Sem UPSTASH configurado — usando armazenamento local (.local-store.json).');
  }
  return localStore;
}

const KEYS = {
  channels: 'vgc_new_channels',
  teams: 'vgc_new_teams',
  favorites: 'vgc_new_favorites',
  meta: 'vgc_new_meta',
  lock: 'vgc_new_sync_lock',
  seenVideos: 'vgc_new_seen_videos',
} as const;

/** Limite de IDs guardados (evita crescimento infinito do registro). */
const MAX_SEEN_VIDEOS = 800;

export async function loadChannels(): Promise<Channel[]> {
  return (await getStore().get<Channel[]>(KEYS.channels)) ?? [];
}

export async function saveChannels(channels: Channel[]): Promise<void> {
  await getStore().set(KEYS.channels, channels);
}

export async function loadTeams(): Promise<ReceivedTeam[]> {
  return (await getStore().get<ReceivedTeam[]>(KEYS.teams)) ?? [];
}

export async function saveTeams(teams: ReceivedTeam[]): Promise<void> {
  await getStore().set(KEYS.teams, teams);
}

export async function loadFavorites(): Promise<ReceivedTeam[]> {
  return (await getStore().get<ReceivedTeam[]>(KEYS.favorites)) ?? [];
}

export async function saveFavorites(favorites: ReceivedTeam[]): Promise<void> {
  await getStore().set(KEYS.favorites, favorites);
}

/**
 * IDs de vídeos cujas descrições já foram processadas — evita baixar
 * de novo a descrição de vídeos antigos que saíram do RSS.
 */
export async function loadSeenVideos(): Promise<string[]> {
  return (await getStore().get<string[]>(KEYS.seenVideos)) ?? [];
}

export async function saveSeenVideos(ids: string[]): Promise<void> {
  const unique = [...new Set(ids)].slice(0, MAX_SEEN_VIDEOS);
  await getStore().set(KEYS.seenVideos, unique);
}

export async function loadMeta(): Promise<SyncMeta> {
  return (await getStore().get<SyncMeta>(KEYS.meta)) ?? {};
}

export async function saveMeta(meta: SyncMeta): Promise<void> {
  await getStore().set(KEYS.meta, meta);
}

/** Lock simples para impedir syncs concorrentes (expira sozinho em 3 min). */
export async function acquireSyncLock(): Promise<boolean> {
  return (await getStore().set(KEYS.lock, Date.now(), { nx: true, ex: 180 })) === 'OK';
}

export async function releaseSyncLock(): Promise<void> {
  await getStore().del(KEYS.lock);
}
