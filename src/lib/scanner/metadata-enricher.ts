import type { ConsoleId } from "@/types/library";
import { CONSOLE_REGISTRY } from "@/lib/consoles/registry";
import { findBestDpMatch } from "@/lib/algorithms/dp";

export interface EnrichedMetadata {
  displayTitle: string;
  cleanTitle: string;
  serialCode: string | null;
  region: "USA" | "Europe" | "Japan" | "World" | "Brazil" | "Unknown";
  languages: string[];
  releaseYear: number;
  genre: string;
  developer: string;
  players: number;
  specialHardware: string[];
  isGuitarHero: boolean;
  discNumber: number;
  discCountHint: number;
  coverUrl: string;
}

interface CuratedGameKnowledge {
  aliases: string[];
  canonicalLibretroTitle?: string;
  year: number;
  genre: string;
  developer: string;
  players: number;
  specialHardware?: string[];
}

const CURATED_KNOWLEDGE_DB: readonly CuratedGameKnowledge[] = [
  // NES
  { aliases: ["Contra"], canonicalLibretroTitle: "Contra (USA)", year: 1988, genre: "Run & Gun", developer: "Konami", players: 2 },
  { aliases: ["Super Mario Bros"], canonicalLibretroTitle: "Super Mario Bros. (World)", year: 1985, genre: "Plataforma", developer: "Nintendo EAD", players: 2 },
  { aliases: ["Super Mario Bros 2"], canonicalLibretroTitle: "Super Mario Bros. 2 (USA)", year: 1988, genre: "Plataforma", developer: "Nintendo EAD", players: 1 },
  { aliases: ["Super Mario Bros 3"], canonicalLibretroTitle: "Super Mario Bros. 3 (USA)", year: 1990, genre: "Plataforma", developer: "Nintendo EAD", players: 2 },
  { aliases: ["Kirby's Adventure", "Kirbys Adventure"], canonicalLibretroTitle: "Kirby's Adventure (USA)", year: 1993, genre: "Plataforma", developer: "HAL Laboratory", players: 1 },
  { aliases: ["Tetris"], canonicalLibretroTitle: "Tetris (USA)", year: 1989, genre: "Puzzle", developer: "Nintendo", players: 1 },
  { aliases: ["Donkey Kong Classics"], canonicalLibretroTitle: "Donkey Kong Classics (USA, Europe)", year: 1988, genre: "Arcade", developer: "Nintendo", players: 2 },
  { aliases: ["Zelda The Legend of Zelda", "The Legend of Zelda"], canonicalLibretroTitle: "Legend of Zelda, The (USA)", year: 1986, genre: "Aventura / RPG", developer: "Nintendo EAD", players: 1 },
  { aliases: ["VS Super Mario Bros"], canonicalLibretroTitle: "Vs. Super Mario Bros. (USA)", year: 1986, genre: "Arcade / Plataforma", developer: "Nintendo", players: 2, specialHardware: ["VS. UniSystem"] },

  // SNES (including special chips Super FX, SA-1, CX4)
  { aliases: ["Super Mario World 2 Yoshi's Island", "Yoshi's Island"], canonicalLibretroTitle: "Super Mario World 2 - Yoshi's Island (USA)", year: 1995, genre: "Plataforma", developer: "Nintendo EAD", players: 1, specialHardware: ["Super FX 2 (GSU-2)"] },
  { aliases: ["Doom"], canonicalLibretroTitle: "Doom (USA)", year: 1995, genre: "FPS", developer: "Sculptured Software / id", players: 1, specialHardware: ["Super FX 2 (GSU-2)"] },
  { aliases: ["Kirby Super Star"], canonicalLibretroTitle: "Kirby Super Star (USA)", year: 1996, genre: "Plataforma / Co-op", developer: "HAL Laboratory", players: 2, specialHardware: ["Nintendo SA-1"] },
  { aliases: ["Super Mario Kart"], canonicalLibretroTitle: "Super Mario Kart (USA)", year: 1992, genre: "Corrida / Kart", developer: "Nintendo EAD", players: 2, specialHardware: ["NEC DSP-1"] },
  { aliases: ["Mega Man X"], canonicalLibretroTitle: "Mega Man X (USA)", year: 1993, genre: "Ação / Plataforma", developer: "Capcom", players: 1 },
  { aliases: ["Chrono Trigger"], canonicalLibretroTitle: "Chrono Trigger (USA)", year: 1995, genre: "JRPG", developer: "Square", players: 1 },
  { aliases: ["Super Metroid"], canonicalLibretroTitle: "Super Metroid (Japan, USA) (En,Ja)", year: 1994, genre: "Metroidvania", developer: "Nintendo R&D1", players: 1 },
  { aliases: ["The Legend of Zelda A Link to the Past", "Legend of Zelda The A Link to the Past"], canonicalLibretroTitle: "Legend of Zelda, The - A Link to the Past (USA)", year: 1991, genre: "Aventura / Ação", developer: "Nintendo EAD", players: 1 },
  { aliases: ["Donkey Kong Country"], canonicalLibretroTitle: "Donkey Kong Country (USA)", year: 1994, genre: "Plataforma", developer: "Rare", players: 2 },
  { aliases: ["Donkey Kong Country 2 Diddy's Kong Quest", "Donkey Kong Country 2 Diddys Kong Quest"], canonicalLibretroTitle: "Donkey Kong Country 2 - Diddy's Kong Quest (USA) (En,Fr)", year: 1995, genre: "Plataforma", developer: "Rare", players: 2 },
  { aliases: ["Dixie Kong's Double Trouble", "Donkey Kong Country 3"], canonicalLibretroTitle: "Donkey Kong Country 3 - Dixie Kong's Double Trouble! (USA) (En,Fr)", year: 1996, genre: "Plataforma", developer: "Rare", players: 2 },
  { aliases: ["Top Gear"], canonicalLibretroTitle: "Top Gear (USA)", year: 1992, genre: "Corrida", developer: "Gremlin Graphics", players: 2 },
  { aliases: ["Sunset Riders"], canonicalLibretroTitle: "Sunset Riders (USA)", year: 1993, genre: "Run & Gun", developer: "Konami", players: 2 },
  { aliases: ["Contra III The Alien Wars"], canonicalLibretroTitle: "Contra III - The Alien Wars (USA)", year: 1992, genre: "Run & Gun", developer: "Konami", players: 2 },
  { aliases: ["Killer Instinct"], canonicalLibretroTitle: "Killer Instinct (USA)", year: 1995, genre: "Luta", developer: "Rare", players: 2 },
  { aliases: ["Street Fighter II The World Warrior"], canonicalLibretroTitle: "Street Fighter II (USA)", year: 1992, genre: "Luta", developer: "Capcom", players: 2 },
  { aliases: ["Street Fighter II Turbo"], canonicalLibretroTitle: "Street Fighter II Turbo (USA)", year: 1993, genre: "Luta", developer: "Capcom", players: 2 },
  { aliases: ["Teenage Mutant Ninja Turtles IV Turtles in Time"], canonicalLibretroTitle: "Teenage Mutant Ninja Turtles IV - Turtles in Time (USA)", year: 1992, genre: "Beat 'em up", developer: "Konami", players: 2 },
  { aliases: ["Super Mario World"], canonicalLibretroTitle: "Super Mario World (USA)", year: 1990, genre: "Plataforma", developer: "Nintendo EAD", players: 2 },
  { aliases: ["Super Mario All Stars"], canonicalLibretroTitle: "Super Mario All-Stars (USA)", year: 1993, genre: "Plataforma", developer: "Nintendo EAD", players: 2 },
  { aliases: ["Aladdin"], canonicalLibretroTitle: "Disney's Aladdin (USA)", year: 1993, genre: "Plataforma", developer: "Capcom", players: 1 },
  { aliases: ["The Lion King", "Lion King The"], canonicalLibretroTitle: "Lion King, The (USA)", year: 1994, genre: "Plataforma", developer: "Westwood Studios", players: 1 },
  { aliases: ["Super Bomberman 3"], canonicalLibretroTitle: "Super Bomberman 3 (Europe)", year: 1995, genre: "Party / Ação", developer: "Hudson Soft", players: 5 },
  { aliases: ["Super Bomberman 4"], canonicalLibretroTitle: "Super Bomberman 4 (Japan)", year: 1996, genre: "Party / Ação", developer: "Hudson Soft", players: 5 },
  { aliases: ["Super Bomberman 5"], canonicalLibretroTitle: "Super Bomberman 5 (Japan)", year: 1997, genre: "Party / Ação", developer: "Hudson Soft", players: 5 },
  { aliases: ["Ultimate Mortal Kombat 3"], canonicalLibretroTitle: "Ultimate Mortal Kombat 3 (USA)", year: 1996, genre: "Luta", developer: "Midway", players: 2 },
  { aliases: ["Mortal Kombat II"], canonicalLibretroTitle: "Mortal Kombat II (USA)", year: 1994, genre: "Luta", developer: "Midway", players: 2 },
  { aliases: ["Mortal Kombat"], canonicalLibretroTitle: "Mortal Kombat (USA)", year: 1993, genre: "Luta", developer: "Midway", players: 2 },

  // GBA (with RTC + Flash 128KB metadata)
  { aliases: ["Pokemon Emerald Version"], canonicalLibretroTitle: "Pokemon - Emerald Version (USA, Europe)", year: 2004, genre: "RPG", developer: "Game Freak", players: 1, specialHardware: ["Flash 128KB", "Real-Time Clock (RTC)"] },
  { aliases: ["Pokemon Fire Red Version"], canonicalLibretroTitle: "Pokemon - FireRed Version (USA, Europe) (Rev 1)", year: 2004, genre: "RPG", developer: "Game Freak", players: 1, specialHardware: ["Flash 128KB"] },
  { aliases: ["Pokemon Leaf Green Version"], canonicalLibretroTitle: "Pokemon - LeafGreen Version (USA, Europe) (Rev 1)", year: 2004, genre: "RPG", developer: "Game Freak", players: 1, specialHardware: ["Flash 128KB"] },
  { aliases: ["Pokemon Ruby Version"], canonicalLibretroTitle: "Pokemon - Ruby Version (USA, Europe) (Rev 1)", year: 2002, genre: "RPG", developer: "Game Freak", players: 1, specialHardware: ["Flash 128KB", "Real-Time Clock (RTC)"] },
  { aliases: ["Pokemon Sapphire Version"], canonicalLibretroTitle: "Pokemon - Sapphire Version (USA, Europe) (Rev 1)", year: 2002, genre: "RPG", developer: "Game Freak", players: 1, specialHardware: ["Flash 128KB", "Real-Time Clock (RTC)"] },
  { aliases: ["The Legend of Zelda The Minish Cap", "Legend of Zelda The The Minish Cap"], canonicalLibretroTitle: "Legend of Zelda, The - The Minish Cap (USA)", year: 2004, genre: "Aventura / Ação", developer: "Capcom / Flagship", players: 1 },
  { aliases: ["Grand Theft Auto Advance"], canonicalLibretroTitle: "Grand Theft Auto Advance (USA)", year: 2004, genre: "Ação / Mundo Aberto", developer: "Digital Eclipse", players: 1 },
  { aliases: ["LEGO Star Wars The Video Game"], canonicalLibretroTitle: "LEGO Star Wars - The Video Game (USA, Europe) (En,Fr,De,Es,It,Nl,Da)", year: 2005, genre: "Ação / Aventura", developer: "Griptonite Games", players: 1 },
  { aliases: ["Prince of Persia The Sands of Time"], canonicalLibretroTitle: "Prince of Persia - The Sands of Time (USA) (En,Fr,Es)", year: 2003, genre: "Ação / Plataforma", developer: "Ubisoft Montreal", players: 1 },
  { aliases: ["Super Mario Advance 2 Super Mario World"], canonicalLibretroTitle: "Super Mario Advance 2 - Super Mario World (USA, Australia)", year: 2002, genre: "Plataforma", developer: "Nintendo EAD", players: 1 },
  { aliases: ["Super Mario Advance 3 Yoshi's Island"], canonicalLibretroTitle: "Super Mario Advance 3 - Yoshi's Island (USA)", year: 2002, genre: "Plataforma", developer: "Nintendo EAD", players: 1 },
  { aliases: ["Super Mario Advance 4 Super Mario Bros 3"], canonicalLibretroTitle: "Super Mario Advance 4 - Super Mario Bros. 3 (USA)", year: 2003, genre: "Plataforma", developer: "Nintendo EAD", players: 1, specialHardware: ["Flash 128KB"] },

  // PS1
  { aliases: ["Castlevania Symphony of the Night"], canonicalLibretroTitle: "Castlevania - Symphony of the Night (USA)", year: 1997, genre: "Metroidvania / RPG", developer: "Konami", players: 1 },
  { aliases: ["Crash Bandicoot Warped"], canonicalLibretroTitle: "Crash Bandicoot - Warped (USA)", year: 1998, genre: "Plataforma 3D", developer: "Naughty Dog", players: 1 },
  { aliases: ["Crash Bandicoot"], canonicalLibretroTitle: "Crash Bandicoot (USA)", year: 1996, genre: "Plataforma 3D", developer: "Naughty Dog", players: 1 },
  { aliases: ["Crash Team Racing"], canonicalLibretroTitle: "CTR - Crash Team Racing (USA)", year: 1999, genre: "Corrida / Kart", developer: "Naughty Dog", players: 4 },
  { aliases: ["Crash Bash"], canonicalLibretroTitle: "Crash Bash (USA)", year: 2000, genre: "Party", developer: "Eurocom", players: 4 },
  { aliases: ["Tekken 3"], canonicalLibretroTitle: "Tekken 3 (USA)", year: 1998, genre: "Luta 3D", developer: "Namco", players: 2 },
  { aliases: ["Tony Hawk's Pro Skater 2"], canonicalLibretroTitle: "Tony Hawk's Pro Skater 2 (USA)", year: 2000, genre: "Esporte / Skate", developer: "Neversoft", players: 2 },
  { aliases: ["Tony Hawk's Pro Skater 4"], canonicalLibretroTitle: "Tony Hawk's Pro Skater 4 (USA)", year: 2002, genre: "Esporte / Skate", developer: "Vicarious Visions / Neversoft", players: 2 },
  { aliases: ["Resident Evil 2"], canonicalLibretroTitle: "Resident Evil 2 (USA) (Disc 1)", year: 1998, genre: "Survival Horror", developer: "Capcom", players: 1 },
  { aliases: ["Resident Evil 3 Nemesis"], canonicalLibretroTitle: "Resident Evil 3 - Nemesis (USA)", year: 1999, genre: "Survival Horror", developer: "Capcom", players: 1 },
  { aliases: ["Final Fantasy VII"], canonicalLibretroTitle: "Final Fantasy VII (USA) (Disc 1)", year: 1997, genre: "JRPG", developer: "Square", players: 1 },
  { aliases: ["Dragon Warrior VII"], canonicalLibretroTitle: "Dragon Warrior VII (USA) (Disc 1)", year: 2001, genre: "JRPG", developer: "Heartbeat / Enix", players: 1 },
  { aliases: ["Driver 2"], canonicalLibretroTitle: "Driver 2 (USA) (Disc 1)", year: 2000, genre: "Ação / Direção", developer: "Reflections Interactive", players: 2 },
  { aliases: ["Driver"], canonicalLibretroTitle: "Driver - You Are the Wheelman (USA)", year: 1999, genre: "Ação / Direção", developer: "Reflections Interactive", players: 1 },
  { aliases: ["Gran Turismo 2 Simulation Mode", "Gran Turismo 2"], canonicalLibretroTitle: "Gran Turismo 2 (USA) (Simulation Mode)", year: 1999, genre: "Simulador de Corrida", developer: "Polyphony Digital", players: 2 },
  { aliases: ["Metal Slug X"], canonicalLibretroTitle: "Metal Slug X (USA)", year: 2001, genre: "Run & Gun", developer: "SNK", players: 2 },
  { aliases: ["Marvel vs Capcom Clash of Super Heroes", "Marvel vs Capcom Clashofthe SuperHeroes"], canonicalLibretroTitle: "Marvel vs. Capcom - Clash of Super Heroes (USA)", year: 2000, genre: "Luta", developer: "Capcom", players: 2 },
  { aliases: ["Pepsiman"], canonicalLibretroTitle: "Pepsiman (Japan)", year: 1999, genre: "Ação / Runner", developer: "KID", players: 1 },
  { aliases: ["Yu-Gi-Oh! Forbidden Memories"], canonicalLibretroTitle: "Yu-Gi-Oh! Forbidden Memories (USA)", year: 1999, genre: "Card Battle / RPG", developer: "Konami", players: 2 },
  { aliases: ["Vigilante 8 2nd Offense"], canonicalLibretroTitle: "Vigilante 8 - 2nd Offense (USA)", year: 1999, genre: "Combate Veicular", developer: "Luxoflux", players: 2 },
  { aliases: ["Syphon Filter"], canonicalLibretroTitle: "Syphon Filter (USA)", year: 1999, genre: "Stealth / Ação", developer: "Eidetic", players: 1 },
  { aliases: ["Medal of Honor Underground"], canonicalLibretroTitle: "Medal of Honor - Underground (USA)", year: 2000, genre: "FPS", developer: "DreamWorks Interactive", players: 2 },
  { aliases: ["Jackie Chan Stuntmaster"], canonicalLibretroTitle: "Jackie Chan Stuntmaster (USA)", year: 2000, genre: "Beat 'em up 3D", developer: "Radical Entertainment", players: 1 },

  // PS2
  { aliases: ["God of War"], canonicalLibretroTitle: "God of War (USA)", year: 2005, genre: "Hack & Slash / Ação", developer: "Santa Monica Studio", players: 1, specialHardware: ["DVD9 Dual-Layer (8.5 GB)"] },
  { aliases: ["God of War II"], canonicalLibretroTitle: "God of War II (USA)", year: 2007, genre: "Hack & Slash / Ação", developer: "Santa Monica Studio", players: 1, specialHardware: ["DVD9 Dual-Layer (8.5 GB)"] },
  { aliases: ["Grand Theft Auto San Andreas"], canonicalLibretroTitle: "Grand Theft Auto - San Andreas (USA)", year: 2004, genre: "Ação / Mundo Aberto", developer: "Rockstar North", players: 2 },
  { aliases: ["Grand Theft Auto Vice City"], canonicalLibretroTitle: "Grand Theft Auto - Vice City (USA)", year: 2002, genre: "Ação / Mundo Aberto", developer: "Rockstar North", players: 1 },
  { aliases: ["Grand Theft Auto Liberty City Stories"], canonicalLibretroTitle: "Grand Theft Auto - Liberty City Stories (USA)", year: 2006, genre: "Ação / Mundo Aberto", developer: "Rockstar Leeds", players: 1 },
  { aliases: ["Grand Theft Auto Vice City Stories"], canonicalLibretroTitle: "Grand Theft Auto - Vice City Stories (USA)", year: 2007, genre: "Ação / Mundo Aberto", developer: "Rockstar Leeds", players: 1 },
  { aliases: ["Burnout 3 Takedown"], canonicalLibretroTitle: "Burnout 3 - Takedown (USA)", year: 2004, genre: "Corrida Arcade", developer: "Criterion Games", players: 2 },
  { aliases: ["Dragon Ball Z Budokai Tenkaichi 3"], canonicalLibretroTitle: "Dragon Ball Z - Budokai Tenkaichi 3 (USA) (En,Ja)", year: 2007, genre: "Luta / Arena 3D", developer: "Spike", players: 2 },
  { aliases: ["Shin Megami Tensei Persona 4"], canonicalLibretroTitle: "Shin Megami Tensei - Persona 4 (USA)", year: 2008, genre: "JRPG", developer: "Atlus", players: 1 },
  { aliases: ["Guitar Hero"], canonicalLibretroTitle: "Guitar Hero (USA)", year: 2005, genre: "Ritmo / Musical", developer: "Harmonix", players: 2, specialHardware: ["Guitar Controller 5-Fret"] },
  { aliases: ["Guitar Hero II"], canonicalLibretroTitle: "Guitar Hero II (USA)", year: 2006, genre: "Ritmo / Musical", developer: "Harmonix", players: 2, specialHardware: ["Guitar Controller 5-Fret"] },
  { aliases: ["Guitar Hero III Legends of Rock"], canonicalLibretroTitle: "Guitar Hero III - Legends of Rock (USA)", year: 2007, genre: "Ritmo / Musical", developer: "Neversoft / Budcat", players: 2, specialHardware: ["Guitar Controller 5-Fret"] },
  { aliases: ["Guitar Hero Aerosmith"], canonicalLibretroTitle: "Guitar Hero - Aerosmith (USA) (En,Fr)", year: 2008, genre: "Ritmo / Musical", developer: "Budcat Creations", players: 2, specialHardware: ["Guitar Controller 5-Fret"] },
  { aliases: ["Guitar Hero Metallica"], canonicalLibretroTitle: "Guitar Hero - Metallica (USA)", year: 2009, genre: "Ritmo / Musical", developer: "Budcat Creations", players: 4, specialHardware: ["DVD9 Dual-Layer", "Guitar Controller 5-Fret"] },
  { aliases: ["Guitar Hero Van Halen"], canonicalLibretroTitle: "Guitar Hero - Van Halen (USA) (En,Fr)", year: 2009, genre: "Ritmo / Musical", developer: "Underground Development", players: 4, specialHardware: ["Guitar Controller 5-Fret"] },
  { aliases: ["Guitar Hero 5"], canonicalLibretroTitle: "Guitar Hero 5 (USA) (En,Fr)", year: 2009, genre: "Ritmo / Musical", developer: "Budcat Creations", players: 4, specialHardware: ["Guitar Controller 5-Fret"] },
  { aliases: ["Guitar Hero Encore Rocks the 80s"], canonicalLibretroTitle: "Guitar Hero Encore - Rocks the 80s (USA)", year: 2007, genre: "Ritmo / Musical", developer: "Harmonix", players: 2, specialHardware: ["Guitar Controller 5-Fret"] },
  { aliases: ["Guitar Hero Greatest Hits"], canonicalLibretroTitle: "Guitar Hero - Smash Hits (USA)", year: 2009, genre: "Ritmo / Musical", developer: "Beenox", players: 4, specialHardware: ["Guitar Controller 5-Fret"] },
  { aliases: ["Tony Hawk's Pro Skater 3"], canonicalLibretroTitle: "Tony Hawk's Pro Skater 3 (USA)", year: 2001, genre: "Esporte / Skate", developer: "Neversoft", players: 2 },
  { aliases: ["Tony Hawk's Underground 2"], canonicalLibretroTitle: "Tony Hawk's Underground 2 (USA)", year: 2004, genre: "Esporte / Skate", developer: "Neversoft", players: 2 },
  { aliases: ["Tony Hawk's Project 8"], canonicalLibretroTitle: "Tony Hawk's Project 8 (USA)", year: 2006, genre: "Esporte / Skate", developer: "Shaba Games", players: 2 },
  { aliases: ["Crash Twinsanity"], canonicalLibretroTitle: "Crash Twinsanity (USA)", year: 2004, genre: "Plataforma 3D", developer: "Traveller's Tales", players: 1 },
  { aliases: ["Crash Bandicoot The Wrath of Cortex"], canonicalLibretroTitle: "Crash Bandicoot - The Wrath of Cortex (USA)", year: 2001, genre: "Plataforma 3D", developer: "Traveller's Tales", players: 1 },
  { aliases: ["FlatOut 2"], canonicalLibretroTitle: "FlatOut 2 (USA)", year: 2006, genre: "Corrida / Demolição", developer: "Bugbear Entertainment", players: 2 },
];

