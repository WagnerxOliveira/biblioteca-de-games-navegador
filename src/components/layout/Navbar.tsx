"use client";

import React, { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Cpu, Cloud, HardDrive, ShieldCheck, Download, Gamepad2 } from "lucide-react";
import { fetchCloudSyncStatus, type CloudSyncStatus } from "@/lib/saves/cloud-sync";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

const subscribeNoop = () => () => {};

export function Navbar(): React.ReactElement {
  const isolated = useSyncExternalStore(
    subscribeNoop,
    () => Boolean(window.crossOriginIsolated),
    () => false
  );
  const sabActive = useSyncExternalStore(
    subscribeNoop,
    () => typeof SharedArrayBuffer !== "undefined" && Boolean(window.crossOriginIsolated),
    () => false
  );
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    void fetchCloudSyncStatus().then(setCloudStatus);

    const onInstallPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onInstallPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onInstallPrompt);
  }, []);

  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-[#05070e]/85 backdrop-blur-xl">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <Link href="/" className="group flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 via-indigo-500 to-cyan-400 shadow-lg shadow-blue-500/25 transition-transform group-hover:scale-105">
            <Gamepad2 className="h-5 w-5 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-base font-extrabold tracking-tight text-white sm:text-lg">
                ARCADE<span className="text-cyan-400">VAULT</span>
              </span>
              <span className="hidden rounded-full border border-cyan-400/30 bg-cyan-400/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-cyan-300 sm:inline-block">
                Zero-Download WASM
              </span>
            </div>
            <p className="hidden text-xs text-slate-400 md:block">
              Streaming Instantâneo HTTP 206 • NES • SNES • GBA • PS1 • PS2
            </p>
          </div>
        </Link>

        <div className="flex items-center gap-2 sm:gap-3">
          {/* COOP/COEP + SharedArrayBuffer Hardware Isolation Telemetry Pill */}
          <div
            title={
              sabActive
                ? "Cross-Origin Isolation (COOP/COEP) e SharedArrayBuffer ativos"
                : "Verificando isolamento COOP/COEP"
            }
            className={`hidden items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium lg:flex ${
              isolated
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-amber-500/30 bg-amber-500/10 text-amber-300"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>{sabActive ? "COOP/COEP • SAB Ativo" : "WASM Ready"}</span>
          </div>

          {/* Offline-First IndexedDB / Cloud RLS Save Status */}
          <div
            title={
              cloudStatus?.configured
                ? "Sincronização na nuvem Supabase PostgreSQL + RLS ativa"
                : "Saves automáticos 100% operacionais no IndexedDB local (Cloud Sync opcional)"
            }
            className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-medium text-slate-300"
          >
            {cloudStatus?.configured ? (
              <>
                <Cloud className="h-3.5 w-3.5 text-cyan-400" />
                <span className="hidden sm:inline">Cloud Sync RLS</span>
              </>
            ) : (
              <>
                <HardDrive className="h-3.5 w-3.5 text-indigo-400" />
                <span className="hidden sm:inline">IndexedDB Save</span>
              </>
            )}
          </div>

          <Link
            href="/api/health"
            target="_blank"
            className="hidden items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-400/40 hover:bg-white/10 sm:flex"
          >
            <Cpu className="h-3.5 w-3.5 text-cyan-400" />
            <span>Telemetria</span>
          </Link>

          {installPrompt && (
            <button
              type="button"
              onClick={() => void installPrompt.prompt()}
              className="flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-cyan-400"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Instalar App</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
