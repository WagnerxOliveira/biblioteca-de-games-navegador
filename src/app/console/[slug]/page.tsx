import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Cpu, Disc3, Layers } from "lucide-react";
import { ALL_CONSOLE_PROFILES } from "@/lib/consoles/registry";
import { formatHumanBytes, getLibraryCatalog } from "@/lib/catalog/load-catalog";
import { ConsoleHardwareArt } from "@/components/hardware/ConsoleHardwareArt";
import { LibraryExplorer } from "@/components/catalog/LibraryExplorer";

export function generateStaticParams(): Array<{ slug: string }> {
  return ALL_CONSOLE_PROFILES.map((p) => ({ slug: p.slug }));
}

export default async function ConsolePage(props: {
  params: Promise<{ slug: string }>;
}): Promise<React.ReactElement> {
  const { slug } = await props.params;
  const profile = ALL_CONSOLE_PROFILES.find((p) => p.slug === slug.toLowerCase());
  if (!profile) {
    notFound();
  }

  const catalog = getLibraryCatalog();
  const counts = catalog.consoleCounts[profile.id] ?? {
    games: 0,
    rawFiles: 0,
    totalBytes: 0,
  };

  return (
    <main className="mx-auto max-w-7xl space-y-10 px-4 py-8 sm:px-6">
      <Link
        href="/"
        className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-4 py-1.5 text-xs font-bold text-slate-200 transition hover:bg-white/10"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        <span>Voltar ao Hub de Consoles</span>
      </Link>

      <section
        style={{
          boxShadow: `0 0 60px ${profile.theme.glowHex}`,
        }}
        className="relative overflow-hidden rounded-3xl border border-white/15 bg-slate-900/80 p-6 sm:p-10"
      >
        <div
          aria-hidden="true"
          style={{
            background: `radial-gradient(circle at 80% 40%, ${profile.theme.glowHex}, transparent 65%)`,
          }}
          className="pointer-events-none absolute inset-0"
        />

        <div className="relative z-10 grid grid-cols-1 items-center gap-8 md:grid-cols-12">
          <div className="space-y-4 md:col-span-7">
            <span
              style={{ color: profile.theme.accentHex }}
              className="inline-block rounded-md border border-white/15 bg-black/50 px-3 py-1 text-xs font-black uppercase tracking-widest"
            >
              {profile.theme.badgeText}
            </span>
            <h1 className="text-3xl font-black text-white sm:text-5xl">
              {profile.name}
            </h1>
            <p className="text-sm text-slate-300">
              Fabricante: <strong>{profile.manufacturer}</strong> ({profile.releaseYear}) • Arquitetura{" "}
              <strong>{profile.bits}</strong> • {profile.cpuSpec}
            </p>
            <div className="flex flex-wrap gap-3 pt-2 text-xs text-slate-200">
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-black/40 px-3 py-2">
                <Cpu className="h-4 w-4 text-cyan-400" />
                Core WASM: <code className="font-bold text-cyan-300">{profile.primaryCore}</code>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-black/40 px-3 py-2">
                <Layers className="h-4 w-4 text-emerald-400" />
                <strong>{counts.games}</strong> jogos disponíveis
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-black/40 px-3 py-2">
                <Disc3 className="h-4 w-4 text-indigo-400" />
                Volume: <strong>{formatHumanBytes(counts.totalBytes)}</strong>
              </span>
            </div>
          </div>

          <div className="md:col-span-5">
            <ConsoleHardwareArt consoleId={profile.id} className="h-48 w-full" />
          </div>
        </div>
      </section>

      <LibraryExplorer catalog={catalog} initialConsole={profile.id} />
    </main>
  );
}
