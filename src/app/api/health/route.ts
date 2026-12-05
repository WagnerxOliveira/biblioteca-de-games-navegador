import { NextResponse } from "next/server";
import { getLibraryCatalog } from "@/lib/catalog/load-catalog";
import { isCloudDbConfigured } from "@/lib/db/supabase-server";
import { getR2ConfigFromEnv } from "@/lib/storage/r2-client";

export async function GET(): Promise<NextResponse> {
  const catalog = getLibraryCatalog();
  const r2 = getR2ConfigFromEnv();
  const r2PublicUrl = process.env.NEXT_PUBLIC_R2_PUBLIC_URL?.trim() || null;
  const cloudPublishedGames = catalog.games.filter(
    (g) => g.playable && Boolean(g.cloudMedia)
  ).length;

  return NextResponse.json(
    {
      status: "ok",
      platform: "Biblioteca de Games Navegador",
      isolationHeaders: {
        coop: "same-origin",
        coep: "credentialless",
        corp: "cross-origin",
      },
      storagePlane: r2PublicUrl
        ? "cloudflare-r2-cdn"
        : r2
          ? "cloudflare-r2-s3"
          : process.env.VERCEL && cloudPublishedGames > 0
            ? "github-releases-range-206"
            : "local-hybrid-range-206",
      cloudDatabaseConfigured: isCloudDbConfigured(),
      catalog: {
        generatedAt: catalog.generatedAt,
        totalPhysicalFilesScanned: catalog.totalPhysicalFilesScanned,
        totalPlayableGames: catalog.totalPlayableGames,
        cloudPublishedGames,
        activeConsoles: catalog.activeConsoles,
        anomaliesDetected: catalog.anomalies.length,
      },
    },
    {
      headers: {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "credentialless",
        "Cross-Origin-Resource-Policy": "cross-origin",
      },
    }
  );
}
