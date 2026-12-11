/**
 * ============================================================
 *  AJUSTES DE FEED — configure aqui como dev
 * ============================================================
 *
 * Janela de datas dos vídeos que entram no feed:
 *
 *  - `since`: ignora vídeos publicados ANTES dessa data.
 *             Ex.: '2026-12-02' → só entram vídeos de 02/12/2026 em diante.
 *             null → sem limite inferior (pega tudo que o RSS retornar).
 *
 *  - `until`: ignora vídeos publicados DEPOIS dessa data (fim do dia incluso).
 *             Ex.: '2026-12-02' → só entram vídeos até 02/12/2026.
 *             null → sem limite superior (pega os mais recentes normalmente).
 *
 * A janela é aplicada em duas etapas:
 *  1) novos vídeos fora da janela são ignorados na sincronização;
 *  2) entradas já salvas fora da janela são removidas do feed
 *     (os favoritos NUNCA são afetados — ficam em outro registro).
 */
export const FEED_CONFIG: { since: string | null; until: string | null } = {
  since: '2026-12-02',
  until: null,
};

/** true se o vídeo (por data de publicação) está dentro da janela configurada. */
export function isWithinFeedWindow(publishedAt: string): boolean {
  if (!publishedAt) return true; // sem data confiável → mantém
  const time = Date.parse(publishedAt);
  if (Number.isNaN(time)) return true;

  if (FEED_CONFIG.since) {
    const since = Date.parse(FEED_CONFIG.since);
    if (!Number.isNaN(since) && time < since) return false;
  }

  if (FEED_CONFIG.until) {
    // até o fim do dia (inclusive)
    const untilEnd = Date.parse(`${FEED_CONFIG.until}T23:59:59.999Z`);
    if (!Number.isNaN(untilEnd) && time > untilEnd) return false;
  }

  return true;
}

/**
 * ============================================================
 *  BUSCA PROFUNDA — vídeos além das ~15 entradas do RSS
 * ============================================================
 *
 * O RSS do YouTube só entrega os últimos ~15 vídeos. Para alcançar
 * vídeos mais antigos (ex.: +15 vídeos publicados entre 02/12 e hoje),
 * o app consulta a aba "Vídeos" do canal e baixa a descrição de cada
 * vídeo novo pela API innertube.
 *
 *  - `maxPages`:    páginas da aba "Vídeos" (30 vídeos cada) por sync.
 *  - `maxDeepVideos`: máximo de descrições baixadas fora do RSS por sync
 *                     (depois que tudo é processado, syncs seguintes não
 *                     refazem nada — os IDs ficam marcados como vistos).
 *  - `dateMarginDays`: folga em dias ao estimar a data pela label relativa
 *                     ("2d ago" etc.) — usada só para parar a paginação.
 */
export const DEEP_FETCH_CONFIG: {
  maxPages: number;
  maxDeepVideos: number;
  dateMarginDays: number;
} = {
  maxPages: 3,
  maxDeepVideos: 40,
  dateMarginDays: 14,
};
