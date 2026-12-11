import { useMemo, useState } from 'react';
import type { ReceivedTeam } from '../types';
import PokemonCard from './PokemonCard';
import { formatDate } from '../utils';
import { parsePokepaste } from '../../lib/showdown';

interface TeamDetailModalProps {
  team: ReceivedTeam;
  isFavorite: boolean;
  onClose: () => void;
  onToggleFavorite: (team: ReceivedTeam) => void;
  /** Chamado após IA/colar salvar — o App atualiza as listas e o modal. */
  onUpdate: (team: ReceivedTeam) => void;
}

const PLACEHOLDER_PASTE = `[Gen9 VGC] Meu Time
https://pokepast.es/...

Pokemon @ Item
Ability: ...
EVs: ...
Nature
- Move 1
...`;

/**
 * Detalhes do time — layout do VGC Roster Architect:
 *  esquerda = grade de cards dos Pokémon (spreads, natureza, moves)
 *  direita  = prints do time + gerar com IA + colar PokéPaste (parse ao vivo)
 */
const TeamDetailModal = ({
  team,
  isFavorite,
  onClose,
  onToggleFavorite,
  onUpdate,
}: TeamDetailModalProps) => {
  const [copiedCode, setCopiedCode] = useState(false);
  const [pasteText, setPasteText] = useState(team.pokepasteText ?? '');
  const [busy, setBusy] = useState<'ai' | 'manual' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const liveParsed = useMemo(() => parsePokepaste(pasteText), [pasteText]);
  const hasPasteLink = Boolean(team.pokepasteUrl);
  const hasImages = Boolean(team.teamImages && team.teamImages.length > 0);
  const showComposePanel = !hasPasteLink; // time vindo de paste linkado não precisa

  const copyCode = async () => {
    if (!team.rentalCode) return;
    try {
      await navigator.clipboard.writeText(team.rentalCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1500);
    } catch {
      // clipboard indisponível — o código já fica selecionável na tela
    }
  };

  const postPaste = async (body: Record<string, unknown>): Promise<ReceivedTeam> => {
    const res = await fetch('/api/paste', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as {
      team?: ReceivedTeam;
      parsedCount?: number;
      error?: string;
      hint?: string;
    };
    if (!res.ok || !data.team) {
      throw new Error([data.error, data.hint].filter(Boolean).join(' — '));
    }
    return data.team;
  };

  const generateWithAi = async () => {
    setBusy('ai');
    setActionError(null);
    setNotice(null);
    try {
      const updated = await postPaste({ action: 'generate', teamId: team.id });
      onUpdate(updated);
      setPasteText(updated.pokepasteText ?? '');
      setNotice(`✓ Time lido pela IA (${updated.team.length}/6 Pokémon) — confira e ajuste se preciso.`);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Falha ao gerar com IA.');
    } finally {
      setBusy(null);
    }
  };

  const importManual = async () => {
    setBusy('manual');
    setActionError(null);
    setNotice(null);
    try {
      const updated = await postPaste({ action: 'manual', teamId: team.id, text: pasteText });
      onUpdate(updated);
      setNotice(`✓ PokéPaste importado (${updated.team.length}/6 Pokémon).`);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Falha ao importar o PokéPaste.');
    } finally {
      setBusy(null);
    }
  };

  const copyPaste = async () => {
    try {
      await navigator.clipboard.writeText(pasteText);
      setNotice('✓ PokéPaste copiado para a área de transferência.');
    } catch {
      setActionError('Não foi possível copiar — selecione o texto manualmente.');
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="glass bg-slate-900/95 border border-slate-700/60 rounded-2xl w-full max-w-6xl max-h-[92vh] overflow-y-auto custom-scrollbar p-5 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-3 mb-1">
          <h3 className="font-bold text-slate-100 text-sm leading-snug line-clamp-2">
            📋 {team.videoTitle}
          </h3>
          <button
            onClick={onClose}
            className="text-slate-500 hover:text-slate-200 text-lg leading-none shrink-0 cursor-pointer"
            title="Fechar"
          >
            ✕
          </button>
        </div>

        <div className="text-[11px] text-slate-500 mb-3">
          {team.channelName} • {formatDate(team.publishedAt)} •{' '}
          <a
            href={team.videoUrl}
            target="_blank"
            rel="noreferrer"
            className="text-sky-400 hover:underline"
          >
            ver vídeo ↗
          </a>
        </div>

        {/* Chips de metadados */}
        <div className="flex items-center gap-2 flex-wrap mb-4">
          {team.rentalCode && (
            <button
              onClick={copyCode}
              className="text-xs font-mono text-indigo-300 bg-indigo-900/40 border border-indigo-800/50 px-2 py-1 rounded hover:bg-indigo-900/70 transition-colors cursor-pointer select-all"
              title="Clique para copiar o código de rental"
            >
              {copiedCode ? '✓ copiado!' : `🎮 ${team.rentalCode}`}
            </button>
          )}
          {hasPasteLink && (
            <a
              href={team.pokepasteUrl}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-sky-300 bg-sky-950/70 border border-sky-900/60 px-2 py-1 rounded hover:bg-sky-900/50 transition-colors"
            >
              PokéPaste ↗
            </a>
          )}
          {team.pasteSource === 'ai' && (
            <span
              className="text-xs text-purple-300 bg-purple-950/60 border border-purple-900/60 px-2 py-1 rounded"
              title="Time lido nas imagens por IA gratuita"
            >
              🤖 gerado por IA
            </span>
          )}
          {team.pasteSource === 'manual' && (
            <span
              className="text-xs text-emerald-300 bg-emerald-950/50 border border-emerald-900/60 px-2 py-1 rounded"
              title="PokéPaste colado por você"
            >
              ✍️ colado por você
            </span>
          )}
          {team.pokepasteAuthor && (
            <span className="text-xs text-slate-400 bg-slate-800/70 border border-slate-700 px-2 py-1 rounded">
              por {team.pokepasteAuthor}
            </span>
          )}
          {team.creatorUrl && (
            <a
              href={team.creatorUrl}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-violet-300 bg-violet-950/60 border border-violet-900/60 px-2 py-1 rounded hover:bg-violet-900/50 transition-colors"
            >
              Criador da equipe ↗
            </a>
          )}
          <button
            onClick={() => onToggleFavorite(team)}
            className={`text-xs px-2 py-1 rounded border transition-colors cursor-pointer ${
              isFavorite
                ? 'text-amber-300 bg-amber-950/60 border-amber-900/60 hover:bg-amber-900/50'
                : 'text-slate-400 bg-slate-800/70 border-slate-700 hover:bg-slate-700/70'
            }`}
          >
            {isFavorite ? '⭐ Favoritado' : '☆ Favoritar'}
          </button>
        </div>

        {/* Corpo: cards à esquerda / compose+prints à direita */}
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-4">
          {/* --- Esquerda: grade dos Pokémon --- */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[10px] uppercase tracking-wider font-bold text-slate-500">
                Time
              </span>
              {team.team.length > 0 && (
                <span
                  className={`text-[10px] font-bold px-1.5 py-[2px] rounded border ${
                    team.team.length === 6
                      ? 'text-emerald-400 bg-emerald-950/40 border-emerald-700/50'
                      : 'text-amber-400 bg-amber-950/40 border-amber-700/50'
                  }`}
                >
                  {team.team.length === 6 ? '✓ 6/6' : `⚠ ${team.team.length}/6`}
                </span>
              )}
            </div>

            {team.team.length === 0 ? (
              <div className="text-center text-xs text-slate-500 py-10 leading-relaxed border border-dashed border-slate-800 rounded-xl px-4">
                Este vídeo não tinha PokéPaste na descrição.
                {team.rentalCode && (
                  <>
                    <br />
                    Código de réplica:{' '}
                    <span className="font-mono text-indigo-300 select-all">{team.rentalCode}</span>
                  </>
                )}
                <br />
                <span className="text-slate-600">
                  Use a coluna ao lado para gerar o time com IA a partir dos prints, ou cole um
                  PokéPaste.
                </span>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
                {team.team.map((poke, i) => (
                  <PokemonCard key={`${poke.name}-${i}`} poke={poke} />
                ))}
              </div>
            )}
          </div>

          {/* --- Direita: prints + IA + PokéPaste --- */}
          <div className="space-y-3">
            {/* Prints do time */}
            {hasImages && (
              <div className="bg-slate-950/70 border border-slate-800/90 rounded-xl p-2.5">
                <div className="text-[10px] uppercase tracking-wider font-bold text-slate-500 mb-2">
                  🖼️ Prints do time
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {team.teamImages?.map((url, i) => (
                    <a
                      key={url}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      title="Abrir em tamanho cheio"
                      className="block group"
                    >
                      <img
                        src={url}
                        alt={`Print do time ${i + 1}`}
                        loading="lazy"
                        className="w-full aspect-video object-cover rounded border border-slate-800 group-hover:border-slate-600 transition-colors bg-slate-900"
                        onError={e => {
                          // print indisponível (ex.: maxresdefault não existe) — remove o quadro
                          e.currentTarget.parentElement?.remove();
                        }}
                      />
                    </a>
                  ))}
                </div>
              </div>
            )}

            {/* Ações para times sem link de PokéPaste */}
            {showComposePanel && (
              <div className="bg-slate-950/70 border border-slate-800/90 rounded-xl p-2.5 space-y-2">
                <div className="text-[10px] uppercase tracking-wider font-bold text-slate-500">
                  Compor time
                </div>
                <button
                  onClick={generateWithAi}
                  disabled={busy !== null || !hasImages}
                  className="w-full text-xs font-bold px-3 py-2 rounded-lg bg-gradient-to-r from-purple-600 to-fuchsia-600 text-white shadow-lg shadow-purple-600/25 hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  title={
                    hasImages
                      ? 'Ler os prints com IA gratuita e montar o PokéPaste'
                      : 'Sem imagens para a IA ler'
                  }
                >
                  {busy === 'ai' ? '⏳ Lendo os prints…' : '🤖 Gerar time com IA grátis'}
                </button>
                <p className="text-[9px] text-slate-600 leading-relaxed">
                  {hasImages
                    ? 'Lê os prints (ataques + spreads) via Gemini free tier — requer a env GEMINI_API_KEY.'
                    : 'Este time não tem prints — cole o PokéPaste manualmente abaixo.'}
                </p>
              </div>
            )}

            {/* Colar / editar PokéPaste (parse ao vivo) */}
            {showComposePanel && (
              <div className="bg-slate-950/70 border border-slate-800/90 rounded-xl p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] uppercase tracking-wider font-bold text-slate-500">
                    PokéPaste
                  </span>
                  <span
                    className={`text-[10px] font-bold px-1.5 py-[2px] rounded border ${
                      liveParsed.length === 6
                        ? 'text-emerald-400 bg-emerald-950/40 border-emerald-700/50'
                        : liveParsed.length > 0
                          ? 'text-amber-400 bg-amber-950/40 border-amber-700/50'
                          : 'text-slate-500 bg-slate-900/60 border-slate-800'
                    }`}
                  >
                    {liveParsed.length === 6
                      ? '✓ 6/6'
                      : liveParsed.length > 0
                        ? `⚠ ${liveParsed.length}/6`
                        : '0/6'}
                  </span>
                </div>
                <textarea
                  value={pasteText}
                  onChange={e => {
                    setPasteText(e.target.value);
                    setNotice(null);
                    setActionError(null);
                  }}
                  rows={9}
                  placeholder={PLACEHOLDER_PASTE}
                  className="w-full bg-slate-900/90 border border-slate-800 rounded-lg p-2 text-[11px] font-mono text-slate-200 placeholder:text-slate-700 focus:border-indigo-500 focus:outline-none resize-y custom-scrollbar"
                />
                <div className="flex gap-1.5">
                  <button
                    onClick={importManual}
                    disabled={busy !== null || liveParsed.length === 0}
                    className="flex-1 text-xs font-bold px-2 py-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-lg shadow-indigo-600/25 hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {busy === 'manual' ? '⏳ Importando…' : '📥 Importar time'}
                  </button>
                  <button
                    onClick={copyPaste}
                    disabled={!pasteText}
                    className="text-xs px-2 py-1.5 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 transition-colors disabled:opacity-40 cursor-pointer"
                    title="Copiar o texto do PokéPaste"
                  >
                    📋
                  </button>
                  <button
                    onClick={() => {
                      setPasteText(team.pokepasteText ?? '');
                      setActionError(null);
                      setNotice(null);
                    }}
                    className="text-xs px-2 py-1.5 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 transition-colors disabled:opacity-40 cursor-pointer"
                    title="Restaurar ao último salvo"
                  >
                    ↺
                  </button>
                </div>
              </div>
            )}

            {/* Resultado das ações */}
            {notice && (
              <div className="rounded-lg border border-emerald-900/60 bg-emerald-950/40 px-3 py-2 text-[11px] text-emerald-300">
                {notice}
              </div>
            )}
            {actionError && (
              <div className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-[11px] text-red-300">
                ⚠ {actionError}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default TeamDetailModal;