export function extractSerialCode(text: string): string | null {
  const match = /\b(SLUS|SCUS|SLES|SCES|SLPS|SLPM|SCPS|PAPX|NPEF|NPJJ|NPUJ)[-_ ]?(\d{5})\b/i.exec(
    text
  );
  if (match) {
    return `${(match[1] ?? "").toUpperCase()}-${match[2]}`;
  }
  const shortCapcom = /\[(\d{5})\]/.exec(text);
  if (shortCapcom) {
    return `SLUS-${shortCapcom[1]}`;
  }
  return null;
}

export function detectRegion(rawName: string, serial: string | null): EnrichedMetadata["region"] {
  if (/\b(Brazil|Brasil|Pt-Br)\b/i.test(rawName)) return "Brazil";
  if (/\((USA|U)\)|\[NTSC-U\]|\[U\]/i.test(rawName)) return "USA";
  if (/\((Europe|E|Germany|France|Spain|Italy)\)|\[PAL\]|\[E\]/i.test(rawName)) return "Europe";
  if (/\((Japan|J|Japan,\s*Asia)\)|\[NTSC-J\]|\[J\]/i.test(rawName)) return "Japan";
  if (/\((World|UE|JU)\)/i.test(rawName)) return "World";
  if (serial) {
    if (serial.startsWith("SLUS") || serial.startsWith("SCUS") || serial.startsWith("NPUJ")) return "USA";
    if (serial.startsWith("SLES") || serial.startsWith("SCES") || serial.startsWith("NPEF")) return "Europe";
    if (serial.startsWith("SLPS") || serial.startsWith("SLPM") || serial.startsWith("SCPS")) return "Japan";
  }
  return "USA";
}

