/** Uso: npx tsx scripts/desc.ts <videoId> — imprime título/descrição completa. */
import { fetchInnertubeCreds, fetchVideoDetails } from '../lib/youtube';

const id = process.argv[2];
if (!id) throw new Error('informe o videoId');
const video = await fetchVideoDetails(id, await fetchInnertubeCreds());
if (!video) throw new Error('vídeo indisponível');
console.log(video.title);
console.log('---');
console.log(video.description);
