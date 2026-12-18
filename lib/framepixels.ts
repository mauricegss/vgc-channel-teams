/**
 * Lógica pura de reconhecimento dos frames do time (sem dependências de Node
 * nem de binários) — compartilhada entre:
 *
 *  - o servidor (`lib/videoframes.ts`, validação dos prints recebidos), e
 *  - o navegador (`src/framecapture.ts`, que baixa o vídeo do YouTube pelo
 *    relay same-origin e captura as telas no canvas).
 *
 * Isso mantém um único critério de "tela do time" e de "aba ativa" nos dois
 * lados.
 */

/** Dimensão de análise: todo frame é reduzido a 320x180 RGB (3 bytes/px). */
export const SCAN_W = 320;
export const SCAN_H = 180;
export const SCAN_STEP_S = 2;
/** Gap (s) que separa duas exibições distintas da tela no mesmo trecho. */
export const SESSION_GAP_S = 15;

export type TeamTab = 'moves' | 'stats';
export const TABS: TeamTab[] = ['moves', 'stats'];

/** Até onde procurar a tela do time quando a descrição não tem refs. */
export const ORPHAN_PROBE_END_S = 10 * 60;
/** Intervalo da amostragem inicial da sonda (a tela do time fica minutos no ar). */
export const ORPHAN_PROBE_STEP_S = 20;

/**
 * Nome do arquivo de print de uma aba (compilação leva o número do time).
 * `index` é a posição do trecho no vídeo (0-based).
 */
export function frameFileName(
  videoId: string,
  index: number,
  tab: TeamTab,
  multi: boolean
): string {
  return multi ? `${videoId}-${index + 1}-${tab}.jpg` : `${videoId}-${tab}.jpg`;
}

/**
 * Faixa vertical onde ficam as abas (proporcional à tela) e limites de
 * tamanho da pílula verde — calibrados em 640x360 e estáveis em 1080p:
 * pílula ≈ 0.195w x 0.047h; frames de transição (pílulas se misturando)
 * ficam largos demais e são descartados.
 */
const BAND_Y0 = 0.145;
const BAND_Y1 = 0.285;
const PILL_W_MIN = 0.1;
const PILL_W_MAX = 0.3;
const PILL_H_MIN = 0.015;
const PILL_H_MAX = 0.09;
/** Pílula verde densa na faixa (evita verde de gameplay/ícones). */
const GREEN_MIN_FRACTION = 0.0015;
/** Janela dos lados onde procuramos a aba INATIVA (cinza-azulada). */
const SIDE_W = 0.07;

/**
 * Classifica uma amostra: acha a pílula VERDE da aba ativa na faixa das abas
 * e olha de que lado está a aba inativa (cinza-azulada).
 *
 *   [ Moves & More ][ Stats ]   → aba inativa à direita → ativa = Moves
 *   [ Moves & More ][ Stats ]   → aba inativa à esquerda → ativa = Stats
 *
 * Funciona também em capturas recortadas/zoom (sem o título "Replicate This
 * Battle Team?" e sem o botão "Yes"), porque não depende de posições fixas —
 * só do tamanho da pílula e da vizinhança.
 */
