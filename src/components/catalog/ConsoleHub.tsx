"use client";

import React from "react";
import Link from "next/link";
import { Cpu, Disc3, Sparkles } from "lucide-react";
import type { ConsoleId, LibraryCatalog } from "@/types/library";
import { CONSOLE_REGISTRY } from "@/lib/consoles/registry";
import { formatHumanBytes } from "@/lib/catalog/load-catalog";
import { ConsoleHardwareArt } from "@/components/hardware/ConsoleHardwareArt";

interface ConsoleHubProps {
  catalog: LibraryCatalog;
  selectedConsole: ConsoleId | "all";
  onSelectConsole: (consoleId: ConsoleId | "all") => void;
}

export function ConsoleHub({
  catalog,
  selectedConsole,
  onSelectConsole,
}: ConsoleHubProps): React.ReactElement {
  return (
    <section aria-labelledby="console-hub-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-cyan-400">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Hardware Showcase • Dual-Engine WebAssembly</span>
          </div>
          <h2
            id="console-hub-heading"
            className="mt-1 text-2xl font-black tracking-tight text-white sm:text-3xl"
          >
            Escolha seu Console
          </h2>
        </div>

        {selectedConsole !== "all" && (
          <button
            type="button"
            onClick={() => onSelectConsole("all")}
            className="rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
          >
            Ver Todos os {catalog.totalPlayableGames} Jogos
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {catalog.activeConsoles.map((cid) => {
          const profile = CONSOLE_REGISTRY[cid];
          const stats = catalog.consoleCounts[cid] ?? {
            games: 0,
            rawFiles: 0,
            totalBytes: 0,
          };
          const isSelected = selectedConsole === cid;

          return (
            <div
              key={cid}
              role="button"
              tabIndex={0}
              onClick={() => onSelectConsole(isSelected ? "all" : cid)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectConsole(isSelected ? "all" : cid);
                }
              }}
              style={{
                boxShadow: isSelected
                  ? `0 0 36px ${profile.theme.glowHex}`
                  : undefined,
                borderColor: isSelected ? profile.theme.accentHex : undefined,
              }}
              className={`group relative flex cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border p-4 text-left transition-all duration-300 hover:-translate-y-1 ${
                isSelected
                  ? "bg-slate-900/95 ring-1 ring-white/20"
                  : "border-white/10 bg-slate-900/60 hover:border-white/25 hover:bg-slate-900/85"
              }`}
            >
              {/* Ambient Backlight */}
              <div
                aria-hidden="true"
                style={{
                  background: `radial-gradient(circle at 50% 25%, ${profile.theme.glowHex}, transparent 72%)`,
                }}
                className="pointer-events-none absolute inset-0 opacity-75 transition-opacity group-hover:opacity-100"
              />

              <div className="relative z-10 flex items-center justify-between gap-2">
                <span
                  style={{ color: profile.theme.accentHex }}
                  className="rounded-md border border-white/10 bg-black/40 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider"
                >
                  {profile.bits} • {profile.releaseYear}
                </span>
                <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-bold text-white">
                  {stats.games} jogos
                </span>
              </div>

              {/* High-Definition Physical Console Vector Render */}
              <div className="relative z-10 my-2 transition-transform duration-300 group-hover:scale-105">
                <ConsoleHardwareArt consoleId={cid} className="h-28 w-full" />
              </div>

              <div className="relative z-10 space-y-1.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-extrabold text-white">
                    {profile.name}
                  </h3>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1 font-mono">
                    <Cpu className="h-3 w-3 text-slate-500" />
                    {profile.primaryCore}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Disc3 className="h-3 w-3 text-slate-500" />
                    {formatHumanBytes(stats.totalBytes)}
                  </span>
                </div>

                <div className="pt-1">
                  <Link
                    href={`/console/${profile.slug}`}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex text-[11px] font-bold text-cyan-400 hover:text-cyan-300 hover:underline"
                  >
                    Abrir Hub {profile.shortName} →
                  </Link>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
