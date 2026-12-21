import { fetchChannelAllVideos, fetchInnertubeCreds, fetchVideoDetails } from './youtube';
import type { FeedVideo } from './youtube';
import { fetchPokepaste } from './pokepaste';
import { parsePokepaste } from './showdown';
import { extractRefs, pairCodesWithPastes, unpairedCodeEntries } from './extract';
import type { ExtractedRefs, PasteRef } from './extract';
import { resolvePokepasteLinks } from './shortlinks';
import { buildTeamWindowsForRefs } from './videoframes';
import type { TeamFramePair } from './videoframes';
import { frameExists, refreshFrameIndex } from './framestore';
import { activeFrameMisses, storedImagesForWindows } from './framejobs';
import { ORPHAN_PROBE_END_S, TABS, frameFileName } from './framepixels';
import { DEEP_FETCH_CONFIG, isWithinFeedWindow } from './config';
import {
  acquireSyncLock,
  releaseSyncLock,
  loadChannels,
  loadTeams,
  loadFavorites,
  saveFavorites,
  loadMeta,
  loadFrameMisses,
  saveFrameProgress,
  loadFrameProgress,
  loadSeenVideos,
  saveChannels,
  saveTeams,
  saveMeta,
  saveFrameMisses,
  saveSeenVideos,
} from './redis';
import type {
  Channel,
  FrameBacklogItem,
  FrameProbeItem,
  ReceivedTeam,
  SyncResult,
} from './types';

const MAX_TEAMS = 300;
const PASTE_FETCH_CONCURRENCY = 6;
/** Máx. de descrições antigas baixadas por sync só para reconstruir a fila. */
const MAX_FRAME_BACKFILL_PER_SYNC = 3;
/**
 * Versão do pipeline de prints. Ao mudar, limpa os "misses" antigos uma única
 * vez para o sync tentar de novo os vídeos que falharam no ambiente anterior.
 * v3: os prints passaram a ser capturados pelo navegador do usuário (o IP da
 * Vercel é bloqueado pelo YouTube) — os misses da extração no servidor não
 * valem mais.
 */
const FRAME_PIPELINE_VERSION = 3;

/** Imagem extraída do vídeo? (`/frames/<videoId>-moves.jpg` etc.) */
const isFrameImage = (url: string): boolean =>
  url.startsWith('/frames/') || url.startsWith('/api/frames/');

/** Nome do arquivo de print a partir da URL salva (`/frames/<arquivo>`). */
const frameNameFromUrl = (url: string): string =>
  url.split('/').filter(Boolean).pop() ?? '';

/**
 * Prints do i-ésimo time do vídeo, na MESMA ordem dos códigos da descrição
 * (num vídeo de compilação cada capítulo é um time; num vídeo normal só
 * existe o índice 0). `undefined` quando não há prints para esse time.
 */
function framesForIndex(
  pairs: TeamFramePair[] | undefined,
  index: number
): string[] | undefined {
  const pair = pairs?.[index];
  return pair && pair.images.length > 0 ? pair.images : undefined;
}

