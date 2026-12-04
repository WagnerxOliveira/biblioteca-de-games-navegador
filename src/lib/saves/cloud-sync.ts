import type { SaveSlotRecord } from "@/types/library";
import {
  getFavoriteGameIds,
  listContinuePlaying,
  markSaveSlotSynced,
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

export async function pushLibraryProfileToCloud(authToken?: string | null): Promise<boolean> {
  if (!authToken) return false;
  try {
    const favorites = Array.from(await getFavoriteGameIds());
    const history = await listContinuePlaying(50);
    const res = await fetch("/api/cloud/profile", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        favorites,
        history,
        controllerProfiles: [],
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
