# 🎮 VGC Channel Teams

Ferramenta que **extrai times de Pokémon VGC das descrições de vídeos do YouTube** e exibe em
dois painéis: o **feed de times novos** (esquerda) e os **favoritos** (direita).

## 🔧 Como funciona a pipeline

```
Canais configurados (ex.: https://www.youtube.com/@CybertronVGC)
        │
        ▼
Feed RSS do YouTube (sem API key!) ─── últimos ~15 vídeos com a descrição COMPLETA
        │
        ├─▶ Além do RSS: aba "Vídeos" do canal (paginada) + API innertube
        │   → busca a descrição de vídeos mais antigos (ex.: +15 vídeos
        │     publicados entre 02/12 e hoje não ficam de fora)
        ▼
Extração da descrição (sem assumir formato fixo — cada canal escreve do seu jeito):
  • links PokéPaste → composição completa do time
  • links encurtados (t.co…) → seguidos até o destino; se for PokéPaste, entra
  • códigos de réplica (Rental Code / Réplica / linha isolada tipo J71RJ9N7D8)
  • link do criador da equipe (best effort)
        │
        ▼
Baixa e parseia os PokéPastes novos → salva (Upstash Redis em produção / arquivo local em dev)
        │
        ▼
Painel "Feed de times novos" — ★ favorita para o painel da direita
```

**Informações exibidas em cada card:** time completo (ícones + modal com EVs/golpes/natureza),
nome do canal, data do vídeo, código de réplica e link do vídeo.

## 📁 Estrutura

```
lib/
  config.ts      ← AJUSTES DE FEED (janela de datas + busca profunda) — edite aqui como dev
  youtube.ts     ← resolve @handle → channel ID, RSS, aba "Vídeos" e API innertube
  extract.ts     ← encontra PokéPastes, tweets, links encurtados e códigos de réplica
  shortlinks.ts  ← segue t.co/bit.ly etc. procurando um PokéPaste no destino
  tweets.ts      ← lê as imagens (prints) de um tweet sem login
  pokepaste.ts   ← busca pokepast.es/{id}/json
  showdown.ts    ← parseia o texto Showdown em Pokemon[] (com apelidos: "MALKHUT (Froslass)")
  sync.ts        ← orquestra a sincronização (idempotente, com lock)
  redis.ts       ← armazenamento: Upstash Redis (produção) ou .local-store.json (dev)
api/
  channels.ts    ← GET/POST/DELETE canais
  teams.ts       ← GET times do feed
  favorites.ts   ← GET/POST/DELETE favoritos
  sync.ts        ← GET (cron do Vercel) / POST (botão manual)
  paste.ts       ← POST: gerar time com IA (Gemini) ou importar PokéPaste colado
src/
  App.tsx        ← layout: [Feed | Canais | Favoritos]
  components/    ← TeamPanel, TeamCard, TeamDetailModal, PokemonCard, ChannelManager, PokemonIcon
scripts/
  local-server.ts   ← servidor de API local (npm run dev:api)
  dry-run.ts        ← testa a pipeline sem subir nada (npm run dry-run)
  test-nicknames.ts ← testa o parser de apelidos/espécies (npx tsx scripts/test-nicknames.ts)
  test-extract.ts   ← testa extração (paste + código + tweet + t.co)
  test-icons.ts     ← testa o mapeamento de ícones (megas → espécie base)
  test-window.ts    ← testa a saída antecipada da busca profunda
```

## 🗓 Janela de datas do feed (`lib/config.ts`)

```ts
export const FEED_CONFIG = {
  since: '2026-12-02',  // vídeos ANTES de 02/12/2026 são ignorados (null = sem limite)
  until: null,          // vídeos DEPOIS dessa data seriam ignorados (null = sem limite)
};
```

- **`since`** = data mais antiga que o feed pega (limite inferior ao voltar no tempo).
- **`until`** = data mais nova aceita (se quiser travar o feed em uma data máxima, troque
  `until: '2026-12-02'` e deixe `since: null`).
- A janela é aplicada em **novas sincronizações** e também **remove do feed** entradas já salvas
  que fiquem fora dela. **Favoritos nunca são afetados.**

### Busca profunda — mais que os ~15 vídeos do RSS

O RSS do YouTube só devolve os **últimos ~15 vídeos**. Para um canal que publicou mais que
15 vídeos dentro da janela, o app consulta a aba **"Vídeos"** do canal (até `maxPages`
páginas de 30) e baixa a descrição dos vídeos que faltam pela API innertube do YouTube
(sem API key). Os vídeos já processados ficam marcados como vistos — syncs seguintes não
refazem download.

**Saída antecipada:** o RSS é o feed completo e ordenado — se o vídeo mais antigo dele já
é anterior ao início da janela (`since`), então *todos* os vídeos da janela estão no RSS e
a busca profunda é **pulada por completo** (nenhuma chamada extra). É o caso de canais com
poucos vídeos na janela (ex.: CybertronVGC com 6 desde 02/12): o sync gasta **1 request**,
não ~19. Canais de muito volume (RSS que não alcança `since`) continuam usando a busca
profunda normalmente.

