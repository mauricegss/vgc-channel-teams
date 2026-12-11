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
  extractedAt: string;
}

export interface SyncMeta {
  lastSyncAt?: string;
  lastSyncResult?: {
    added: number;
    total: number;
    errors: string[];
  };
}

export interface SyncResult {
  added: number;
  total: number;
  errors: string[];
  locked?: boolean;
}
