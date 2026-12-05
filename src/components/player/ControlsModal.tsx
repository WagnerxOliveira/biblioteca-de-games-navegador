"use client";

import React, { useEffect, useState } from "react";
import { Gamepad2, Guitar, HardDriveUpload, Keyboard, Vibrate, X } from "lucide-react";
import type { ConsoleId, ControllerBindingProfile } from "@/types/library";
import {
  listConnectedGamepads,
  triggerHapticPulse,
  type ConnectedGamepadInfo,
} from "@/lib/input/gamepad-manager";
import { buildDefaultControllerProfile } from "@/lib/input/keybindings";
import {
  saveControllerProfile,
  storeCustomBiosInVault,
} from "@/lib/saves/indexeddb-store";

interface ControlsModalProps {
  open: boolean;
  consoleId: ConsoleId;
  profile: ControllerBindingProfile;
  onChangeProfile: (next: ControllerBindingProfile) => void;
  onBiosUploaded: () => void;
  onClose: () => void;
}

const BINDABLE_CONTROLS: Array<{ id: string; label: string }> = [
  { id: "up", label: "Direcional Cima / Strum Up" },
  { id: "down", label: "Direcional Baixo / Strum Down" },
  { id: "left", label: "Direcional Esquerda / Whammy" },
  { id: "right", label: "Direcional Direita" },
  { id: "a", label: "Botão A / Círculo (○)" },
  { id: "b", label: "Botão B / Cruz (✕) / Fret Laranja" },
  { id: "x", label: "Botão X / Triângulo (△)" },
  { id: "y", label: "Botão Y / Quadrado (□)" },
  { id: "l", label: "L / L1 / Fret Vermelho" },
  { id: "r", label: "R / R1 / Fret Amarelo" },
  { id: "l2", label: "L2 / Fret Verde" },
  { id: "r2", label: "R2 / Fret Azul" },
  { id: "select", label: "Select / Star Power" },
  { id: "start", label: "Start / Pause" },
];

