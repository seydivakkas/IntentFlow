/**
 * IntentFlow (ACPQE-2B) Node.js Server Entrypoint.
 * Loopback-only (127.0.0.1). Serves /v1 API and built React Studio SPA.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveProjectRoot(): string {
  // Works both from server/src/index.ts (tsx) and server/dist/server/src/index.js (compiled)
  let dir = __dirname;
  for (let i = 0; i < 6; i += 1) {
    if (fs.existsSync(path.join(dir, "config.example.json")) && fs.existsSync(path.join(dir, "memory", "migrations", "001.sql"))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

async function main(): Promise<void> {
  const root = resolveProjectRoot();
  const localCfg = path.join(root, "config.local.json");
  const defaultCfg = path.join(root, "config.example.json");
  const configPath = process.env.INTENTFLOW_CONFIG
    ? path.resolve(process.env.INTENTFLOW_CONFIG)
    : fs.existsSync(localCfg)
      ? localCfg
      : defaultCfg;

  const portEnv = process.env.INTENTFLOW_PORT;
  const port = portEnv && /^\d+$/.test(portEnv) ? Number(portEnv) : 3001;

  const { app, service } = await createApp({
    configPath,
    port,
    webDistDir: path.join(root, "web", "dist"),
  });

  let stopping=false;
  const shutdown = async (): Promise<void> => {
    if(stopping)return;stopping=true;service.beginShutdown();
    const watchdog=setTimeout(()=>{console.error("Studio shutdown deadline exceeded; recovery on restart");process.exit(1);},15_000);watchdog.unref();
    try{await app.close();clearTimeout(watchdog);process.exitCode=0;}catch{clearTimeout(watchdog);process.exitCode=1;}
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await app.listen({ host: "127.0.0.1", port });
  const cfg = service.getConfig();
  console.log(
    `IntentFlow Node.js Studio listening on http://127.0.0.1:${port} | provider=${cfg.MODEL_PROVIDER} | model=${cfg.active_model_name || "-"} | loaded=${cfg.model_loaded}`,
  );
}

main().catch((err) => {
  console.error("Failed to start IntentFlow Node.js server:", err);
  process.exit(1);
});
