# 🎮 VGC Channel Teams

Ferramenta que **extrai times de Pokémon VGC das descrições de vídeos do YouTube** e exibe em
uma topbar com duas visões: o **feed de times novos** e os **favoritos**.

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
Painel "Feed de times novos" — ★ favorita para a visão "Favoritos" na topbar
```

**Informações exibidas em cada linha:** time completo (ícones + modal com EVs/golpes/natureza),
nome do canal, data do vídeo, código de réplica e link do vídeo. Feed e favoritos são listas
compactas com rolagem própria — a página em si não rola.

## 📁 Estrutura

```
lib/
  config.ts      ← AJUSTES DE FEED (janela de datas + busca profunda) — edite aqui como dev
  youtube.ts     ← resolve @handle → channel ID, RSS, aba "Vídeos" e API innertube
  extract.ts     ← encontra PokéPastes, tweets, links encurtados e códigos de réplica
  shortlinks.ts  ← segue t.co/bit.ly etc. procurando um PokéPaste no destino
  videoframes.ts ← acha as telas do time no vídeo (yt-dlp + ffmpeg) e extrai os prints
  pokepaste.ts   ← busca pokepast.es/{id}/json
  showdown.ts    ← parseia o texto Showdown em Pokemon[] (com apelidos: "MALKHUT (Froslass)")
  sync.ts        ← orquestra a sincronização (idempotente, com lock)
  redis.ts       ← armazenamento: Upstash Redis (produção) ou .local-store.json (dev)
api/
  channels.ts    ← GET/POST/DELETE canais
  teams.ts       ← GET times do feed
  favorites.ts   ← GET/POST/DELETE favoritos
  sync.ts        ← GET (cron do Vercel) / POST (botão manual)
src/
  App.tsx        ← layout: topbar + feed (esquerda) + favoritos (direita)
  components/    ← TopBar, TeamList, TeamRow, VideoGroupCard, TeamDetailModal,
                   PokemonCard, ChannelsMenu, PokemonIcon
scripts/
  local-server.ts   ← servidor de API local (npm run dev:api)
  dry-run.ts        ← testa a pipeline sem subir nada (npm run dry-run)
  desc.ts           ← imprime título/descrição de um vídeo (debug de capítulos)
  test-nicknames.ts ← testa o parser de apelidos/espécies (npx tsx scripts/test-nicknames.ts)
  test-extract.ts   ← testa extração (paste + código + tweet + t.co)
  test-icons.ts     ← testa o mapeamento de ícones (megas → espécie base)
  test-window.ts    ← testa a saída antecipada da busca profunda
  test-videoframes.ts ← testa a extração dos prints (1 ou vários times) de um vídeo real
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

## 🖼️ Vídeo sem PokéPaste? Prints das 2 abas, direto do vídeo

Nem todo vídeo tem PokéPaste na descrição. Nesses casos, o app **acha as telas do time no
próprio vídeo** e guarda os 2 prints — 100% grátis, sem API paga e sem cota.

A tela é a **“Replicate This Battle Team?”** (Pokémon Champions), que tem **2 abas**:

```
[ Moves & More ] [ Stats ]     ← a aba ATIVA fica verde
```

Como funciona (`lib/videoframes.ts`):

1. **yt-dlp** pega a URL do stream do vídeo (no Windows/local usa `scripts/bin/yt-dlp.exe` ou `YT_DLP_BIN`; na Vercel Linux, onde o binário não vai no deploy, baixa o `yt-dlp_linux` oficial para `/tmp` uma vez por instância);
2. a descrição é lida para achar os **trechos de time**:
   - vídeo normal → capítulo “Team Breakdown / Replica” (ex.: `0:00 Team Breakdown` até
     o próximo capítulo); sem capítulos, os primeiros 240s;
   - **compilação com vários times** (ex.: “10 Teams You NEED to Try”, com um capítulo
     por time) → cada capítulo vira um trecho, na ordem do vídeo;
3. cada trecho é varrido atrás da **pílula verde da aba ativa**: o app exige o formato de
   aba (largura/altura de barra) e confere de que lado está a aba inativa — verde à
   esquerda = **Moves & More**; à direita = **Stats**. O fundo verde/lime da tela não
   passa (o azul da pílula é baixo, B≈30–70; o fundo lime tem B≈150+), o que funciona
   mesmo em vídeos com cor mais “lavada”;
4. primeiro tenta uma amostragem rápida do trecho; se faltar alguma aba (ex.: o criador
   deixa o **Stats** só 3–4s no ar), faz uma **varredura densa** (1 frame a cada 2s) com
   parada antecipada assim que encontra o que faltava;
5. 1 frame em **alta resolução** (720p) por aba encontrada é salvo como
   `<videoId>-moves.jpg` / `-stats.jpg` e o time fica com os 2 prints.
   Em compilação os arquivos ganham o número do time: `<videoId>-1-moves.jpg`,
   `<videoId>-1-stats.jpg`, `<videoId>-2-moves.jpg`…
   No modo local os JPEGs ficam em `public/frames/`; em produção (Upstash configurado)
   ficam no próprio Upstash (`vgc_frame:<arquivo>`, índice `vgc_frames`) e são servidos
   por `GET /api/frames/<arquivo>` (no Hub: `/api/channel-teams/frames/<arquivo>`) — o
   filesystem da função Vercel é efêmero. O sync revalida os prints referenciados pelos
   cards e refaz a extração se o arquivo não existir mais.
