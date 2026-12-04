import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { promisify } from "node:util";
import path from "node:path";

const execFileAsync = promisify(execFile);

const MAX_GIT_FILE_BYTES = 50 * 1024 * 1024; // 50 MiB strict ceiling (half of GitHub's 100 MiB limit)
const FORBIDDEN_ROM_EXTENSIONS = new Set([
  ".nes",
  ".smc",
  ".sfc",
  ".fig",
  ".gba",
  ".gb",
  ".gbc",
  ".bin",
  ".cue",
  ".iso",
  ".chd",
  ".pbp",
  ".ecm",
  ".cso",
  ".7z",
  ".rar",
  ".zip",
  ".exe",
]);

export async function verifyGitRepositorySafety(repoRoot: string): Promise<{
  checkedFiles: number;
  violations: string[];
}> {
  const { stdout } = await execFileAsync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard"],
    { cwd: repoRoot, maxBuffer: 16 * 1024 * 1024 }
  );

  const files = stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  const violations: string[] = [];

  for (const rel of files) {
    const ext = path.extname(rel).toLowerCase();
    if (FORBIDDEN_ROM_EXTENSIONS.has(ext)) {
      violations.push(`Extensão binária de ROM proibida no Git: ${rel}`);
      continue;
    }

    try {
      const fullPath = path.join(repoRoot, rel);
      const st = await stat(fullPath);
      if (st.size > MAX_GIT_FILE_BYTES) {
        violations.push(
          `Arquivo excede teto de segurança de 50 MB (${(st.size / 1024 ** 2).toFixed(2)} MB): ${rel}`
        );
      }
    } catch {
      // Deleted working-tree file
    }
  }

  return { checkedFiles: files.length, violations };
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase().endsWith("verify-git-safety.ts");

if (isDirectRun) {
  verifyGitRepositorySafety(process.cwd())
    .then(({ checkedFiles, violations }) => {
      if (violations.length > 0) {
        console.error("[verify:git-safety] VIOLAÇÕES ENCONTRADAS:");
        for (const v of violations) console.error(`  - ${v}`);
        process.exit(1);
      }
      console.log(
        `[verify:git-safety] OK! ${checkedFiles} arquivos verificados — zero ROMs binárias e zero arquivos > 50 MB.`
      );
    })
    .catch((err: unknown) => {
      console.error("[verify:git-safety] Erro:", err);
      process.exit(1);
    });
}
