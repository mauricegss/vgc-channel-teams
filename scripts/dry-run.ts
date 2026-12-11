/**
 * Dry-run da pipeline de extração — testa sem Redis e sem deploy.
 *
 * Uso:
 *   npm run dry-run -- https://www.youtube.com/@CybertronVGC
 *   npm run dry-run -- @CybertronVGC
 *
 * Mostra: canal resolvido → vídeos (RSS + busca profunda além das 15
 * entradas) → links/códigos extraídos (inclusive via t.co) → times
 * parseados a partir dos PokéPastes.
 */
import { resolveChannel, fetchChannelAllVideos, fetchChannelFeed } from '../lib/youtube';
import { extractRefs, pairCodesWithPastes } from '../lib/extract';
import { resolvePokepasteLinks } from '../lib/shortlinks';
import { fetchPokepaste } from '../lib/pokepaste';
import { parsePokepaste } from '../lib/showdown';
import { DEEP_FETCH_CONFIG, FEED_CONFIG, isWithinFeedWindow } from '../lib/config';

const input = process.argv[2];
if (!input) {
  console.error('Uso: npm run dry-run -- <url-ou-handle-do-canal>');
  process.exit(1);
}

console.log(
  `🗓  Janela do feed (lib/config.ts): since=${FEED_CONFIG.since ?? '—'} until=${FEED_CONFIG.until ?? '—'}\n`
);

const channel = await resolveChannel(input);
console.log(`✅ Canal: ${channel.name} (${channel.id})${channel.handle ? ` ${channel.handle}` : ''}`);

const rssIds = new Set((await fetchChannelFeed(channel.id)).map(v => v.videoId));
const videos = await fetchChannelAllVideos(channel.id, new Set(), DEEP_FETCH_CONFIG);
const deepCount = videos.filter(v => !rssIds.has(v.videoId)).length;
const inWindow = videos.filter(v => isWithinFeedWindow(v.publishedAt));
console.log(
  `📰 Vídeos: ${rssIds.size} no RSS + ${deepCount} via busca profunda = ${videos.length} | na janela: ${inWindow.length}\n`
);

let totalTeams = 0;
let videosWithRefs = 0;

for (const video of videos) {
  const within = isWithinFeedWindow(video.publishedAt);
  const refs = extractRefs(video.description);

  // Sem PokéPaste direto? Tenta resolver os links encurtados (t.co…)
  if (refs.pastes.length === 0 && refs.shortLinks.length > 0) {
    refs.pastes = await resolvePokepasteLinks(refs.shortLinks);
  }

  if (refs.pastes.length === 0 && refs.codes.length === 0) continue;
  videosWithRefs++;

  const source = rssIds.has(video.videoId) ? '' : ' [busca profunda]';
  console.log(`${within ? '▶' : '⏭'} ${video.title}${source}${within ? '' : ' (FORA DA JANELA — seria ignorado)'}`);
  if (!within) continue;
  console.log(`  publicado: ${video.publishedAt}`);
  console.log(
    `  pastes: ${refs.pastes.length} | códigos: ${refs.codes.join(', ') || '—'} | criador: ${refs.creatorUrl ?? '—'}${
      refs.shortLinks.length ? ` | links encurtados: ${refs.shortLinks.length}` : ''
    }`
  );

  const pairedCodes = pairCodesWithPastes(refs.pastes, refs.codes);
  for (const [i, paste] of refs.pastes.entries()) {
    const data = await fetchPokepaste(paste.id);
    if (!data) {
      console.log(`  ✗ pokepaste indisponível: ${paste.url}`);
      continue;
    }
    const team = parsePokepaste(data.paste);
    totalTeams++;
    const withNick = team.filter(p => p.nickname);
    const code = pairedCodes[i];
    console.log(
      `  ✓ ${paste.url}${code ? ` (cód: ${code})` : ''} → ${team.length} Pokémon: ${team
        .map(p => (p.nickname ? `${p.name}“${p.nickname}”` : p.name))
        .join(', ')}${withNick.length ? '  (com apelidos)' : ''}`
    );
  }
  console.log('');
}

console.log('─'.repeat(60));
console.log(`Vídeos com referências de time: ${videosWithRefs}/${videos.length}`);
console.log(`Times extraíveis: ${totalTeams}`);
