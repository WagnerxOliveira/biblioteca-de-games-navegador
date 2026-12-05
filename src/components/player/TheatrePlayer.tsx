"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Cpu,
  Disc3,
  DownloadCloud,
  FastForward,
  FolderOpen,
  Gamepad2,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  Save,
  Sliders,
  Sparkles,
  Upload,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import type {
  CatalogEntry,
  ControllerBindingProfile,
  HardwareCapabilities,
  SaveSlotRecord,
} from "@/types/library";
import { CONSOLE_REGISTRY } from "@/lib/consoles/registry";
import { formatHumanBytes } from "@/lib/catalog/load-catalog";
import {
  createEmulatorAdapter,
  type EmulatorEngineAdapter,
  type EmulatorTelemetrySnapshot,
  type VideoShaderPreset,
} from "@/lib/emulation/adapter";
import { createEmbeddedTestNesRom } from "@/lib/emulation/libretro-adapter";
import { probeHardwareCapabilities } from "@/lib/emulation/hardware-probe";
import { buildRomStreamUrl } from "@/lib/emulation/stream-url";
import { buildDefaultControllerProfile } from "@/lib/input/keybindings";
import {
  decompressSavePayload,
  getCustomBiosBlobUrl,
  getLatestSramBytesForGame,
  listSaveSlotsForGame,
  loadControllerProfile,
  recordPlaySession,
  saveControllerProfile,
  saveSlotToIndexedDb,
} from "@/lib/saves/indexeddb-store";
import { ControlsModal } from "./ControlsModal";
import { VirtualTouchPad } from "./VirtualTouchPad";

interface TheatrePlayerProps {
  entry: CatalogEntry;
}

function isInteractiveInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "SELECT" ||
    tag === "TEXTAREA" ||
    target.isContentEditable
  );
}

