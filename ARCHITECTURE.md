# Arquitetura de Sistema — ArcadeVault (`biblioteca-de-games-navegador`)

## 1. Visão Split-Plane (Separação Estrita entre Código e Mídia Pesada)

Hospedar `95,02 GB` de ROMs/ISOs diretamente no Git ou no bundle serverless da Vercel é inviável técnica e financeiramente (limite rígido de `100 MB` por arquivo no GitHub e limite de pacote de funções na Vercel). A plataforma resolve isso dividindo o sistema em três planos independentes:

1. **Plano de Aplicação & Catálogo (GitHub + Vercel):**
   - Next.js 16 (App Router, React Server Components + Client Islands, TypeScript estrito com `noUncheckedIndexedAccess`).
   - O `.gitignore` bloqueia globalmente todas as pastas de ROMs e extensões binárias (`.iso`, `.chd`, `.bin`, `.7z`, `.rar`, `.zip`, `.nes`, `.smc`, `.gba`, `.exe`, etc.), versionando apenas o código-fonte, `src/data/catalog.generated.json` e `.library-lock.json`.
   - O script `npm run verify:git-safety` audita a árvore do Git garantindo zero arquivos `> 50 MB` e zero binários de ROM.

2. **Plano de Mídia Binária & Streaming por Setores (Cloudflare R2 + GitHub Releases Split-Plane + Servidor Híbrido Local):**
   - **Produção Tier-1 (Cloudflare R2):** API S3 com **Multipart Upload de 64 MiB/parte** (`--upload-r2` + `NEXT_PUBLIC_R2_PUBLIC_URL`), suportando imagens DVD9 de `8,52 GB` com **$0 de taxa de egresso** e redirecionamento `307` preservando `Range`.
   - **Produção Automática Zero-Config (GitHub Releases Split-Plane):** via `--upload-cloud` / `--upload-gh-release`, publica os artefatos normalizados fora do histórico `.git` em releases dedicadas por console (`media-nes-v1`, `media-snes-v1`, `media-gba-v1`, `media-ps1-v1`, `media-ps2-v1`), fatiando automaticamente imagens `> 1,9 GiB` em partes `.part000+` e transmitindo fatias exatas via `serveCloudMediaWithRange` (`HTTP 206 Partial Content`) em `/api/rom/[id]`.
   - **Desenvolvimento (`localhost`):** Route Handler Node.js `/api/rom/[id]` implementando **RFC 9110 `HTTP 206 Partial Content`** (`Range: bytes=start-end`, sufixos `bytes=-65536`, `If-Range`, `ETag` e `416 Range Not Satisfiable`) direto do disco local.

3. **Plano de Persistência de Saves (Offline-First IndexedDB + PostgreSQL RLS):**
   - **Camada 1 (Zero-Login):** `IndexedDB` local com compressão `CompressionStream('gzip')`, checksum `SHA-256` via Web Crypto API e miniaturas JPEG para Save States, SRAM (`.srm`), GBA Flash `128 KB` e Memory Cards (`.mcr`/`.ps2`).
   - **Camada 2 (Cloud Sync Seguro):** Supabase PostgreSQL com **Row-Level Security (`auth.uid() = user_id`)**, validação de schemas com **Zod** e **Rate Limiting** por token-bucket nas rotas `/api/cloud/*`.

---

## 2. Motor Híbrido Dual-Engine de Emulação (`EmulatorEngineAdapter`)

O `EmulatorJS` atende com excelência sistemas de 8-bit até PS1/PSP/NDS, mas **não possui core de PlayStation 2**. Por isso, `src/lib/emulation/adapter.ts` define um contrato polimórfico com duas implementações especializadas:

### 2.1. `LibretroWasmAdapter` (`src/lib/emulation/libretro-adapter.ts`)
- Isolado em container `iframe` de mesma origem (`srcdoc`) para garantir liberação determinística de contextos `WebGL2`, `AudioContext` e memória linear Emscripten ao trocar de jogo.
- Mapeamento automático de cores no `ConsoleRegistry`:
  - `nes` → `fceumm` (fallback `nestopia`)
  - `snes` → `snes9x` (suporte completo a co-processadores Super FX GSU-1/2, Nintendo SA-1 e NEC DSP-1)
  - `gba` → `mgba` (configurado para Flash `128 KB`, SRAM e Real-Time Clock `RTC` exigido por *Pokémon Ruby/Sapphire/Emerald*)
  - `ps1` → `pcsx_rearmed` (DualShock analógico, BIOS HLE nativa + suporte opcional a BIOS oficial via Cofre IndexedDB e troca de discos `.m3u`)
  - Sistemas futuros pré-mapeados: `n64` (`mupen64plus_next`), `megadrive` (`genesis_plus_gx`), `gbc` (`gambatte`), `nds` (`melonds`), `psp` (`ppsspp`), `atari2600` (`stella2014`), `arcade` (`fbneo`).

