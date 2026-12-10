import { describe, expect, it } from "vitest";
import { OllamaNdjson, visibleAnswer } from "../src/llm/ollamaStream.js";

describe("Ollama native NDJSON", () => {
  it("handles UTF-8 byte boundaries, reasoning fragments and real snapshots before done", () => {
    const snapshots: string[] = [];
    const parser = new OllamaNdjson((text) => snapshots.push(text));
    const frames = [{message:{content:"<thi"}},{message:{content:"nk>hidden</think>Türk"}},{message:{content:"çe"}},{done:true,done_reason:"stop",eval_count:2}];
    const bytes = Buffer.from(frames.map((f) => JSON.stringify(f) + "\n").join(""));
    for (const byte of bytes) parser.push(Buffer.from([byte]));
    expect(snapshots).toEqual(["Türk", "Türkçe"]);
    expect(parser.finish()).toMatchObject({ done: true, eval_count: 2, message: { content: "Türkçe" } });
    expect(visibleAnswer("Answer<think>secret")).toBe("Answer");
  });
  it("rejects incomplete streams and malformed frames", () => {
    const p = new OllamaNdjson(() => {});
    p.push(Buffer.from('{"message":{"content":"partial"}}\n'));
    expect(() => p.finish()).toThrow("OLLAMA_STREAM_INCOMPLETE");
    const q = new OllamaNdjson(() => {});
    expect(() => q.push(Buffer.from("not-json\n"))).toThrow("OLLAMA_STREAM_PROTOCOL_ERROR");
  });
});