export function TheatrePlayer({ entry }: TheatrePlayerProps): React.ReactElement {
  const profile = CONSOLE_REGISTRY[entry.consoleId];
  const stageRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const adapterRef = useRef<EmulatorEngineAdapter | null>(null);
  const startTimestampRef = useRef<number>(0);
  const biosBlobUrlsRef = useRef<string[]>([]);
  const activeUserBlobUrlRef = useRef<string | null>(null);
  const customFileNameRef = useRef<string | null>(null);

  const [hardware, setHardware] = useState<HardwareCapabilities | null>(null);
  const [shader, setShader] = useState<VideoShaderPreset>("clean");
  const [volume, setVolume] = useState<number>(85);
  const [muted, setMuted] = useState(false);
  const audioPrefsRef = useRef<{ volume: number; muted: boolean }>({
    volume: 85,
    muted: false,
  });
  const [hudCollapsed, setHudCollapsed] = useState(false);
  const [paused, setPaused] = useState(false);
  const [fastForward, setFastForward] = useState(false);
  const [showTouchPad, setShowTouchPad] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [activeSlotIndex, setActiveSlotIndex] = useState<number>(1);
  const [saveSlots, setSaveSlots] = useState<SaveSlotRecord[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [preparingLocalIso, setPreparingLocalIso] = useState(false);
  const [selectedDiscIndex, setSelectedDiscIndex] = useState<number>(0);
  const selectedDiscIndexRef = useRef<number>(0);
  const [activeStreamUrl, setActiveStreamUrl] = useState<string>(() =>
    buildRomStreamUrl(entry)
  );
  const [overrideConsoleForDemo, setOverrideConsoleForDemo] = useState<boolean>(false);

  const [controllerProfile, setControllerProfile] =
    useState<ControllerBindingProfile>(() =>
      buildDefaultControllerProfile(entry.consoleId, entry.isGuitarHero)
    );
  const controllerProfileRef = useRef<ControllerBindingProfile>(controllerProfile);

  const [telemetry, setTelemetry] = useState<EmulatorTelemetrySnapshot>({
    engineKind: profile.engine,
    coreName: profile.primaryCore,
    running: false,
    fps: 0,
    streamingPingMs: 0,
    streamedBytesTotal: 0,
    remoteTotalBytes: entry.sizeBytes,
    cacheHitRatio: 1,
    residentCacheBytes: 0,
    activeDiscIndex: 0,
    statusText: "Preparando sala de jogo...",
  });

  const notify = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  const persistSramBytes = useCallback(
    async (sramBytes: Uint8Array | null) => {
      if (!sramBytes || sramBytes.byteLength === 0) return;
      const kind =
        entry.consoleId === "gba"
          ? "flash128k"
          : entry.consoleId === "ps1" || entry.consoleId === "ps2"
            ? "memcard"
            : "sram";
      await saveSlotToIndexedDb({
        gameId: entry.id,
        consoleId: entry.consoleId,
        slotIndex: 0,
        kind,
        label: "Auto-Save SRAM / Memory Card",
        bytes: sramBytes,
      });
      setSaveSlots(await listSaveSlotsForGame(entry.id));
    },
    [entry.consoleId, entry.id]
  );

  // Load hardware telemetry, touch defaults & saved slots
  useEffect(() => {
    void probeHardwareCapabilities().then((hw) => {
      setHardware(hw);
      if (hw.isMobileOrTablet) {
        setShowTouchPad(true);
      }
    });
    void listSaveSlotsForGame(entry.id).then(setSaveSlots);

    const profKey = entry.isGuitarHero
      ? `${entry.consoleId}:guitar-hero`
      : `${entry.consoleId}:standard`;
    void loadControllerProfile(profKey).then((saved) => {
      if (!saved) return;
      if (
        saved.presetKind === "guitar-hero" &&
        saved.keyboardMap.a === "Digit5" &&
        saved.keyboardMap.b === "KeyZ"
      ) {
        const healed = buildDefaultControllerProfile(entry.consoleId, true);
        setControllerProfile(healed);
        void saveControllerProfile(healed);
        return;
      }
      setControllerProfile(saved);
    });
  }, [entry.id, entry.consoleId, entry.isGuitarHero]);

  // Keep live adapter synchronized when user remaps keys or switches Guitar Hero preset
  useEffect(() => {
    controllerProfileRef.current = controllerProfile;
    adapterRef.current?.setControllerProfile(controllerProfile);
  }, [controllerProfile]);

  useEffect(() => {
    audioPrefsRef.current = { volume, muted };
  }, [volume, muted]);

  // Cleanup any user-selected local/demo blob URL only on final unmount
  useEffect(() => {
    return () => {
      if (activeUserBlobUrlRef.current) {
        URL.revokeObjectURL(activeUserBlobUrlRef.current);
        activeUserBlobUrlRef.current = null;
      }
    };
  }, []);

  // Boot polymorphic EmulatorEngineAdapter (`LibretroWasmAdapter` or `PS2WasmAdapter`)
  const bootAdapter = useCallback(
    async (streamUrl: string, demoNesMode = false) => {
      const container = mountRef.current;
      if (!container) return;

      setStreamError(null);
      setPaused(false);
      setFastForward(false);
      if (adapterRef.current) {
        await adapterRef.current.destroy();
        adapterRef.current = null;
      }

      const targetConsole = demoNesMode ? "nes" : entry.consoleId;
      const adapter = await createEmulatorAdapter(targetConsole);
      if (!demoNesMode && selectedDiscIndexRef.current > 0) {
        void adapter.swapDisc(selectedDiscIndexRef.current);
      }
      adapterRef.current = adapter;

      const [bios, initialSramBytes, hw] = await Promise.all([
        getCustomBiosBlobUrl(targetConsole),
        demoNesMode ? Promise.resolve(null) : getLatestSramBytesForGame(entry.id),
        hardware ? Promise.resolve(hardware) : probeHardwareCapabilities(),
      ]);

      if (bios) {
        biosBlobUrlsRef.current.push(bios.blobUrl);
      }

      await adapter.mount(container, {
        entry,
        romStreamUrl: streamUrl,
        customFileName: customFileNameRef.current,
        shader,
        biosBlobUrl: bios?.blobUrl ?? null,
        initialSramBytes,
        controllerProfile: controllerProfileRef.current,
        hardware: hw,
        onReady: () => {
          const { volume: curVol, muted: curMuted } = audioPrefsRef.current;
          adapter.setVolume(curMuted ? 0 : curVol / 100);
          if (curMuted) adapter.setMuted(true);
          if (!demoNesMode) {
            startTimestampRef.current = Date.now();
            void recordPlaySession(
              {
                gameId: entry.id,
                slug: entry.slug,
                consoleId: entry.consoleId,
                title: entry.title,
                coverUrl: entry.coverUrl,
              },
              1
            );
          }
          notify(
            demoNesMode
              ? `Benchmark 6502 WASM iniciado em 60FPS via ${adapter.coreName}!`
              : `${entry.title} iniciado via ${adapter.coreName}!`
          );
        },
        onError: (errMsg) => {
          setStreamError(errMsg);
        },
        onSramAutosave: (sramBytes) => {
          void persistSramBytes(sramBytes);
        },
      });
    },
    [entry, hardware, notify, persistSramBytes, shader]
  );

  useEffect(() => {
    void bootAdapter(activeStreamUrl, overrideConsoleForDemo);
    const startedAt = Date.now();
    startTimestampRef.current = startedAt;

    const telTimer = window.setInterval(() => {
      if (adapterRef.current) {
        setTelemetry(adapterRef.current.getTelemetry());
      }
    }, 750);

    const flushHistoryAndSram = () => {
      const elapsedSec = Math.max(
        1,
        Math.round((Date.now() - startTimestampRef.current) / 1000)
      );
      startTimestampRef.current = Date.now();
      void recordPlaySession(
        {
          gameId: entry.id,
          slug: entry.slug,
          consoleId: entry.consoleId,
          title: entry.title,
          coverUrl: entry.coverUrl,
        },
        elapsedSec
      );
      if (adapterRef.current && !overrideConsoleForDemo) {
        void adapterRef.current.exportSram().then((bytes) => {
          if (bytes && bytes.byteLength > 0) {
            void persistSramBytes(bytes);
          }
        });
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushHistoryAndSram();
      }
    };
    const onPageHide = () => {
      flushHistoryAndSram();
    };

    const periodicHistoryTimer = window.setInterval(() => {
      if (adapterRef.current && !overrideConsoleForDemo) {
        flushHistoryAndSram();
      }
    }, 20000);

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);

    return () => {
      window.clearInterval(telTimer);
      window.clearInterval(periodicHistoryTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
      flushHistoryAndSram();
      if (adapterRef.current) {
        void adapterRef.current.destroy();
        adapterRef.current = null;
      }
      for (const u of biosBlobUrlsRef.current) {
        URL.revokeObjectURL(u);
      }
      biosBlobUrlsRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStreamUrl, overrideConsoleForDemo]);

  // Parent-window Keyboard & Physical Gamepad Bridge (including Analog Sticks)
  useEffect(() => {
    const codeToControl = new Map<string, string>();
    for (const [ctrl, code] of Object.entries(controllerProfile.keyboardMap)) {
      codeToControl.set(code, ctrl);
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "F9" && !controlsOpen) {
        e.preventDefault();
        setHudCollapsed((prev) => !prev);
        return;
      }
      if (controlsOpen || isInteractiveInputTarget(e.target)) return;
      const ctrl = codeToControl.get(e.code);
      if (!ctrl || !adapterRef.current) return;
      e.preventDefault();
      if (e.repeat) return;
      adapterRef.current.sendVirtualInput(ctrl, true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (controlsOpen || isInteractiveInputTarget(e.target)) return;
      const ctrl = codeToControl.get(e.code);
      if (!ctrl || !adapterRef.current) return;
      e.preventDefault();
      adapterRef.current.sendVirtualInput(ctrl, false);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);

    // Poll physical Web Gamepad API at 60Hz (buttons + DualShock/Xbox analog sticks)
    const prevPressed = new Set<string>();
    const prevAnalog = new Map<string, number>();
    let raf = 0;

    const syncAnalogDir = (dirId: string, magnitude: number) => {
      const active = magnitude > 0.22;
      const prevMag = prevAnalog.get(dirId) ?? 0;
      if (active) {
        if (Math.abs(magnitude - prevMag) > 0.04) {
          prevAnalog.set(dirId, magnitude);
          adapterRef.current?.sendVirtualInput(dirId, true, magnitude);
        }
      } else if (prevMag > 0) {
        prevAnalog.delete(dirId);
        adapterRef.current?.sendVirtualInput(dirId, false, 0);
      }
    };

    const pollPads = () => {
      if (
        !controlsOpen &&
        typeof navigator.getGamepads === "function" &&
        adapterRef.current
      ) {
        const pad = navigator.getGamepads()[0];
        if (pad && pad.connected) {
          for (const [ctrl, btnIdx] of Object.entries(controllerProfile.gamepadMap)) {
            const isDown = Boolean(pad.buttons[btnIdx]?.pressed);
            const wasDown = prevPressed.has(ctrl);
            if (isDown && !wasDown) {
              prevPressed.add(ctrl);
              adapterRef.current.sendVirtualInput(ctrl, true);
            } else if (!isDown && wasDown) {
              prevPressed.delete(ctrl);
              adapterRef.current.sendVirtualInput(ctrl, false);
            }
          }

          const lx = pad.axes[0] ?? 0;
          const ly = pad.axes[1] ?? 0;
          const rx = pad.axes[2] ?? 0;
          const ry = pad.axes[3] ?? 0;
          syncAnalogDir("ls_left", lx < 0 ? Math.abs(lx) : 0);
          syncAnalogDir("ls_right", lx > 0 ? lx : 0);
          syncAnalogDir("ls_up", ly < 0 ? Math.abs(ly) : 0);
          syncAnalogDir("ls_down", ly > 0 ? ly : 0);
          syncAnalogDir("rs_left", rx < 0 ? Math.abs(rx) : 0);
          syncAnalogDir("rs_right", rx > 0 ? rx : 0);
          syncAnalogDir("rs_up", ry < 0 ? Math.abs(ry) : 0);
          syncAnalogDir("rs_down", ry > 0 ? ry : 0);
        }
      }
      raf = window.requestAnimationFrame(pollPads);
    };
    raf = window.requestAnimationFrame(pollPads);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.cancelAnimationFrame(raf);
    };
  }, [controllerProfile, controlsOpen]);

  const replaceActiveUserBlobUrl = (nextBlobUrl: string, fileName: string) => {
    if (activeUserBlobUrlRef.current && activeUserBlobUrlRef.current !== nextBlobUrl) {
      URL.revokeObjectURL(activeUserBlobUrlRef.current);
    }
    activeUserBlobUrlRef.current = nextBlobUrl;
    customFileNameRef.current = fileName;
  };

  const handleSaveState = async () => {
    if (!adapterRef.current) return;
    const exported = await adapterRef.current.exportSaveState();
    if (!exported) {
      notify("Aguarde o jogo iniciar completamente antes de criar um Save State.");
      return;
    }
    await saveSlotToIndexedDb({
      gameId: entry.id,
      consoleId: entry.consoleId,
      slotIndex: activeSlotIndex,
      kind: "state",
      label: `Slot ${activeSlotIndex}`,
      bytes: exported.bytes,
      screenshotDataUrl: exported.screenshotDataUrl,
    });
    setSaveSlots(await listSaveSlotsForGame(entry.id));
    notify(`Save State salvo no Slot ${activeSlotIndex} (IndexedDB comprimido)!`);
  };

  const handleLoadState = async () => {
    if (!adapterRef.current) return;
    const target = saveSlots.find(
      (s) => s.kind === "state" && s.slotIndex === activeSlotIndex
    );
    if (!target) {
      notify(`Nenhum Save State encontrado no Slot ${activeSlotIndex}.`);
      return;
    }
    const rawBytes = await decompressSavePayload(target.payloadBase64);
    await adapterRef.current.importSaveState(rawBytes);
    notify(`Slot ${activeSlotIndex} carregado instantaneamente!`);
  };

  const handleLocalFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const blobUrl = URL.createObjectURL(file);
    replaceActiveUserBlobUrl(blobUrl, file.name);
    setOverrideConsoleForDemo(false);
    setActiveStreamUrl(blobUrl);
    notify(`Carregando "${file.name}" diretamente na memória local (Zero-Upload)!`);
  };

  const handleBootHomebrewDemo = () => {
    const romBytes = createEmbeddedTestNesRom();
    const copy = new Uint8Array(romBytes.byteLength);
    copy.set(romBytes);
    const blob = new Blob([copy], { type: "application/octet-stream" });
    const blobUrl = URL.createObjectURL(blob);
    replaceActiveUserBlobUrl(blobUrl, "ArcadeVault_Benchmark_60FPS.nes");
    setOverrideConsoleForDemo(true);
    setActiveStreamUrl(blobUrl);
  };

  const handlePrepareLocalIso = async () => {
    setPreparingLocalIso(true);
    notify("Extraindo imagem de disco no servidor local para streaming HTTP 206 direto...");
    try {
      const discNum = entry.discs[selectedDiscIndexRef.current]?.discNumber ?? 1;
      const discQuery = discNum > 1 ? `?disc=${discNum}` : "";
      const res = await fetch(
        `/api/rom/${encodeURIComponent(entry.id)}/prepare${discQuery}`,
        {
          method: "POST",
        }
      );
      const data = (await res.json()) as { ok?: boolean; streamUrl?: string; error?: string };
      if (res.ok && data.streamUrl) {
        const sep = data.streamUrl.includes("?") ? "&" : "?";
        setActiveStreamUrl(`${data.streamUrl}${sep}t=${Date.now()}`);
        notify("Imagem ISO/BIN normalizada! Streaming HTTP 206 por blocos ativo.");
      } else {
        notify(data.error ?? "Não foi possível extrair no ambiente atual.");
      }
    } catch {
      notify("Falha ao comunicar com o normalizador local.");
    } finally {
      setPreparingLocalIso(false);
    }
  };

  const toggleFullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      void el.requestFullscreen().catch(() => {});
    } else {
      void document.exitFullscreen().catch(() => {});
    }
  };

  return (
    <div
      ref={stageRef}
      className="relative flex min-h-[calc(100vh-65px)] flex-col bg-[#03050a] text-white"
    >
      {/* Top Retractable Theatre HUD */}
      {!hudCollapsed && (
        <div className="z-20 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-slate-950/90 px-4 py-2.5 backdrop-blur-xl transition-all duration-200">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-bold text-slate-200 transition hover:bg-white/15"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Biblioteca</span>
            </Link>

            <div>
              <div className="flex items-center gap-2">
                <span
                  style={{ backgroundColor: profile.theme.accentHex }}
                  className="rounded px-1.5 py-0.5 text-[10px] font-black uppercase text-slate-950"
                >
                  {profile.shortName}
                </span>
                <h1 className="line-clamp-1 text-sm font-extrabold text-white sm:text-base">
                  {entry.title}
                </h1>
              </div>
              <p className="hidden text-[11px] text-slate-400 sm:block">
                Core <code className="text-cyan-300">{telemetry.coreName}</code> •{" "}
                {formatHumanBytes(entry.uncompressedBytes || entry.sizeBytes)} •{" "}
                {telemetry.statusText}
              </p>
            </div>
          </div>

          {/* Theatre Controls Toolbar */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {/* Live Telemetry Pill (FPS + Streaming Ping) */}
            <div className="hidden items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] text-emerald-300 sm:flex">
              <Cpu className="h-3.5 w-3.5" />
              <span>{telemetry.fps} FPS</span>
              <span>•</span>
              <span>{telemetry.streamingPingMs}ms</span>
            </div>

            {/* Shader Selector */}
            <select
              aria-label="Filtro visual de vídeo"
              value={shader}
              onChange={(e) => {
                const next = e.target.value as VideoShaderPreset;
                setShader(next);
                adapterRef.current?.setShader(next);
              }}
              className="rounded-xl border border-white/10 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-200 outline-none"
            >
              <option value="clean">Vídeo Limpo HD</option>
              <option value="crt-scanlines">CRT Scanlines</option>
              <option value="pixel-integer">Pixel-Perfect</option>
              <option value="smooth-bilinear">Bilinear Suave</option>
            </select>

            {/* Save / Load State Quick Slots */}
            <div className="flex items-center rounded-xl border border-white/10 bg-slate-900 p-0.5">
              <select
                aria-label="Selecionar Slot de Save State"
                value={activeSlotIndex}
                onChange={(e) => setActiveSlotIndex(Number(e.target.value))}
                className="bg-transparent px-2 py-1 text-xs font-bold text-cyan-300 outline-none"
              >
                {[1, 2, 3, 4].map((slot) => (
                  <option key={slot} value={slot} className="bg-slate-900">
                    Slot {slot}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleSaveState}
                title="Salvar Estado (1 Clique)"
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold text-white hover:bg-white/10"
              >
                <Save className="h-3.5 w-3.5 text-emerald-400" />
                <span className="hidden md:inline">Salvar</span>
              </button>
              <button
                type="button"
                onClick={handleLoadState}
                title="Carregar Estado (1 Clique)"
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold text-white hover:bg-white/10"
              >
                <Upload className="h-3.5 w-3.5 text-cyan-400" />
                <span className="hidden md:inline">Carregar</span>
              </button>
            </div>

            {/* Multi-Disc Selector (PS1 / PS2) */}
            {entry.isMultiDisc && entry.discs.length > 1 && (
              <select
                aria-label="Trocar disco"
                value={selectedDiscIndex}
                onChange={(e) => {
                  const idx = Number(e.target.value);
                  const selectedDisc = entry.discs[idx];
                  selectedDiscIndexRef.current = idx;
                  setSelectedDiscIndex(idx);
                  void adapterRef.current?.swapDisc(idx);
                  if (selectedDisc && !activeStreamUrl.includes(".m3u")) {
                    const currentAdapter = adapterRef.current;
                    void (async () => {
                      const bytes = currentAdapter
                        ? await currentAdapter.exportSram()
                        : null;
                      if (bytes) {
                        await persistSramBytes(bytes);
                      }
                      setActiveStreamUrl(
                        buildRomStreamUrl(entry, { discNumber: selectedDisc.discNumber })
                      );
                    })();
                  }
                  notify(`Disco ${selectedDisc?.discNumber ?? idx + 1} inserido!`);
                }}
                className="rounded-xl border border-cyan-400/30 bg-cyan-950/40 px-2.5 py-1.5 text-xs font-bold text-cyan-200"
              >
                {entry.discs.map((d, i) => (
                  <option key={d.discNumber} value={i} className="bg-slate-900">
                    {d.label}
                  </option>
                ))}
              </select>
            )}

            {/* Fast-Forward */}
            <button
              type="button"
              onClick={() => {
                const next = !fastForward;
                setFastForward(next);
                adapterRef.current?.setFastForward(next);
              }}
              title="Modo Turbo (Fast-Forward)"
              className={`rounded-xl border p-2 transition ${
                fastForward
                  ? "border-amber-400 bg-amber-400/20 text-amber-300"
                  : "border-white/10 bg-slate-900 text-slate-300 hover:bg-white/10"
              }`}
            >
              <FastForward className="h-4 w-4" />
            </button>

            {/* Pause / Resume */}
            <button
              type="button"
              onClick={() => {
                const next = !paused;
                setPaused(next);
                if (next) adapterRef.current?.pause();
                else adapterRef.current?.resume();
              }}
              title={paused ? "Retomar" : "Pausar"}
              className="rounded-xl border border-white/10 bg-slate-900 p-2 text-slate-300 hover:bg-white/10"
            >
              {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            </button>

            {/* Mute + Volume Slider */}
            <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-slate-900 px-2 py-1">
              <button
                type="button"
                onClick={() => {
                  const nextMuted = !muted;
                  setMuted(nextMuted);
                  if (nextMuted) {
                    adapterRef.current?.setMuted(true);
                  } else {
                    const restored = volume === 0 ? 85 : volume;
                    if (volume === 0) setVolume(85);
                    adapterRef.current?.setMuted(false);
                    adapterRef.current?.setVolume(restored / 100);
                  }
                }}
                title={muted ? "Ativar Som" : "Silenciar"}
                className="rounded-lg p-1 text-slate-300 hover:bg-white/10"
              >
                {muted || volume === 0 ? (
                  <VolumeX className="h-4 w-4 text-rose-400" />
                ) : volume < 50 ? (
                  <Volume1 className="h-4 w-4 text-cyan-300" />
                ) : (
                  <Volume2 className="h-4 w-4 text-cyan-300" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                aria-label="Volume do áudio"
                value={muted ? 0 : volume}
                onChange={(e) => {
                  const nextVol = Number(e.target.value);
                  setVolume(nextVol);
                  const nextMuted = nextVol === 0;
                  setMuted(nextMuted);
                  adapterRef.current?.setMuted(nextMuted);
                  adapterRef.current?.setVolume(nextVol / 100);
                }}
                className="h-1.5 w-16 cursor-pointer accent-cyan-400 sm:w-20"
              />
              <span className="hidden w-8 text-right font-mono text-[10px] text-slate-300 lg:inline">
                {muted ? "0%" : `${volume}%`}
              </span>
            </div>

            {/* Toggle Virtual Touch Controller */}
            <button
              type="button"
              onClick={() => setShowTouchPad((v) => !v)}
              title="Exibir/Ocultar Controle Virtual Touch"
              className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-bold transition ${
                showTouchPad
                  ? "border-cyan-400 bg-cyan-400/20 text-cyan-200"
                  : "border-white/10 bg-slate-900 text-slate-300 hover:bg-white/10"
              }`}
            >
              <Gamepad2 className="h-4 w-4" />
              <span className="hidden sm:inline">Touch</span>
            </button>

            {/* Remap Controls & Guitar Hero Preset Modal */}
            <button
              type="button"
              onClick={() => setControlsOpen(true)}
              className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-slate-200 hover:border-cyan-400/40"
            >
              <Sliders className="h-4 w-4 text-cyan-400" />
              <span className="hidden md:inline">Controles</span>
            </button>

            {/* Fullscreen */}
            <button
              type="button"
              onClick={toggleFullscreen}
              title="Tela Cheia Nativa"
              className="rounded-xl border border-white/10 bg-slate-900 p-2 text-slate-200 hover:bg-white/10"
            >
              <Maximize2 className="h-4 w-4" />
            </button>

            {/* Retract / Collapse HUD */}
            <button
              type="button"
              onClick={() => setHudCollapsed(true)}
              title="Recolher HUD (Atalho: F9)"
              aria-label="Recolher HUD"
              className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-slate-300 transition hover:border-cyan-400/40 hover:bg-white/10 hover:text-white"
            >
              <ChevronUp className="h-4 w-4" />
              <span className="hidden 2xl:inline">Ocultar HUD</span>
            </button>
          </div>
        </div>
      )}

      {/* Floating Expand HUD Tab when Retracted */}
      {hudCollapsed && (
        <div className="pointer-events-none absolute left-4 top-3 z-30 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setHudCollapsed(false)}
            title="Expandir HUD de Controles (Atalho: F9)"
            aria-label="Expandir HUD"
            className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-cyan-400/35 bg-slate-950/85 px-3.5 py-1.5 text-xs font-bold text-cyan-200 shadow-xl backdrop-blur-md transition hover:border-cyan-400 hover:bg-slate-900"
          >
            <ChevronDown className="h-3.5 w-3.5 text-cyan-400" />
            <span>Mostrar HUD</span>
            <span className="font-mono text-[10px] text-emerald-300">
              {telemetry.fps} FPS • {telemetry.streamingPingMs}ms
            </span>
          </button>
        </div>
      )}

      {/* PS2 Local ZIP64 -> Direct ISO HTTP 206 Extraction Banner */}
      {entry.consoleId === "ps2" && telemetry.archiveNeedsExtraction && !streamError && (
        <div className="z-20 flex flex-wrap items-center justify-between gap-3 border-b border-amber-400/25 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <Disc3 className="h-4 w-4 shrink-0 text-amber-300" />
            <span>
              <strong>Modo Híbrido Local:</strong> este título PS2 está compactado em{" "}
              <code>{entry.rawFileName}</code>. Descompacte uma única vez para ativar leitura direta de setores ISO9660 via <code>HTTP 206 Range</code> sem uso de RAM!
            </span>
          </div>
          <button
            type="button"
            disabled={preparingLocalIso}
            onClick={handlePrepareLocalIso}
            className="rounded-lg bg-amber-400 px-3 py-1 font-extrabold text-slate-950 transition hover:bg-amber-300 disabled:opacity-50"
          >
            {preparingLocalIso ? "Extraindo ISO..." : "Extrair ISO p/ Streaming 206"}
          </button>
        </div>
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div className="pointer-events-none fixed left-1/2 top-20 z-50 -translate-x-1/2 rounded-full border border-cyan-400/40 bg-slate-950/95 px-5 py-2 text-xs font-bold text-cyan-200 shadow-2xl">
          {toastMessage}
        </div>
      )}

      {/* Main Emulator Viewport */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-black">
        <div
          ref={mountRef}
          className={
            hudCollapsed
              ? "h-[calc(100vh-65px)] w-full"
              : "h-[calc(100vh-125px)] w-full"
          }
        />

        {/* Graceful Cloud/Local Fallback Panel when R2 bucket is not yet connected on Vercel */}
        {streamError && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/95 p-6">
            <div className="max-w-lg space-y-5 rounded-3xl border border-white/15 bg-slate-900 p-6 text-center shadow-2xl">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-400">
                <DownloadCloud className="h-7 w-7" />
              </div>
              <div className="space-y-2">
                <h2 className="text-xl font-black text-white">
                  Pronto para Jogar — Conecte a Mídia ou Carregue Localmente
                </h2>
                <p className="text-xs leading-relaxed text-slate-300">
                  {streamError}
                </p>
                <p className="font-mono text-[11px] text-slate-400">
                  Chave R2 esperada: <code>{entry.r2Key}</code>
                </p>
              </div>

              <div className="flex flex-col gap-2.5 sm:flex-row sm:justify-center">
                <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-cyan-400 px-4 py-2.5 text-xs font-black uppercase tracking-wider text-slate-950 transition hover:bg-cyan-300">
                  <FolderOpen className="h-4 w-4" />
                  <span>Abrir ROM Local (Zero-Upload)</span>
                  <input
                    type="file"
                    className="hidden"
                    onChange={handleLocalFilePick}
                  />
                </label>

                <button
                  type="button"
                  onClick={handleBootHomebrewDemo}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-indigo-400/40 bg-indigo-500/20 px-4 py-2.5 text-xs font-bold text-indigo-200 transition hover:bg-indigo-500/30"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>Testar Motor WASM 60FPS Agora</span>
                </button>

                <button
                  type="button"
                  onClick={() => void bootAdapter(activeStreamUrl, overrideConsoleForDemo)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2.5 text-xs font-semibold text-slate-200 hover:bg-white/10"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Tentar Novamente</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Multi-Touch Console-Anatomy Virtual Overlay */}
      {showTouchPad && (
        <VirtualTouchPad
          layout={profile.touchLayout}
          isGuitarHero={
            entry.isGuitarHero || controllerProfile.presetKind === "guitar-hero"
          }
          scale={controllerProfile.touchScale}
          opacity={controllerProfile.touchOpacity}
          hapticsEnabled={controllerProfile.hapticsEnabled}
          onInput={(ctrl, pressed, analog) =>
            adapterRef.current?.sendVirtualInput(ctrl, pressed, analog)
          }
        />
      )}

      <ControlsModal
        open={controlsOpen}
        consoleId={entry.consoleId}
        profile={controllerProfile}
        onChangeProfile={setControllerProfile}
        onBiosUploaded={() =>
          void bootAdapter(activeStreamUrl, overrideConsoleForDemo)
        }
        onClose={() => setControlsOpen(false)}
      />
    </div>
  );
}
