/**
 * Testa extração de frame do vídeo: yt-dlp (URL de stream) → ffmpeg (-ss).
 * Uso: npx tsx scripts/test-frame.ts [videoId] [segundos]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import ffmpegPath from 'ffmpeg-static';

const YT_DLP = resolve(process.cwd(), 'scripts/bin/yt-dlp.exe');
const OUT_DIR = resolve(process.cwd(), '.frames');
const videoId = process.argv[2] ?? 'kT4Ycgi8k2g';
const seconds = Number(process.argv[3] ?? 60);

function log(msg: string) {
  console.log(msg);
}

function getStreamUrl(id: string): string {
  const out = execFileSync(
    YT_DLP,
    ['--js-runtimes', 'node', '-g', '-f', 'b[height<=720]', `https://www.youtube.com/watch?v=${id}`],
    { encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] }
  ).trim();
  const url = out.split(/\r?\n/).find(line => line.startsWith('http'));
  if (!url) throw new Error('yt-dlp não devolveu URL:\n' + out.slice(0, 400));
  return url;
}

function extractFrame(streamUrl: string, at: number, outPath: string) {
  execFileSync(
    ffmpegPath as string,
    [
      '-ss', String(at),
      '-i', streamUrl,
      '-frames:v', '1',
      '-q:v', '2',
      '-y',
      outPath,
    ],
    { timeout: 120_000, stdio: ['ignore', 'ignore', 'pipe'] }
  );
}

async function main() {
  if (!ffmpegPath) throw new Error('ffmpeg-static não encontrado');
  if (!existsSync(OUT_DIR)) mkdirSync(OUT_DIR);

  log(`1) pegando stream de ${videoId}...`);
  const t0 = Date.now();
  const url = getStreamUrl(videoId);
  log(`   ok em ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  log(`2) extraindo frame em ${seconds}s...`);
  const t1 = Date.now();
  const out = resolve(OUT_DIR, `${videoId}-${seconds}s.jpg`);
  extractFrame(url, seconds, out);
  log(`   ok em ${((Date.now() - t1) / 1000).toFixed(1)}s`);
  log(`   arquivo: ${out}`);

  // limpa
  rmSync(out, { force: true });
  log('✓ fluxo completo validado');
}

main().catch(e => {
  console.error('ERRO:', e instanceof Error ? e.message : e);
  if (e.stderr) console.error(String(e.stderr).slice(-800));
  process.exit(1);
});
