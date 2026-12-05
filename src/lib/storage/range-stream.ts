import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import type { CloudMediaDescriptor } from "@/types/library";

export interface ByteRangeSpec {
  start: number;
  end: number;
}

export type RangeParseOutcome =
  | { kind: "none" }
  | { kind: "satisfiable"; range: ByteRangeSpec }
  | { kind: "unsatisfiable" };

/**
 * Parses an RFC 9110 `Range: bytes=...` header against a known resource byte size.
 * Supports `start-end`, `start-`, and suffix `-length` specifications.
 */
export function parseHttpByteRange(
  rangeHeader: string | null,
  totalSize: number
): RangeParseOutcome {
  if (!rangeHeader || !rangeHeader.trim()) {
    return { kind: "none" };
  }

  const trimmed = rangeHeader.trim();
  if (!trimmed.toLowerCase().startsWith("bytes=")) {
    return { kind: "unsatisfiable" };
  }

  if (totalSize <= 0) {
    return { kind: "unsatisfiable" };
  }

  // Take primary range spec (single-part 206 response)
  const spec = (trimmed.slice(6).split(",")[0] ?? "").trim();
  const dashIdx = spec.indexOf("-");
  if (dashIdx === -1) {
    return { kind: "unsatisfiable" };
  }

  const startStr = spec.slice(0, dashIdx).trim();
  const endStr = spec.slice(dashIdx + 1).trim();

  if (startStr === "" && endStr === "") {
    return { kind: "unsatisfiable" };
  }

  // Suffix range: `bytes=-65536` (last N bytes)
  if (startStr === "") {
    const suffixLength = Number(endStr);
    if (!Number.isInteger(suffixLength) || suffixLength <= 0) {
      return { kind: "unsatisfiable" };
    }
    const start = Math.max(0, totalSize - suffixLength);
    return {
      kind: "satisfiable",
      range: { start, end: totalSize - 1 },
    };
  }

  const start = Number(startStr);
  if (!Number.isInteger(start) || start < 0 || start >= totalSize) {
    return { kind: "unsatisfiable" };
  }

  if (endStr === "") {
    return {
      kind: "satisfiable",
      range: { start, end: totalSize - 1 },
    };
  }

  const parsedEnd = Number(endStr);
  if (!Number.isInteger(parsedEnd) || parsedEnd < start) {
    return { kind: "unsatisfiable" };
  }

  const end = Math.min(parsedEnd, totalSize - 1);
  return {
    kind: "satisfiable",
    range: { start, end },
  };
}

export function resolveBinaryMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".iso":
      return "application/x-iso9660-image";
    case ".chd":
      return "application/x-chd-disc";
    case ".zip":
      return "application/zip";
    case ".7z":
      return "application/x-7z-compressed";
    case ".rar":
      return "application/vnd.rar";
    case ".m3u":
      return "audio/x-mpegurl; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}

export function buildStreamingCorsHeaders(extra: Record<string, string> = {}): Headers {
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range, If-Range, If-None-Match, Content-Type",
    "Access-Control-Expose-Headers":
      "Accept-Ranges, Content-Range, Content-Length, Content-Disposition, ETag, Content-Type, Cross-Origin-Resource-Policy",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Cache-Control": "public, max-age=3600, must-revalidate",
    ...extra,
  });
  return headers;
}

function createWebStreamFromFileSlice(
  filePath: string,
  start: number,
  end: number
): ReadableStream<Uint8Array> {
  let nodeStream: ReturnType<typeof createReadStream> | null = null;

  return new ReadableStream<Uint8Array>({
    start(controller) {
      nodeStream = createReadStream(filePath, {
        start,
        end,
        highWaterMark: 256 * 1024,
      });

      nodeStream.on("data", (chunk: Buffer | string) => {
        const bytes =
          typeof chunk === "string"
            ? new TextEncoder().encode(chunk)
            : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
        controller.enqueue(bytes);
      });

      nodeStream.on("end", () => {
        controller.close();
      });

      nodeStream.on("error", (err) => {
        controller.error(err);
      });
    },
    cancel() {
      if (nodeStream) {
        nodeStream.destroy();
        nodeStream = null;
      }
    },
  });
}

/**
 * Serves a local binary ROM/ISO/CHD file with full RFC 9110 HTTP 206 Partial Content,
 * ETag, If-Range, HEAD support, and 416 Range Not Satisfiable handling.
 */