```ts
export const DEEP_FETCH_CONFIG = {
  maxPages: 3,        // páginas da aba "Vídeos" (30 vídeos cada) por sync
  maxDeepVideos: 40,  // máx. de descrições baixadas fora do RSS por sync
  dateMarginDays: 14, // folga da data estimada ("2d ago") ao parar a paginação
};
```

> A primeira sincronização de um canal com muitos vídeos demora alguns segundos a mais
> (depois é incremental).

## 🖼️ Vídeo sem PokéPaste? Prints, IA e colar à mão

Nem todo vídeo tem PokéPaste na descrição — alguns criadores mostram o time **só no vídeo**
ou num **tweet**. Para esses casos o app tem três camadas (todas testadas com dados reais):

1. **Prints automáticos e grátis** — se a descrição linka um tweet
   (`x.com/…/status/…`), o app baixa a página do tweet (sem login, sem API do X) e guarda
   as imagens anexadas: a folha do HOME com **ataques** e a folha com **spreads** aparecem
   na galeria do card. Sem tweet? Usa os **frames da thumbnail** do vídeo como fallback.
   O card ganha o selo `🖼️ n` e o texto "prints do time".
2. **Gerar PokéPaste com IA (100% gratuito)** — botão **“🤖 Gerar time com IA grátis”**
   no modal manda os prints para o **Gemini free tier** e devolve o texto Showdown, que é
   parseado e salvo no time (selo `🤖 gerado por IA`). Exige a env `GEMINI_API_KEY`
   (chave grátis em <https://aistudio.google.com/apikey>); sem a chave, o botão explica
   como configurar. Use `GEMINI_MODEL` para trocar o modelo (padrão `gemini-2.5-flash`).
3. **Colar à mão** — textarea com **parse ao vivo** (badge `n/6`), botão *Importar*,
   copiar e restaurar — funciona para qualquer time, sem chave nenhuma (selo `✍️ colado por você`).

O modal segue o layout do **VGC Roster**: grade dos 6 cards (item, habilidade, natureza
colorida nos EVs rose/azul, movimentos 2×2) à esquerda; prints + IA + textarea à direita.

## 🧪 Testando localmente (sem Upstash, sem Vercel)

O projeto tem um **modo local automático**: se as env vars do Upstash não existirem, os dados
são gravados em **`.local-store.json`** na raiz (apague o arquivo para zerar).

```bash
npm install

# Tudo junto (API na porta 3001 + frontend na 5173 com proxy de /api):
npm run dev:all
# → abra http://localhost:5173

# Ou em dois terminais:
npm run dev:api   # servidor de API local
npm run dev       # frontend (Vite)
```

Teste da pipeline **sem subir nem servidor** (só extração, mostra os times do canal):

```bash
npm run dry-run -- https://www.youtube.com/@CybertronVGC
```

> ⚠️ Os dados locais **não migram** para o Upstash depois do deploy — o banco da produção
> começa vazio (é só sincronizar de novo lá).

### Subindo para produção (Upstash + Vercel)

1. **Upstash Redis** (plano grátis): crie um banco e copie `UPSTASH_REDIS_REST_URL` e
   `UPSTASH_REDIS_REST_TOKEN`.
2. **Vercel**: importe o repositório (build `npm run build`, output `dist` — detectado
   automaticamente).
3. **Variáveis de ambiente** no Vercel:
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`
   - `CRON_SECRET` (qualquer texto aleatório — protege o endpoint do cron)
   - `GEMINI_API_KEY` (opcional — chave grátis para o botão "Gerar time com IA")
   > Com essas variáveis definidas, o app passa a usar o Upstash automaticamente
   > (sem elas, o modo local `.local-store.json` continua valendo).
4. **Cron**: já configurado no `vercel.json` (`GET /api/sync` a cada hora). O Vercel injeta
   `Authorization: Bearer $CRON_SECRET` automaticamente quando a variável existe.
5. Com o site aberto, o frontend também atualiza a cada **5 minutos** e há o botão
   **“Sincronizar agora”**.

## ⚠️ Limitações conhecidas

- **Código de réplica sem PokéPaste** não vira composição automática (não existe API
  pública para resolver código → time). O card fica com o código + selo "prints do time"
  quando há imagens, e o modal permite gerar o time por IA ou colar o PokéPaste.
- **Link encurtado que cai num tweet** (t.co → x.com/…/status): o tweet não é seguido
  automaticamente (só links de tweet **diretos** na descrição geram prints). Se o t.co
  apontar direto para o PokéPaste (comum), funciona normalmente.
- **Vídeo removido/privado** depois de publicado: o RSS pode mantê-lo em cache, mas a
  descrição profunda não é mais baixável (o vídeo não entra no feed sem dados).
- Vários times no mesmo vídeo: o pareamento paste ↔ código é **genérico** —
  1) um código na **mesma linha** do link do paste pertence àquele time
  (`His version: https://pokepast.es/xyz (8PCN0ATV5T)`), 2) códigos soltos
  (linha isolada / "Rental Code: …") vão para os pastes sem código, na ordem.
  Se a contagem não bate, cada time fica com o que é certo — o time em si
  nunca é afetado (vem direto do paste).
- **Apelidos com formato "Espécie Apelido"** (sem parênteses, ex.: `Froslass MALKHUT @ Item`)
  não são detectados — o Showdown exporta como `Apelido (Espécie)`, que é o formato suportado.