interface Candidate {
  video: FeedVideo;
  channel: Channel;
  paste?: PasteRef;
  code?: string;
  creatorUrl?: string;
  /** Prints das 2 abas (Moves & More + Stats) quando o vídeo não tem PokéPaste. */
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
export async function runSync(username: string): Promise<SyncResult> {
  const locked = await acquireSyncLock(username);
  if (!locked) {
    return { added: 0, total: 0, errors: [], locked: true };
  }

  try {
    const channels = await loadChannels(username);
    const existingTeams = await loadTeams(username);
    const seenVideos = await loadSeenVideos(username);
    const seenVideoSet = new Set(seenVideos);
    const errors: string[] = [];
    const now = new Date().toISOString();
    const metaBefore = await loadMeta(username);
    const liveStatusCache: Record<string, boolean> = {
      ...(metaBefore.videoLiveStatus ?? {}),
    };

    if (channels.length === 0) {
      // Nenhum canal monitorado → nenhum time pode sobrar no feed
      // (cobre o caso de todos os canais terem sido apagados)
      if (existingTeams.length > 0) await saveTeams(username, []);
      return { added: 0, total: 0, errors: [] };
    }

    // Índice dos prints existentes (Upstash na Vercel / arquivos no local).
    await refreshFrameIndex();

    // --- Fase 1: RSS + busca profunda de todos os canais em paralelo ---
    const feedResults = await Promise.allSettled(
      channels.map(async channel => ({
        channel,
        videos: await fetchChannelAllVideos(
          channel.id,
          seenVideoSet,
          DEEP_FETCH_CONFIG,
          liveStatusCache
        ),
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
    /** Todos os vídeos dentro da janela do feed (mesmo sem nenhuma ref). */
    const windowVideos: VideoRefs[] = [];
    /** Vídeos com alguma pista na descrição (paste, código, link curto ou tweet). */
    const perVideo: VideoRefs[] = [];
    const processedIds = new Set<string>();
    const fetchedVideoIds = new Set<string>();
    const liveVideoIds = new Set<string>();
    const touchedChannels: Channel[] = [];

    const isTransientFeedError = (message: string): boolean =>
      /^(?:Error: )?HTTP (?:429|5\d\d)\b/.test(message);

    feedResults.forEach(result => {
      if (result.status === 'rejected') {
        const message =
          result.reason instanceof Error
            ? result.reason.message
            : String(result.reason ?? 'Falha ao buscar o feed do canal');
        // 503/429 do YouTube é oscilação do upstream (IP de datacenter), já
        // repetida em fetchText; não é um erro acionável para o usuário.
        // Mantém o feed anterior do canal e registra só no log do servidor.
        if (isTransientFeedError(message)) {
          console.warn('[sync] falha transitória no feed do canal:', message);
        } else {
          errors.push(message);
        }
        return;
      }
      const { channel, videos } = result.value;
      channel.lastCheckedAt = now;
      touchedChannels.push(channel);

      for (const video of videos) {
        // Marca como examinado (evita rebaixar a descrição na próxima sync,
        // inclusive de vídeos fora da janela que já temos)
        processedIds.add(video.videoId);
        fetchedVideoIds.add(video.videoId);
        // Lives e VODs de live nunca viram card (nem entram na fila/sonda)
        if (video.isLiveContent) {
          liveVideoIds.add(video.videoId);
          continue;
        }
        // Respeita a janela de datas configurada em lib/config.ts
        if (!isWithinFeedWindow(video.publishedAt)) continue;
        const refs = extractRefs(video.description);
        const entry = { video, channel, refs };
        windowVideos.push(entry);
        if (
          refs.pastes.length === 0 &&
          refs.codes.length === 0 &&
          refs.shortLinks.length === 0 &&
          refs.tweets.length === 0
        ) {
          // Sem NENHUMA pista na descrição: pode ser um vídeo cujo time só
          // aparece na tela. Entra na descoberta por frames (fase 2b/2c).
          continue;
        }
        perVideo.push(entry);
      }
    });

    // Remove do feed cards antigos de lives/VODs de live (favoritos ficam
    // intactos, pois vivem em outro registro).
    for (let i = existingTeams.length - 1; i >= 0; i--) {
      if (liveVideoIds.has(existingTeams[i].videoId)) existingTeams.splice(i, 1);
    }

    // Resolve links encurtados (t.co, bit.ly…) onde não há PokéPaste direto —
    // ex.: "Colar: https://t.co/..." que redireciona para pokepast.es/...
    // Mesmo quando o vídeo já tem um time salvo, resolve se a descrição também
    // tem códigos soltos: é o único jeito de saber que o código pertence ao
    // paste e não é um time novo (evita card duplicado).
    const needResolution = perVideo.filter(
      item =>
        item.refs.pastes.length === 0 &&
        item.refs.shortLinks.length > 0 &&
        (!videosWithExistingPaste.has(item.video.videoId) || item.refs.codes.length > 0)
    );
    await Promise.all(
      needResolution.map(async item => {
        item.refs.pastes = await resolvePokepasteLinks(item.refs.shortLinks);
      })
    );

    // Links curtos que não apontam para PokéPaste (ex.: canal de lives, Discord)
    // deixam o vídeo sem paste, código ou tweet. Ele é um vídeo órfão (o time
    // só aparece na tela), não um vídeo da fila de varredura densa: removê-lo
    // de perVideo evita que a fase 1 apague o frameMisses dele a cada sync e
    // faça a sonda repetir sempre os mesmos primeiros vídeos.
    for (let i = perVideo.length - 1; i >= 0; i--) {
      const { refs } = perVideo[i];
      if (
        refs.pastes.length === 0 &&
        refs.codes.length === 0 &&
        refs.tweets.length === 0
      ) {
        perVideo.splice(i, 1);
      }
    }

    // --- Fase 2a: prints das 2 abas para vídeos SEM PokéPaste ---------------
    // As telas ("Replicate This Battle Team?") são capturadas pelo navegador
    // do usuário (IP residencial) e gravadas no armazenamento persistente;
    // este sync só materializa nos cards os prints que já existem. Vídeos
    // ainda sem prints ficam na fila/sonda para o /api/frame-jobs.
    // Imagens antigas (tweets/thumbnails, de versões anteriores) são descartadas
    // para serem refeitas como frames reais do vídeo.
    for (const team of existingTeams) {
      if (
        team.teamImages &&
        team.teamImages.length > 0 &&
        !team.teamImages.every(isFrameImage)
      ) {
        delete team.teamImages;
      }
    }

    // Compilação ("10 times"): todos os times do vídeo recebiam o mesmo par
    // de prints (versão anterior). Apaga para mapear 1 par por capítulo/time.
    {
      const byVideo = new Map<string, ReceivedTeam[]>();
      for (const team of existingTeams) {
        if (!team.pokepasteId && team.teamImages && team.teamImages.length > 0) {
          const list = byVideo.get(team.videoId) ?? [];
          list.push(team);
          byVideo.set(team.videoId, list);
        }
      }
      for (const list of byVideo.values()) {
        if (list.length < 2) continue;
        const first = list[0].teamImages?.join('|');
        if (list.every(team => team.teamImages?.join('|') === first)) {
          for (const team of list) delete team.teamImages;
        }
      }
    }

    // Prints referenciados cujo arquivo não existe mais no armazenamento
    // (ex.: `/frames/...` de builds antigos que nunca chegaram à Vercel)
    // deixam de contar como resolvidos para o sync extrair de novo.
    for (const team of existingTeams) {
      if (!team.teamImages || team.teamImages.length === 0) continue;
      const valid = team.teamImages.filter(
        url => isFrameImage(url) && frameExists(frameNameFromUrl(url))
      );
      if (valid.length === team.teamImages.length) continue;
      if (valid.length > 0) team.teamImages = valid;
      else delete team.teamImages;
    }

    const framesByVideo = new Map<string, TeamFramePair[]>();
    let frameMisses: Record<string, string> = {};
    /** Fila persistente: vídeos que ainda precisam dos prints. */
    let frameBacklog: Record<string, FrameBacklogItem> = {};
    /** Vídeos sem refs aguardando a sonda da tela do time pelo navegador. */
    let frameProbes: Record<string, FrameProbeItem> = {};
    /** Cards antigos que ainda nem entraram na fila (backfill adiado). */
    let backfillPending = 0;
    /** Cópia da fila antes das resoluções (para criar cards "só prints"). */
    let backlogSnapshot: FrameBacklogItem[] = [];
    /** refs de cada vídeo (para casar código de réplica → prints). */
    const refsByVideo = new Map<string, ExtractedRefs>();
    /** Vídeos sem refs cujos prints já existem no armazenamento (virar card). */
    let resolvedProbes: Array<{ probe: FrameProbeItem; channel: Channel; images: string[] }> = [];
    {
      const metaNow = await loadMeta(username);
      const storedMisses = await loadFrameMisses(username);
      const pipelineReset = metaNow.framePipelineVersion !== FRAME_PIPELINE_VERSION;
      frameMisses = pipelineReset ? {} : activeFrameMisses(storedMisses);
      frameBacklog = { ...(metaNow.frameBacklog ?? {}) };
      frameProbes = { ...(metaNow.frameProbes ?? {}) };
      for (const videoId of liveVideoIds) {
        delete frameMisses[videoId];
        delete frameBacklog[videoId];
        delete frameProbes[videoId];
      }

      const teamsByVideo = new Map<string, ReceivedTeam[]>();
      for (const team of existingTeams) {
        const list = teamsByVideo.get(team.videoId) ?? [];
        list.push(team);
        teamsByVideo.set(team.videoId, list);
      }
      const channelsById = new Map(channels.map(channel => [channel.id, channel]));
      const monitoredChannelIds = new Set(channelsById.keys());
      const perVideoIds = new Set(perVideo.map(item => item.video.videoId));
      const needsVideoFrames = (refs: ExtractedRefs, videoId: string): boolean =>
        unpairedCodeEntries(refs).length > 0 ||
        (refs.pastes.length === 0 &&
          refs.codes.length === 0 &&
          refs.tweets.length > 0 &&
          !videosWithExistingPaste.has(videoId));

      // 1) Alimenta/atualiza a fila com o que este sync viu (descrição fresca).
      for (const { video, channel, refs } of perVideo) {
        const videoId = video.videoId;
        if (!needsVideoFrames(refs, videoId)) {
          delete frameBacklog[videoId];
          delete frameMisses[videoId];
          continue;
        }
        const windows = buildTeamWindowsForRefs(video.description, refs);
        if (windows.length === 0) {
          delete frameBacklog[videoId];
          delete frameMisses[videoId];
          continue;
        }
        frameBacklog[videoId] = {
          videoId,
          channelId: channel.id,
          channelName: channel.name,
          videoTitle: video.title,
          videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
          thumbnailUrl: video.thumbnailUrl,
          publishedAt: video.publishedAt,
          windows: windows.map(window => ({
            start: window.start,
            end: window.end,
            ...(window.label ? { label: window.label } : {}),
            ...(window.skip ? { skip: true } : {}),
          })),
          refs,
        };
      }

      // 2) Limpa a fila do que saiu do escopo ou já está resolvido.
      for (const [videoId, item] of Object.entries(frameBacklog)) {
        const codeOrImageTeams = (teamsByVideo.get(videoId) ?? []).filter(
          team => !team.pokepasteId
        );
        const expectedTargets = unpairedCodeEntries(item.refs).length;
        const counts = codeOrImageTeams.map(team => team.teamImages?.length ?? 0);
        // Resolvido = todos os alvos sem paste existem, algum tem print e todos
        // estão iguais (1 e 1, 2 e 2…).
        const resolved =
          codeOrImageTeams.length >= expectedTargets &&
          counts.some(count => count > 0) &&
          new Set(counts).size === 1;
        const noCardAnymore =
          codeOrImageTeams.length === 0 &&
          item.refs.codes.length > 0 &&
          item.refs.tweets.length === 0 &&
          !perVideoIds.has(videoId);

        if (
          !monitoredChannelIds.has(item.channelId) ||
          !isWithinFeedWindow(item.publishedAt) ||
          !needsVideoFrames(item.refs, videoId) ||
          resolved ||
          noCardAnymore
        ) {
          delete frameBacklog[videoId];
          delete frameMisses[videoId];
        }
      }

      // 3) Backfill: card sem prints que já saiu do RSS e ainda não está na
      // fila (migração de versões anteriores). Busca a descrição uma única vez.
      const pendingOldVideos = new Map<string, ReceivedTeam[]>();
      for (const team of existingTeams) {
        if (team.pokepasteId) continue;
        if (perVideoIds.has(team.videoId) || frameBacklog[team.videoId]) continue;
        if (!monitoredChannelIds.has(team.channelId)) continue;
        if (!isWithinFeedWindow(team.publishedAt)) continue;
        if (frameMisses[team.videoId]) continue;
        const list = pendingOldVideos.get(team.videoId) ?? [];
        list.push(team);
        pendingOldVideos.set(team.videoId, list);
      }
      if (pendingOldVideos.size > 0) {
        let backfilled = 0;
        let creds: Awaited<ReturnType<typeof fetchInnertubeCreds>> | null = null;
        let credsTried = false;
        for (const [videoId, teams] of pendingOldVideos) {
          const counts = teams.map(team => team.teamImages?.length ?? 0);
          if (counts.some(count => count > 0) && new Set(counts).size === 1) continue;
          // Fila cheia nesta rodada: conta como pendente para a interface
          // encadear outro sync em vez de esperar um clique.
          if (backfilled >= MAX_FRAME_BACKFILL_PER_SYNC) {
            backfillPending++;
            continue;
          }
          backfilled++;
          try {
            if (!credsTried) {
              credsTried = true;
              try {
                creds = await fetchInnertubeCreds();
              } catch {
                creds = null;
              }
            }
            const video = await fetchVideoDetails(videoId, creds);
            if (!video) {
              frameMisses[videoId] = new Date().toISOString();
              continue;
            }
            const refs = extractRefs(video.description);
            if (!needsVideoFrames(refs, videoId)) {
              // Nada a extrair neste vídeo: registra a tentativa para não
              // rebaixar a descrição em todo sync.
              frameMisses[videoId] = new Date().toISOString();
              continue;
            }
            const channel = channels.find(item => item.id === teams[0].channelId);
            if (!channel) continue;
            const windows = buildTeamWindowsForRefs(video.description, refs);
            if (windows.length === 0) {
              frameMisses[videoId] = new Date().toISOString();
              continue;
            }
            frameBacklog[videoId] = {
              videoId,
              channelId: channel.id,
              channelName: channel.name,
              videoTitle: video.title,
              videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
              thumbnailUrl: video.thumbnailUrl,
              publishedAt: video.publishedAt,
              windows: windows.map(window => ({
                start: window.start,
                end: window.end,
                ...(window.label ? { label: window.label } : {}),
                ...(window.skip ? { skip: true } : {}),
              })),
              refs,
            };
          } catch {
            frameMisses[videoId] = new Date().toISOString();
          }
        }
      }

      // 3b) Vídeos sem NENHUMA pista na descrição (nem paste, nem código, nem
      // tweet): o time — e o código de réplica — só aparece na tela do vídeo.
      // Entram na fila de sonda; quem procura a tela é o navegador do usuário
      // (GET /api/frame-jobs), porque o YouTube bloqueia o IP da Vercel.
      const wantedOrphans = windowVideos.filter(({ video, refs }) => {
        const videoId = video.videoId;
        if (
          refs.pastes.length > 0 ||
          refs.codes.length > 0 ||
          refs.tweets.length > 0 ||
          frameMisses[videoId] ||
          frameBacklog[videoId]
        ) {
          return false;
        }
        const existing = teamsByVideo.get(videoId) ?? [];
        if (existing.length === 0) return true;
        if (existing.every(team => (team.teamImages?.length ?? 0) === 0)) return true;
        // Card que já existe mas só tem um dos prints (ex.: sonda antiga que
        // parou depois de achar a aba Moves): volta para a sonda até completar
        // Moves & More + Stats.
        return TABS.some(tab => !frameExists(frameFileName(videoId, 0, tab, false)));
      });

      // Sondas antigas saem do escopo (canal removido, fora da janela de
      // datas, live/VOD, ganhou refs ou negativa recente).
      for (const [videoId, probe] of Object.entries(frameProbes)) {
        if (
          !monitoredChannelIds.has(probe.channelId) ||
          !isWithinFeedWindow(probe.publishedAt) ||
          frameBacklog[videoId] ||
          perVideoIds.has(videoId)
        ) {
          delete frameProbes[videoId];
        }
      }
      const addedProbes: string[] = [];
      for (const { video, channel } of wantedOrphans) {
        if (frameProbes[video.videoId]) continue;
        frameProbes[video.videoId] = {
          videoId: video.videoId,
          channelId: channel.id,
          channelName: channel.name,
          videoTitle: video.title,
          videoUrl: `https://www.youtube.com/watch?v=${video.videoId}`,
          thumbnailUrl: video.thumbnailUrl,
          publishedAt: video.publishedAt,
        };
        addedProbes.push(video.videoId);
      }
      if (addedProbes.length > 0) {
        // Sondas reabertas podem ter progresso antigo salvo num ponto depois
        // da tela que falta; recomeça a varredura do início.
        const progress = await loadFrameProgress(username);
        let changed = false;
        for (const videoId of addedProbes) {
          if (!progress[videoId]) continue;
          delete progress[videoId];
          changed = true;
        }
        if (changed) await saveFrameProgress(username, progress);
      }

      // refs de todos os vídeos da fila + os vistos agora, para o índice do
      // código de réplica → trecho valer também fora do RSS.
      for (const item of Object.values(frameBacklog)) refsByVideo.set(item.videoId, item.refs);
      for (const item of perVideo) refsByVideo.set(item.video.videoId, item.refs);

      backlogSnapshot = Object.values(frameBacklog);

      // 4) Materializa os prints que JÁ existem no armazenamento (capturados
      // pelo navegador). O sync não baixa mais o vídeo: o YouTube responde
      // "sign in to confirm you're not a bot" para o IP da Vercel. Vídeos ainda
      // sem prints ficam na fila para o /api/frame-jobs.
      for (const item of backlogSnapshot) {
        const videoId = item.videoId;
        const imagesByWindow = storedImagesForWindows(videoId, item.windows);
        const pairs: TeamFramePair[] = item.windows.map((window, i) => ({
          images: imagesByWindow[i] ?? [],
          ...(window.label ? { label: window.label } : {}),
        }));
        if (pairs.some(pair => pair.images.length > 0)) framesByVideo.set(videoId, pairs);

        // Só sai da fila quando TODOS os times sem paste do vídeo têm print e
        // estão consistentes (1 e 1, 2 e 2…). Compilação "2 e 1" continua na fila.
        const codeOrImageTeams = (teamsByVideo.get(videoId) ?? []).filter(
          team => !team.pokepasteId
        );
        const expected = codeOrImageTeams.map(team => {
          const index = team.rentalCode
            ? Math.max(0, item.refs.codes.indexOf(team.rentalCode))
            : 0;
          return framesForIndex(pairs, index)?.length ?? (team.teamImages?.length ?? 0);
        });
        const resolved =
          pairs.some(pair => pair.images.length > 0) &&
          (codeOrImageTeams.length === 0 ||
            (expected.some(count => count > 0) && new Set(expected).size === 1));

        if (resolved) {
          delete frameBacklog[videoId];
          delete frameMisses[videoId];
        }
      }

      // 5) Vídeos sem refs: prints já capturados pelo navegador viram card só
      // com imagens. Sem prints, a sonda continua na fila do navegador.
      resolvedProbes = [];
      for (const probe of Object.values(frameProbes)) {
        const images =
          storedImagesForWindows(probe.videoId, [{ start: 0, end: ORPHAN_PROBE_END_S }])[0] ??
          [];
        if (images.length === 0) continue;
        const complete = TABS.every(tab =>
          frameExists(frameFileName(probe.videoId, 0, tab, false))
        );
        framesByVideo.set(probe.videoId, [{ images }]);
        if (complete) delete frameProbes[probe.videoId];
        const channel = channelsById.get(probe.channelId);
        if (!channel) continue;
        resolvedProbes.push({ probe, channel, images });
      }
    }

    // --- Fase 2b: montar candidatos novos ---
    const candidates: Candidate[] = [];
    /** pasteId → código descoberto para enriquecer times já salvos. */
    const enrichCodes = new Map<string, string>();

    for (const { video, channel, refs } of perVideo) {
      if (
        refs.pastes.length === 0 &&
        refs.codes.length === 0 &&
        refs.tweets.length === 0
      ) {
        continue;
      }

      const pairedCodes = pairCodesWithPastes(refs.pastes, refs.codeEntries);
      const pairedCodeSet = new Set(
        pairedCodes.filter((code): code is string => Boolean(code))
      );

      if (refs.pastes.length > 0) {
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
      }

      // Códigos que NÃO pertencem a nenhum PokéPaste → times que usam prints do
      // vídeo (inclusive em descrições mistas que combinam pastes e códigos).
      if (refs.codeEntries.length > 0) {
        const pairs = framesByVideo.get(video.videoId);
        refs.codeEntries.forEach((entry, i) => {
          if (pairedCodeSet.has(entry.code)) return;
          const id = `${video.videoId}#code${entry.code}`;
          if (seenIds.has(id)) return;
          seenIds.add(id);
          const images = framesForIndex(pairs, i);
          candidates.push({
            video,
            channel,
            code: entry.code,
            ...(images ? { images } : {}),
            ...(refs.creatorUrl ? { creatorUrl: refs.creatorUrl } : {}),
            index: i,
          });
        });
      }

      if (
        refs.pastes.length === 0 &&
        refs.codes.length === 0 &&
        refs.tweets.length > 0 &&
        !videosWithExistingPaste.has(video.videoId)
      ) {
        // Vídeo sem paste e sem código, mas com link de tweet do time →
        // entra no feed só com os prints das 2 abas extraídos do vídeo
        const images = framesForIndex(framesByVideo.get(video.videoId), 0);
        if (!images) continue;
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

    // Vídeos "só tweet" que saíram do RSS: se os prints apareceram agora,
    // o card é criado mesmo sem a descrição estar no feed desta sincronização.
    for (const item of backlogSnapshot) {
      if (item.refs.pastes.length > 0 || item.refs.codes.length > 0) continue;
      if (item.refs.tweets.length === 0) continue;
      if (videosWithExistingPaste.has(item.videoId)) continue;
      const images = framesForIndex(framesByVideo.get(item.videoId), 0);
      if (!images) continue;
      const id = `${item.videoId}#images`;
      if (seenIds.has(id)) continue;
      const channel = channels.find(candidate => candidate.id === item.channelId);
      if (!channel) continue;
      seenIds.add(id);
      candidates.push({
        video: {
          videoId: item.videoId,
          title: item.videoTitle,
          description: '',
          publishedAt: item.publishedAt,
          thumbnailUrl: item.thumbnailUrl,
        },
        channel,
        images,
        ...(item.refs.creatorUrl ? { creatorUrl: item.refs.creatorUrl } : {}),
        index: 0,
      });
    }

    // Vídeos sem NENHUMA referência na descrição: o card é montado só com os
    // prints das abas achados na tela (o código de réplica está dentro do print).
    for (const { probe, channel, images } of resolvedProbes) {
      const id = `${probe.videoId}#images`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      candidates.push({
        video: {
          videoId: probe.videoId,
          title: probe.videoTitle,
          description: '',
          publishedAt: probe.publishedAt,
          thumbnailUrl: probe.thumbnailUrl,
        },
        channel,
        images,
        index: 0,
      });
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

    for (const { candidate, paste } of fetched) {
      const { video, channel, code, paste: pasteRef, creatorUrl, images } = candidate;
      const withImages =
        images && images.length > 0 ? { teamImages: images } : {};

      if (pasteRef) {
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

    // Enriquece times existentes com códigos descobertos em syncs futuros
    // (ex.: o código na mesma linha do paste só foi pareado agora)
    if (enrichCodes.size > 0) {
      for (const team of existingTeams) {
        if (!team.pokepasteId || team.rentalCode) continue;
        const code = enrichCodes.get(team.pokepasteId);
        if (code) team.rentalCode = code;
      }
    }

    // Entradas "só código" que representam o MESMO time de um PokéPaste
    // (mesmo vídeo + mesmo código) são duplicatas — vale tanto para as que já
    // estavam salvas quanto para as criadas neste sync. Em descrições mistas
    // (pastes + times só-código diferentes), os códigos distintos ficam.
    let teams = [...existingTeams, ...newEntries];
    {
      const pasteTeamCodes = new Set(
        teams
          .filter(team => team.pokepasteId && team.rentalCode)
          .map(team => `${team.videoId}#${team.rentalCode}`)
      );
      teams = teams.filter(
        team =>
          team.pokepasteId ||
          !team.rentalCode ||
          !pasteTeamCodes.has(`${team.videoId}#${team.rentalCode}`)
      );
    }

    // Remove do feed entradas fora da janela de datas (lib/config.ts)
    teams = teams.filter(team => !team.publishedAt || isWithinFeedWindow(team.publishedAt));

    // Um canal pode ter sido apagado enquanto este sync rodava — recarrega a
    // lista agora para não ressuscitar times de canal que já saiu do monitor
    const monitoredIds = new Set((await loadChannels(username)).map(channel => channel.id));
    teams = teams.filter(team => monitoredIds.has(team.channelId));

    // Enriquece times existentes sem PokéPaste com os prints reais do vídeo
    // descobertos agora (ex.: entradas antigas "só código" ganham as 2 abas).
    // Em compilação, cada time recebe o par do seu capítulo (mesma ordem dos
    // códigos na descrição).
    if (framesByVideo.size > 0) {
      for (const team of teams) {
        if (team.pokepasteId) continue;
        const pairs = framesByVideo.get(team.videoId);
        if (!pairs) continue;
        const refs = refsByVideo.get(team.videoId);
        const index =
          team.rentalCode && refs ? Math.max(0, refs.codes.indexOf(team.rentalCode)) : 0;
        const images = framesForIndex(pairs, index);
        // Só substitui se o vídeo agora oferece mais prints do que o time tem
        // (ex.: a aba Stats que antes não tinha sido encontrada).
        if (images && images.length > (team.teamImages?.length ?? 0)) {
          team.teamImages = images;
        }
      }
    }

    // Favoritos guardam uma cópia do time — mantém os prints de lá iguais
    // aos do feed (descarta imagens antigas de tweet/thumbnail e aplica frames)
    {
      const favorites = await loadFavorites(username);
      let changed = false;
      for (const favorite of favorites) {
        if (favorite.teamImages && favorite.teamImages.length > 0) {
          if (!favorite.teamImages.every(isFrameImage)) {
            delete favorite.teamImages;
            changed = true;
          } else {
            const valid = favorite.teamImages.filter(url =>
              frameExists(frameNameFromUrl(url))
            );
            if (valid.length !== favorite.teamImages.length) {
              if (valid.length > 0) favorite.teamImages = valid;
              else delete favorite.teamImages;
              changed = true;
            }
          }
        }
        const pairs = framesByVideo.get(favorite.videoId);
        if (pairs && !favorite.pokepasteId) {
          const refs = refsByVideo.get(favorite.videoId);
          const index =
            favorite.rentalCode && refs
              ? Math.max(0, refs.codes.indexOf(favorite.rentalCode))
              : 0;
          const images = framesForIndex(pairs, index);
          if (images && images.length > (favorite.teamImages?.length ?? 0)) {
            favorite.teamImages = images;
            changed = true;
          }
        }
      }
      if (changed) await saveFavorites(username, favorites);
    }

    // Ordena do mais recente para o mais antigo e limita o tamanho
    teams.sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''));
    teams = teams.slice(0, MAX_TEAMS);

    await saveTeams(username, teams);
    if (touchedChannels.length > 0) {
      // Não ressuscita canal apagado durante o sync (mantém lastCheckedAt novo)
      await saveChannels(username, channels.filter(channel => monitoredIds.has(channel.id)));
    }
    // Marca os vídeos examinados como processados (evita rebaixar descrições)
    await saveSeenVideos(username, [...seenVideos, ...processedIds]);

    const meta = await loadMeta(username);
    meta.lastSyncAt = now;
    meta.lastSyncResult = { added: newEntries.length, total: teams.length, errors: errors.slice(0, 20) };
    meta.framePipelineVersion = FRAME_PIPELINE_VERSION;
    meta.frameBacklog = frameBacklog;
    meta.frameProbes = frameProbes;
    // Mantém só o status de live dos vídeos ainda presentes no feed buscado.
    meta.videoLiveStatus = Object.fromEntries(
      Object.entries(liveStatusCache).filter(([videoId]) => fetchedVideoIds.has(videoId))
    );
    await Promise.all([saveMeta(username, meta), saveFrameMisses(username, frameMisses)]);

    // "pending" = trabalho que ainda resta NO SERVIDOR (backfill de descrições
    // adiado para os próximos syncs). A captura de prints pelo navegador não
    // entra aqui: quem a agenda é o /api/frame-jobs e o sync seguinte.
    const pendingFrames = backfillPending;
    if (pendingFrames > 0) {
      console.log(`🎞️  ${pendingFrames} vídeo(s) aguardando prints na fila dos próximos syncs.`);
    }

    return { added: newEntries.length, total: teams.length, errors, pending: pendingFrames };
  } finally {
    await releaseSyncLock(username);
  }
}
