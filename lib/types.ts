import type { ExtractedRefs } from './extract';

export interface Stats {
  hp: number;
  atk: number;
  def: number;
  spa: number;
  spd: number;
  spe: number;
}

export interface Pokemon {
  /** Espécie (usada nos ícones) — ex.: "Froslass" */
  name: string;
  /** Apelido do Pokémon no time, quando o PokéPaste usa "MALKHUT (Froslass)" */
  nickname?: string;
  item: string;
  ability: string;
  moves: string[];
  evs: Stats;
  nature?: string;
}

/** Canal do YouTube monitorado (configurado pelo usuário). */
export interface Channel {
  /** Channel ID do YouTube (UC...) */
  id: string;
  name: string;
  handle?: string;
  url: string;
  addedAt: string;
  lastCheckedAt?: string;
}

/** Time extraído da descrição de um vídeo. */
export interface ReceivedTeam {
  /** Id estável: `${videoId}#${pokepasteId}` ou `${videoId}#code${codigo}` */
  id: string;
  videoId: string;
  videoTitle: string;
  videoUrl: string;
  thumbnailUrl: string;
  channelName: string;
  channelId: string;
  publishedAt: string;
  pokepasteId?: string;
  pokepasteUrl?: string;
  pokepasteAuthor?: string;
  rentalCode?: string;
  creatorUrl?: string;
  /** Pode estar vazio quando a descrição só tem o código de rental (sem PokéPaste). */
  team: Pokemon[];
  /**
   * Prints das 2 abas da tela "Replicate This Battle Team?" (Moves & More e
   * Stats), extraídos do próprio vídeo quando o time não tem PokéPaste.
   * URLs locais (`/frames/<videoId>-moves.jpg` | `-stats.jpg`).
   */
  teamImages?: string[];
  extractedAt: string;
}

/** Trecho do vídeo onde a tela do time pode aparecer (capítulo ou vídeo inteiro). */
export interface FrameWindow {
  start: number;
  end: number;
  label?: string;
  /** Código já pareado com um PokéPaste — mantém o índice, mas não varre. */
  skip?: boolean;
}

/**
 * Vídeo que ainda precisa ter os prints extraídos do próprio vídeo.
 *
 * Fica persistido no meta (e não é derivado do RSS): assim o sync continua
 * tentando mesmo quando o vídeo já saiu das ~15 entradas do RSS. Guarda só os
 * trechos (pequenos) em vez da descrição inteira.
 */
export interface FrameBacklogItem {
  videoId: string;
  channelId: string;
  channelName: string;
  videoTitle: string;
  videoUrl: string;
  thumbnailUrl: string;
  publishedAt: string;
  windows: FrameWindow[];
  refs: ExtractedRefs;
}

/**
 * Vídeo SEM nenhuma referência na descrição (nem paste, nem código, nem
 * tweet): a tela do time pode aparecer nos primeiros minutos do vídeo.
 * O navegador sonda esses vídeos (o runtime da Vercel é bloqueado pelo
 * YouTube para baixar o stream); ao achar prints, o sync vira card só com
 * as imagens.
 */
export interface FrameProbeItem {
  videoId: string;
  channelId: string;
  channelName: string;
  videoTitle: string;
  videoUrl: string;
  thumbnailUrl: string;
  publishedAt: string;
}

export interface SyncMeta {
  lastSyncAt?: string;
  lastSyncResult?: {
    added: number;
    total: number;
    errors: string[];
  };
  /** Versão do pipeline de prints (ver FRAME_PIPELINE_VERSION em sync.ts). */
  framePipelineVersion?: number;
  /** Fila persistente de vídeos que ainda precisam dos prints. */
  frameBacklog?: Record<string, FrameBacklogItem>;
  /** Vídeos sem refs aguardando a sonda da tela do time pelo navegador. */
  frameProbes?: Record<string, FrameProbeItem>;
  /**
   * Cache por videoId: true = live/VOD de live (não entra no feed), false =
   * vídeo publicado normalmente. O RSS não informa isso; evita consultar o
   * player innertube de novo a cada sync.
   */
  videoLiveStatus?: Record<string, boolean>;
}

export interface SyncResult {
  added: number;
  total: number;
  errors: string[];
  locked?: boolean;
  /**
   * Trabalho que ainda resta no servidor para os próximos syncs (ex.: backfill
   * de descrições adiado). A interface usa isso para encadear syncs
   * automaticamente até zerar (um clique em "sincronizar" resolve tudo).
   */
  pending?: number;
}
