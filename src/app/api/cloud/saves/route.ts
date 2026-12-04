import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/db/rate-limit";
import {
  createAuthenticatedSupabaseClient,
  isCloudDbConfigured,
} from "@/lib/db/supabase-server";
import { SaveUploadSchema } from "@/lib/db/validation";

function getCallerKey(request: Request): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "local-client"
  );
}

export async function GET(request: Request): Promise<NextResponse> {
  const rl = checkRateLimit(`saves:get:${getCallerKey(request)}`, 60, 1);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Rate limit excedido." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  if (!isCloudDbConfigured()) {
    return NextResponse.json({ configured: false, slots: [] });
  }

  const supabase = createAuthenticatedSupabaseClient(
    request.headers.get("authorization")
  );
  if (!supabase) {
    return NextResponse.json({ configured: false, slots: [] });
  }

  const { data: authData, error: authErr } = await supabase.auth.getUser();
  if (authErr || !authData.user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const url = new URL(request.url);
  const gameId = url.searchParams.get("gameId");

  let query = supabase
    .from("player_save_slots")
    .select("*")
    .eq("user_id", authData.user.id)
    .order("slot_index", { ascending: true });

  if (gameId) {
    query = query.eq("game_id", gameId);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ configured: true, slots: data ?? [] });
}

export async function POST(request: Request): Promise<NextResponse> {
  const rl = checkRateLimit(`saves:post:${getCallerKey(request)}`, 20, 0.5);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Rate limit excedido." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  let bodyUnknown: unknown;
  try {
    bodyUnknown = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  const parsed = SaveUploadSchema.safeParse(bodyUnknown);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Payload de Save inválido.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  if (!isCloudDbConfigured()) {
    return NextResponse.json(
      {
        configured: false,
        storedLocallyOnly: true,
        message: "Banco na nuvem não configurado; save permanece seguro no IndexedDB.",
      },
      { status: 202 }
    );
  }

  const supabase = createAuthenticatedSupabaseClient(
    request.headers.get("authorization")
  );
  if (!supabase) {
    return NextResponse.json({ error: "Cliente Cloud indisponível." }, { status: 503 });
  }

  const { data: authData, error: authErr } = await supabase.auth.getUser();
  if (authErr || !authData.user) {
    return NextResponse.json({ error: "Autenticação necessária para Cloud Sync." }, { status: 401 });
  }

  const v = parsed.data;
  const { error } = await supabase.from("player_save_slots").upsert(
    {
      user_id: authData.user.id,
      slot_key: v.id,
      game_id: v.gameId,
      console_id: v.consoleId,
      slot_index: v.slotIndex,
      save_kind: v.kind,
      label: v.label,
      byte_length: v.byteLength,
      checksum_sha256: v.checksumSha256,
      screenshot_data_url: v.screenshotDataUrl ?? null,
      payload_base64: v.payloadBase64,
      updated_at: v.updatedAt,
    },
    { onConflict: "user_id,game_id,slot_index,save_kind" }
  );

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, syncedAt: new Date().toISOString() });
}
