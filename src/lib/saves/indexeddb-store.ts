import type {
  ConsoleId,
  ControllerBindingProfile,
  PlayHistoryItem,
  SaveSlotRecord,
} from "@/types/library";

const DB_NAME = "biblioteca_games_offline_v1";
const DB_VERSION = 1;

const STORE_SAVES = "save_slots";
const STORE_HISTORY = "play_history";
const STORE_FAVORITES = "favorites";
const STORE_PROFILES = "controller_profiles";
const STORE_BIOS = "bios_vault";

function openLocalDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB indisponível neste ambiente."));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SAVES)) {
        const s = db.createObjectStore(STORE_SAVES, { keyPath: "id" });
        s.createIndex("by_game", "gameId", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_HISTORY)) {
        db.createObjectStore(STORE_HISTORY, { keyPath: "gameId" });
      }
      if (!db.objectStoreNames.contains(STORE_FAVORITES)) {
        db.createObjectStore(STORE_FAVORITES, { keyPath: "gameId" });
      }
      if (!db.objectStoreNames.contains(STORE_PROFILES)) {
        db.createObjectStore(STORE_PROFILES, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_BIOS)) {
        db.createObjectStore(STORE_BIOS, { keyPath: "consoleId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Falha ao abrir IndexedDB"));
  });
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const cleanBuf = new Uint8Array(bytes.byteLength);
    cleanBuf.set(bytes);
    const digest = await crypto.subtle.digest("SHA-256", cleanBuf.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // Lightweight FNV fallback only if non-secure context lacks SubtleCrypto
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.byteLength; i++) {
    h ^= bytes[i] ?? 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(64, "0");
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export async function compressSavePayload(
  raw: Uint8Array
): Promise<{ encoded: string; compressed: boolean }> {
  if (typeof CompressionStream !== "undefined") {
    try {
      const copy = new Uint8Array(raw.byteLength);
      copy.set(raw);
      const compressedStream = new Blob([copy])
        .stream()
        .pipeThrough(new CompressionStream("gzip"));
      const ab = await new Response(compressedStream).arrayBuffer();
      return { encoded: `gz:${uint8ToBase64(new Uint8Array(ab))}`, compressed: true };
    } catch {
      // Fallback to raw base64
    }
  }
  return { encoded: `raw:${uint8ToBase64(raw)}`, compressed: false };
}

export async function decompressSavePayload(encoded: string): Promise<Uint8Array> {
  if (encoded.startsWith("gz:") && typeof DecompressionStream !== "undefined") {
    const gzBytes = base64ToUint8(encoded.slice(3));
    const copy = new Uint8Array(gzBytes.byteLength);
    copy.set(gzBytes);
    const decompressedStream = new Blob([copy])
      .stream()
      .pipeThrough(new DecompressionStream("gzip"));
    const ab = await new Response(decompressedStream).arrayBuffer();
    return new Uint8Array(ab);
  }
  if (encoded.startsWith("raw:")) {
    return base64ToUint8(encoded.slice(4));
  }
  return base64ToUint8(encoded);
}

export async function saveSlotToIndexedDb(params: {
  gameId: string;
  consoleId: ConsoleId;
  slotIndex: number;
  kind: SaveSlotRecord["kind"];
  label: string;
  bytes: Uint8Array;
  screenshotDataUrl?: string | null;
}): Promise<SaveSlotRecord> {
  const db = await openLocalDb();
  const checksumSha256 = await computeSha256Hex(params.bytes);
  const { encoded } = await compressSavePayload(params.bytes);
  const id = `${params.gameId}:${params.kind}:${params.slotIndex}`;

  const record: SaveSlotRecord = {
    id,
    gameId: params.gameId,
    consoleId: params.consoleId,
    slotIndex: params.slotIndex,
    kind: params.kind,
    label: params.label,
    byteLength: params.bytes.byteLength,
    checksumSha256,
    screenshotDataUrl: params.screenshotDataUrl ?? null,
    updatedAt: new Date().toISOString(),
    syncedToCloud: false,
    payloadBase64: encoded,
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_SAVES, "readwrite");
    tx.objectStore(STORE_SAVES).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  db.close();
  return record;
}

export async function listSaveSlotsForGame(gameId: string): Promise<SaveSlotRecord[]> {
  try {
    const db = await openLocalDb();
    const items = await new Promise<SaveSlotRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_SAVES, "readonly");
      const idx = tx.objectStore(STORE_SAVES).index("by_game");
      const req = idx.getAll(gameId);
      req.onsuccess = () => resolve((req.result as SaveSlotRecord[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return items.sort((a, b) => a.slotIndex - b.slotIndex);
  } catch {
    return [];
  }
}

export async function getLatestSramBytesForGame(
  gameId: string
): Promise<Uint8Array | null> {
  const slots = await listSaveSlotsForGame(gameId);
  const sramSlot = slots
    .filter((s) => s.kind !== "state")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (!sramSlot) return null;
  try {
    return await decompressSavePayload(sramSlot.payloadBase64);
  } catch {
    return null;
  }
}

export async function markSaveSlotSynced(slotId: string): Promise<void> {
  try {
    const db = await openLocalDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SAVES, "readwrite");
      const store = tx.objectStore(STORE_SAVES);
      const getReq = store.get(slotId);
      getReq.onsuccess = () => {
        const rec = getReq.result as SaveSlotRecord | undefined;
        if (rec) {
          rec.syncedToCloud = true;
          store.put(rec);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore offline error
  }
}

export async function recordPlaySession(
  item: Omit<PlayHistoryItem, "lastPlayedAt" | "totalSecondsPlayed">,
  addedSeconds: number
): Promise<PlayHistoryItem> {
  const fallbackRecord: PlayHistoryItem = {
    ...item,
    lastPlayedAt: new Date().toISOString(),
    totalSecondsPlayed: Math.max(0, Math.round(addedSeconds)),
  };
  try {
    const db = await openLocalDb();
    const updated = await new Promise<PlayHistoryItem>((resolve, reject) => {
      const tx = db.transaction(STORE_HISTORY, "readwrite");
      const store = tx.objectStore(STORE_HISTORY);
      const getReq = store.get(item.gameId);
      let finalRecord: PlayHistoryItem = fallbackRecord;
      getReq.onsuccess = () => {
        const prev = getReq.result as PlayHistoryItem | undefined;
        finalRecord = {
          ...item,
          lastPlayedAt: new Date().toISOString(),
          totalSecondsPlayed:
            (prev?.totalSecondsPlayed ?? 0) + Math.max(0, Math.round(addedSeconds)),
        };
        store.put(finalRecord);
      };
      tx.oncomplete = () => resolve(finalRecord);
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return updated;
  } catch {
    return fallbackRecord;
  }
}

export async function listContinuePlaying(limit = 12): Promise<PlayHistoryItem[]> {
  try {
    const db = await openLocalDb();
    const all = await new Promise<PlayHistoryItem[]>((resolve, reject) => {
      const tx = db.transaction(STORE_HISTORY, "readonly");
      const req = tx.objectStore(STORE_HISTORY).getAll();
      req.onsuccess = () => resolve((req.result as PlayHistoryItem[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return all
      .sort((a, b) => b.lastPlayedAt.localeCompare(a.lastPlayedAt))
      .slice(0, limit);
  } catch {
    return [];
  }
}

export async function getFavoriteGameIds(): Promise<Set<string>> {
  try {
    const db = await openLocalDb();
    const all = await new Promise<Array<{ gameId: string }>>((resolve, reject) => {
      const tx = db.transaction(STORE_FAVORITES, "readonly");
      const req = tx.objectStore(STORE_FAVORITES).getAll();
      req.onsuccess = () => resolve((req.result as Array<{ gameId: string }>) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return new Set(all.map((x) => x.gameId));
  } catch {
    return new Set();
  }
}

export async function toggleFavoriteGame(gameId: string): Promise<boolean> {
  const db = await openLocalDb();
  let isFavNow = false;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_FAVORITES, "readwrite");
    const store = tx.objectStore(STORE_FAVORITES);
    const getReq = store.get(gameId);
    getReq.onsuccess = () => {
      if (getReq.result) {
        store.delete(gameId);
        isFavNow = false;
      } else {
        store.put({ gameId, addedAt: new Date().toISOString() });
        isFavNow = true;
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  return isFavNow;
}

export async function saveControllerProfile(
  profile: ControllerBindingProfile
): Promise<void> {
  const db = await openLocalDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PROFILES, "readwrite");
    tx.objectStore(STORE_PROFILES).put(profile);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadControllerProfile(
  profileId: string
): Promise<ControllerBindingProfile | null> {
  try {
    const db = await openLocalDb();
    const res = await new Promise<ControllerBindingProfile | null>((resolve, reject) => {
      const tx = db.transaction(STORE_PROFILES, "readonly");
      const req = tx.objectStore(STORE_PROFILES).get(profileId);
      req.onsuccess = () => resolve((req.result as ControllerBindingProfile) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return res;
  } catch {
    return null;
  }
}

export async function listAllControllerProfiles(): Promise<ControllerBindingProfile[]> {
  try {
    const db = await openLocalDb();
    const all = await new Promise<ControllerBindingProfile[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PROFILES, "readonly");
      const req = tx.objectStore(STORE_PROFILES).getAll();
      req.onsuccess = () =>
        resolve((req.result as ControllerBindingProfile[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return all;
  } catch {
    return [];
  }
}

export async function storeCustomBiosInVault(
  consoleId: ConsoleId,
  fileName: string,
  bytes: Uint8Array
): Promise<void> {
  const db = await openLocalDb();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_BIOS, "readwrite");
    tx.objectStore(STORE_BIOS).put({
      consoleId,
      fileName,
      bytes: copy,
      updatedAt: new Date().toISOString(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function getCustomBiosBlobUrl(
  consoleId: ConsoleId
): Promise<{ blobUrl: string; fileName: string } | null> {
  try {
    const db = await openLocalDb();
    const rec = await new Promise<{
      consoleId: ConsoleId;
      fileName: string;
      bytes: Uint8Array;
    } | null>((resolve, reject) => {
      const tx = db.transaction(STORE_BIOS, "readonly");
      const req = tx.objectStore(STORE_BIOS).get(consoleId);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!rec) return null;
    const copy = new Uint8Array(rec.bytes.byteLength);
    copy.set(rec.bytes);
    const blob = new Blob([copy], { type: "application/octet-stream" });
    return { blobUrl: URL.createObjectURL(blob), fileName: rec.fileName };
  } catch {
    return null;
  }
}
