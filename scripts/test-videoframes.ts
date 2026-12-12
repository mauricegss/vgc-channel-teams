/**
 * Testa lib/videoframes.ts de ponta a ponta num vídeo real:
 * descrição (innertube) → capítulos/trechos → varredura → frames em public/frames.
 * Uso: npx tsx scripts/test-videoframes.ts [videoId]
 */
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildTeamWindowsForRefs, extractTeamFrameGroups } from '../lib/videoframes';
import { fetchInnertubeCreds, fetchVideoDetails } from '../lib/youtube';

const videoId = process.argv[2] ?? 'GZziv3EzUNQ';

async function main() {
  console.log(`1) descrição de ${videoId}...`);
  const creds = await fetchInnertubeCreds();
  const video = await fetchVideoDetails(videoId, creds);
  if (!video) throw new Error('vídeo indisponível');

  const windows = buildTeamWindowsForRefs(video.description);
  console.log(`   ${windows.length} trecho(s) de time:`);
  for (const window of windows) {
    if (window.skip) {
      console.log('   • (pareado com PokéPaste — pulado)');
      continue;
    }
    console.log(
      `   • ${window.label ?? '(sem capítulo)'}: ${window.start}s → ${window.end}s ` +
      `(${window.end - window.start}s)`
    );
  }

  console.log('2) extractTeamFrameGroups...');
  const t0 = Date.now();
  const groups = await extractTeamFrameGroups(videoId, video.description);
  console.log(`   ok em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log(`   grupos: ${groups.length}`);

  for (const [i, group] of groups.entries()) {
    console.log(`   [${i + 1}] ${group.label ?? '(sem capítulo)'}: ${group.images.join(', ') || '(vazio)'}`);
    for (const url of group.images) {
      const file = resolve(process.cwd(), 'public', url.slice(1));
      if (!existsSync(file)) throw new Error(`arquivo não existe: ${file}`);
      console.log(`       ${url} → ${(statSync(file).size / 1024).toFixed(0)} KB`);
    }
  }
  console.log('✓ ok');
}

main().catch(e => {
  console.error('ERRO:', e instanceof Error ? e.message : e);
  process.exit(1);
});
