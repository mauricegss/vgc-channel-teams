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
        ▼
Extração da descrição (sem assumir formato fixo — cada canal escreve do seu jeito):
  • links PokéPaste → composição completa do time
  • códigos de réplica (Rental Code / Réplica / linha isolada tipo J71RJ9N7D8)
  • link do criador da equipe (best effort)
        │
        ▼
Baixa e parseia os PokéPastes novos → salva no Upstash Redis
        │
        ▼
Painel "Feed de times novos" — ★ favorita para o painel da direita
```

**Informações exibidas em cada card:** time completo (ícones + modal com EVs/golpes/natureza),
nome do canal, data do vídeo, código de réplica e link do vídeo.

## 📁 Estrutura

```
lib/
  config.ts      ← AJUSTES DE FEED (janela de datas) — edite aqui como dev
  youtube.ts     ← resolve @handle → channel ID + busca RSS (descrição completa)
  extract.ts     ← encontra PokéPastes e códigos de réplica na descrição
  pokepaste.ts   ← busca pokepast.es/{id}/json
  showdown.ts    ← parseia o texto Showdown em Pokemon[] (reaproveitado do vgc-team-space)
  sync.ts        ← orquestra a sincronização (idempotente, com lock)
  redis.ts       ← Upstash Redis (canais, times, favoritos, meta, lock)
api/
  channels.ts    ← GET/POST/DELETE canais
  teams.ts       ← GET times do feed
  favorites.ts   ← GET/POST/DELETE favoritos
  sync.ts        ← GET (cron do Vercel) / POST (botão manual)
src/
  App.tsx        ← layout: [Feed | Canais | Favoritos]
  components/    ← TeamPanel, TeamCard, TeamDetailModal, ChannelManager, PokemonIcon
scripts/
  dry-run.ts     ← testa a pipeline SEM Redis/deploy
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
- Limitação: o RSS do YouTube retorna só os **últimos ~15 vídeos** por canal — se um canal postar
  mais que 15 vídeos depois da data `since`, os antigos ficam de fora.

## 🚀 Rodando localmente

```bash
npm install

# 1) Teste da pipeline sem Redis nem deploy (mostra times extraídos de um canal):
npm run dry-run -- https://www.youtube.com/@CybertronVGC

# 2) App completo (precisa do Redis + API rodando → use vercel dev):
npx vercel dev
```

## 🚀 Deploy (Vercel + Upstash)

1. **Upstash Redis** (plano grátis): crie um banco e copie `UPSTASH_REDIS_REST_URL` e
   `UPSTASH_REDIS_REST_TOKEN`.
2. **Vercel**: importe o repositório (build `npm run build`, output `dist` — detectado
   automaticamente).
3. **Variáveis de ambiente** no Vercel:
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`
   - `CRON_SECRET` (qualquer texto aleatório — protege o endpoint do cron)
4. **Cron**: já configurado no `vercel.json` (`GET /api/sync` a cada hora). O Vercel injeta
   `Authorization: Bearer $CRON_SECRET` automaticamente quando a variável existe.
5. Com o site aberto, o frontend também atualiza a cada **5 minutos** e há o botão
   **“Sincronizar agora”**.

## ⚠️ Limitações conhecidas

- **Código de réplica sem PokéPaste** não vira time (não existe API pública para resolver
  código → composição). O card fica com a flag “sem composição”, exibindo o código.
- RSS entrega só os **últimos 15 vídeos** por canal (sem paginação de histórico).
- Vários times no mesmo vídeo: os PokéPastes são pareados com os códigos pela **ordem de
  aparecimento** na descrição — canais com formato muito particular podem errar o pareamento
  (o time em si continua correto, vem do paste).
