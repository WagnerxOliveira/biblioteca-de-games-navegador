import React from "react";
import type { ConsoleId } from "@/types/library";

interface ConsoleHardwareArtProps {
  consoleId: ConsoleId;
  className?: string;
}

/**
 * High-definition, multi-layered 3D-lit vector hardware renders of each physical console.
 * Zero network latency, infinite Retina sharpness, and Cross-Origin-Isolated safe.
 */
export function ConsoleHardwareArt({
  consoleId,
  className = "w-full h-36",
}: ConsoleHardwareArtProps): React.ReactElement {
  const uid = React.useId().replace(/:/g, "");

  switch (consoleId) {
    case "nes":
      return (
        <svg
          viewBox="0 0 360 170"
          fill="none"
          className={className}
          role="img"
          aria-label="Console Nintendo Entertainment System (NES)"
        >
          <defs>
            <linearGradient id={`nesTop-${uid}`} x1="40" y1="30" x2="320" y2="110" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#e4e4e7" />
              <stop offset="100%" stopColor="#a1a1aa" />
            </linearGradient>
            <linearGradient id={`nesBase-${uid}`} x1="50" y1="100" x2="310" y2="145" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#52525b" />
              <stop offset="100%" stopColor="#27272a" />
            </linearGradient>
          </defs>
          {/* Ambient Floor Shadow */}
          <ellipse cx="180" cy="152" rx="138" ry="12" fill="rgba(239,68,68,0.22)" />
          {/* Lower Dark Grey Recessed Chassis */}
          <path d="M52 102h256l-14 38H66l-14-38z" fill={`url(#nesBase-${uid})`} stroke="#3f3f46" strokeWidth="1.5" />
          {/* Upper Light Grey Front-Loader Deck */}
          <rect x="38" y="42" width="284" height="64" rx="5" fill={`url(#nesTop-${uid})`} stroke="#d4d4d8" strokeWidth="1.5" />
          {/* Iconic Black Vertical Stripe */}
          <rect x="236" y="42" width="44" height="98" fill="#18181b" />
          <line x1="244" y1="42" x2="244" y2="106" stroke="#27272a" strokeWidth="2" />
          {/* Cartridge Flap Lid + Red Nintendo Logotype Accent */}
          <rect x="60" y="52" width="166" height="32" rx="2" fill="#d4d4d8" stroke="#71717a" strokeWidth="1.2" />
          <rect x="74" y="64" width="76" height="6" rx="2" fill="#dc2626" />
          <rect x="74" y="73" width="110" height="3" rx="1" fill="#71717a" />
          {/* Power & Reset Buttons + Glowing Red LED */}
          <rect x="68" y="114" width="28" height="12" rx="2" fill="#3f3f46" stroke="#71717a" />
          <rect x="104" y="114" width="28" height="12" rx="2" fill="#3f3f46" stroke="#71717a" />
          <circle cx="56" cy="120" r="4" fill="#ef4444" />
          <circle cx="56" cy="120" r="8" fill="rgba(239,68,68,0.4)" />
          {/* Dual 7-Pin Controller Ports */}
          <rect x="243" y="110" width="14" height="22" rx="2" fill="#09090b" stroke="#52525b" />
          <rect x="261" y="110" width="14" height="22" rx="2" fill="#09090b" stroke="#52525b" />
        </svg>
      );

    case "snes":
      return (
        <svg
          viewBox="0 0 360 170"
          fill="none"
          className={className}
          role="img"
          aria-label="Console Super Nintendo (SNES)"
        >
          <defs>
            <linearGradient id={`snesBody-${uid}`} x1="48" y1="30" x2="312" y2="145" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#e4e4e7" />
              <stop offset="65%" stopColor="#a1a1aa" />
              <stop offset="100%" stopColor="#71717a" />
            </linearGradient>
          </defs>
          <ellipse cx="180" cy="152" rx="135" ry="12" fill="rgba(139,92,246,0.28)" />
          {/* Main Sculpted 16-Bit Deck */}
          <rect x="52" y="34" width="256" height="108" rx="12" fill={`url(#snesBody-${uid})`} stroke="#d4d4d8" strokeWidth="1.5" />
          {/* Recessed Top Vent Grille */}
          <rect x="86" y="40" width="188" height="14" rx="4" fill="#71717a" />
          {/* Curved Cartridge Bay */}
          <rect x="78" y="60" width="204" height="28" rx="8" fill="#d4d4d8" stroke="#52525b" strokeWidth="1.5" />
          <rect x="98" y="71" width="164" height="6" rx="2" fill="#27272a" />
          {/* Signature Violet & Lavender Power / Reset Sliders + Eject */}
          <rect x="82" y="96" width="46" height="18" rx="4" fill="#6d28d9" stroke="#4c1d95" />
          <rect x="232" y="96" width="46" height="18" rx="4" fill="#a78bfa" stroke="#6d28d9" />
          <rect x="152" y="98" width="56" height="14" rx="3" fill="#71717a" />
          {/* Front Controller Bezel */}
          <rect x="74" y="122" width="212" height="18" rx="5" fill="#3f3f46" />
          <rect x="92" y="126" width="38" height="10" rx="5" fill="#18181b" stroke="#71717a" />
          <rect x="230" y="126" width="38" height="10" rx="5" fill="#18181b" stroke="#71717a" />
          {/* Red Power Indicator */}
          <rect x="100" y="117" width="10" height="3" rx="1.5" fill="#ef4444" />
        </svg>
      );

    case "gba":
      return (
        <svg
          viewBox="0 0 360 170"
          fill="none"
          className={className}
          role="img"
          aria-label="Console Portátil Game Boy Advance (GBA)"
        >
          <defs>
            <linearGradient id={`gbaShell-${uid}`} x1="42" y1="36" x2="318" y2="142" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#6366f1" />
              <stop offset="55%" stopColor="#4338ca" />
              <stop offset="100%" stopColor="#312e81" />
            </linearGradient>
            <linearGradient id={`gbaScreen-${uid}`} x1="125" y1="52" x2="235" y2="120" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#38bdf8" />
              <stop offset="50%" stopColor="#1e40af" />
              <stop offset="100%" stopColor="#0f172a" />
            </linearGradient>
          </defs>
          <ellipse cx="180" cy="152" rx="132" ry="11" fill="rgba(99,102,241,0.32)" />
          {/* White L / R Shoulder Triggers */}
          <path d="M56 44c18-10 42-10 56-4v14H48c0-4 3-8 8-10z" fill="#e2e8f0" />
          <path d="M304 44c-18-10-42-10-56-4v14h64c0-4-3-8-8-10z" fill="#e2e8f0" />
          {/* Sculpted Horizontal GBA Indigo Chassis */}
          <rect x="42" y="44" width="276" height="96" rx="42" fill={`url(#gbaShell-${uid})`} stroke="#818cf8" strokeWidth="1.5" />
          {/* Dark Lens Bezel + Glowing TFT Display */}
          <rect x="112" y="50" width="136" height="84" rx="12" fill="#1e293b" stroke="#475569" strokeWidth="1.5" />
          <rect x="124" y="58" width="112" height="64" rx="4" fill={`url(#gbaScreen-${uid})`} />
          <text x="180" y="130" textAnchor="middle" fill="#cbd5e1" fontSize="6.5" fontFamily="sans-serif" fontWeight="bold" letterSpacing="1.2">
            GAME BOY ADVANCE
          </text>
          {/* Left Sculpted D-Pad */}
          <path d="M74 78h12v10h10v12H86v10H74v-10H64V88h10V78z" fill="#e2e8f0" />
          {/* Right A / B Buttons */}
          <circle cx="288" cy="84" r="9" fill="#e2e8f0" />
          <circle cx="268" cy="96" r="9" fill="#e2e8f0" />
          {/* Start / Select Pills + Green Battery LED */}
          <rect x="94" y="118" width="10" height="4" rx="2" fill="#cbd5e1" />
          <rect x="94" y="125" width="10" height="4" rx="2" fill="#cbd5e1" />
          <circle cx="262" cy="64" r="3" fill="#22c55e" />
        </svg>
      );

    case "ps1":
      return (
        <svg
          viewBox="0 0 360 170"
          fill="none"
          className={className}
          role="img"
          aria-label="Console Sony PlayStation 1 (PSX)"
        >
          <defs>
            <linearGradient id={`ps1Deck-${uid}`} x1="56" y1="26" x2="304" y2="142" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#d4d4d8" />
              <stop offset="60%" stopColor="#a1a1aa" />
              <stop offset="100%" stopColor="#71717a" />
            </linearGradient>
          </defs>
          <ellipse cx="180" cy="152" rx="132" ry="12" fill="rgba(6,182,212,0.28)" />
          {/* Classic Grey SCPH-1001 Chassis */}
          <rect x="64" y="28" width="232" height="114" rx="10" fill={`url(#ps1Deck-${uid})`} stroke="#e4e4e7" strokeWidth="1.5" />
          {/* Side Recessed Grooves */}
          <line x1="92" y1="28" x2="92" y2="142" stroke="#71717a" strokeWidth="1.5" />
          <line x1="268" y1="28" x2="268" y2="142" stroke="#71717a" strokeWidth="1.5" />
          {/* Central Circular Top-Loading CD Lid */}
          <circle cx="180" cy="82" r="46" fill="#b4b4bc" stroke="#52525b" strokeWidth="1.8" />
          {/* Iconic PS Diamond Color Emblem */}
          <rect x="176" y="75" width="8" height="8" rx="1.5" transform="rotate(45 180 79)" fill="#ef4444" />
          {/* Left POWER Circle + Green LED + RESET */}
          <circle cx="108" cy="108" r="13" fill="#a1a1aa" stroke="#52525b" strokeWidth="1.5" />
          <circle cx="108" cy="91" r="3" fill="#22c55e" />
          <circle cx="126" cy="96" r="5" fill="#a1a1aa" stroke="#52525b" />
          {/* Right OPEN Circle */}
          <circle cx="252" cy="108" r="13" fill="#a1a1aa" stroke="#52525b" strokeWidth="1.5" />
          {/* Front Memory Card & DualShock Slots */}
          <rect x="96" y="134" width="68" height="8" rx="2" fill="#3f3f46" />
          <rect x="196" y="134" width="68" height="8" rx="2" fill="#3f3f46" />
        </svg>
      );

    case "ps2":
      return (
        <svg
          viewBox="0 0 360 170"
          fill="none"
          className={className}
          role="img"
          aria-label="Console Sony PlayStation 2 (PS2)"
        >
          <defs>
            <linearGradient id={`ps2Obsidian-${uid}`} x1="36" y1="36" x2="324" y2="142" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#1e293b" />
              <stop offset="45%" stopColor="#0f172a" />
              <stop offset="100%" stopColor="#020617" />
            </linearGradient>
            <linearGradient id={`ps2Blue-${uid}`} x1="44" y1="68" x2="316" y2="74" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#2563eb" />
              <stop offset="50%" stopColor="#38bdf8" />
              <stop offset="100%" stopColor="#1d4ed8" />
            </linearGradient>
          </defs>
          <ellipse cx="180" cy="152" rx="146" ry="13" fill="rgba(59,130,246,0.38)" />
          {/* Lower Recessed Ribbed Cooling Base */}
          <rect x="54" y="104" width="252" height="34" rx="2" fill="#090d16" stroke="#1e293b" />
          <line x1="60" y1="112" x2="300" y2="112" stroke="#1e293b" strokeWidth="1.5" />
          <line x1="60" y1="120" x2="300" y2="120" stroke="#1e293b" strokeWidth="1.5" />
          <line x1="60" y1="128" x2="300" y2="128" stroke="#1e293b" strokeWidth="1.5" />
          {/* Monolithic Upper Emotion Engine Deck */}
          <rect x="36" y="46" width="288" height="60" rx="3" fill={`url(#ps2Obsidian-${uid})`} stroke="#334155" strokeWidth="1.5" />
          {/* Iconic Cobalt-Blue PS2 Horizon Accent Line */}
          <rect x="38" y="72" width="284" height="3" fill={`url(#ps2Blue-${uid})`} />
          {/* PS2 Cyan/Blue Typography Emblem */}
          <text x="60" y="65" fill="#38bdf8" fontSize="14" fontFamily="monospace" fontWeight="900" letterSpacing="3">
            PS2
          </text>
          {/* Disc Tray + Neon Green Reset & Blue Eject Micro-LEDs */}
          <rect x="158" y="82" width="148" height="14" rx="1.5" fill="#020617" stroke="#1e293b" />
          <rect x="284" y="85" width="14" height="3.5" rx="1" fill="#22c55e" />
          <rect x="284" y="90.5" width="14" height="3.5" rx="1" fill="#3b82f6" />
          {/* Memory Card 8MB & DualShock 2 Ports */}
          <rect x="68" y="110" width="44" height="8" rx="1" fill="#020617" stroke="#334155" />
          <rect x="68" y="122" width="44" height="10" rx="1" fill="#020617" stroke="#334155" />
          <rect x="120" y="110" width="44" height="8" rx="1" fill="#020617" stroke="#334155" />
          <rect x="120" y="122" width="44" height="10" rx="1" fill="#020617" stroke="#334155" />
        </svg>
      );

    default:
      // Universal High-Tech Hardware Silhouette for Plug-and-Play Future Consoles
      return (
        <svg
          viewBox="0 0 360 170"
          fill="none"
          className={className}
          role="img"
          aria-label={`Console ${consoleId.toUpperCase()}`}
        >
          <ellipse cx="180" cy="150" rx="126" ry="11" fill="rgba(16,185,129,0.28)" />
          <rect x="54" y="44" width="252" height="92" rx="18" fill="#18181b" stroke="#3f3f46" strokeWidth="2" />
          <rect x="92" y="58" width="176" height="24" rx="6" fill="#09090b" stroke="#52525b" />
          <circle cx="88" cy="112" r="8" fill="#10b981" />
          <text x="180" y="116" textAnchor="middle" fill="#e4e4e7" fontSize="14" fontFamily="monospace" fontWeight="bold" letterSpacing="2">
            {consoleId.toUpperCase()} WASM
          </text>
        </svg>
      );
  }
}
