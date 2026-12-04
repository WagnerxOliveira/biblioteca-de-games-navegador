import { access } from "node:fs/promises";
import { NextResponse } from "next/server";
import { findGameByIdOrSlug } from "@/lib/catalog/load-catalog";
import { normalizeEntryForStreaming } from "@/lib/scanner/normalizer";
import {
  joinRuntimePath,
  resolveRuntimeLocalRomsRoot,
} from "@/lib/storage/runtime-root";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const { id } = await context.params;
  const entry = findGameByIdOrSlug(id);

  if (!entry || !entry.playable) {
    return NextResponse.json(
      { error: "Jogo inválido ou indisponível para normalização." },
      { status: 404 }
    );
  }

  const workspaceRoot = joinRuntimePath(resolveRuntimeLocalRomsRoot());
  const sourcePath = joinRuntimePath(workspaceRoot, entry.relativePath);

  try {
    await access(sourcePath);
  } catch {
    return NextResponse.json(
      {
        error:
          "Extração sob demanda disponível apenas com acesso ao disco local (localhost). Em produção, normalize via 'npm run sync:games -- --normalize --upload-r2'.",
      },
      { status: 400 }
    );
  }

  try {
    const result = await normalizeEntryForStreaming(workspaceRoot, entry);
    return NextResponse.json({
      ok: true,
      format: result.format,
      sizeBytes: result.sizeBytes,
      cached: result.cached,
      streamUrl: `/api/rom/${encodeURIComponent(entry.id)}?ready=1`,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Falha ao normalizar imagem de disco.",
      },
      { status: 500 }
    );
  }
}
