/**
 * Diagnóstico: o que dá para extrair de um tweet sem login (og tags).
 * Uso: npx tsx scripts/debug-tweet.ts <url>
 */
const url = process.argv[2];
if (!url) {
  console.log('uso: npx tsx scripts/debug-tweet.ts <url do tweet>');
  process.exit(1);
}

const res = await fetch(url, { redirect: 'follow' });
const html = await res.text();
console.log(`status: ${res.status} | bytes: ${html.length}`);

const desc = html.match(/property="og:description" content="([^"]*)"/)?.[1];
const image = html.match(/property="og:image" content="([^"]*)"/)?.[1];
const title = html.match(/property="og:title" content="([^"]*)"/)?.[1];

console.log(`title:  ${title ?? '(nada)'}`);
console.log(`desc:   ${(desc ?? '(nada)').replace(/&amp;/g, '&')}`);
console.log(`image:  ${image ?? '(nada)'}`);
console.log(`pokepaste no tweet? ${/pokepast\.es/.test(html) ? 'SIM' : 'não'}`);
console.log(`links no tweet: ${[...html.matchAll(/https?:\/\/(?:pokepast\.es|t\.co)\/[A-Za-z0-9_-]+/g)].map(m => m[0]).join(' | ') || '—'}`);
