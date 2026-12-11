/**
 * Mostra título + descrição completa de vídeos do YouTube (via innertube).
 * Uso: npx tsx scripts/describe-video.ts <id1> <id2> ...
 */
const ids = process.argv.slice(2);
if (ids.length === 0) {
  console.log('uso: npx tsx scripts/describe-video.ts <videoId> [<videoId> ...]');
  process.exit(1);
}

const home = await fetch('https://www.youtube.com/').then(r => r.text());
const key = home.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1];
const ver = home.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1];
if (!key || !ver) {
  console.error('falha ao obter credenciais innertube');
  process.exit(1);
}

for (const id of ids) {
  const res = await fetch(`https://www.youtube.com/youtubei/v1/player?key=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      videoId: id,
      context: { client: { clientName: 'WEB', clientVersion: ver, hl: 'en', gl: 'US' } },
      contentCheckOk: true,
      racyCheckOk: true,
    }),
  });
  const data = await res.json();
  console.log('='.repeat(70));
  console.log(`VIDEO ${id}`);
  console.log(`titulo: ${data?.videoDetails?.title ?? '(indisponível)'}`);
  console.log(`canal:  ${data?.videoDetails?.author ?? '?'}`);
  console.log('--- descrição ---');
  console.log(data?.videoDetails?.shortDescription ?? '(sem descrição)');
  console.log('');
}
