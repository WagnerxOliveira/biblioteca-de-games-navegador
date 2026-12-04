export interface ConnectedGamepadInfo {
  index: number;
  id: string;
  brand: "DualSense / PlayStation" | "Xbox" | "Nintendo / 8BitDo" | "Generic USB";
  axesCount: number;
  buttonsCount: number;
  supportsRumble: boolean;
}

interface DualRumbleActuator {
  playEffect?: (
    type: "dual-rumble",
    params: {
      startDelay?: number;
      duration: number;
      weakMagnitude: number;
      strongMagnitude: number;
    }
  ) => Promise<unknown>;
}

export function classifyGamepadBrand(id: string): ConnectedGamepadInfo["brand"] {
  const lower = id.toLowerCase();
  if (/054c|dualsense|dualshock|wireless controller|playstation/i.test(lower)) {
    return "DualSense / PlayStation";
  }
  if (/xbox|045e|xinput/i.test(lower)) {
    return "Xbox";
  }
  if (/057e|8bitdo|pro controller|switch/i.test(lower)) {
    return "Nintendo / 8BitDo";
  }
  return "Generic USB";
}

export function listConnectedGamepads(): ConnectedGamepadInfo[] {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") {
    return [];
  }
  const pads = navigator.getGamepads();
  const out: ConnectedGamepadInfo[] = [];
  for (const pad of pads) {
    if (!pad || !pad.connected) continue;
    const actuator = pad.vibrationActuator as unknown as DualRumbleActuator | null | undefined;
    out.push({
      index: pad.index,
      id: pad.id,
      brand: classifyGamepadBrand(pad.id),
      axesCount: pad.axes.length,
      buttonsCount: pad.buttons.length,
      supportsRumble: Boolean(actuator?.playEffect),
    });
  }
  return out;
}

/**
 * Triggers tactile feedback on both physical controllers (`vibrationActuator`)
 * and mobile/tablet touchscreens (`navigator.vibrate`).
 */
export function triggerHapticPulse(durationMs = 18, intensity = 0.35): void {
  if (typeof navigator === "undefined") return;

  if (typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(durationMs);
    } catch {
      // Ignored on iOS Safari where vibrate is unsupported
    }
  }

  if (typeof navigator.getGamepads === "function") {
    const pads = navigator.getGamepads();
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      const actuator = pad.vibrationActuator as unknown as DualRumbleActuator | null | undefined;
      if (actuator?.playEffect) {
        void actuator.playEffect("dual-rumble", {
          startDelay: 0,
          duration: durationMs,
          weakMagnitude: intensity,
          strongMagnitude: intensity * 0.7,
        });
      }
    }
  }
}
