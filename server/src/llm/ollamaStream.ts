import { StringDecoder } from "node:string_decoder";
import { FoundationError } from "../acpqe/contracts.js";

const LIMIT = 32 * 1024 * 1024;
const OPEN = "<think>";
/** Exclude explicit reasoning blocks and an unfinished opening tag from the display. */
export function visibleAnswer(raw: string): string {
  let text = raw.replace(/<think>[\s\S]*?<\/think>/gi, "");
  const open = text.toLowerCase().indexOf(OPEN);
  if (open >= 0) text = text.slice(0, open);
  for (let n = OPEN.length - 1; n > 0; n -= 1) {
    if (text.toLowerCase().endsWith(OPEN.slice(0, n))) { text = text.slice(0, -n); break; }
  }
  return text.trim();
}

export class OllamaNdjson {
  private decoder = new StringDecoder("utf8");
  private buffer = "";
  private content = "";
  private emitted = "";
  private bytes = 0;
  private terminal: Record<string, unknown> | null = null;
  constructor(private readonly onSnapshot: (text: string) => void) {}
  private line(line: string): void {
    if (!line.trim()) return;
    if (this.terminal) throw new FoundationError("OLLAMA_STREAM_PROTOCOL_ERROR");
    let data: Record<string, unknown>;
    try {
      const parsed = JSON.parse(line);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
      data = parsed as Record<string, unknown>;
    } catch { throw new FoundationError("OLLAMA_STREAM_PROTOCOL_ERROR"); }
    if (data.error) throw new FoundationError("OLLAMA_API_ERROR");
    const message = data.message as Record<string, unknown> | undefined;
    if (typeof message?.content === "string") this.content += message.content;
    const visible = visibleAnswer(this.content);
    if (visible !== this.emitted) { this.emitted = visible; this.onSnapshot(visible); }
    if (data.done === true) this.terminal = data;
  }
  push(chunk: Buffer): void {
    this.bytes += chunk.byteLength;
    if (this.bytes > LIMIT) throw new FoundationError("OLLAMA_RESPONSE_TOO_LARGE");
    this.buffer += this.decoder.write(chunk);
    let split: number;
    while ((split = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, split);
      this.buffer = this.buffer.slice(split + 1);
      this.line(line);
    }
  }
  finish(): Record<string, unknown> {
    this.buffer += this.decoder.end();
    if (this.buffer.trim()) this.line(this.buffer);
    if (!this.terminal) throw new FoundationError("OLLAMA_STREAM_INCOMPLETE");
    return { ...this.terminal, message: { content: visibleAnswer(this.content) } };
  }
}
