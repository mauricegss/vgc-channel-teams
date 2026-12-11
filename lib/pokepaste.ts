export interface PokepasteData {
  paste: string;
  author: string;
  notes: string;
  title: string;
}

/**
 * Busca um PokéPaste pelo endpoint JSON oficial (https://pokepast.es/{id}/json).
 * Retorna null em caso de 404 ou falha de rede.
 */
export async function fetchPokepaste(pasteId: string): Promise<PokepasteData | null> {
  try {
    const res = await fetch(`https://pokepast.es/${pasteId}/json`);
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<PokepasteData> | null;
    if (!data || typeof data.paste !== 'string' || !data.paste.trim()) return null;
    return {
      paste: data.paste,
      author: typeof data.author === 'string' ? data.author : '',
      notes: typeof data.notes === 'string' ? data.notes : '',
      title: typeof data.title === 'string' ? data.title : '',
    };
  } catch {
    return null;
  }
}
