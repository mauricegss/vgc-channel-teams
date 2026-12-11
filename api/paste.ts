import type { ApiRequest, ApiResponse } from '../lib/http';
import { loadTeams, saveTeams } from '../lib/redis';
import { parsePokepaste } from '../lib/showdown';

/**
 * POST → preenche o time de um card que não tem PokéPaste:
 *
 *   { action: 'generate', teamId }
 *       Lê os prints do time (folha do HOME) com IA gratuita — Google Gemini
 *       free tier (exige a env GEMINI_API_KEY, criada em aistudio.google.com).
 *
 *   { action: 'manual', teamId, text }
 *       Aplica um PokéPaste colado pelo usuário (parse Showdown).
 *
 * Nos dois casos salva `pokepasteText` + `team` parseado no time.
 */

const IMAGE_TIMEOUT_MS = 15_000;
const GEMINI_TIMEOUT_MS = 50_000;
const MAX_IMAGES = 2; // folha de ataques + folha de spreads
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

/** Lidas em tempo de execução (o .env local carrega depois do import do módulo). */
const geminiKey = () => process.env.GEMINI_API_KEY;
const geminiModel = () => process.env.GEMINI_MODEL ?? 'gemini-2.5-flash';

const TRANSCRIBE_PROMPT = `You are transcribing a Pokémon VGC doubles team from screenshots (often captured from Pokémon HOME — the text may be in Japanese, English or Portuguese).

Output ONLY a Pokémon Showdown paste for the team. No explanations, no commentary, no markdown code fences.

Format for each of the 6 Pokémon (blocks separated by one blank line):
Species @ Item
Ability: Ability Name
EVs: 252 Atk / 4 Def / 252 Spe
Jolly Nature
- Move 1
- Move 2
- Move 3
- Move 4

Rules:
- Exactly 6 Pokémon.
- Use English names exactly as Pokémon Showdown expects (species, ability, item, moves, nature).
- If a second image shows the status/EV-spreads screen, take EVs and nature from it.
- If a stat/nature is unclear, infer the most likely competitive spread for VGC (common spreads like 252/4/252 are typical).
- Tera type, level and gender can be omitted.`;

interface GeminiPart {
  inline_data?: { mime_type: string; data: string };
  text?: string;
}

/** Baixa uma imagem do print (URL → base64), respeitando limite de tamanho. */
async function downloadImageBase64(url: string): Promise<{ mime: string; data: string } | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) return null;
    const mime = /format=png|\.png($|\?)/i.test(url)
      ? 'image/png'
      : /format=webp|\.webp($|\?)/i.test(url)
        ? 'image/webp'
        : 'image/jpeg';
    return { mime, data: buf.toString('base64') };
  } catch {
    return null;
  }
}

/** Chama o Gemini (free tier) com as imagens e devolve o texto do paste. */
async function transcribeWithGemini(images: { mime: string; data: string }[]): Promise<string> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel()}:generateContent?key=${geminiKey()}`;
  const parts: GeminiPart[] = [
    ...images.map(image => ({ inline_data: { mime_type: image.mime, data: image.data } })),
    { text: TRANSCRIBE_PROMPT },
  ];

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: { temperature: 0.1 },
    }),
    signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
  });

  const data = (await res.json().catch(() => null)) as
    | {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        error?: { message?: string };
      }
    | null;

  if (data?.error?.message) {
    throw new Error(`Gemini: ${data.error.message}`);
  }
  if (!res.ok || !data) {
    throw new Error(`Gemini respondeu ${res.status}.`);
  }

  const text = (data.candidates?.[0]?.content?.parts ?? [])
    .map(part => part.text ?? '')
    .join('')
    .trim();

  if (!text) throw new Error('Gemini não devolveu texto.');
  // Remove eventual cerca de código markdown
  return text.replace(/^```(?:text)?\s*/i, '').replace(/\s*```$/, '').trim();
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const body = (req.body ?? {}) as {
      action?: string;
      teamId?: string;
      text?: string;
    };
    const { action, teamId, text } = body;

    if (!teamId || typeof teamId !== 'string') {
      return res.status(400).json({ error: 'Informe o id do time (teamId).' });
    }
    if (action !== 'generate' && action !== 'manual') {
      return res.status(400).json({ error: 'Action inválida: use "generate" ou "manual".' });
    }

    const teams = await loadTeams();
    const team = teams.find(item => item.id === teamId);
    if (!team) {
      return res.status(404).json({ error: 'Time não encontrado no feed.' });
    }

    let pasteText: string;

    if (action === 'manual') {
      if (!text || typeof text !== 'string' || text.trim().length < 20) {
        return res.status(400).json({ error: 'Cole o texto do PokéPaste (muito curto).' });
      }
      pasteText = text.trim();
    } else {
      if (!geminiKey()) {
        return res.status(400).json({
          error: 'IA não configurada: falta a env GEMINI_API_KEY.',
          hint: 'Crie uma chave GRÁTIS em https://aistudio.google.com/apikey e configure GEMINI_API_KEY (Vercel: Settings → Environment Variables; local: variável de ambiente).',
        });
      }
      const images = (team.teamImages ?? [])
        .slice(0, MAX_IMAGES)
        .map(url => downloadImageBase64(url));
      const downloaded = (await Promise.all(images)).filter(
        (item): item is { mime: string; data: string } => item !== null
      );
      if (downloaded.length === 0) {
        return res.status(400).json({ error: 'Este time não tem imagens (prints) para a IA ler.' });
      }
      pasteText = await transcribeWithGemini(downloaded);
    }

    const parsed = parsePokepaste(pasteText);
    if (parsed.length === 0) {
      return res.status(422).json({
        error:
          action === 'generate'
            ? 'A IA não conseguiu ler o time nas imagens (tente novamente).'
            : 'Não consegui parsear esse PokéPaste — confira o formato.',
      });
    }

    team.pokepasteText = pasteText;
    team.pasteSource = action === 'generate' ? 'ai' : 'manual';
    team.team = parsed;
    await saveTeams(teams);

    return res.status(200).json({ team, parsedCount: parsed.length });
  } catch (error) {
    console.error('Erro em /api/paste:', error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Erro interno ao processar o PokéPaste.',
    });
  }
}
