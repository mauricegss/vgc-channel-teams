/**
 * Dry-run da pipeline de extração — testa sem Redis e sem deploy.
 *
 * Uso:
 *   npm run dry-run -- https://www.youtube.com/@CybertronVGC
 *   npm run dry-run -- @CybertronVGC
 *
 * Mostra: canal resolvido → vídeos do RSS → links/códigos extraídos →
 * times parseados a partir dos PokéPastes.
 */
import { resolveChannel, fetchChannelFeed } from '../lib/youtube';
import { extractRefs } from '../lib/extract';
import { fetchPokepaste } from '../lib/pokepaste';
import { parsePokepaste } from '../lib/showdown';
import { FEED_CONFIG, isWithinFeedWindow } from '../lib/config';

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

const videos = await fetchChannelFeed(channel.id);
const inWindow = videos.filter(v => isWithinFeedWindow(v.publishedAt));
console.log(`📰 Vídeos no feed RSS: ${videos.length} | dentro da janela: ${inWindow.length}\n`);

let totalTeams = 0;
let videosWithRefs = 0;

for (const video of videos) {
  const within = isWithinFeedWindow(video.publishedAt);
  const refs = extractRefs(video.description);
  if (refs.pastes.length === 0 && refs.codes.length === 0) continue;
  videosWithRefs++;

  console.log(`${within ? '▶' : '⏭'} ${video.title}${within ? '' : ' (FORA DA JANELA — seria ignorado)'}`);
  if (!within) continue;
  console.log(`  publicado: ${video.publishedAt}`);
  console.log(
    `  pastes: ${refs.pastes.length} | códigos: ${refs.codes.join(', ') || '—'} | criador: ${refs.creatorUrl ?? '—'}`
  );

  for (const paste of refs.pastes) {
    const data = await fetchPokepaste(paste.id);
    if (!data) {
      console.log(`  ✗ pokepaste indisponível: ${paste.url}`);
      continue;
    }
    const team = parsePokepaste(data.paste);
    totalTeams++;
    console.log(
      `  ✓ ${paste.url} → ${team.length} Pokémon: ${team.map(p => p.name).join(', ')}`
    );
  }
  console.log('');
}

console.log('─'.repeat(60));
console.log(`Vídeos com referências de time: ${videosWithRefs}/${videos.length}`);
console.log(`Times extraíveis: ${totalTeams}`);
