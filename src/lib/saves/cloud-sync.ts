import type { ConsoleId, SaveSlotRecord } from "@/types/library";
import {
  decompressSavePayload,
  getFavoriteGameIds,
  listAllControllerProfiles,
  listContinuePlaying,
  listSaveSlotsForGame,
  markSaveSlotSynced,
  saveSlotToIndexedDb,
} from "./indexeddb-store";

export interface CloudSyncStatus {
  configured: boolean;
  authenticated: boolean;
  provider: "supabase-postgres-rls" | "offline-indexeddb";
  lastSyncedAt: string | null;
}

/**
 * Queries `/api/cloud/status` and gracefully reports Offline-First IndexedDB mode
 * when Supabase / PostgreSQL env vars have not been filled yet.
 */
export async function fetchCloudSyncStatus(authToken?: string | null): Promise<CloudSyncStatus> {
  try {
    const res = await fetch("/api/cloud/status", {
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
    });
    if (!res.ok) {
      return {
        configured: false,
        authenticated: false,
        provider: "offline-indexeddb",
        lastSyncedAt: null,
      };
    }
    return (await res.json()) as CloudSyncStatus;
  } catch {
    return {
      configured: false,
      authenticated: false,
      provider: "offline-indexeddb",
      lastSyncedAt: null,
    };
  }
}

/**
 * Pushes a local IndexedDB Save Slot to `/api/cloud/saves` when Cloud Sync is active.
 */
export async function pushSaveSlotToCloud(
  slot: SaveSlotRecord,
  authToken?: string | null
): Promise<boolean> {
  if (!authToken) return false;
  try {
    const res = await fetch("/api/cloud/saves", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(slot),
    });
    if (res.ok) {
      await markSaveSlotSynced(slot.id);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Pulls newer Cloud Save Slots from `/api/cloud/saves` into local IndexedDB (bidirectional sync).
 */
export async function pullCloudSavesForGame(
  gameId: string,
  authToken?: string | null
): Promise<SaveSlotRecord[]> {
  if (!authToken) return listSaveSlotsForGame(gameId);
  try {
    const res = await fetch(`/api/cloud/saves?gameId=${encodeURIComponent(gameId)}`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!res.ok) return listSaveSlotsForGame(gameId);
    const data = (await res.json()) as {
      configured?: boolean;
      slots?: Array<{
        slot_key: string;
        game_id: string;
        console_id: ConsoleId;
        slot_index: number;
        save_kind: SaveSlotRecord["kind"];
        label: string;
        screenshot_data_url: string | null;
        payload_base64: string;
        updated_at: string;
      }>;
    };
    if (!data.configured || !Array.isArray(data.slots)) {
      return listSaveSlotsForGame(gameId);
    }

    const localByKey = new Map(
      (await listSaveSlotsForGame(gameId)).map((s) => [`${s.kind}:${s.slotIndex}`, s])
    );

    for (const remote of data.slots) {
      const key = `${remote.save_kind}:${remote.slot_index}`;
      const existing = localByKey.get(key);
      if (!existing || remote.updated_at > existing.updatedAt) {
        const rawBytes = await decompressSavePayload(remote.payload_base64);
        const saved = await saveSlotToIndexedDb({
          gameId: remote.game_id,
          consoleId: remote.console_id,
          slotIndex: remote.slot_index,
          kind: remote.save_kind,
          label: remote.label,
          bytes: rawBytes,
          screenshotDataUrl: remote.screenshot_data_url,
        });
        await markSaveSlotSynced(saved.id);
      }
    }

    return listSaveSlotsForGame(gameId);
  } catch {
    return listSaveSlotsForGame(gameId);
  }
}

export async function pushLibraryProfileToCloud(authToken?: string | null): Promise<boolean> {
  if (!authToken) return false;
  try {
    const [favSet, history, controllerProfiles] = await Promise.all([
      getFavoriteGameIds(),
      listContinuePlaying(50),
      listAllControllerProfiles(),
    ]);
    const favorites = Array.from(favSet);
    const res = await fetch("/api/cloud/profile", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        favorites,
        history,
        controllerProfiles,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
