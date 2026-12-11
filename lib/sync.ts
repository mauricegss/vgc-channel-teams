import { fetchChannelAllVideos } from './youtube';
import type { FeedVideo } from './youtube';
import { fetchPokepaste } from './pokepaste';
import { parsePokepaste } from './showdown';
import { extractRefs, pairCodesWithPastes } from './extract';
import type { ExtractedRefs, PasteRef } from './extract';
import { resolvePokepasteLinks } from './shortlinks';
import { fetchTweetImagesAll, videoThumbnailImages } from './tweets';
import { DEEP_FETCH_CONFIG, isWithinFeedWindow } from './config';
import {
  acquireSyncLock,
  releaseSyncLock,
  loadChannels,
  loadTeams,
  loadMeta,
  loadSeenVideos,
  saveChannels,
  saveTeams,
  saveMeta,
  saveSeenVideos,
} from './redis';
import type { Channel, ReceivedTeam, SyncResult } from './types';

const MAX_TEAMS = 300;
const PASTE_FETCH_CONCURRENCY = 6;
/** Teto de buscas de tweet por sync (cada uma = 1 request grátis ao x.com). */
const MAX_TWEET_FETCHES_PER_SYNC = 12;

interface Candidate {
  video: FeedVideo;
  channel: Channel;
  paste?: PasteRef;
  code?: string;
  creatorUrl?: string;
  /** Prints do time (tweets/thumbnail) quando o vídeo não tem PokéPaste. */
  images?: string[];
  /** Índice do par (paste/código) dentro do vídeo — só para exibição. */
  index: number;
}