export async function serveLocalFileWithRange(
  filePath: string,
  request: Request,
  downloadFileName?: string
): Promise<Response> {
  const fileStat = await stat(filePath);
  const totalSize = fileStat.size;
  const etag = `"${totalSize.toString(16)}-${Math.trunc(fileStat.mtimeMs).toString(16)}"`;
  const contentType = resolveBinaryMimeType(downloadFileName ?? filePath);
  const safeName = encodeURIComponent(downloadFileName ?? path.basename(filePath));

  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch && ifNoneMatch === etag && !request.headers.get("range")) {
    return new Response(null, {
      status: 304,
      headers: buildStreamingCorsHeaders({ ETag: etag }),
    });
  }

  const ifRange = request.headers.get("if-range");
  const rawRangeHeader =
    ifRange && ifRange !== etag ? null : request.headers.get("range");

  const parsedRange = parseHttpByteRange(rawRangeHeader, totalSize);

  if (parsedRange.kind === "unsatisfiable") {
    return new Response(null, {
      status: 416,
      headers: buildStreamingCorsHeaders({
        ETag: etag,
        "Content-Range": `bytes */${totalSize}`,
      }),
    });
  }

  if (parsedRange.kind === "satisfiable") {
    const { start, end } = parsedRange.range;
    const chunkLength = end - start + 1;
    const headers = buildStreamingCorsHeaders({
      "Content-Type": contentType,
      "Content-Length": String(chunkLength),
      "Content-Range": `bytes ${start}-${end}/${totalSize}`,
      "Content-Disposition": `inline; filename*=UTF-8''${safeName}`,
      ETag: etag,
    });

    if (request.method === "HEAD") {
      return new Response(null, { status: 206, headers });
    }

    const body = createWebStreamFromFileSlice(filePath, start, end);
    return new Response(body, { status: 206, headers });
  }

  // Full 200 OK response (still advertising Accept-Ranges: bytes)
  const headers = buildStreamingCorsHeaders({
    "Content-Type": contentType,
    "Content-Length": String(totalSize),
    "Content-Disposition": `inline; filename*=UTF-8''${safeName}`,
    ETag: etag,
  });

  if (request.method === "HEAD" || totalSize === 0) {
    return new Response(null, { status: 200, headers });
  }

  const body = createWebStreamFromFileSlice(filePath, 0, totalSize - 1);
  return new Response(body, { status: 200, headers });
}

interface CachedSignedUrl {
  signedUrl: string;
  expiresAtMs: number;
}

const signedReleaseUrlCache = new Map<string, CachedSignedUrl>();
const SIGNED_URL_TTL_MS = 4 * 60 * 1000;

function normalizeNativeAbortSignal(
  signal?: AbortSignal | null
): AbortSignal | undefined {
  return signal && signal instanceof AbortSignal ? signal : undefined;
}

async function resolveUpstreamAssetUrl(
  canonicalUrl: string,
  signal?: AbortSignal
): Promise<string> {
  const now = Date.now();
  const hit = signedReleaseUrlCache.get(canonicalUrl);
  if (hit && hit.expiresAtMs > now) {
    return hit.signedUrl;
  }

  const nativeSignal = normalizeNativeAbortSignal(signal);
  try {
    const redirectProbe = await fetch(canonicalUrl, {
      method: "HEAD",
      redirect: "manual",
      ...(nativeSignal ? { signal: nativeSignal } : {}),
    });
    const loc = redirectProbe.headers.get("location");
    if (
      (redirectProbe.status === 301 ||
        redirectProbe.status === 302 ||
        redirectProbe.status === 307 ||
        redirectProbe.status === 308) &&
      loc
    ) {
      const resolved = new URL(loc, canonicalUrl).toString();
      signedReleaseUrlCache.set(canonicalUrl, {
        signedUrl: resolved,
        expiresAtMs: now + SIGNED_URL_TTL_MS,
      });
      return resolved;
    }
  } catch {
    // Fallback to direct follow-redirect fetch
  }

  return canonicalUrl;
}

async function fetchRemotePartRangeResponse(
  canonicalPartUrl: string,
  localStart: number,
  localEnd: number,
  signal?: AbortSignal
): Promise<Response> {
  const rangeHdr = `bytes=${localStart}-${localEnd}`;
  const nativeSignal = normalizeNativeAbortSignal(signal);
  const targetUrl = await resolveUpstreamAssetUrl(canonicalPartUrl, nativeSignal);

  let res = await fetch(targetUrl, {
    method: "GET",
    headers: { Range: rangeHdr },
    redirect: "follow",
    ...(nativeSignal ? { signal: nativeSignal } : {}),
  });

  if (
    targetUrl !== canonicalPartUrl &&
    (res.status === 401 || res.status === 403 || res.status === 404)
  ) {
    signedReleaseUrlCache.delete(canonicalPartUrl);
    res = await fetch(canonicalPartUrl, {
      method: "GET",
      headers: { Range: rangeHdr },
      redirect: "follow",
      ...(nativeSignal ? { signal: nativeSignal } : {}),
    });
  }

  return res;
}

