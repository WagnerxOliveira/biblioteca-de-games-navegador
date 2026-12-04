# Manual de Operações (Runbook) — ArcadeVault

Este guia descreve a configuração completa de credenciais, Cloudflare R2, banco de dados Supabase PostgreSQL (RLS) e publicação na Vercel.

---

## 1. Variáveis de Ambiente (`.env.local` & Painel da Vercel)

Copie `.env.example` para `.env.local`:

```bash
cp .env.example .env.local
```

| Variável | Obrigatória? | Descrição |
| :--- | :---: | :--- |
| `NEXT_PUBLIC_APP_URL` | Recomendada | URL pública da aplicação na Vercel. |
| `R2_ACCOUNT_ID` | Apenas p/ Upload R2 | Account ID da sua conta Cloudflare. |
| `R2_ACCESS_KEY_ID` | Apenas p/ Upload R2 | Access Key S3 gerada em *R2 > Manage R2 API Tokens*. |
| `R2_SECRET_ACCESS_KEY` | Apenas p/ Upload R2 | Secret Key S3 correspondente. |
| `R2_BUCKET_NAME` | Opcional | Nome do bucket R2 (default: `biblioteca-games-roms`). |
| `NEXT_PUBLIC_R2_PUBLIC_URL` | Produção c/ R2 | Domínio customizado ou URL `https://pub-xxx.r2.dev` do bucket R2. |
| `NEXT_PUBLIC_SUPABASE_URL` | Opcional | URL do projeto Supabase (ativa Cloud Sync; sem ela, opera via IndexedDB). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Opcional | Chave pública `anon` do Supabase sujeita às políticas estritas de RLS. |
| `LOCAL_ROMS_ROOT_DIR` | Apenas Localhost | Caminho raiz das pastas físicas de ROMs (`d:\biblioteca_de_games_navegador`). |

---

## 2. Configuração do Bucket Cloudflare R2 ($0 Egress + HTTP 206 Range)

1. No painel da Cloudflare, acesse **R2 Object Storage → Create Bucket** e crie `biblioteca-games-roms`.
2. Conecte um **Custom Domain** (recomendado para cache de borda CDN) ou habilite o acesso público `r2.dev` e copie a URL para `NEXT_PUBLIC_R2_PUBLIC_URL`.
3. Aplique a política cirúrgica de CORS (`cors-r2.json`) expondo `Accept-Ranges`, `Content-Range`, `Content-Length`, `ETag` e `Cross-Origin-Resource-Policy`:
   ```bash
   # Via nosso script S3 SDK automatizado:
   npm run r2:configure-cors

   # Ou via Wrangler CLI:
   npx wrangler r2 bucket cors set biblioteca-games-roms --file cors-r2.json
   ```
4. Envie o catálogo de jogos para o R2 com Multipart Upload incremental:
   ```bash
   # Opcional: normalizar imagens PS1/PS2 (.7z/.rar/.zip -> .iso/.bin) antes do upload
   npm run sync:games -- --normalize --upload-r2
   ```

---

## 3. Configuração do Banco na Nuvem (Supabase PostgreSQL + RLS)

> **Nota:** A plataforma funciona **100% sem banco na nuvem** usando persistência local comprimida em `IndexedDB`. Ao configurar o Supabase, a sincronização na nuvem é habilitada automaticamente sem alterar código.

1. Crie um projeto gratuito no [Supabase](https://supabase.com/).
2. Abra o **SQL Editor** do Supabase, cole o conteúdo de [`supabase/migrations/0001_cloud_saves_and_profiles.sql`](./supabase/migrations/0001_cloud_saves_and_profiles.sql) e clique em **Run**.
   - Isso cria as tabelas `player_save_slots`, `player_library_state` e `player_controller_profiles` com **Row-Level Security (`RLS`) ativa** (`auth.uid() = user_id`), garantindo isolamento criptográfico entre jogadores.
3. Copie `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_ANON_KEY` para o `.env.local` e para **Vercel → Project Settings → Environment Variables**.

---

## 4. Fluxo Diário de Sincronização & Deploy Contínuo

Sempre que adicionar novos arquivos de jogos ou criar pastas de novos consoles:

```bash
# 1. Escanear delta em O(1), enriquecer capas e atualizar catálogo + README.md:
npm run sync:games

# 2. Validar blindagem do Git (garante zero ROMs binárias e zero arquivos > 50 MB):
npm run verify:git-safety

# 3. Executar suíte completa de qualidade antes de publicar:
npm run typecheck && npm run lint && npm run test && npm run build

# 4. Commit e push cirúrgico (ou use `npm run sync:games -- --commit --push`):
git add src/data/catalog.generated.json .library-lock.json README.md
git commit -m "chore(catalog): add new games"
git push
```
