"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Cloud, Disc3, Guitar, Heart, Play, Sparkles, ShieldAlert } from "lucide-react";
import type { CatalogEntry } from "@/types/library";
import { CONSOLE_REGISTRY } from "@/lib/consoles/registry";
import { formatHumanBytes } from "@/lib/catalog/load-catalog";

interface GameCardProps {
  entry: CatalogEntry;
  isFavorite: boolean;
  onToggleFavorite: (gameId: string) => void;
}

const ASPECT_CLASS_MAP: Record<string, string> = {
  dvd: "aspect-[5/7]",
  jewel: "aspect-square",
  square: "aspect-square",
  landscape: "aspect-[4/3]",
  vertical: "aspect-[3/4]",
};

export function GameCard({
  entry,
  isFavorite,
  onToggleFavorite,
}: GameCardProps): React.ReactElement {
  const [coverFailed, setCoverFailed] = useState(false);
  const profile = CONSOLE_REGISTRY[entry.consoleId];
  const aspectClass = ASPECT_CLASS_MAP[profile.coverAspect] ?? "aspect-[3/4]";

  return (
    <article className="group relative flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-slate-900/70 transition-all duration-300 hover:-translate-y-1 hover:border-cyan-400/40 hover:bg-slate-900/95 hover:shadow-2xl hover:shadow-cyan-950/40">
      {/* Authentic Console Box Art Frame */}
      <div className={`relative w-full overflow-hidden bg-slate-950 ${aspectClass}`}>
        {!coverFailed ? (
          // Standard <img> works natively under COEP: credentialless without CORP errors
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={entry.coverUrl}
            alt={`Capa de ${entry.title}`}
            loading="lazy"
            decoding="async"
            onError={() => setCoverFailed(true)}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          />
        ) : (
          /* Procedural High-Definition Studio Fallback Cover for ROM Hacks / Homebrew */
          <div
            style={{
              background: `linear-gradient(145deg, ${profile.theme.gradientFrom}, ${profile.theme.gradientTo})`,
            }}
            className="flex h-full w-full flex-col justify-between p-4"
          >
            <div className="flex items-center justify-between">
              <span
                style={{ color: profile.theme.accentHex }}
                className="rounded border border-white/15 bg-black/40 px-2 py-0.5 font-mono text-[10px] font-bold"
              >
                {profile.shortName} • {profile.bits}
              </span>
              {entry.serialCode && (
                <span className="font-mono text-[10px] text-slate-400">
                  {entry.serialCode}
                </span>
              )}
            </div>

            <div className="my-auto space-y-1.5 py-2">
              <Sparkles className="h-5 w-5 text-white/50" />
              <p className="line-clamp-3 text-sm font-black leading-tight tracking-tight text-white">
                {entry.title}
              </p>
              <p className="text-[11px] font-medium text-slate-300/80">
                {entry.genre} • {entry.releaseYear}
              </p>
            </div>

            <div className="flex items-center justify-between border-t border-white/10 pt-2 text-[10px] text-slate-400">
              <span>{entry.region}</span>
              <span className="font-mono">{profile.primaryCore}</span>
            </div>
          </div>
        )}

        {/* Top Badges */}
        <div className="absolute left-2.5 top-2.5 flex flex-wrap items-center gap-1.5">
          <span
            style={{ backgroundColor: profile.theme.accentHex }}
            className="rounded-md px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-slate-950 shadow"
          >
            {profile.shortName}
          </span>
          {entry.isMultiDisc && (
            <span className="inline-flex items-center gap-1 rounded-md bg-black/80 px-2 py-0.5 text-[10px] font-bold text-cyan-300 backdrop-blur">
              <Disc3 className="h-3 w-3" />
              Multi-Disc
            </span>
          )}
          {entry.isGuitarHero && (
            <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/90 px-2 py-0.5 text-[10px] font-extrabold text-slate-950">
              <Guitar className="h-3 w-3" />
              5-Fret
            </span>
          )}
          {Boolean(entry.cloudMedia || process.env.NEXT_PUBLIC_R2_PUBLIC_URL) && (
            <span
              title="Pronto para jogar instantaneamente na nuvem sem download manual"
              className="inline-flex items-center gap-1 rounded-md border border-emerald-400/35 bg-emerald-950/85 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-emerald-300 backdrop-blur"
            >
              <Cloud className="h-2.5 w-2.5" />
              Cloud
            </span>
          )}
        </div>

        {/* Favorite Button */}
        <button
          type="button"
          aria-label={isFavorite ? "Remover dos favoritos" : "Adicionar aos favoritos"}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onToggleFavorite(entry.id);
          }}
          className="absolute right-2.5 top-2.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur transition hover:scale-110 hover:bg-black/85"
        >
          <Heart
            className={`h-4 w-4 ${
              isFavorite ? "fill-rose-500 text-rose-500" : "text-slate-200"
            }`}
          />
        </button>

        {/* Instant Play Hover Overlay */}
        {entry.playable ? (
          <Link
            href={`/play/${entry.slug}`}
            className="absolute inset-0 flex items-center justify-center bg-slate-950/60 opacity-0 backdrop-blur-[2px] transition-opacity duration-200 group-hover:opacity-100"
          >
            <span className="inline-flex items-center gap-2 rounded-full bg-cyan-400 px-5 py-2.5 text-xs font-black uppercase tracking-wider text-slate-950 shadow-xl shadow-cyan-400/30 transition-transform group-hover:scale-105">
              <Play className="h-4 w-4 fill-current" />
              Jogar Agora
            </span>
          </Link>
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-rose-950/85 p-3 text-center">
            <ShieldAlert className="mb-1 h-6 w-6 text-rose-400" />
            <p className="text-xs font-bold text-rose-200">Em Quarentena</p>
            <p className="mt-1 line-clamp-3 text-[10px] text-rose-300/90">
              {entry.quarantineReason}
            </p>
          </div>
        )}
      </div>

      {/* Metadata Footer */}
      <div className="flex flex-1 flex-col justify-between gap-2 p-3.5">
        <div>
          <Link
            href={entry.playable ? `/play/${entry.slug}` : "#"}
            className="line-clamp-2 text-sm font-bold leading-snug text-white transition group-hover:text-cyan-300"
          >
            {entry.title}
          </Link>
          <p className="mt-1 text-xs text-slate-400">
            {entry.genre} • {entry.releaseYear} • {entry.region}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1 border-t border-white/5 pt-2 text-[11px] text-slate-400">
          <span className="font-mono">
            {formatHumanBytes(entry.uncompressedBytes || entry.sizeBytes)}
          </span>
          {entry.specialHardware[0] ? (
            <span className="truncate rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-cyan-300">
              {entry.specialHardware[0]}
            </span>
          ) : (
            <span className="font-mono text-[10px] text-slate-500">
              {entry.serialCode ?? profile.primaryCore}
            </span>
          )}
        </div>
      </div>
    </article>
  );
}