/**
 * Sincroniza todos os canais configurados:
 * 1. Busca o RSS de cada canal (descrição completa dos últimos ~15 vídeos)
 *    + a aba "Vídeos" para alcançar vídeos mais antigos (descrição via innertube)
 * 2. Extrai links de PokéPaste + códigos de rental das descrições
 *    (resolve também links encurtados tipo t.co que escondem um PokéPaste)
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
    const seenVideos = await loadSeenVideos();
    const seenVideoSet = new Set(seenVideos);
    const errors: string[] = [];
    const now = new Date().toISOString();

    if (channels.length === 0) {
      return { added: 0, total: existingTeams.length, errors: [] };
    }

    // --- Fase 1: RSS + busca profunda de todos os canais em paralelo ---
    const feedResults = await Promise.allSettled(
      channels.map(async channel => ({
        channel,
        videos: await fetchChannelAllVideos(channel.id, seenVideoSet, DEEP_FETCH_CONFIG),
      }))
    );

    // --- Fase 2: extrair referências por vídeo ---
    const seenIds = new Set(existingTeams.map(team => team.id));
    const seenPastes = new Set(
      existingTeams.map(team => team.pokepasteId).filter((id): id is string => Boolean(id))
    );
    // Vídeos que já têm time com PokéPaste — não precisa resolver links de novo
    const videosWithExistingPaste = new Set(
      existingTeams
        .filter(team => team.pokepasteId)
        .map(team => team.videoId)
    );

    interface VideoRefs {
      video: FeedVideo;
      channel: Channel;
      refs: ExtractedRefs;
    }
    const perVideo: VideoRefs[] = [];
    const processedIds = new Set<string>();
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
        // Marca como examinado (evita rebaixar a descrição na próxima sync,
        // inclusive de vídeos fora da janela que já temos)
        processedIds.add(video.videoId);
        // Respeita a janela de datas configurada em lib/config.ts
        if (!isWithinFeedWindow(video.publishedAt)) continue;
        const refs = extractRefs(video.description);
        if (
          refs.pastes.length === 0 &&
          refs.codes.length === 0 &&
          refs.shortLinks.length === 0 &&
          refs.tweets.length === 0
        ) {
          continue;
        }
        perVideo.push({ video, channel, refs });
      }
    });

    // Resolve links encurtados (t.co, bit.ly…) onde não há PokéPaste direto —
    // ex.: "Colar: https://t.co/..." que redireciona para pokepast.es/...
    const needResolution = perVideo.filter(
      item =>
        item.refs.pastes.length === 0 &&
        item.refs.shortLinks.length > 0 &&
        !videosWithExistingPaste.has(item.video.videoId)
    );
    await Promise.all(
      needResolution.map(async item => {
        item.refs.pastes = await resolvePokepasteLinks(item.refs.shortLinks);
      })
    );

    // --- Fase 2a: prints do time para vídeos SEM PokéPaste (grátis: só HTTP) ---
    // 1) imagens anexadas ao tweet do criador (folha do HOME: ataques + spreads)
    // 2) fallback: frames da thumbnail do vídeo (URLs determinísticas, zero request)
    const imagesByVideo = new Map<string, string[]>();
    {
      // Vídeos que já têm print salvo não são buscados de novo (idempotente)
      const alreadyHasImages = new Set(
        existingTeams
          .filter(team => team.teamImages && team.teamImages.length > 0)
          .map(team => team.videoId)
      );
      const needTweet = perVideo.filter(
        item =>
          item.refs.pastes.length === 0 &&
          item.refs.tweets.length > 0 &&
          !alreadyHasImages.has(item.video.videoId)
      );
      const tweetResults = await Promise.all(
        needTweet.slice(0, MAX_TWEET_FETCHES_PER_SYNC).map(async item => ({
          videoId: item.video.videoId,
          images: await fetchTweetImagesAll(item.refs.tweets),
        }))
      );
      for (const result of tweetResults) {
        if (result.images.length > 0) imagesByVideo.set(result.videoId, result.images);
      }
      // Fallback (thumbnail) para quem não tem tweet ou cujo tweet falhou
      for (const item of perVideo) {
        if (item.refs.pastes.length > 0) continue; // tem paste → não precisa de print
        if (imagesByVideo.has(item.video.videoId)) continue;
        if (alreadyHasImages.has(item.video.videoId)) continue;
        imagesByVideo.set(item.video.videoId, videoThumbnailImages(item.video.videoId));
      }
    }

    // --- Fase 2b: montar candidatos novos ---
    const candidates: Candidate[] = [];
    /** pasteId → código descoberto para enriquecer times já salvos. */
    const enrichCodes = new Map<string, string>();

    for (const { video, channel, refs } of perVideo) {
      if (refs.pastes.length === 0 && refs.codes.length === 0) continue;

      if (refs.pastes.length > 0) {
        // Pareamento genérico: código da mesma linha do paste + órfãos na ordem
        const pairedCodes = pairCodesWithPastes(refs.pastes, refs.codes);
        refs.pastes.forEach((paste, i) => {
          const code = pairedCodes[i];
          if (seenPastes.has(paste.id)) {
            // Já existe um time deste paste — guarda o código para enriquecer
            // o metadado se ele ainda não tiver (ex.: código visto só agora)
            if (code) enrichCodes.set(paste.id, code);
            return;
          }
          seenPastes.add(paste.id);
          candidates.push({
            video,
            channel,
            paste,
            code,
            ...(refs.creatorUrl ? { creatorUrl: refs.creatorUrl } : {}),
            index: i,
          });
        });
      } else if (refs.codes.length > 0 && !videosWithExistingPaste.has(video.videoId)) {
        // Vídeo só com código de rental, sem PokéPaste
        // (pulado quando o vídeo já tem time completo com PokéPaste)
        const images = imagesByVideo.get(video.videoId);
        refs.codes.forEach((code, i) => {
          const id = `${video.videoId}#code${code}`;
          if (seenIds.has(id)) return;
          seenIds.add(id);
          candidates.push({
            video,
            channel,
            code,
            ...(images && images.length > 0 ? { images } : {}),
            ...(refs.creatorUrl ? { creatorUrl: refs.creatorUrl } : {}),
            index: i,
          });
        });
      } else if (
        refs.pastes.length === 0 &&
        refs.codes.length === 0 &&
        refs.tweets.length > 0 &&
        !videosWithExistingPaste.has(video.videoId)
      ) {
        // Vídeo sem paste e sem código, mas com tweet do time → entra no feed
        // só com os prints (o usuário vê a foto do time no card/modal)
        const images = imagesByVideo.get(video.videoId);
        if (!images || images.length === 0) continue;
        const id = `${video.videoId}#images`;
        if (seenIds.has(id)) continue;
        seenIds.add(id);
        candidates.push({
          video,
          channel,
          images,
          ...(refs.creatorUrl ? { creatorUrl: refs.creatorUrl } : {}),
          index: 0,
        });
      }
    }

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
      const { video, channel, code, paste: pasteRef, creatorUrl, images } = candidate;
      const withImages =
        images && images.length > 0 ? { teamImages: images } : {};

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
          ...withImages,
          team: [],
          extractedAt: now,
        });
      } else if (images && images.length > 0) {
        // Só prints: vídeo com tweet do time, sem paste e sem código
        newEntries.push({
          id: `${video.videoId}#images`,
          videoId: video.videoId,
          videoTitle: video.title,
          videoUrl: `https://www.youtube.com/watch?v=${video.videoId}`,
          thumbnailUrl: video.thumbnailUrl,
          channelName: channel.name,
          channelId: channel.id,
          publishedAt: video.publishedAt,
          ...(creatorUrl ? { creatorUrl } : {}),
          teamImages: images,
          team: [],
          extractedAt: now,
        });
      }
    }

    // Vídeos que já têm time completo (com PokéPaste) — entradas antigas
    // "só código" desses vídeos são removidas (evita duplicata)
    for (const team of [...existingTeams, ...newEntries]) {
      if (team.pokepasteId) videosWithPaste.add(team.videoId);
    }
    let teams = existingTeams.filter(
      team => !(videosWithPaste.has(team.videoId) && !team.pokepasteId)
    );
    teams = [...teams, ...newEntries];

    // Remove do feed entradas fora da janela de datas (lib/config.ts)
    teams = teams.filter(team => !team.publishedAt || isWithinFeedWindow(team.publishedAt));

    // Enriquece times existentes com códigos descobertos em syncs futuros
    // (ex.: o código na mesma linha do paste só foi pareado agora)
    if (enrichCodes.size > 0) {
      for (const team of teams) {
        if (!team.pokepasteId || team.rentalCode) continue;
        const code = enrichCodes.get(team.pokepasteId);
        if (code) team.rentalCode = code;
      }
    }

    // Enriquece times existentes sem PokéPaste com prints descobertos agora
    // (ex.: entradas antigas "só código" ganham a folha do tweet)
    if (imagesByVideo.size > 0) {
      for (const team of teams) {
        if (team.pokepasteId || (team.teamImages && team.teamImages.length > 0)) continue;
        const images = imagesByVideo.get(team.videoId);
        if (images && images.length > 0) team.teamImages = images;
      }
    }

    // Ordena do mais recente para o mais antigo e limita o tamanho
    teams.sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''));
    teams = teams.slice(0, MAX_TEAMS);

    await saveTeams(teams);
    if (touchedChannels.length > 0) await saveChannels(channels);
    // Marca os vídeos examinados como processados (evita rebaixar descrições)
    await saveSeenVideos([...seenVideos, ...processedIds]);

    const meta = await loadMeta();
    meta.lastSyncAt = now;
    meta.lastSyncResult = { added: newEntries.length, total: teams.length, errors: errors.slice(0, 20) };
    await saveMeta(meta);

    return { added: newEntries.length, total: teams.length, errors };
  } finally {
    await releaseSyncLock();
  }
}