export function detectDiscInfo(rawText: string): { discNumber: number; discCountHint: number } {
  const ofMatch = /Disc[_\s-]*(\d+)\s*(?:of|\/)\s*(\d+)/i.exec(rawText);
  if (ofMatch) {
    return {
      discNumber: Number(ofMatch[1] ?? "1"),
      discCountHint: Number(ofMatch[2] ?? "2"),
    };
  }
  const singleMatch = /\(?\bDisc[_\s-]*(\d+)\b\)?/i.exec(rawText);
  if (singleMatch) {
    return {
      discNumber: Number(singleMatch[1] ?? "1"),
      discCountHint: 2,
    };
  }
  return { discNumber: 1, discCountHint: 1 };
}

/**
 * Strips No-Intro / Redump / GoodTools / timestamp noise to yield a clean human title.
 */
export function sanitizeRomTitle(rawFileName: string): string {
  let s = rawFileName.trim();
  // Strip known extensions including double extensions like .zip.7z and .bin.ecm
  s = s.replace(/\.(zip\.7z|bin\.ecm|7z|rar|zip|nes|smc|sfc|fig|gba|gbc|gb|iso|bin|cue|chd|pbp|cso)$/i, "");
  s = s.replace(/\.(zip|7z|rar|bin|iso)$/i, "");

  // Strip ISO download timestamps like "- 2024-10-20T095606.483"
  s = s.replace(/\s*-\s*\d{4}-\d{2}-\d{2}T\d{6}(?:\.\d+)?/g, "");

  // Strip trailing download counters like "(1)"
  s = s.replace(/\s*\(\d+\)\s*$/g, "");

  // Replace underscore runs with spaces when filenames are underscore-encoded
  if (s.includes("_")) {
    s = s.replace(/_+/g, " ");
  }

  // Remove bracketed dump/serial/region tags: [!], [U], [NTSC-U], [SLUS-00067], [p1]
  s = s.replace(/\[[^\]]*\]/g, " ");

  // Remove parenthesized region/version/language tags, preserving "(Demo)" orHack subtitles if meaningful
  s = s.replace(
    /\((USA|U|E|J|UE|JU|Europe[^)]*|Japan[^)]*|Germany|World|V\d+(?:\.\d+)*|v\d+(?:\.\d+)*|Rev\s*\d+|M\d+|En(?:,[A-Za-z]{2})*|Unl|PD|PC10|VS|Disc\s*\d+[^)]*|Leon|Claire|Simulation Mode)\)/gi,
    " "
  );

  // Clean trailing standalone console suffixes like " GBA" or " U" or "-65637"
  s = s.replace(/-Rom-v\d+(?:\.\d+)?-GBA-\d+$/i, "");
  s = s.replace(/\s+GBA$/i, "");
  s = s.replace(/\s+U$/g, "");
  s = s.replace(/\s*1\.1\s*$/g, "");

  // Normalize "Title, The - Subtitle" -> "The Title: Subtitle" for clean display
  s = s.replace(/\s+/g, " ").trim();
  s = s.replace(/^([^,-]+),\s*The\b/i, "The $1");
  s = s.replace(/\s*-\s*$/g, "").trim();

  return s || rawFileName;
}

