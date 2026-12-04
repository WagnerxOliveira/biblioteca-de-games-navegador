import { NextResponse } from "next/server";
import {
  createAuthenticatedSupabaseClient,
  isCloudDbConfigured,
} from "@/lib/db/supabase-server";

export async function GET(request: Request): Promise<NextResponse> {
  if (!isCloudDbConfigured()) {
    return NextResponse.json({
      configured: false,
      authenticated: false,
      provider: "offline-indexeddb",
      lastSyncedAt: null,
    });
  }

  const authHeader = request.headers.get("authorization");
  const supabase = createAuthenticatedSupabaseClient(authHeader);
  if (!supabase || !authHeader) {
    return NextResponse.json({
      configured: true,
      authenticated: false,
      provider: "supabase-postgres-rls",
      lastSyncedAt: null,
    });
  }

  const { data } = await supabase.auth.getUser();
  return NextResponse.json({
    configured: true,
    authenticated: Boolean(data.user),
    provider: "supabase-postgres-rls",
    lastSyncedAt: new Date().toISOString(),
  });
}