6. compilações com times “inconsistentes” (uns com 2 abas, outros com 1) são varridas de
   novo para completar o que faltou; se mesmo assim a aba não aparecer, espera 7 dias.

A linha mostra as miniaturas dos prints e o modal exibe **Moves & More** e **Stats** em
largura total, grandes e ampliáveis (clique para abrir em tamanho cheio). Se o vídeo
mostrar só uma das abas, o time fica com 1 print. Se nenhuma aparecer, o time fica só
com o código de réplica.

**Vídeo com vários times:** cada código de réplica recebe o par de prints do **seu**
capítulo/time (o app casa a ordem dos códigos na descrição com a ordem dos capítulos).
Assim um vídeo de “10 times” gera 10 times, cada um com a tela do time certo.

> A varredura é por amostragem (seek direto em pontos do capítulo), não baixa o vídeo
> inteiro: cada vídeo gasta ~30–60s de rede. A varredura densa só roda quando falta uma
> aba, e para no instante em que ela aparece. O sync processa até 3 vídeos novos por vez
> (`MAX_FRAME_VIDEOS_PER_SYNC` em `lib/sync.ts`); prints já extraídos em disco não contam
> para esse teto. O restante entra nos syncs seguintes.
> Vídeos onde as telas não apareceram ficam registrados por 7 dias antes de nova tentativa.

O modal mostra a composição em **largura total** (grade dos 6 cards com item, habilidade,
natureza colorida nos EVs e movimentos 2×2) quando há PokéPaste; sem paste, os prints das
abas ocupam a largura toda, lado a lado. Nunca sobra uma coluna vazia ao lado.

## 🧪 Testando localmente (sem Upstash, sem Vercel)

O projeto tem um **modo local automático**: se as env vars do Upstash não existirem, os dados
são gravados em **`.local-store.json`** na raiz (apague o arquivo para zerar).

```bash
npm install

# Tudo junto (API na porta 3001 + frontend na 5173 com proxy de /api):
npm run dev
# → abra http://localhost:5173

# Ou em dois terminais:
npm run dev:api   # servidor de API local (reinicia sozinho ao salvar)
npm run dev:web   # só o frontend (Vite)

# `npm run dev:all` continua funcionando como atalho de `npm run dev`.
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
   > Com essas variáveis definidas, o app passa a usar o Upstash automaticamente
   > (sem elas, o modo local `.local-store.json` continua valendo).
4. **Cron**: já configurado no `vercel.json` (`GET /api/sync` a cada hora). O Vercel injeta
   `Authorization: Bearer $CRON_SECRET` automaticamente quando a variável existe.
5. Com o site aberto, o frontend também atualiza a cada **5 minutos** e há o botão
   **“Sincronizar agora”**.

## ⚠️ Limitações conhecidas

- **Código de réplica sem PokéPaste** não vira composição automática (não existe API
  pública para resolver código → time). A linha fica com o código + os prints das 2 abas
  extraídos do vídeo (`Moves & More` e `Stats`).
- **Vídeo sem as telas** (criador não mostrou o time na tela): o time fica só com o código
  de réplica, sem prints.
- **Link encurtado que cai num tweet** (t.co → x.com/…/status): o tweet não é aberto — o
  sinal de “time sem paste” vem de links de tweet **diretos** na descrição e o conteúdo é
  extraído do vídeo. Se o t.co apontar direto para o PokéPaste (comum), funciona normalmente.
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

## 🔐 Login e dados por pessoa

Canais, times e favoritos agora pertencem a uma conta (usuário + senha):

- **API** (`api/_auth.ts` + `api/auth/*.ts`): `POST /api/auth/{register,login,logout,password}` e `GET /api/auth/me`. Senhas com `scrypt` + sal aleatório; sessão em cookie `vgc_session` (`HttpOnly`, `SameSite=Lax`, `Path=/`, 30 dias).
- **Dados por conta**: `vgc_channel:<usuario>:channels|teams|favorites|meta|seen_videos|sync_lock`. Sem login, as APIs de dados respondem `401`.
- **Migração legada**: na primeira leitura da conta `mauricegss`, os dados antigos (`vgc_new_*`) são copiados para as chaves dela, sem apagar os originais. Outras contas começam vazias.
- **Sync**: o `GET /api/sync` (cron com `CRON_SECRET`) percorre as contas cadastradas (`vgc_auth_users`) e sincroniza cada uma com canais; o `POST /api/sync` (botão manual) sincroniza só a conta logada. O lock de sync é por conta.
- **Local sem Upstash**: as contas ficam em memória (somem ao reiniciar o servidor).
- **No Hub**: o `vgc-project-hub` prefixa as chamadas automaticamente para `/api/channel-teams/*` e publica os endpoints sob o namespace do app. O `my-teams` e o `channel-teams` precisam compartilhar o mesmo banco `vgc_auth_*` para SSO e para o cron enxergar as contas.
