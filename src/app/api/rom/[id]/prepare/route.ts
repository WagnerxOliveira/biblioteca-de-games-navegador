import { access } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { findGameByIdOrSlug } from "@/lib/catalog/load-catalog";
import {
  joinRuntimePath,
  resolveRuntimeLocalRomsRoot,
} from "@/lib/storage/runtime-root";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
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

  const url = new URL(request.url);
  const rawDisc = url.searchParams.get("disc");
  const discParam = rawDisc !== null ? Number(rawDisc) : 1;
  if (!Number.isInteger(discParam) || discParam < 1) {
    return NextResponse.json(
      { code: "INVALID_DISC_NUMBER", error: "Parâmetro 'disc' inválido." },
      { status: 400 }
    );
  }

  if (
    rawDisc !== null &&
    entry.discs.length > 0 &&
    !entry.discs.some((d) => d.discNumber === discParam)
  ) {
    return NextResponse.json(
      {
        code: "DISC_NOT_FOUND",
        error: `Disco ${discParam} não encontrado para '${entry.title}'.`,
      },
      { status: 404 }
    );
  }

  const discMember =
    entry.discs.find((d) => d.discNumber === discParam) ?? entry.discs[0];
  const workspaceRoot = joinRuntimePath(resolveRuntimeLocalRomsRoot());
  const sourcePath = joinRuntimePath(
    workspaceRoot,
    discMember?.relativePath ?? entry.relativePath
  );

  try {
    await access(sourcePath);
  } catch {
    return NextResponse.json(
      {
        error:
          "Extração sob demanda disponível apenas com acesso ao disco local (localhost). Em produção, normalize via 'npm run sync:games -- --normalize --upload-cloud'.",
      },
      { status: 400 }
    );
  }

  try {
    const { normalizeEntryForStreaming } = await import("@/lib/scanner/normalizer");
    const result = await normalizeEntryForStreaming(workspaceRoot, entry, discParam);
    const outFileName = path.basename(result.outputFilePath);
    const discQuery = discParam > 1 ? `&disc=${discParam}` : "";
    return NextResponse.json({
      ok: true,
      format: result.format,
      sizeBytes: result.sizeBytes,
      cached: result.cached,
      streamUrl: `/api/rom/${encodeURIComponent(entry.id)}/${encodeURIComponent(outFileName)}?ready=1${discQuery}`,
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
