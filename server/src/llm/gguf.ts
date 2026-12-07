/**
 * Local models/*.gguf directory scanner and safe GGUF adapter.
 * Never fabricates responses when GGUF native runtime is unavailable.
 */
import fs from "node:fs";
import path from "node:path";
import type { LoadMetrics, LocalModelItem, RuntimeConfigData } from "../../../shared/types.js";
import { FoundationError } from "../acpqe/contracts.js";
import { resolveSafeModelFile } from "../config.js";
import { fallbackTokenize } from "./ollama.js";
import type { ChatMessage, GenerationResult, ModelAdapter } from "./types.js";

function walkGguf(dir: string, rootModelsDir: string, out: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isSymbolicLink()) continue;
    if (ent.isDirectory()) {
      walkGguf(full, rootModelsDir, out);
    } else if (ent.isFile() && ent.name.toLowerCase().endsWith(".gguf")) {
      const resolved = path.resolve(full);
      const rel = path.relative(rootModelsDir, resolved);
      if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
        out.push(resolved);
      }
    }
  }
}

export function listLocalGgufFiles(projectRoot: string, activeRelPath: string, isGgufProvider: boolean): LocalModelItem[] {
  const modelsDir = path.resolve(projectRoot, "models");
  if (!fs.existsSync(modelsDir)) return [];
  try {
    if (fs.lstatSync(modelsDir).isSymbolicLink() || !fs.statSync(modelsDir).isDirectory()) {
      return [];
    }
  } catch {
    return [];
  }
  const files: string[] = [];
  walkGguf(modelsDir, modelsDir, files);
  files.sort();

  const items: LocalModelItem[] = [];
  for (const resolved of files) {
    try {
      const st = fs.statSync(resolved);
      const rel = "models/" + path.relative(modelsDir, resolved).split(path.sep).join("/");
      items.push({
        provider: "gguf",
        name: path.basename(resolved, path.extname(resolved)),
        path: rel,
        size_bytes: st.size,
        modified_at: st.mtime.toISOString().slice(0, 19),
        active: isGgufProvider && rel === activeRelPath,
      });
    } catch {
      continue;
    }
  }
  return items;
}

export class LocalGgufModel implements ModelAdapter {
  public readonly root: string;
  public settings: RuntimeConfigData;
  private loaded = false;
  public loadError: string | null = null;
  public loadMetrics: LoadMetrics | null = null;

  constructor(root: string, settings: RuntimeConfigData) {
    this.root = path.resolve(root);
    this.settings = settings;
    this.probe();
  }

  public get isLoaded(): boolean {
    return this.loaded;
  }

  public probe(): void {
    try {
      const resolved = resolveSafeModelFile(this.root, this.settings.MODEL_PATH);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        this.loaded = false;
        this.loadError = "MODEL_FILE_NOT_FOUND";
        this.loadMetrics = null;
        return;
      }
      // In pure Node.js without native llama.cpp binding, report honestly rather than faking
      this.loaded = false;
      this.loadError = "GGUF_NATIVE_RUNTIME_UNAVAILABLE_USE_OLLAMA";
      this.loadMetrics = {
        provider: "gguf",
        size_bytes: fs.statSync(resolved).size,
      };
    } catch (err) {
      this.loaded = false;
      this.loadError = err instanceof FoundationError ? err.message : "INVALID_MODEL_PATH";
      this.loadMetrics = null;
    }
  }

  public tokenize(text: string): number[] {
    return fallbackTokenize(text);
  }

  public async generate(_messages: ChatMessage[]): Promise<GenerationResult> {
    this.probe();
    throw new FoundationError(this.loadError ?? "MODEL_NOT_LOADED");
  }

  public close(): void {
    this.loaded = false;
  }
}