### 2.2. `PS2WasmAdapter` (`src/lib/emulation/ps2-wasm-adapter.ts` + `ps2-block-cache.ts` + `public/cores/ps2/Play.wasm`)
- Executa o core WebAssembly real **`Play!.js` (`Play.js` + `Play.wasm`, Emotion Engine MIPS R5900 → WASM JIT + VU0/VU1 + WebGL2 GS `#outputCanvas` + OpenAL SPU2 + HLE BIOS)** em container `iframe` de mesma origem com pthreads Emscripten (`em-pthread`).
- Jamais aloca um DVD9 de `7,49 GB`–`8,52 GB` na heap linear de `4 GiB` do `wasm32`: injeta `PlayModule.discImageDevice` (`SharedRangeDiscDevice`) conectado diretamente à arena **`SharedArrayBuffer` (`SharedDiscBlockCache`)** alimentada por um **Web Worker dedicado** que requisita blocos alinhados de **`256 KiB`** sob demanda via `Range: bytes=start-end` (`HTTP 206`).
- Inspeciona em tempo real o **Primary Volume Descriptor ISO9660 / CD-ROM XA Mode 2 Form 1** (tanto setores DVD de `2.048 bytes` quanto CDs brutos `.bin` de `2.352 bytes`) e extrai o executável de boot (`BOOT2 = cdrom0:\SLUS_xxx.xx;1`).
- Executa telemetria pré-voo (`probeHardwareCapabilities`) classificando o dispositivo em `ultra`, `recommended`, `limited` ou `unsupported`, com controle de volume Web Audio via `GainNode` mestre e persistência de Memory Card virtual (`/work` / `/home`).

---

## 3. Algoritmos, Programação Dinâmica e Inspeção Binária

1. **Programação Dinâmica em Espaço $O(\min(M, N))$ (`src/lib/algorithms/dp.ts`):**
   - **Wagner-Fischer Levenshtein** com buffer rolante de duas linhas `Uint32Array` e **Longest Common Subsequence (LCS)** associam automaticamente nomes variados de pastas (`Super Nintendo`, `SNES`, `PSX`, `PlayStation 1`) ao `ConsoleRegistry` e alinham títulos limpos às capas canônicas do CDN Libretro.
2. **Índice Invertido de Prefixos + Trigramas (`src/lib/algorithms/search-index.ts`):**
   - Consultas e filtragens multifacetadas executam em **`< 1 ms`** em memória.
3. **Leitor `O(1)` de Central Directory ZIP & ZIP64 (`src/lib/scanner/archive-inspector.ts`):**
   - Lê exclusivamente os últimos `64 KiB` do arquivo para localizar os registros EOCD (`0x06054b50`) e ZIP64 EOCD (`0x06064b50`), extraindo tamanhos reais de `64 bits` de todos os 38 arquivos `.zip` de PlayStation 2 (`88,8 GB`) em poucos milissegundos sem descompactar.
4. **Decodificador Streaming `unecm` Nativo (`src/lib/scanner/unecm.ts`):**
   - Implementa as tabelas Galois Field `GF(256)` Reed-Solomon ECC P/Q e CRC-32 EDC para reconstruir setores brutos de `2.352 bytes` de arquivos `.bin.ecm` sem depender de binários externos legados.

---

## 4. Isolamento Cross-Origin (`COOP` / `COEP`) e CORS Cirúrgico

Configurado em `next.config.ts` e `vercel.json`:
- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Embedder-Policy: credentialless`
- `Cross-Origin-Resource-Policy: cross-origin`

O modo `credentialless` habilita `window.crossOriginIsolated === true` e `SharedArrayBuffer` nos navegadores modernos **sem bloquear** imagens externas de capas (`thumbnails.libretro.com`) nem requisições `Range` ao Cloudflare R2.
