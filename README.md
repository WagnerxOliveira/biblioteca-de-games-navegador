<div align="center">

# 🎮 ARCADEVAULT — Biblioteca & Emulação de Games no Navegador

### Plataforma Web Zero-Download • Dual-Engine WebAssembly • Streaming HTTP 206 Range • Cloud Saves RLS

[![JOGAR AGORA NA VERCEL](https://img.shields.io/badge/%F0%9F%9A%80_JOGAR_AGORA_NA_VERCEL-ACESSAR_PLATAFORMA_AO_VIVO-06b6d4?style=for-the-badge&logo=vercel&logoColor=white)](https://biblioteca-de-games-navegador.vercel.app)

[![Next.js](https://img.shields.io/badge/Next.js_16-App_Router_%2B_RSC-000000?style=flat-square&logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript_5.8-Strict_Mode-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Cloudflare R2](https://img.shields.io/badge/Cloudflare_R2-HTTP_206_Range_%26_%240_Egress-F38020?style=flat-square&logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/r2/)
[![PostgreSQL RLS](https://img.shields.io/badge/Supabase_PostgreSQL-Zero--Trust_RLS-3ECF8E?style=flat-square&logo=supabase&logoColor=white)](https://supabase.com/)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-Libretro_%2B_PS2_Block_Stream-654FF0?style=flat-square&logo=webassembly&logoColor=white)](https://webassembly.org/)

---

### 👉 **[CLIQUE AQUI PARA ABRIR E JOGAR NA VERCEL](https://biblioteca-de-games-navegador.vercel.app)** 👈

</div>

---

## 📌 Visão Geral

O **ArcadeVault (`biblioteca-de-games-navegador`)** é uma plataforma web de nível de produção projetada em **Arquitetura Split-Plane** para transformar um acervo físico local (~95 GB+ distribuídos em múltiplos consoles de 8-bit a 128-bit) em uma experiência **Instant-Play no navegador** — sem downloads manuais pelo jogador, sem estourar o limite de `100 MB` do GitHub e sem alocar imagens DVD9 de `8,5 GB` inteiras na memória RAM do cliente.

### Destaques de Engenharia
- **Motor Polimórfico Dual-Engine (`EmulatorEngineAdapter`):**
  - **`LibretroWasmAdapter` (EmulatorJS / RetroArch WASM):** suporte nativo para **NES (`fceumm`)**, **Super Nintendo (`snes9x` com Super FX / SA-1)**, **Game Boy Advance (`mgba` com Flash 128KB + Real-Time Clock p/ Pokémon)**, **PlayStation 1 (`pcsx_rearmed` com HLE BIOS, Cofre opcional de BIOS e `.m3u` Multi-Disco)** e **7 sistemas futuros pré-mapeados** (`N64`, `Mega Drive`, `GBC`, `NDS`, `PSP`, `Atari 2600`, `Arcade`).
  - **`PS2WasmAdapter` (Emotion Engine WASM + Web Worker + `SharedArrayBuffer`):** streaming sob demanda por blocos de `256 KiB` alinhados a setores ISO9660 via `HTTP 206 Partial Content`, cache LRU em `SharedArrayBuffer` e telemetria pré-voo de hardware (`WebGPU`, `WebGL2`, `deviceMemory`, `hardwareConcurrency`).
- **Auditoria Binária Real por Magic Bytes (`sync:games`):**
  - Não confia cegamente na extensão ou na pasta: detecta automaticamente arquivos `.rar` que na realidade possuem cabeçalho `7z` (`37 7A BC AF 27 1C`), ROMs de Super Nintendo (`.sfc`) colocadas por engano em `PlayStation 1/`, extensões duplas (`.zip.7z`), espaços residuais antes da extensão, imagens `.bin.ecm` (com decodificador `unecm` nativo em TypeScript puro!) e coloca em **quarentena de segurança** arquivos `.exe` ou patches `.ips` sem ROM base.
- **Cache Incremental $O(1)$ (`.library-lock.json`):**
  - Amostragem de 3 janelas de `64 KiB` (início, meio e fim) + `size` + `mtimeMs`. Revalidar **95,02 GB (148 arquivos)** leva **menos de 1 segundo** quando inalterado!
- **Controles Desktop, Gamepad Háptico & Mobile Touch Anatômico:**
  - Teclado remapeável, **Web Gamepad API** (DualSense, DualShock 4, Xbox, 8BitDo com vibração `vibrationActuator`), **Preset dedicado Guitar Hero 5-Fret** para os **9 títulos de Guitar Hero** do acervo e controles virtuais multi-touch adaptados a cada console (incluindo dois analógicos virtuais suaves no PS1/PS2) + **PWA instalável**.

---

## 📊 Resumo Dinâmico do Catálogo

> Tabela gerada e atualizada automaticamente por `npm run sync:games`:

<!-- CATALOG_SUMMARY_START -->

| Console | Core WebAssembly | Arquitetura | Jogos Jogáveis | Arquivos Auditados | Volume Físico |
| :--- | :--- | :---: | :---: | :---: | ---: |
| **Nintendo Entertainment System** (`NES`) | `fceumm` | 8-Bit (1985) | **13** | 13 | 3.28 MB |
| **Super Nintendo** (`SNES`) | `snes9x` | 16-Bit (1990) | **30** | 30 | 45.25 MB |
| **Game Boy Advance** (`GBA`) | `mgba` | 32-Bit (2001) | **20** | 22 | 121.35 MB |
| **PlayStation 1** (`PS1`) | `pcsx_rearmed` | 32-Bit (1994) | **44** | 45 | 12.10 GB |
| **PlayStation 2** (`PS2`) | `playjs-wasm` | 128-Bit (2000) | **38** | 38 | 82.76 GB |
| **TOTAL CONSOLIDADO** | **Dual-Engine WASM** | **8-Bit → 128-Bit** | **145** | **148** | **95.02 GB** |

<!-- CATALOG_SUMMARY_END -->

---

## 🏗️ Arquitetura Split-Plane (Mermaid)

```mermaid
flowchart LR
    subgraph Local["Workspace Local (d:\\biblioteca_de_games_navegador)"]
        ROMS["Pastas de Consoles\n(148 Arquivos / 95,02 GB)"]
        SYNC["CLI npm run sync:games\n• DP Levenshtein / LCS\n• Magic Bytes & ZIP64 EOCD\n• Decodificador unecm\n• Lock Incremental O(1)"]
        ROMS --> SYNC
    end

    subgraph CodePlane["Plano de Aplicação (GitHub + Vercel)"]
        GIT["GitHub Repo\n(Zero Binários > 50MB)\ncatalog.generated.json"]
        VERCEL["Vercel Edge / Node\nNext.js App Router\nCOOP: same-origin\nCOEP: credentialless"]
        SYNC -- "git commit & push\n(Apenas Manifesto + Código)" --> GIT --> VERCEL
    end

    subgraph MediaPlane["Plano de Mídia Binária (Cloudflare R2 + GitHub Releases Split-Plane)"]
        R2["Cloudflare R2 CDN / GitHub Releases\nMultipart & Multi-Part (>2GB) Fora do .git\nHTTP 206 Partial Content\n$0 Taxa de Egresso"]
        SYNC -- "Delta Upload (--upload-cloud / --upload-r2)" --> R2
    end

    subgraph Client["Navegador do Jogador (Desktop / Tablet / Mobile)"]
        UI["Hub AAA + Busca < 1ms\nHUD Retrátil + PWA Instalável"]
        LIBRETRO["LibretroWasmAdapter\nfceumm | snes9x | mgba | pcsx_rearmed"]
        PS2["PS2WasmAdapter (Play!.js WASM)\nWeb Worker + SharedArrayBuffer\nCache LRU de Blocos 256 KB"]
        IDB["IndexedDB Offline-First\nSRAM / Flash 128K / Save States"]
    end

    subgraph DataPlane["Persistência Segura na Nuvem"]
        DB["Supabase PostgreSQL + RLS\n(auth.uid() = user_id)\nZod + Rate Limiting"]
    end

    VERCEL --> UI
    R2 -- "Range: bytes=start-end (206)" --> LIBRETRO
    R2 -- "Blocos 256 KB sob demanda (206)" --> PS2
    LIBRETRO <--> IDB
    PS2 <--> IDB
    IDB <-->|"Cloud Sync Opcional"| DB
```

---

## 🚀 Fluxo Contínuo: Como Adicionar Novos Jogos ou Consoles

1. **Solte novos jogos ou crie uma nova pasta de console** na raiz `d:\biblioteca_de_games_navegador` (ex.: `Nintendo 64/`, `Mega Drive/`, `PSP/` ou novos arquivos dentro de `Super Nintendo/`).
2. **Execute o pipeline cirúrgico incremental:**
   ```bash
   # Atualiza apenas o delta em milissegundos (O(1) nos arquivos inalterados):
   npm run sync:games

   # Publica apenas os novos binários na nuvem (R2 se configurado, ou GitHub Releases fora do .git) + commit & push:
   npm run sync:games -- --upload-cloud --commit --push

   # Ou publica explicitamente via GitHub Releases Split-Plane (suporte automático a multi-part > 2 GiB):
   npm run sync:games -- --upload-gh-release --commit --push

   # Ou força upload direto via API S3 Multipart para o Cloudflare R2:
   npm run sync:games -- --upload-r2 --commit --push
   ```
3. **Deploy automático na Vercel:** Assim que o push chega à branch `main` no GitHub, a Vercel publica o catálogo atualizado em segundos — mantendo **zero arquivos binários pesados no histórico do Git** (validado por `npm run verify:git-safety`).

---

## 🛠️ Desenvolvimento Local Instantâneo (Modo Híbrido HTTP 206)

Você pode testar todos os jogos imediatamente em `localhost` **antes mesmo de configurar o Cloudflare R2**, pois o Route Handler `/api/rom/[id]` transmite os binários locais diretamente com suporte completo a `HTTP 206 Partial Content`:

```bash
# 1. Instalar dependências
npm install

# 2. Escanear o acervo local e atualizar o manifesto
npm run sync:games

# 3. Iniciar servidor local com isolamento COOP/COEP e Streaming Range 206
npm run dev
```

Acesse `http://localhost:3000` e clique em qualquer título para jogar imediatamente!

---

## 📚 Documentação Técnica Complementar

- [**ARCHITECTURE.md**](./ARCHITECTURE.md) — Detalhamento profundo do motor Dual-Engine WASM, algoritmos de Programação Dinâmica, inspeção binária por Magic Bytes, decodificação `unecm`, `SharedArrayBuffer` e headers `COOP`/`COEP`.
- [**OPERATIONS.md**](./OPERATIONS.md) — Guia operacional passo a passo para configurar credenciais `.env`, bucket Cloudflare R2 + CORS (`cors-r2.json`), migrations SQL + RLS no Supabase e deploy contínuo na Vercel.
