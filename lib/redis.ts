import { Redis } from '@upstash/redis';
import type { Channel, ReceivedTeam, SyncMeta } from './types';

let client: Redis | null = null;

/** Cliente Upstash Redis (REST), criado sob demanda. */
export function getRedis(): Redis {
  if (!client) {
    const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
    if (!url || !token) {
      throw new Error(
        'Upstash Redis não configurado. Defina UPSTASH_REDIS_REST_URL e UPSTASH_REDIS_REST_TOKEN.'
      );
    }
    client = new Redis({ url, token });
  }
  return client;
}

const KEYS = {
  channels: 'vgc_new_channels',
  teams: 'vgc_new_teams',
  favorites: 'vgc_new_favorites',
  meta: 'vgc_new_meta',
  lock: 'vgc_new_sync_lock',
} as const;

export async function loadChannels(): Promise<Channel[]> {
  return (await getRedis().get<Channel[]>(KEYS.channels)) ?? [];
}

export async function saveChannels(channels: Channel[]): Promise<void> {
  await getRedis().set(KEYS.channels, channels);
}

export async function loadTeams(): Promise<ReceivedTeam[]> {
  return (await getRedis().get<ReceivedTeam[]>(KEYS.teams)) ?? [];
}

export async function saveTeams(teams: ReceivedTeam[]): Promise<void> {
  await getRedis().set(KEYS.teams, teams);
}

export async function loadFavorites(): Promise<ReceivedTeam[]> {
  return (await getRedis().get<ReceivedTeam[]>(KEYS.favorites)) ?? [];
}

export async function saveFavorites(favorites: ReceivedTeam[]): Promise<void> {
  await getRedis().set(KEYS.favorites, favorites);
}

export async function loadMeta(): Promise<SyncMeta> {
  return (await getRedis().get<SyncMeta>(KEYS.meta)) ?? {};
}

export async function saveMeta(meta: SyncMeta): Promise<void> {
  await getRedis().set(KEYS.meta, meta);
}

/** Lock simples para impedir syncs concorrentes (expira sozinho em 3 min). */
export async function acquireSyncLock(): Promise<boolean> {
  const result = await getRedis().set(KEYS.lock, Date.now(), { nx: true, ex: 180 });
  return result === 'OK';
}

export async function releaseSyncLock(): Promise<void> {
  await getRedis().del(KEYS.lock);
}
