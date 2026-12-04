import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";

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
      "Accept-Ranges, Content-Range, Content-Length, ETag, Content-Type, Cross-Origin-Resource-Policy",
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
