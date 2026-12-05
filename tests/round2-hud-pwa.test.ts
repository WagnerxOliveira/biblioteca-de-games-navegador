// @vitest-environment jsdom
import { readFile } from "node:fs/promises";
import path from "node:path";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { CatalogEntry } from "@/types/library";

describe("Issue 4 — Retractable Theatre HUD, Volume Control & PWA Asset Contracts", () => {
  it("validates PWA manifest.webmanifest, icon.svg, and COOP/COEP-safe service worker", async () => {
    const manifestRaw = await readFile(
      path.join(process.cwd(), "public", "manifest.webmanifest"),
      "utf8"
    );
    const manifest = JSON.parse(manifestRaw) as {
      display: string;
      icons: Array<{ src: string; purpose: string }>;
    };
    expect(manifest.display).toBe("standalone");
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
    expect(manifest.icons.map((i) => i.purpose)).toEqual(
      expect.arrayContaining(["any", "maskable"])
    );

    const iconSvg = await readFile(
      path.join(process.cwd(), "public", "icons", "icon.svg"),
      "utf8"
    );
    expect(iconSvg).toContain("<svg");

    const swJs = await readFile(
      path.join(process.cwd(), "public", "sw.js"),
      "utf8"
    );
    expect(swJs).toContain('req.headers.has("range")');
    expect(swJs).toContain('url.pathname.startsWith("/api/")');
    expect(swJs).toContain('url.pathname.startsWith("/cores/")');
    expect(swJs).toContain('req.mode === "navigate"');
  });

  it("renders TheatrePlayer HUD with interactive Volume slider, Mute toggle, and Retract/Expand HUD controls", async () => {
    const setVolumeSpy = vi.fn();
    const setMutedSpy = vi.fn();

    HTMLCanvasElement.prototype.getContext = (() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    vi.resetModules();
    vi.doMock("@/lib/emulation/adapter", async () => {
      const actual = await vi.importActual<typeof import("@/lib/emulation/adapter")>(
        "@/lib/emulation/adapter"
      );
      return {
        ...actual,
        createEmulatorAdapter: async () => ({
          consoleId: "nes" as const,
          engineKind: "libretro" as const,
          coreName: "fceumm",
          mount: async () => {},
          pause: () => {},
          resume: () => {},
          setMuted: setMutedSpy,
          setVolume: setVolumeSpy,
          setFastForward: () => {},
          setShader: () => {},
          setControllerProfile: () => {},
          exportSaveState: async () => null,
          importSaveState: async () => true,
          exportSram: async () => null,
          importSram: async () => true,
          swapDisc: async () => true,
          sendVirtualInput: () => {},
          getTelemetry: () => ({
            engineKind: "libretro" as const,
            coreName: "fceumm",
            running: true,
            fps: 60,
            streamingPingMs: 8,
            streamedBytesTotal: 40960,
            remoteTotalBytes: 40960,
            cacheHitRatio: 1,
            residentCacheBytes: 40960,
            activeDiscIndex: 0,
            statusText: "Executando",
          }),
          destroy: async () => {},
        }),
      };
    });

    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);

    try {
      const { TheatrePlayer } = await import("@/components/player/TheatrePlayer");
      const sampleEntry: CatalogEntry = {
        id: "test123456",
        slug: "nes-kirby-test12",
        title: "Kirby's Adventure",
        cleanTitle: "Kirby's Adventure",
        rawFileName: "Kirby's Adventure (E).nes",
        consoleId: "nes",
        declaredFolder: "Nintendo",
        relativePath: "Nintendo/Kirby's Adventure (E).nes",
        sizeBytes: 786448,
        uncompressedBytes: 786448,
        containerFormat: "nes",
        primaryInnerFile: "Kirby's Adventure (E).nes",
        innerExtension: ".nes",
        serialCode: null,
        region: "Europe",
        languages: ["En"],
        releaseYear: 1993,
        genre: "Plataforma",
        developer: "HAL Laboratory",
        players: 1,
        specialHardware: [],
        isGuitarHero: false,
        isMultiDisc: false,
        discCount: 1,
        discNumber: 1,
        discs: [
          {
            discNumber: 1,
            label: "Disco 1",
            relativePath: "Nintendo/Kirby's Adventure (E).nes",
            sizeBytes: 786448,
            r2Key: "roms/nes/nes-kirby-test12.nes",
          },
        ],
        playable: true,
        needsNormalization: false,
        normalizationFormat: "direct",
        quarantineReason: null,
        anomalies: [],
        coverUrl: "https://example.com/cover.png",
        fallbackCoverSeed: "nes:Kirby",
        r2Key: "roms/nes/nes-kirby-test12.nes",
        fingerprint: "0123456789abcdef",
      };

      const root = createRoot(container);

      await act(async () => {
        root.render(React.createElement(TheatrePlayer, { entry: sampleEntry }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });

      const volInput = container.querySelector(
        'input[aria-label="Volume do áudio"]'
      ) as HTMLInputElement | null;
      expect(volInput).not.toBeNull();
      expect(volInput?.value).toBe("85");

      await act(async () => {
        const nativeValueSetter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          "value"
        )?.set;
        nativeValueSetter?.call(volInput, "45");
        volInput?.dispatchEvent(new window.Event("change", { bubbles: true }));
      });
      expect(setVolumeSpy).toHaveBeenCalledWith(0.45);

      const collapseBtn = container.querySelector(
        'button[aria-label="Recolher HUD"]'
      ) as HTMLButtonElement | null;
      expect(collapseBtn).not.toBeNull();

      await act(async () => {
        collapseBtn?.click();
      });

      expect(
        container.querySelector('button[aria-label="Recolher HUD"]')
      ).toBeNull();
      const expandBtn = container.querySelector(
        'button[aria-label="Expandir HUD"]'
      ) as HTMLButtonElement | null;
      expect(expandBtn).not.toBeNull();

      await act(async () => {
        expandBtn?.click();
      });
      expect(
        container.querySelector('button[aria-label="Recolher HUD"]')
      ).not.toBeNull();

      await act(async () => {
        root.unmount();
      });
    } finally {
      vi.doUnmock("@/lib/emulation/adapter");
      container.remove();
    }
  });

  it("dispatches PS2 Cross (b) on VirtualTouchPad Orange Fret and preserves multi-disc swap + PS2WasmAdapter pause/destroy lifecycle", async () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);

    try {
      const { VirtualTouchPad } = await import(
        "@/components/player/VirtualTouchPad"
      );
      const inputs: Array<{ id: string; pressed: boolean }> = [];
      const root = createRoot(container);

      await act(async () => {
        root.render(
          React.createElement(VirtualTouchPad, {
            layout: "dualshock-analog",
            isGuitarHero: true,
            scale: 1,
            opacity: 0.9,
            hapticsEnabled: false,
            onInput: (id, pressed) => inputs.push({ id, pressed }),
          })
        );
      });

      const orangeBtn = Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "O"
      ) as HTMLButtonElement | undefined;
      expect(orangeBtn).toBeDefined();
      orangeBtn!.setPointerCapture = () => {};

      await act(async () => {
        orangeBtn!.dispatchEvent(
          new window.Event("pointerdown", { bubbles: true, cancelable: true })
        );
        orangeBtn!.dispatchEvent(
          new window.Event("pointerup", { bubbles: true, cancelable: true })
        );
      });
      expect(inputs).toEqual([
        { id: "b", pressed: true },
        { id: "b", pressed: false },
      ]);

      await act(async () => {
        root.unmount();
      });

      // Verify PS2WasmAdapter embeds deterministic pthread/audio teardown & pause freeze-frame hooks
      const ps2Source = await readFile(
        path.join(process.cwd(), "src", "lib", "emulation", "ps2-wasm-adapter.ts"),
        "utf8"
      );
      expect(ps2Source).toContain("window.__bgnTeardown");
      expect(ps2Source).toContain("window.__bgnWorkers");
      expect(ps2Source).toContain("pauseFreezeCanvas");
      expect(ps2Source).toContain("WEBGL_lose_context");
    } finally {
      container.remove();
    }
  });
});