export function ControlsModal({
  open,
  consoleId,
  profile,
  onChangeProfile,
  onBiosUploaded,
  onClose,
}: ControlsModalProps): React.ReactElement | null {
  const [gamepads, setGamepads] = useState<ConnectedGamepadInfo[]>([]);
  const [listeningKeyFor, setListeningKeyFor] = useState<string | null>(null);
  const [biosStatus, setBiosStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const refresh = () => setGamepads(listConnectedGamepads());
    refresh();
    const interval = window.setInterval(refresh, 1000);
    return () => window.clearInterval(interval);
  }, [open]);

  useEffect(() => {
    if (!listeningKeyFor) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      const updated: ControllerBindingProfile = {
        ...profile,
        presetKind: "custom",
        keyboardMap: {
          ...profile.keyboardMap,
          [listeningKeyFor]: e.code,
        },
        updatedAt: new Date().toISOString(),
      };
      onChangeProfile(updated);
      void saveControllerProfile(updated);
      setListeningKeyFor(null);
    };
    window.addEventListener("keydown", onKeyDown, { once: true });
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [listeningKeyFor, profile, onChangeProfile]);

  if (!open) return null;

  const applyPreset = (guitarHero: boolean) => {
    const next = buildDefaultControllerProfile(consoleId, guitarHero);
    onChangeProfile(next);
    void saveControllerProfile(next);
  };

  const handleBiosFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ab = await file.arrayBuffer();
    await storeCustomBiosInVault(consoleId, file.name, new Uint8Array(ab));
    setBiosStatus(`BIOS "${file.name}" salva com segurança no Cofre IndexedDB!`);
    onBiosUploaded();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/15 bg-slate-900 p-6 text-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 pb-4">
          <div className="flex items-center gap-2.5">
            <Gamepad2 className="h-5 w-5 text-cyan-400" />
            <h2 className="text-lg font-black">
              Engenharia de Controles, Touch & Cofre de BIOS
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-6">
          {/* Presets: Standard vs Guitar Hero 5-Fret */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => applyPreset(false)}
              className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-bold transition ${
                profile.presetKind === "standard"
                  ? "border-cyan-400 bg-cyan-400/20 text-cyan-200"
                  : "border-white/10 bg-slate-950 text-slate-300 hover:border-white/25"
              }`}
            >
              <Keyboard className="h-4 w-4" />
              Preset Padrão {consoleId.toUpperCase()}
            </button>

            <button
              type="button"
              onClick={() => applyPreset(true)}
              className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-bold transition ${
                profile.presetKind === "guitar-hero"
                  ? "border-amber-400 bg-amber-400/20 text-amber-200"
                  : "border-white/10 bg-slate-950 text-slate-300 hover:border-white/25"
              }`}
            >
              <Guitar className="h-4 w-4" />
              Preset Guitar Hero 5-Fret (Teclas 1–5 + Espaço)
            </button>

            <button
              type="button"
              onClick={() => triggerHapticPulse(60, 0.7)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-slate-950 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:border-cyan-400/40"
            >
              <Vibrate className="h-4 w-4 text-cyan-400" />
              Testar Vibração Háptica
            </button>
          </div>

          {/* Connected Physical Gamepads */}
          <div className="rounded-xl border border-white/10 bg-slate-950/80 p-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Joysticks Físicos Conectados (Web Gamepad API)
            </h3>
            {gamepads.length === 0 ? (
              <p className="mt-2 text-xs text-slate-400">
                Pressione qualquer botão no seu DualSense, DualShock 4, Xbox ou 8BitDo para ativação Plug-and-Play instantânea.
              </p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {gamepads.map((gp) => (
                  <li
                    key={gp.index}
                    className="flex items-center justify-between rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
                  >
                    <span className="font-bold">
                      #{gp.index + 1} {gp.brand} — {gp.id}
                    </span>
                    <span>
                      {gp.buttonsCount} btns • {gp.supportsRumble ? "Rumble Ativo" : "Sem Rumble"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Touch Overlay Sliders */}
          <div className="grid grid-cols-1 gap-4 rounded-xl border border-white/10 bg-slate-950/80 p-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-xs">
              <span className="font-bold text-slate-300">
                Tamanho Touch Mobile: {Math.round(profile.touchScale * 100)}%
              </span>
              <input
                type="range"
                min={0.7}
                max={1.35}
                step={0.05}
                value={profile.touchScale}
                onChange={(e) => {
                  const next = {
                    ...profile,
                    touchScale: Number(e.target.value),
                    updatedAt: new Date().toISOString(),
                  };
                  onChangeProfile(next);
                  void saveControllerProfile(next);
                }}
                className="w-full accent-cyan-400"
              />
            </label>

            <label className="space-y-1.5 text-xs">
              <span className="font-bold text-slate-300">
                Opacidade Touch: {Math.round(profile.touchOpacity * 100)}%
              </span>
              <input
                type="range"
                min={0.3}
                max={1}
                step={0.05}
                value={profile.touchOpacity}
                onChange={(e) => {
                  const next = {
                    ...profile,
                    touchOpacity: Number(e.target.value),
                    updatedAt: new Date().toISOString(),
                  };
                  onChangeProfile(next);
                  void saveControllerProfile(next);
                }}
                className="w-full accent-cyan-400"
              />
            </label>
          </div>

          {/* Keyboard Remapping Grid */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Remapeamento de Teclado (Clique para alterar)
            </h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {BINDABLE_CONTROLS.map((ctrl) => {
                const isWaiting = listeningKeyFor === ctrl.id;
                return (
                  <div
                    key={ctrl.id}
                    className="flex items-center justify-between rounded-xl border border-white/10 bg-slate-950/70 px-3 py-2 text-xs"
                  >
                    <span className="text-slate-300">{ctrl.label}</span>
                    <button
                      type="button"
                      onClick={() => setListeningKeyFor(ctrl.id)}
                      className={`rounded-lg px-2.5 py-1 font-mono font-bold ${
                        isWaiting
                          ? "animate-pulse bg-cyan-400 text-slate-950"
                          : "bg-white/10 text-cyan-300 hover:bg-white/20"
                      }`}
                    >
                      {isWaiting
                        ? "Pressione tecla..."
                        : (profile.keyboardMap[ctrl.id] ?? "Não def.")}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Optional Official BIOS Vault */}
          {(consoleId === "ps1" || consoleId === "ps2" || consoleId === "gba") && (
            <div className="rounded-xl border border-indigo-500/30 bg-indigo-950/30 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-indigo-200">
                    Cofre Seguro de BIOS Oficial (Opcional • IndexedDB Local)
                  </h3>
                  <p className="mt-0.5 text-[11px] text-indigo-300/80">
                    O motor já inclui HLE BIOS nativo funcional. Opcionalmente, importe sua BIOS oficial (ex.: scph1001.bin, gba_bios.bin, scph39001.bin).
                  </p>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-indigo-500 px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-400">
                  <HardDriveUpload className="h-4 w-4" />
                  <span>Importar BIOS</span>
                  <input type="file" className="hidden" onChange={handleBiosFile} />
                </label>
              </div>
              {biosStatus && (
                <p className="mt-2 text-xs font-semibold text-emerald-300">
                  {biosStatus}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
