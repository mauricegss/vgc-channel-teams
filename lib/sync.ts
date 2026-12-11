import { fetchChannelFeed } from './youtube';
import type { FeedVideo } from './youtube';
import { fetchPokepaste } from './pokepaste';
import { parsePokepaste } from './showdown';
import { extractRefs } from './extract';
import type { PasteRef } from './extract';
import { isWithinFeedWindow } from './config';
import {
  acquireSyncLock,
  releaseSyncLock,
  loadChannels,
  loadTeams,
  loadMeta,
  saveChannels,
  saveTeams,
  saveMeta,
} from './redis';
import type { Channel, ReceivedTeam, SyncResult } from './types';

const MAX_TEAMS = 300;
const PASTE_FETCH_CONCURRENCY = 6;

interface Candidate {
  video: FeedVideo;
  channel: Channel;
  paste?: PasteRef;
  code?: string;
  creatorUrl?: string;
  /** Índice do par (paste/código) dentro do vídeo — só para exibição. */
  index: number;
}

/**
 * Sincroniza todos os canais configurados:
 * 1. Busca o RSS de cada canal (já traz a descrição completa dos últimos ~15 vídeos)
 * 2. Extrai links de PokéPaste + códigos de rental das descrições
 * 3. Baixa e parseia os PokéPastes novos (idempotente: não reprocessa o que já existe)
 * 4. Salva os times ordenados do mais recente para o mais antigo
 */
export async function runSync(): Promise<SyncResult> {
  const locked = await acquireSyncLock();
  if (!locked) {
    return { added: 0, total: 0, errors: [], locked: true };
  }

  try {
    const channels = await loadChannels();
    const existingTeams = await loadTeams();
    const errors: string[] = [];
    const now = new Date().toISOString();

    if (channels.length === 0) {
      return { added: 0, total: existingTeams.length, errors: [] };
    }

    // --- Fase 1: RSS de todos os canais em paralelo ---
    const feedResults = await Promise.allSettled(
      channels.map(async channel => ({
        channel,
        videos: await fetchChannelFeed(channel.id),
      }))
    );

    // --- Fase 2: extrair referências e montar candidatos novos ---
    const seenIds = new Set(existingTeams.map(team => team.id));
    const seenPastes = new Set(
      existingTeams.map(team => team.pokepasteId).filter((id): id is string => Boolean(id))
    );
    const candidates: Candidate[] = [];
    const touchedChannels: Channel[] = [];

    feedResults.forEach(result => {
      if (result.status === 'rejected') {
        errors.push(String(result.reason ?? 'Falha ao buscar o feed do canal'));
        return;
      }
      const { channel, videos } = result.value;
      channel.lastCheckedAt = now;
      touchedChannels.push(channel);

      for (const video of videos) {
        // Respeita a janela de datas configurada em lib/config.ts
        if (!isWithinFeedWindow(video.publishedAt)) continue;
        const refs = extractRefs(video.description);
        if (refs.pastes.length === 0 && refs.codes.length === 0) continue;

        if (refs.pastes.length > 0) {
          // Pares paste ↔ código (por posição, quando a contagem coincide)
          refs.pastes.forEach((paste, i) => {
            if (seenPastes.has(paste.id)) return;
            seenPastes.add(paste.id);
            let code: string | undefined;
            if (refs.codes.length === refs.pastes.length) code = refs.codes[i];
            else if (refs.pastes.length === 1) code = refs.codes[0];
            else code = refs.codes[i];
            candidates.push({
              video,
              channel,
              paste,
              code,
              ...(refs.creatorUrl ? { creatorUrl: refs.creatorUrl } : {}),
              index: i,
            });
          });
        } else {
          // Vídeo só com código de rental, sem PokéPaste
          refs.codes.forEach((code, i) => {
            const id = `${video.videoId}#code${code}`;
            if (seenIds.has(id)) return;
            seenIds.add(id);
            candidates.push({
              video,
              channel,
              code,
              ...(refs.creatorUrl ? { creatorUrl: refs.creatorUrl } : {}),
              index: i,
            });
          });
        }
      }
    });

    // --- Fase 3: baixar os PokéPastes novos (em lotes) ---
    const fetched: { candidate: Candidate; paste: { paste: string; author: string } | null }[] = [];
    for (let i = 0; i < candidates.length; i += PASTE_FETCH_CONCURRENCY) {
      const batch = candidates.slice(i, i + PASTE_FETCH_CONCURRENCY);
      const results = await Promise.all(
        batch.map(async candidate => ({
          candidate,
          paste: candidate.paste ? await fetchPokepaste(candidate.paste.id) : null,
        }))
      );
      fetched.push(...results);
    }

    // --- Fase 4: montar as entradas ---
    const newEntries: ReceivedTeam[] = [];
    const videosWithPaste = new Set<string>();

    for (const { candidate, paste } of fetched) {
      const { video, channel, code, paste: pasteRef, creatorUrl } = candidate;

      if (pasteRef) {
        videosWithPaste.add(video.videoId);
        if (!paste) {
          errors.push(`PokéPaste indisponível: ${pasteRef.url}`);
          continue;
        }
        const team = parsePokepaste(paste.paste);
        if (team.length === 0) {
          errors.push(`PokéPaste sem Pokémon legível: ${pasteRef.url}`);
          continue;
        }
        newEntries.push({
          id: `${video.videoId}#${pasteRef.id}`,
          videoId: video.videoId,
          videoTitle: video.title,
          videoUrl: `https://www.youtube.com/watch?v=${video.videoId}`,
          thumbnailUrl: video.thumbnailUrl,
          channelName: channel.name,
          channelId: channel.id,
          publishedAt: video.publishedAt,
          pokepasteId: pasteRef.id,
          pokepasteUrl: pasteRef.url,
          ...(paste.author ? { pokepasteAuthor: paste.author } : {}),
          ...(code ? { rentalCode: code } : {}),
          ...(creatorUrl ? { creatorUrl } : {}),
          team,
          extractedAt: now,
        });
      } else if (code) {
        newEntries.push({
          id: `${video.videoId}#code${code}`,
          videoId: video.videoId,
          videoTitle: video.title,
          videoUrl: `https://www.youtube.com/watch?v=${video.videoId}`,
          thumbnailUrl: video.thumbnailUrl,
          channelName: channel.name,
          channelId: channel.id,
          publishedAt: video.publishedAt,
          rentalCode: code,
          ...(creatorUrl ? { creatorUrl } : {}),
          team: [],
          extractedAt: now,
        });
      }
    }

    // Se o vídeo ganhou PokéPaste agora, remove entradas antigas "só código" dele
    let teams = existingTeams.filter(
      team => !(videosWithPaste.has(team.videoId) && !team.pokepasteId)
    );
    teams = [...teams, ...newEntries];

    // Remove do feed entradas fora da janela de datas (lib/config.ts)
    teams = teams.filter(team => !team.publishedAt || isWithinFeedWindow(team.publishedAt));

    // Ordena do mais recente para o mais antigo e limita o tamanho
    teams.sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''));
    teams = teams.slice(0, MAX_TEAMS);

    await saveTeams(teams);
    if (touchedChannels.length > 0) await saveChannels(channels);

    const meta = await loadMeta();
    meta.lastSyncAt = now;
    meta.lastSyncResult = { added: newEntries.length, total: teams.length, errors: errors.slice(0, 20) };
    await saveMeta(meta);

    return { added: newEntries.length, total: teams.length, errors };
  } finally {
    await releaseSyncLock();
  }
}
