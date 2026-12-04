import { readFile } from "node:fs/promises";
import path from "node:path";
import type { CORSRule } from "@aws-sdk/client-s3";
import {
  applyR2CorsPolicy,
  createR2S3Client,
  getR2ConfigFromEnv,
} from "../src/lib/storage/r2-client";

async function main(): Promise<void> {
  const corsJsonPath = path.resolve(process.cwd(), "cors-r2.json");
  const raw = await readFile(corsJsonPath, "utf8");
  const rules = JSON.parse(raw) as CORSRule[];

  const cfg = getR2ConfigFromEnv();
  if (!cfg) {
    console.log(
      "[r2:configure-cors] Variáveis R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY não definidas."
    );
    console.log(
      `[r2:configure-cors] Política validada em ${corsJsonPath} (${rules.length} regra(s) pronta(s) para aplicar via S3 SDK ou 'wrangler r2 bucket cors set ${process.env.R2_BUCKET_NAME ?? "biblioteca-games-roms"} --file cors-r2.json').`
    );
    return;
  }

  const client = createR2S3Client(cfg);
  await applyR2CorsPolicy(client, cfg.bucketName, rules);
  console.log(
    `[r2:configure-cors] CORS cirúrgico (Range 206 + ETag + CORP) aplicado ao bucket '${cfg.bucketName}' com sucesso!`
  );
}

main().catch((err: unknown) => {
  console.error("[r2:configure-cors] Falha ao configurar CORS:", err);
  process.exit(1);
});
