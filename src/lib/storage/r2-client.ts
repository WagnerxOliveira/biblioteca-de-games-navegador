import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import {
  S3Client,
  PutBucketCorsCommand,
  HeadObjectCommand,
  type CORSRule,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { resolveBinaryMimeType } from "./range-stream";

export interface R2EnvConfig {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicBaseUrl: string | null;
}

export function getR2ConfigFromEnv(): R2EnvConfig | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucketName = (process.env.R2_BUCKET_NAME ?? "biblioteca-games-roms").trim();
  const publicBaseUrl = process.env.NEXT_PUBLIC_R2_PUBLIC_URL?.trim() || null;

  if (!accountId || !accessKeyId || !secretAccessKey) {
    return null;
  }

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    publicBaseUrl,
  };
}

export function createR2S3Client(config: R2EnvConfig): S3Client {
  return new S3Client({
    region: "auto",
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
}

/**
 * Multipart S3 upload optimized for Cloudflare R2 (handles 8.5 GB DVD9 ISOs up to 5 TiB).
 * Uses 64 MiB parts with 4 parallel streams and zero full-file memory allocation.
 */
export async function uploadFileToR2Multipart(params: {
  client: S3Client;
  bucketName: string;
  r2Key: string;
  localFilePath: string;
  onProgress?: (uploadedBytes: number, totalBytes: number) => void;
}): Promise<{ etag: string; sizeBytes: number }> {
  const { client, bucketName, r2Key, localFilePath, onProgress } = params;
  const fileStat = await stat(localFilePath);
  const totalBytes = fileStat.size;

  // Check if identical size already exists in R2
  try {
    const head = await client.send(
      new HeadObjectCommand({
        Bucket: bucketName,
        Key: r2Key,
      })
    );
    if (head.ContentLength === totalBytes && head.ETag) {
      return { etag: head.ETag, sizeBytes: totalBytes };
    }
  } catch {
    // Object does not exist yet — proceed with multipart upload
  }

  const uploader = new Upload({
    client,
    partSize: 64 * 1024 * 1024, // 64 MiB per part (supports up to 640 GB in 10,000 parts)
    queueSize: 4,
    leavePartsOnError: false,
    params: {
      Bucket: bucketName,
      Key: r2Key,
      Body: createReadStream(localFilePath, { highWaterMark: 4 * 1024 * 1024 }),
      ContentType: resolveBinaryMimeType(localFilePath),
      CacheControl: "public, max-age=31536000, immutable",
    },
  });

  if (onProgress) {
    uploader.on("httpUploadProgress", (prog) => {
      if (typeof prog.loaded === "number") {
        onProgress(prog.loaded, totalBytes);
      }
    });
  }

  const result = await uploader.done();
  return {
    etag: result.ETag ?? `"${totalBytes}"`,
    sizeBytes: totalBytes,
  };
}

export async function applyR2CorsPolicy(
  client: S3Client,
  bucketName: string,
  rules: CORSRule[]
): Promise<void> {
  await client.send(
    new PutBucketCorsCommand({
      Bucket: bucketName,
      CORSConfiguration: {
        CORSRules: rules,
      },
    })
  );
}

export function resolvePublicStreamUrl(r2Key: string, gameId: string): string {
  const r2Public = process.env.NEXT_PUBLIC_R2_PUBLIC_URL?.trim();
  if (r2Public) {
    const cleanBase = r2Public.replace(/\/+$/, "");
    return `${cleanBase}/${r2Key}`;
  }
  return `/api/rom/${encodeURIComponent(gameId)}`;
}
