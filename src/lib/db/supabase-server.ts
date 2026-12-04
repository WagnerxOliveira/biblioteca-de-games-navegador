import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export function isCloudDbConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()
  );
}

/**
 * Creates a request-scoped Supabase client forwarding the caller's Bearer JWT
 * so PostgreSQL Row-Level Security (`auth.uid() = user_id`) is strictly enforced.
 * Returns `null` gracefully when Cloud Sync env vars are not yet configured.
 */
export function createAuthenticatedSupabaseClient(
  authorizationHeader: string | null
): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) {
    return null;
  }

  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      headers: authorizationHeader ? { Authorization: authorizationHeader } : {},
    },
  });
}
