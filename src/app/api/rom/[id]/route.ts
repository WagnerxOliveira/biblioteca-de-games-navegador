import { access } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { findGameByIdOrSlug } from "@/lib/catalog/load-catalog";
import { resolveExpectedStreamFileName } from "@/lib/emulation/stream-url";
import {
  buildStreamingCorsHeaders,
  serveCloudMediaWithRange,
  serveLocalFileWithRange,
} from "@/lib/storage/range-stream";
import {
  joinRuntimePath,
  resolveRuntimeLocalRomsRoot,
} from "@/lib/storage/runtime-root";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: buildStreamingCorsHeaders(),
  });
}

export async function HEAD(
  request: Request,
  context: { params: Promise<{ id: string; filename?: string }> }
): Promise<Response> {
  return handleRomStreamRequest(request, context);
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; filename?: string }> }
): Promise<Response> {
  return handleRomStreamRequest(request, context);
}

export async function handleRomStreamRequest(
  request: Request,
  context: { params: Promise<{ id: string; filename?: string }> }
): Promise<Response> {
  const { id, filename } = await context.params;
  const entry = findGameByIdOrSlug(id);

  if (!entry) {
    return NextResponse.json(
      { code: "GAME_NOT_FOUND", error: `Jogo '${id}' não encontrado no catálogo.` },
      { status: 404, headers: buildStreamingCorsHeaders() }
    );
  }

  if (!entry.playable) {
    return NextResponse.json(
      {
        code: "QUARANTINED_ASSET",
        error:
          entry.quarantineReason ??
          "Arquivo bloqueado pela auditoria de segurança por não ser uma ROM válida.",
      },
      { status: 403, headers: buildStreamingCorsHeaders() }
    );
  }

  const url = new URL(request.url);

  // Dynamic `.m3u` playlist endpoint for multi-disc PlayStation titles
  if (
    (url.searchParams.get("m3u") === "1" || filename?.toLowerCase().endsWith(".m3u")) &&
    entry.discs.length > 0
  ) {
    const r2PublicBase = process.env.NEXT_PUBLIC_R2_PUBLIC_URL?.trim();
    const lines = entry.discs.map((d) => {
      if (r2PublicBase) {
        return `${r2PublicBase.replace(/\/+$/, "")}/${d.r2Key}`;
      }
      const discFile = resolveExpectedStreamFileName(entry, d.discNumber);
      return `${url.origin}/api/rom/${encodeURIComponent(entry.id)}/${encodeURIComponent(discFile)}?disc=${d.discNumber}`;
    });
    const m3uBody = `${lines.join("\n")}\n`;
    return new Response(request.method === "HEAD" ? null : m3uBody, {
      status: 200,
      headers: buildStreamingCorsHeaders({
        "Content-Type": "audio/x-mpegurl; charset=utf-8",
        "Content-Length": String(Buffer.byteLength(m3uBody, "utf8")),
      }),
    });
  }

  const rawDiscParam = url.searchParams.get("disc");
  const parsedDisc = rawDiscParam !== null ? Number(rawDiscParam) : 1;
  if (!Number.isInteger(parsedDisc) || parsedDisc < 1) {
    return NextResponse.json(
      {
        code: "INVALID_DISC_NUMBER",
        error: "Parâmetro 'disc' inválido; informe um número inteiro >= 1.",
      },
      { status: 400, headers: buildStreamingCorsHeaders() }
    );
  }
  const discParam = parsedDisc;

  if (
    rawDiscParam !== null &&
    discParam > 1 &&
    entry.discs.length > 0 &&
    !entry.discs.some((d) => d.discNumber === discParam)
  ) {
    return NextResponse.json(
      {
        code: "DISC_NOT_FOUND",
        error: `Disco ${discParam} não encontrado para '${entry.title}'.`,
      },
      { status: 404, headers: buildStreamingCorsHeaders() }
    );
  }

  const discMember =
    entry.discs.find((d) => d.discNumber === discParam) ?? entry.discs[0];
  const targetRelPath = discMember?.relativePath ?? entry.relativePath;
  const targetR2Key = discMember?.r2Key ?? entry.r2Key;
  const targetCloudMedia =
    discMember?.cloudMedia ?? (discParam === 1 ? entry.cloudMedia : undefined);

  // 1. Production Cloudflare R2 CDN Plane (Preserves HTTP 206 Range via 307 Redirect)
  const r2PublicBase = process.env.NEXT_PUBLIC_R2_PUBLIC_URL?.trim();
  if (r2PublicBase) {
    const cleanBase = r2PublicBase.replace(/\/+$/, "");
    const cdnUrl = `${cleanBase}/${targetR2Key}`;
    return NextResponse.redirect(cdnUrl, {
      status: 307,
      headers: buildStreamingCorsHeaders(),
    });
  }

  // 2. Local / Hybrid Development Plane (Direct HTTP 206 Partial Content from Workspace)
  const workspaceRoot = joinRuntimePath(resolveRuntimeLocalRomsRoot());

  // Prevent path traversal outside workspaceRoot
  const rawCandidate = joinRuntimePath(workspaceRoot, targetRelPath);
  if (!rawCandidate.toLowerCase().startsWith(workspaceRoot.toLowerCase())) {
    return NextResponse.json(
      { code: "INVALID_PATH", error: "Caminho fora do workspace." },
      { status: 400, headers: buildStreamingCorsHeaders() }
    );
  }

  // Prefer already-normalized .iso/.chd/.bin/.pbp inside `.normalized-media/` if available!
  try {
    const normCheckDir = joinRuntimePath(
      workspaceRoot,
      ".normalized-media",
      entry.consoleId,
      entry.slug
    );
    if (await fileExists(normCheckDir)) {
      const { normalizeEntryForStreaming } = await import("@/lib/scanner/normalizer");
      const norm = await normalizeEntryForStreaming(workspaceRoot, entry, discParam);
      if (await fileExists(norm.outputFilePath)) {
        return serveLocalFileWithRange(
          norm.outputFilePath,
          request,
          path.basename(norm.outputFilePath)
        );
      }
    }
  } catch {
    // Fall back to raw archive below
  }

  // Auto-normalize PS1 `.7z`, `.rar`, or `.bin.ecm` (< 750 MB) on local disk so browser never stalls on JS LZMA!
  if (
    (await fileExists(rawCandidate)) &&
    entry.consoleId === "ps1" &&
    entry.sizeBytes < 750 * 1024 * 1024 &&
    (entry.containerFormat === "7z" ||
      entry.containerFormat === "rar4" ||
      entry.containerFormat === "rar5" ||
      entry.innerExtension === ".bin.ecm")
  ) {
    try {
      const { normalizeEntryForStreaming } = await import("@/lib/scanner/normalizer");
      const norm = await normalizeEntryForStreaming(workspaceRoot, entry, discParam);
      return serveLocalFileWithRange(
        norm.outputFilePath,
        request,
        path.basename(norm.outputFilePath)
      );
    } catch {
      // Fallback to raw candidate
    }
  }

  if (await fileExists(rawCandidate)) {
    const cleanDownloadName = path
      .basename(rawCandidate)
      .replace(/\s+(\.[a-z0-9]+)$/i, "$1");
    return serveLocalFileWithRange(rawCandidate, request, cleanDownloadName);
  }

  // 3. Automatic Split-Plane Cloud Media (GitHub Releases HTTP 206 Range & Multi-Part Streamer)
  if (targetCloudMedia && targetCloudMedia.parts.length > 0) {
    const downloadFile =
      filename && !filename.toLowerCase().endsWith(".m3u")
        ? filename
        : resolveExpectedStreamFileName(entry, discParam);
    return serveCloudMediaWithRange(targetCloudMedia, request, downloadFile);
  }

  return NextResponse.json(
    {
      code: "R2_NOT_CONFIGURED",
      error:
        "Binário ainda não publicado na nuvem para este título. Execute 'npm run sync:games -- --upload-cloud --commit --push', configure NEXT_PUBLIC_R2_PUBLIC_URL ou carregue o arquivo local no Player.",
      r2Key: targetR2Key,
    },
    { status: 404, headers: buildStreamingCorsHeaders() }
  );
}
