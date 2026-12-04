"use client";

import React from "react";
import Link from "next/link";
import { Clock, Play } from "lucide-react";
import type { PlayHistoryItem } from "@/types/library";
import { CONSOLE_REGISTRY } from "@/lib/consoles/registry";

interface ContinuePlayingRowProps {
  items: readonly PlayHistoryItem[];
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s jogados`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins} min jogados`;
  const hrs = (mins / 60).toFixed(1);
  return `${hrs}h jogadas`;
}

export function ContinuePlayingRow({
  items,
}: ContinuePlayingRowProps): React.ReactElement | null {
  if (items.length === 0) return null;

  return (
    <section aria-labelledby="continue-playing-heading" className="space-y-3">
      <div className="flex items-center gap-2">
        <Clock className="h-4 w-4 text-cyan-400" />
        <h2
          id="continue-playing-heading"
          className="text-lg font-extrabold tracking-tight text-white"
        >
          Continuar Jogando
        </h2>
      </div>

      <div className="flex gap-3 overflow-x-auto pb-2">
        {items.map((item) => {
          const profile = CONSOLE_REGISTRY[item.consoleId];
          return (
            <Link
              key={item.gameId}
              href={`/play/${item.slug ?? item.gameId}`}
              className="group flex min-w-[260px] max-w-[300px] items-center gap-3 rounded-xl border border-white/10 bg-slate-900/80 p-3 transition hover:border-cyan-400/40 hover:bg-slate-900"
            >
              <div
                style={{ backgroundColor: profile.theme.accentHex }}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-xs font-black text-slate-950"
              >
                {profile.shortName}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-white group-hover:text-cyan-300">
                  {item.title}
                </p>
                <p className="text-xs text-slate-400">
                  {formatDuration(item.totalSecondsPlayed)}
                </p>
              </div>
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-cyan-400/15 text-cyan-300 transition group-hover:bg-cyan-400 group-hover:text-slate-950">
                <Play className="h-3.5 w-3.5 fill-current" />
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
