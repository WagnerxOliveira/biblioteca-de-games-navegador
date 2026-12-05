import { NextResponse } from "next/server";
import { findGameByIdOrSlug } from "@/lib/catalog/load-catalog";
import { checkRateLimit } from "@/lib/db/rate-limit";
import {
  createAuthenticatedSupabaseClient,
  isCloudDbConfigured,
} from "@/lib/db/supabase-server";
import { ProfileSyncSchema } from "@/lib/db/validation";

export async function POST(request: Request): Promise<NextResponse> {
  const caller =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local-client";
  const rl = checkRateLimit(`profile:post:${caller}`, 25, 0.5);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Rate limit excedido." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = ProfileSyncSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Payload de perfil inválido.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  if (!isCloudDbConfigured()) {
    return NextResponse.json(
      { configured: false, storedLocallyOnly: true },
      { status: 202 }
    );
  }

  const supabase = createAuthenticatedSupabaseClient(
    request.headers.get("authorization")
  );
  if (!supabase) {
    return NextResponse.json({ error: "Serviço indisponível." }, { status: 503 });
  }

  const { data: authData, error: authErr } = await supabase.auth.getUser();
  if (authErr || !authData.user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const userId = authData.user.id;
  const favSet = new Set(parsed.data.favorites);
  const historyGameIds = new Set(parsed.data.history.map((h) => h.gameId));
  const nowIso = new Date().toISOString();

  if (parsed.data.history.length > 0) {
    const rows = parsed.data.history.map((h) => ({
      user_id: userId,
      game_id: h.gameId,
      console_id: h.consoleId,
      title: h.title,
      cover_url: h.coverUrl,
      is_favorite: favSet.has(h.gameId),
      total_seconds_played: h.totalSecondsPlayed,
      last_played_at: h.lastPlayedAt,
      updated_at: nowIso,
    }));
    const { error } = await supabase
      .from("player_library_state")
      .upsert(rows, { onConflict: "user_id,game_id" });
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
  }

  const favoriteOnlyRows = parsed.data.favorites
    .filter((favId) => !historyGameIds.has(favId))
    .map((favId) => {
      const catEntry = findGameByIdOrSlug(favId);
      if (!catEntry) return null;
      return {
        user_id: userId,
        game_id: catEntry.id,
        console_id: catEntry.consoleId,
        title: catEntry.title,
        cover_url: catEntry.coverUrl,
        is_favorite: true,
        updated_at: nowIso,
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);

  if (favoriteOnlyRows.length > 0) {
    const { error } = await supabase
      .from("player_library_state")
      .upsert(favoriteOnlyRows, { onConflict: "user_id,game_id" });
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
  }

  if (parsed.data.controllerProfiles.length > 0) {
    const profileRows = parsed.data.controllerProfiles.map((p) => ({
      user_id: userId,
      profile_id: p.id,
      name: p.name,
      console_id: p.consoleId,
      preset_kind: p.presetKind,
      keyboard_map: p.keyboardMap,
      gamepad_map: p.gamepadMap,
      touch_scale: p.touchScale,
      touch_opacity: p.touchOpacity,
      haptics_enabled: p.hapticsEnabled,
      updated_at: p.updatedAt,
    }));
    const { error } = await supabase
      .from("player_controller_profiles")
      .upsert(profileRows, { onConflict: "user_id,profile_id" });
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
  }

  return NextResponse.json({ ok: true, syncedAt: new Date().toISOString() });
}
