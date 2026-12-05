"use client";

import React, { useRef, useState } from "react";
import type { TouchLayoutKind } from "@/types/library";
import { triggerHapticPulse } from "@/lib/input/gamepad-manager";

interface VirtualTouchPadProps {
  layout: TouchLayoutKind;
  isGuitarHero: boolean;
  scale: number;
  opacity: number;
  hapticsEnabled: boolean;
  onInput: (controlId: string, pressed: boolean, analogValue?: number) => void;
}

interface TouchButtonProps {
  id: string;
  label: string;
  className?: string;
  accentColor?: string;
  hapticsEnabled: boolean;
  onInput: (controlId: string, pressed: boolean) => void;
}

function TouchBtn({
  id,
  label,
  className = "",
  accentColor,
  hapticsEnabled,
  onInput,
}: TouchButtonProps): React.ReactElement {
  const [active, setActive] = useState(false);
  const activeRef = useRef(false);

  const press = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic or non-capturable pointer event
    }
    if (!activeRef.current) {
      activeRef.current = true;
      setActive(true);
      if (hapticsEnabled) triggerHapticPulse(14, 0.3);
      onInput(id, true);
    }
  };

  const release = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (activeRef.current) {
      activeRef.current = false;
      setActive(false);
      onInput(id, false);
    }
  };

  return (
    <button
      type="button"
      onPointerDown={press}
      onPointerUp={release}
      onPointerCancel={release}
      style={{
        touchAction: "none",
        borderColor: active && accentColor ? accentColor : undefined,
        backgroundColor: active
          ? accentColor ?? "rgba(56, 189, 248, 0.45)"
          : undefined,
      }}
      className={`select-none rounded-2xl border border-white/25 bg-slate-900/75 font-extrabold text-white shadow-lg backdrop-blur-md transition-transform active:scale-95 ${className}`}
    >
      {label}
    </button>
  );
}

interface VirtualAnalogStickProps {
  label: string;
  axisDirections: { up: string; down: string; left: string; right: string };
  onInput: (controlId: string, pressed: boolean, analogValue?: number) => void;
}

function VirtualAnalogStick({
  label,
  axisDirections,
  onInput,
}: VirtualAnalogStickProps): React.ReactElement {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const activeDirsRef = useRef<Set<string>>(new Set());

  const MAX_RADIUS = 30;

  const updateVector = (clientX: number, clientY: number) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > MAX_RADIUS) {
      dx = (dx / dist) * MAX_RADIUS;
      dy = (dy / dist) * MAX_RADIUS;
    }
    setKnob({ x: dx, y: dy });

    const normX = dx / MAX_RADIUS;
    const normY = dy / MAX_RADIUS;
    const DEADZONE = 0.28;

    const nextDirs = new Map<string, number>();
    if (normY < -DEADZONE) nextDirs.set(axisDirections.up, Math.abs(normY));
    if (normY > DEADZONE) nextDirs.set(axisDirections.down, Math.abs(normY));
    if (normX < -DEADZONE) nextDirs.set(axisDirections.left, Math.abs(normX));
    if (normX > DEADZONE) nextDirs.set(axisDirections.right, Math.abs(normX));

    for (const prev of Array.from(activeDirsRef.current)) {
      if (!nextDirs.has(prev)) {
        activeDirsRef.current.delete(prev);
        onInput(prev, false, 0);
      }
    }
    for (const [dir, mag] of nextDirs.entries()) {
      activeDirsRef.current.add(dir);
      onInput(dir, true, mag);
    }
  };

  const resetStick = () => {
    setKnob({ x: 0, y: 0 });
    for (const prev of Array.from(activeDirsRef.current)) {
      onInput(prev, false, 0);
    }
    activeDirsRef.current.clear();
  };

  return (
    <div
      ref={baseRef}
      onPointerDown={(e) => {
        e.preventDefault();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Non-capturable pointer event
        }
        updateVector(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (e.buttons > 0 || e.pressure > 0) {
          updateVector(e.clientX, e.clientY);
        }
      }}
      onPointerUp={resetStick}
      onPointerCancel={resetStick}
      style={{ touchAction: "none" }}
      className="relative flex h-24 w-24 select-none items-center justify-center rounded-full border border-white/20 bg-slate-950/75 shadow-inner backdrop-blur-md"
    >
      <div
        style={{
          transform: `translate(${knob.x}px, ${knob.y}px)`,
        }}
        className="flex h-11 w-11 items-center justify-center rounded-full border border-cyan-300/40 bg-slate-800/95 text-[9px] font-bold text-cyan-200 shadow-md"
      >
        {label}
      </div>
    </div>
  );
}

