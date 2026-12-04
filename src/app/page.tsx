import React from "react";
import Link from "next/link";
import { Cpu, HardDrive, Layers, Play, ShieldCheck, Zap } from "lucide-react";
import { formatHumanBytes, getLibraryCatalog } from "@/lib/catalog/load-catalog";
import { LibraryExplorer } from "@/components/catalog/LibraryExplorer";

export default function HomePage(): React.ReactElement {
  const catalog = getLibraryCatalog();
  const featuredGame =
    catalog.games.find((g) => /chrono trigger|symphony of the night|super mario world/i.test(g.title) && g.playable) ??
    catalog.games.find((g) => g.playable);

  return (
    <main className="mx-auto max-w-7xl space-y-12 px-4 py-8 sm:px-6 lg:py-10">
      {/* AAA Hero Showcase */}
      <section className="relative overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-slate-900 via-[#0a1329] to-[#05070e] p-6 shadow-2xl sm:p-10">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-cyan-500/15 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 left-12 h-80 w-80 rounded-full bg-indigo-500/15 blur-3xl"
        />

        <div className="relative z-10 grid grid-cols-1 items-center gap-8 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-8">
            <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-3.5 py-1 text-xs font-bold text-cyan-300">
              <Zap className="h-3.5 w-3.5" />
              <span>Zero-Download • Instant-Play WebAssembly • HTTP 206 Range</span>
            </div>

            <h1 className="text-3xl font-black leading-tight tracking-tight text-white sm:text-5xl">
              Sua Biblioteca Clássica & 128-Bit{" "}
              <span className="bg-gradient-to-r from-cyan-400 via-blue-400 to-indigo-400 bg-clip-text text-transparent">
                Direto no Navegador.
              </span>
            </h1>

            <p className="max-w-2xl text-sm leading-relaxed text-slate-300 sm:text-base">
              Arquitetura Split-Plane com motor Dual-Engine (RetroArch WASM + PS2 Block-Stream SharedArrayBuffer), saves automáticos Offline-First em IndexedDB + Cloud RLS, controles físicos DualSense/Xbox com preset dedicado para{" "}
              <strong className="text-amber-300">9 jogos de Guitar Hero</strong> e interface touch responsiva para celular e tablet.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              {featuredGame && (
                <Link
                  href={`/play/${featuredGame.slug}`}
                  className="inline-flex items-center gap-2 rounded-full bg-cyan-400 px-6 py-3 text-xs font-black uppercase tracking-wider text-slate-950 shadow-lg shadow-cyan-400/25 transition hover:scale-[1.02] hover:bg-cyan-300"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>Iniciar Sessão: {featuredGame.title}</span>
                </Link>
              )}

              <a
                href="#console-hub-heading"
                className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-5 py-3 text-xs font-bold uppercase tracking-wider text-white transition hover:bg-white/10"
              >
                <span>Explorar {catalog.activeConsoles.length} Consoles</span>
              </a>
            </div>
          </div>

          {/* Live Platform Architecture KPIs */}
          <div className="grid grid-cols-2 gap-3 lg:col-span-4">
            <div className="rounded-2xl border border-white/10 bg-slate-950/75 p-4 backdrop-blur">
              <Layers className="h-5 w-5 text-cyan-400" />
              <p className="mt-2 text-2xl font-black text-white">
                {catalog.totalPlayableGames}
              </p>
              <p className="text-xs text-slate-400">
                Jogos Prontos ({catalog.totalPhysicalFilesScanned} auditados)
              </p>
            </div>

            <div className="rounded-2xl border border-white/10 bg-slate-950/75 p-4 backdrop-blur">
              <HardDrive className="h-5 w-5 text-indigo-400" />
              <p className="mt-2 text-2xl font-black text-white">
                {formatHumanBytes(catalog.totalPhysicalBytes)}
              </p>
              <p className="text-xs text-slate-400">
                Acervo Mapeado p/ R2 Range 206
              </p>
            </div>

            <div className="rounded-2xl border border-white/10 bg-slate-950/75 p-4 backdrop-blur">
              <Cpu className="h-5 w-5 text-emerald-400" />
              <p className="mt-2 text-2xl font-black text-white">Dual-WASM</p>
              <p className="text-xs text-slate-400">
                Libretro + PS2 Block Worker
              </p>
            </div>

            <div className="rounded-2xl border border-white/10 bg-slate-950/75 p-4 backdrop-blur">
              <ShieldCheck className="h-5 w-5 text-amber-400" />
              <p className="mt-2 text-2xl font-black text-white">RLS + IDB</p>
              <p className="text-xs text-slate-400">
                Saves Locais & Cloud Seguro
              </p>
            </div>
          </div>
        </div>
      </section>

      <LibraryExplorer catalog={catalog} />

      <footer className="border-t border-white/10 pt-8 text-center text-xs text-slate-500">
        <p>
          ArcadeVault Cloud • Next.js App Router + Cloudflare R2 (HTTP 206 Partial Content) + WebAssembly Dual-Engine + PostgreSQL RLS.
        </p>
      </footer>
    </main>
  );
}
