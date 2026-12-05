import type { ConsoleId, ControllerBindingProfile } from "@/types/library";

export const STANDARD_KEYBOARD_MAP: Record<string, string> = {
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  a: "KeyX",
  b: "KeyZ",
  x: "KeyS",
  y: "KeyA",
  l: "KeyQ",
  r: "KeyW",
  l2: "Digit1",
  r2: "Digit2",
  start: "Enter",
  select: "ShiftRight",
};

/**
 * Dedicated Guitar Hero PS2 5-Fret Controller Mapping!
 * Maps PlayStation 2 DualShock Guitar attachment frets (L2=Green, L1=Red, R1=Yellow,
 * R2=Blue, X=Orange, D-Pad=Strum, Select=Star Power, Left Axis=Whammy) to ergonomic keys.
 */
export const GUITAR_HERO_KEYBOARD_MAP: Record<string, string> = {
  l2: "Digit1", // Green Fret (L2)
  l: "Digit2", // Red Fret (L1)
  r: "Digit3", // Yellow Fret (R1)
  r2: "Digit4", // Blue Fret (R2)
  b: "Digit5", // Orange Fret (Cross / ✕)
  up: "ArrowUp", // Strum Up
  down: "ArrowDown", // Strum Down
  select: "Space", // Star Power Tilt!
  start: "Enter", // Pause / Start
  left: "ShiftLeft", // Whammy Bar
  right: "ArrowRight",
  a: "KeyX", // Circle (○ — Voltar nos menus)
  x: "KeyS", // Triangle (△)
  y: "KeyA", // Square (□)
};

export const STANDARD_GAMEPAD_MAP: Record<string, number> = {
  b: 0, // Cross / B
  a: 1, // Circle / A
  y: 2, // Square / Y
  x: 3, // Triangle / X
  l: 4, // L1 / LB
  r: 5, // R1 / RB
  l2: 6, // L2 / LT
  r2: 7, // R2 / RT
  select: 8,
  start: 9,
  l3: 10,
  r3: 11,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
};

export const GUITAR_HERO_GAMEPAD_MAP: Record<string, number> = {
  l2: 6, // Green Fret (LT / L2)
  l: 4, // Red Fret (LB / L1)
  r: 5, // Yellow Fret (RB / R1)
  r2: 7, // Blue Fret (RT / R2)
  b: 0, // Orange Fret (Cross / South)
  a: 1, // Circle / East (Menu Back)
  y: 2, // Square / West
  x: 3, // Triangle / North
  select: 8, // Star Power / Select
  start: 9, // Start
  l3: 10,
  r3: 11,
  up: 12, // Strum Bar Up
  down: 13, // Strum Bar Down
  left: 14, // Whammy / D-Pad Left
  right: 15, // D-Pad Right
};

export function buildDefaultControllerProfile(
  consoleId: ConsoleId,
  isGuitarHero = false
): ControllerBindingProfile {
  if (isGuitarHero) {
    return {
      id: `${consoleId}:guitar-hero`,
      name: "Guitar Hero 5-Fret Pro (Frets 1-5 + Strum + Star Power)",
      consoleId,
      presetKind: "guitar-hero",
      keyboardMap: { ...GUITAR_HERO_KEYBOARD_MAP },
      gamepadMap: { ...GUITAR_HERO_GAMEPAD_MAP },
      touchScale: 1.05,
      touchOpacity: 0.88,
      hapticsEnabled: true,
      updatedAt: new Date().toISOString(),
    };
  }

  return {
    id: `${consoleId}:standard`,
    name: `Padrão ${consoleId.toUpperCase()} Ergonomic`,
    consoleId,
    presetKind: "standard",
    keyboardMap: { ...STANDARD_KEYBOARD_MAP },
    gamepadMap: { ...STANDARD_GAMEPAD_MAP },
    touchScale: 1.0,
    touchOpacity: 0.82,
    hapticsEnabled: true,
    updatedAt: new Date().toISOString(),
  };
}