export function VirtualTouchPad({
  layout,
  isGuitarHero,
  scale,
  opacity,
  hapticsEnabled,
  onInput,
}: VirtualTouchPadProps): React.ReactElement {
  const showShoulders =
    layout === "snes-4btn" ||
    layout === "gba-handheld" ||
    layout === "dualshock-analog" ||
    layout === "n64-trident";

  const showDualTriggers = layout === "dualshock-analog";
  const showFourFaceButtons =
    layout !== "nes-2btn" && layout !== "gba-handheld";

  return (
    <div
      style={{ opacity }}
      className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex flex-col justify-end p-3 pb-5 sm:p-6"
    >
      {/* Dedicated Guitar Hero 5-Fret Touch Strip when playing Guitar Hero */}
      {isGuitarHero && (
        <div className="pointer-events-auto mx-auto mb-3 flex w-full max-w-xl items-center justify-between gap-1.5 rounded-2xl border border-white/15 bg-slate-950/85 p-2 backdrop-blur-md">
          <TouchBtn
            id="l2"
            label="G"
            accentColor="#22c55e"
            hapticsEnabled={hapticsEnabled}
            onInput={onInput}
            className="h-12 flex-1 border-emerald-500/50 text-sm text-emerald-300"
          />
          <TouchBtn
            id="l"
            label="R"
            accentColor="#ef4444"
            hapticsEnabled={hapticsEnabled}
            onInput={onInput}
            className="h-12 flex-1 border-rose-500/50 text-sm text-rose-300"
          />
          <TouchBtn
            id="r"
            label="Y"
            accentColor="#eab308"
            hapticsEnabled={hapticsEnabled}
            onInput={onInput}
            className="h-12 flex-1 border-yellow-400/50 text-sm text-yellow-200"
          />
          <TouchBtn
            id="r2"
            label="B"
            accentColor="#3b82f6"
            hapticsEnabled={hapticsEnabled}
            onInput={onInput}
            className="h-12 flex-1 border-blue-500/50 text-sm text-blue-300"
          />
          <TouchBtn
            id="b"
            label="O"
            accentColor="#f97316"
            hapticsEnabled={hapticsEnabled}
            onInput={onInput}
            className="h-12 flex-1 border-orange-500/50 text-sm text-orange-300"
          />
          <TouchBtn
            id="down"
            label="STRUM"
            hapticsEnabled={hapticsEnabled}
            onInput={onInput}
            className="h-12 px-3 text-xs"
          />
          <TouchBtn
            id="select"
            label="★"
            accentColor="#38bdf8"
            hapticsEnabled={hapticsEnabled}
            onInput={onInput}
            className="h-12 px-3 text-sm text-cyan-300"
          />
        </div>
      )}

      {/* Shoulder Triggers Row (L1/L2 & R1/R2) */}
      {showShoulders && (
        <div
          style={{ transform: `scale(${scale})`, transformOrigin: "bottom center" }}
          className="mb-3 flex items-center justify-between px-1"
        >
          <div className="pointer-events-auto flex gap-2">
            {showDualTriggers && (
              <TouchBtn
                id="l2"
                label="L2"
                hapticsEnabled={hapticsEnabled}
                onInput={onInput}
                className="h-10 w-16 text-xs"
              />
            )}
            <TouchBtn
              id="l"
              label={showDualTriggers ? "L1" : "L"}
              hapticsEnabled={hapticsEnabled}
              onInput={onInput}
              className="h-10 w-20 text-xs"
            />
          </div>

          <div className="pointer-events-auto flex gap-2">
            <TouchBtn
              id="r"
              label={showDualTriggers ? "R1" : "R"}
              hapticsEnabled={hapticsEnabled}
              onInput={onInput}
              className="h-10 w-20 text-xs"
            />
            {showDualTriggers && (
              <TouchBtn
                id="r2"
                label="R2"
                hapticsEnabled={hapticsEnabled}
                onInput={onInput}
                className="h-10 w-16 text-xs"
              />
            )}
          </div>
        </div>
      )}

      {/* Main Left D-Pad + Dual Analog Sticks + Right Action Cluster */}
      <div
        style={{ transform: `scale(${scale})` }}
        className="flex items-end justify-between gap-2"
      >
        {/* Left Ergonomic D-Pad */}
        <div className="pointer-events-auto grid h-36 w-36 grid-cols-3 grid-rows-3 gap-1">
          <div />
          <TouchBtn
            id="up"
            label="▲"
            hapticsEnabled={hapticsEnabled}
            onInput={onInput}
            className="text-sm"
          />
          <div />
          <TouchBtn
            id="left"
            label="◀"
            hapticsEnabled={hapticsEnabled}
            onInput={onInput}
            className="text-sm"
          />
          <div className="rounded-xl bg-slate-900/50" />
          <TouchBtn
            id="right"
            label="▶"
            hapticsEnabled={hapticsEnabled}
            onInput={onInput}
            className="text-sm"
          />
          <div />
          <TouchBtn
            id="down"
            label="▼"
            hapticsEnabled={hapticsEnabled}
            onInput={onInput}
            className="text-sm"
          />
          <div />
        </div>

        {/* Center Select / Start + DualShock Virtual Analog Sticks */}
        <div className="pointer-events-auto flex flex-col items-center gap-2">
          {layout === "dualshock-analog" && (
            <div className="flex items-center gap-4">
              <VirtualAnalogStick
                label="L3"
                axisDirections={{
                  up: "ls_up",
                  down: "ls_down",
                  left: "ls_left",
                  right: "ls_right",
                }}
                onInput={onInput}
              />
              <VirtualAnalogStick
                label="R3"
                axisDirections={{
                  up: "rs_up",
                  down: "rs_down",
                  left: "rs_left",
                  right: "rs_right",
                }}
                onInput={onInput}
              />
            </div>
          )}

          <div className="flex items-center gap-3">
            <TouchBtn
              id="select"
              label="SELECT"
              hapticsEnabled={hapticsEnabled}
              onInput={onInput}
              className="h-8 px-3.5 text-[10px] tracking-wider"
            />
            <TouchBtn
              id="start"
              label="START"
              hapticsEnabled={hapticsEnabled}
              onInput={onInput}
              className="h-8 px-3.5 text-[10px] tracking-wider"
            />
          </div>
        </div>

        {/* Right Face Buttons (2-button NES/GBA or 4-button SNES/PlayStation) */}
        {showFourFaceButtons ? (
          <div className="pointer-events-auto grid h-36 w-36 grid-cols-3 grid-rows-3 gap-1">
            <div />
            <TouchBtn
              id="x"
              label={layout === "dualshock-analog" ? "△" : "X"}
              accentColor="#10b981"
              hapticsEnabled={hapticsEnabled}
              onInput={onInput}
              className="rounded-full text-sm"
            />
            <div />
            <TouchBtn
              id="y"
              label={layout === "dualshock-analog" ? "□" : "Y"}
              accentColor="#ec4899"
              hapticsEnabled={hapticsEnabled}
              onInput={onInput}
              className="rounded-full text-sm"
            />
            <div />
            <TouchBtn
              id="a"
              label={layout === "dualshock-analog" ? "○" : "A"}
              accentColor="#ef4444"
              hapticsEnabled={hapticsEnabled}
              onInput={onInput}
              className="rounded-full text-sm"
            />
            <div />
            <TouchBtn
              id="b"
              label={layout === "dualshock-analog" ? "✕" : "B"}
              accentColor="#3b82f6"
              hapticsEnabled={hapticsEnabled}
              onInput={onInput}
              className="rounded-full text-sm"
            />
            <div />
          </div>
        ) : (
          <div className="pointer-events-auto flex h-32 items-center gap-3 pr-1">
            <TouchBtn
              id="b"
              label="B"
              accentColor="#ef4444"
              hapticsEnabled={hapticsEnabled}
              onInput={onInput}
              className="mt-6 h-16 w-16 rounded-full text-lg"
            />
            <TouchBtn
              id="a"
              label="A"
              accentColor="#ef4444"
              hapticsEnabled={hapticsEnabled}
              onInput={onInput}
              className="-mt-4 h-16 w-16 rounded-full text-lg"
            />
          </div>
        )}
      </div>
    </div>
  );
}