export function classifyFrame(
  frame: Uint8Array,
  offset = 0
): TeamTab | null {
  const y0 = Math.round(BAND_Y0 * SCAN_H);
  const y1 = Math.round(BAND_Y1 * SCAN_H);

  // Conta pixels verdes por coluna (a aba ativa é uma barra horizontal)
  const colCount = new Uint16Array(SCAN_W);
  const colMinY = new Int16Array(SCAN_W).fill(-1);
  const colMaxY = new Int16Array(SCAN_W).fill(-1);
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < SCAN_W; x++) {
      const o = offset + (y * SCAN_W + x) * 3;
      // Verde da ABA: azul baixo é o sinal mais estável (pílula verde tem
      // B≈30–70; fundo lime claro tem B≈150+; aba inativa/bege, B≈180+).
      // Assim funciona também em vídeos com cor "lavada" (ex.: R≈G, o que
      // derrubava o antigo teste G−R>20) sem pegar o fundo lime.
      const r = frame[o];
      const g = frame[o + 1];
      const b = frame[o + 2];
      if (b < 125 && g > 150 && g - b > 55 && g > r - 15) {
        colCount[x]++;
        if (colMinY[x] < 0) colMinY[x] = y;
        colMaxY[x] = y;
      }
    }
  }

  // Runs horizontais: escolhe o que tem cara de aba (largura/altura/densidade).
  // Isso separa a pílula de outros verdes na faixa (setas, decoração…).
  // Colunas com 1 pixel já contam: em vídeos comprimidos a pílula é fina e o
  // texto escuro por cima zera/diminui o verde em várias colunas.
  interface Pill {
    x0: number;
    x1: number;
    minY: number;
    maxY: number;
    px: number;
  }
  let pill: Pill | null = null;
  let runStart = -1;
  for (let x = 0; x <= SCAN_W; x++) {
    const on = x < SCAN_W && colCount[x] >= 1;
    if (on && runStart < 0) runStart = x;
    if (!on && runStart >= 0) {
      const x0 = runStart;
      const x1 = x - 1;
      runStart = -1;
      let px = 0;
      const mins: number[] = [];
      const maxs: number[] = [];
      for (let xx = x0; xx <= x1; xx++) {
        px += colCount[xx];
        if (colMinY[xx] >= 0) {
          mins.push(colMinY[xx]);
          maxs.push(colMaxY[xx]);
        }
      }
      // Medianas em vez de mínimo/máximo: 1 pixel verde solto na coluna (sprite,
      // decoração) não infla a altura da pílula e a faz ser descartada.
      mins.sort((a, b) => a - b);
      maxs.sort((a, b) => a - b);
      const mid = Math.floor(mins.length / 2);
      const minY = mins[mid] ?? SCAN_H;
      const maxY = maxs[mid] ?? -1;
      const w = x1 - x0;
      const h = maxY - minY;
      if (w < PILL_W_MIN * SCAN_W || w > PILL_W_MAX * SCAN_W) continue;
      if (h < PILL_H_MIN * SCAN_H || h > PILL_H_MAX * SCAN_H) continue;
      if (px < GREEN_MIN_FRACTION * SCAN_W * SCAN_H) continue;
      if (!pill || px > pill.px) pill = { x0, x1, minY, maxY, px };
    }
  }
  if (!pill) return null;

  /** Média R−B de uma faixa lateral: bege ≈ +20; pílula cinza ≈ −30. */
  const sideScore = (xa: number, xb: number): number | null => {
    let sr = 0;
    let sb = 0;
    let n = 0;
    const from = Math.max(0, xa);
    const to = Math.min(SCAN_W, xb);
    for (let y = pill.minY; y <= pill.maxY; y++) {
      for (let x = from; x < to; x++) {
        const o = offset + (y * SCAN_W + x) * 3;
        sr += frame[o];
        sb += frame[o + 2];
        n++;
      }
    }
    return n > 0 ? sr / n - sb / n : null;
  };
  const sideW = Math.round(SIDE_W * SCAN_W);
  const left = sideScore(pill.x0 - sideW, pill.x0 - 2);
  const right = sideScore(pill.x1 + 2, pill.x1 + sideW);
  if (left === null || right === null) return null;

  // Lado da aba inativa = onde o fundo NÃO é bege (R−B menor).
  if (Math.abs(left - right) >= 4) {
    return left < right ? 'stats' : 'moves';
  }
  // Ambíguo (transição/zoom extremo) → heurística pelo centro da tela
  return (pill.x0 + pill.x1) / 2 < SCAN_W / 2 ? 'moves' : 'stats';
}

/**
 * A tela "Replicate This Battle Team?" tem fundo bege/lavanda dominante
 * (~30–45% dos pixels) e os cards roxos dos times ocupam outros ~42%.
 * Menus, listas de times, batalhas e efeitos (explosões amarelas, barras de
 * HP verdes) podem enganar a pílula verde ou a fração bege isoladamente
 * (bege ~0.28 com roxo ~0.003). Exigir as duas frações evita transformar
 * qualquer cena em print de time.
 */
const TEAM_SCREEN_BEIGE_MIN = 0.2;
const TEAM_SCREEN_PURPLE_MIN = 0.1;

export const isTeamScreenPixel = (r: number, g: number, b: number): boolean =>
  r >= 175 && g >= 165 && b >= 135 && r - b >= 12 && Math.abs(r - g) < 45;

export const isTeamCardPixel = (r: number, g: number, b: number): boolean =>
  b > r + 25 && b > g + 20 && b >= 150;

/** Fração de pixels bege e roxos (diagnóstico/limiares). */
export function teamScreenStats(
  frame: Uint8Array,
  offset = 0
): { beige: number; purple: number } {
  let beige = 0;
  let purple = 0;
  for (let i = 0; i < SCAN_W * SCAN_H; i++) {
    const o = offset + i * 3;
    const r = frame[o];
    const g = frame[o + 1];
    const b = frame[o + 2];
    if (isTeamScreenPixel(r, g, b)) beige++;
    if (isTeamCardPixel(r, g, b)) purple++;
  }
  const total = SCAN_W * SCAN_H;
  return { beige: beige / total, purple: purple / total };
}

/** Tela do time? Fundo bege + cards roxos nas proporções esperadas. */
export function isTeamScreenFrame(frame: Uint8Array, offset = 0): boolean {
  const { beige, purple } = teamScreenStats(frame, offset);
  return beige >= TEAM_SCREEN_BEIGE_MIN && purple >= TEAM_SCREEN_PURPLE_MIN;
}