/**
 * Builds a deterministic Libretro Thumbnails CDN URL (`Named_Boxarts`).
 * Note: Libretro replaces reserved characters (`&`, `*`, `/`, `:`, `` ` ``, `<`, `>`, `?`, `\`, `|`) with `_`.
 */
export function buildLibretroBoxArtUrl(
  consoleId: ConsoleId,
  canonicalTitle: string
): string {
  const profile = CONSOLE_REGISTRY[consoleId];
  const safeName = canonicalTitle.replace(/[&*/:`<>?\\|"]/g, "_");
  return `https://thumbnails.libretro.com/${profile.libretroThumbnailRepo}/Named_Boxarts/${encodeURIComponent(safeName)}.png`;
}

function inferGenreFallback(title: string, consoleId: ConsoleId): string {
  const t = title.toLowerCase();
  if (/guitar hero|rock band|beatmania/.test(t)) return "Ritmo / Musical";
  if (/winning eleven|fifa|pro evolution|tony hawk|hardball/.test(t)) return "Esporte";
  if (/gran turismo|burnout|flatout|kart|racer|derby|wipeout|top gear|driver/.test(t)) return "Corrida";
  if (/mortal kombat|street fighter|tekken|killer instinct|marvel vs|dragon ball|inuyasha/.test(t)) return "Luta";
  if (/pokemon|final fantasy|chrono|dragon warrior|persona|yu-gi-oh|monster rancher|digimon/.test(t)) return "RPG / Estratégia";
  if (/resident evil/.test(t)) return "Survival Horror";
  if (/007|medal of honor|doom|syphon filter|contra|metal slug/.test(t)) return "Ação / Tiro";
  if (/tetris|puzzle|simcity|sim theme/.test(t)) return "Puzzle / Simulação";
  if (/mario|donkey kong|crash|kirby|aladdin|lion king|bomberman|hugo|mickey/.test(t)) return "Plataforma / Arcade";
  return consoleId === "ps2" ? "Ação 3D" : "Clássico Retrô";
}

export function enrichGameMetadata(params: {
  rawFileName: string;
  primaryInnerFile: string;
  consoleId: ConsoleId;
  uncompressedBytes: number;
}): EnrichedMetadata {
  const { rawFileName, primaryInnerFile, consoleId, uncompressedBytes } = params;
  const combinedSource = `${rawFileName} ${primaryInnerFile}`;
  const serialCode = extractSerialCode(combinedSource);
  const region = detectRegion(combinedSource, serialCode);
  const { discNumber, discCountHint } = detectDiscInfo(combinedSource);

  const cleanTitle = sanitizeRomTitle(rawFileName);
  const innerCleanTitle = sanitizeRomTitle(primaryInnerFile);

  const dpMatch = findBestDpMatch(
    cleanTitle,
    CURATED_KNOWLEDGE_DB,
    (k) => k.aliases,
    0.72
  ) ?? findBestDpMatch(innerCleanTitle, CURATED_KNOWLEDGE_DB, (k) => k.aliases, 0.75);

  const knowledge = dpMatch?.item;
  const profile = CONSOLE_REGISTRY[consoleId];

  const isGuitarHero = /guitar hero/i.test(cleanTitle);
  const specialHardware = new Set<string>(knowledge?.specialHardware ?? []);

  if (consoleId === "gba" && /pokemon/i.test(cleanTitle)) {
    specialHardware.add("Flash 128KB");
    if (/emerald|ruby|sapphire|jupiter/i.test(cleanTitle)) {
      specialHardware.add("Real-Time Clock (RTC)");
    }
  }
  if (consoleId === "ps2" && uncompressedBytes > 4.7 * 1024 * 1024 * 1024) {
    specialHardware.add("DVD9 Dual-Layer");
  }
  if (isGuitarHero) {
    specialHardware.add("Guitar Hero 5-Fret Preset");
  }

  const regionSuffix =
    region === "Europe" ? "(Europe)" : region === "Japan" ? "(Japan)" : "(USA)";
  const fallbackLibretroName = `${innerCleanTitle || cleanTitle} ${regionSuffix}`;
  const canonicalTitle = knowledge?.canonicalLibretroTitle ?? fallbackLibretroName;

  const langMatch = /\((En(?:,[A-Za-z]{2})+)\)/.exec(combinedSource);
  const languages = langMatch?.[1]
    ? langMatch[1].split(",")
    : region === "Japan"
      ? ["Ja"]
      : ["En"];

  let displayTitle = cleanTitle;
  if (/Simulation Mode/i.test(combinedSource) && !/Simulation Mode/i.test(displayTitle)) {
    displayTitle = `${displayTitle} (Simulation Mode)`;
  }
  if (/\(Demo\)/i.test(rawFileName) && !/Demo/i.test(displayTitle)) {
    displayTitle = `${displayTitle} (Demo)`;
  }

  return {
    displayTitle,
    cleanTitle,
    serialCode,
    region,
    languages,
    releaseYear: knowledge?.year ?? profile.releaseYear + 2,
    genre: knowledge?.genre ?? inferGenreFallback(cleanTitle, consoleId),
    developer: knowledge?.developer ?? profile.manufacturer,
    players: knowledge?.players ?? 1,
    specialHardware: Array.from(specialHardware),
    isGuitarHero,
    discNumber,
    discCountHint,
    coverUrl: buildLibretroBoxArtUrl(consoleId, canonicalTitle),
  };
}
