import path from "node:path";

/**
 * Resolves the local physical ROM workspace directory strictly at runtime
 * without triggering Turbopack / @vercel/nft static file tracing over 95 GB of local ROMs.
 */
export function resolveRuntimeLocalRomsRoot(): string {
  const fromEnv = process.env["LOCAL_ROMS_ROOT_DIR"]?.trim();
  if (fromEnv) return fromEnv;
  const cwdFn = process["cwd"].bind(process);
  return cwdFn();
}

export function joinRuntimePath(...segments: string[]): string {
  const resolveFn = path["resolve"].bind(path);
  return resolveFn(...segments);
}