function createWebStreamFromRemoteParts(
  parts: readonly { url: string; sizeBytes: number }[],
  globalStart: number,
  globalEnd: number,
  signal?: AbortSignal
): ReadableStream<Uint8Array> {
  // Precompute exact overlapping slices across parts in O(P)
  const plan: Array<{ url: string; localStart: number; localEnd: number }> = [];
  let cursor = 0;
  for (const part of parts) {
    const partStart = cursor;
    const partEnd = cursor + part.sizeBytes - 1;
    cursor += part.sizeBytes;

    if (partEnd < globalStart) continue;
    if (partStart > globalEnd) break;

    plan.push({
      url: part.url,
      localStart: Math.max(0, globalStart - partStart),
      localEnd: Math.min(part.sizeBytes - 1, globalEnd - partStart),
    });
  }

  let stepIdx = 0;
  let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let fallbackSkipRemaining = 0;
  let remainingForStep = 0;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (true) {
        if (!activeReader) {
          const step = plan[stepIdx];
          if (!step) {
            controller.close();
            return;
          }
          stepIdx++;
          remainingForStep = step.localEnd - step.localStart + 1;

          const upstream = await fetchRemotePartRangeResponse(
            step.url,
            step.localStart,
            step.localEnd,
            signal
          );

          if (!upstream.ok && upstream.status !== 206) {
            controller.error(
              new Error(`Upstream cloud media HTTP ${upstream.status}`)
            );
            return;
          }

          if (!upstream.body) {
            controller.error(new Error("Empty upstream cloud media body"));
            return;
          }

          // If upstream ignored Range and returned 200 OK, skip localStart bytes defensively
          fallbackSkipRemaining = upstream.status === 200 ? step.localStart : 0;
          activeReader = upstream.body.getReader();
        }

        const { done, value } = await activeReader.read();
        if (done || !value) {
          await activeReader.cancel().catch(() => {});
          activeReader = null;
          continue;
        }

        let chunk = value;
        if (fallbackSkipRemaining > 0) {
          if (chunk.byteLength <= fallbackSkipRemaining) {
            fallbackSkipRemaining -= chunk.byteLength;
            continue;
          }
          chunk = chunk.subarray(fallbackSkipRemaining);
          fallbackSkipRemaining = 0;
        }

        if (chunk.byteLength > remainingForStep) {
          chunk = chunk.subarray(0, remainingForStep);
        }

        remainingForStep -= chunk.byteLength;
        if (chunk.byteLength > 0) {
          controller.enqueue(chunk);
        }

        if (remainingForStep <= 0) {
          await activeReader.cancel().catch(() => {});
          activeReader = null;
        }
        return;
      }
    },
    async cancel() {
      if (activeReader) {
        await activeReader.cancel().catch(() => {});
        activeReader = null;
      }
    },
  });
}

/**
 * Serves cloud-published ROM/ISO/BIN/PBP/CHD media (including multi-part > 2 GiB
 * GitHub Release assets) with full RFC 9110 HTTP 206 Partial Content Range streaming,
 * zero full-file memory buffering, and instant O(1) HEAD responses.
 */
export async function serveCloudMediaWithRange(
  cloudMedia: CloudMediaDescriptor,
  request: Request,
  downloadFileName?: string
): Promise<Response> {
  const totalSize = cloudMedia.totalBytes;
  const stampHex = Buffer.from(cloudMedia.uploadedAt || "v1")
    .toString("hex")
    .slice(0, 12);
  const etag = `"cm-${totalSize.toString(16)}-${stampHex}"`;
  const effectiveName = downloadFileName ?? cloudMedia.fileName;
  const contentType = resolveBinaryMimeType(effectiveName);
  const safeName = encodeURIComponent(effectiveName);

  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch && ifNoneMatch === etag && !request.headers.get("range")) {
    return new Response(null, {
      status: 304,
      headers: buildStreamingCorsHeaders({ ETag: etag }),
    });
  }

  const ifRange = request.headers.get("if-range");
  const rawRangeHeader =
    ifRange && ifRange !== etag ? null : request.headers.get("range");

  const parsedRange = parseHttpByteRange(rawRangeHeader, totalSize);

  if (parsedRange.kind === "unsatisfiable") {
    return new Response(null, {
      status: 416,
      headers: buildStreamingCorsHeaders({
        ETag: etag,
        "Content-Range": `bytes */${totalSize}`,
      }),
    });
  }

  if (parsedRange.kind === "satisfiable") {
    const { start, end } = parsedRange.range;
    const chunkLength = end - start + 1;
    const headers = buildStreamingCorsHeaders({
      "Content-Type": contentType,
      "Content-Length": String(chunkLength),
      "Content-Range": `bytes ${start}-${end}/${totalSize}`,
      "Content-Disposition": `inline; filename*=UTF-8''${safeName}`,
      ETag: etag,
    });

    if (request.method === "HEAD") {
      return new Response(null, { status: 206, headers });
    }

    const body = createWebStreamFromRemoteParts(
      cloudMedia.parts,
      start,
      end,
      request.signal
    );
    return new Response(body, { status: 206, headers });
  }

  const headers = buildStreamingCorsHeaders({
    "Content-Type": contentType,
    "Content-Length": String(totalSize),
    "Content-Disposition": `inline; filename*=UTF-8''${safeName}`,
    ETag: etag,
  });

  if (request.method === "HEAD" || totalSize === 0) {
    return new Response(null, { status: 200, headers });
  }

  const body = createWebStreamFromRemoteParts(
    cloudMedia.parts,
    0,
    totalSize - 1,
    request.signal
  );
  return new Response(body, { status: 200, headers });
}
