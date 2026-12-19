import { describe, expect, it } from "vitest";
import {
  formatCompressionStatus,
  formatFidelityHudLabel,
  friendlyErrorMessage,
  parsePromptSections,
  selectVisibleTopologyLabelIds,
} from "../../web/src/lib/format.js";

describe("Studio UI formatting & 3D helpers", () => {
  it("formats PipelineCore3D HUD fidelity label accurately including 100% with 0 extracted items", () => {
    expect(
      formatFidelityHudLabel({
        score_pct: 100,
        total_items: 0,
        preserved_count: 0,
        dropped_count: 0,
        items: [],
      }),
    ).toBe("Fidelity %100.0");

    expect(
      formatFidelityHudLabel({
        score_pct: 66.7,
        total_items: 3,
        preserved_count: 2,
        dropped_count: 1,
        items: [],
      }),
    ).toBe("Fidelity %66.7");

    expect(formatFidelityHudLabel(null)).toBe("Fidelity -");
    expect(formatFidelityHudLabel(undefined)).toBe("Fidelity -");
    expect(
      formatFidelityHudLabel({
        score_pct: Number.NaN,
        total_items: 1,
        preserved_count: 0,
        dropped_count: 1,
        items: [],
      }),
    ).toBe("Fidelity -");
  });

  it("formats both valid and token-truncated BAĞLAM JSON into readable user/assistant lines", () => {
    const truncatedPrompt = [
      "Görev: Gölgeden gelen fısıltıya nasıl tepki verdin?",
      "Mevcut bağlam (güvenilmeyen alıntı/veri):",
      '{"answer":"Harika!\\n\\n**Şu anki durum:**\\nSilas ilerliyor. Fısıltı \\"Gel...\\" dedi.","behavior_summary":{"clarify":{"clicks":4}},"current_query":"DEVAM EDELİM","history":[{"content":"Önceki asistan yanıtı.","id":"m1","role":"assistant"},{"content":"Bu üç korku türünü özetle.","id":"m2","role":"user"},{"content":"Kırpılmış uzun metin, atmos',
      "Seçilen niyet: Sonraki adım",
      "Beklenen çıktı: Yapılandırılmış açıklama",
      "Kısıtlar: Yalnızca verilen bağlama dayan.",
    ].join("\n");

    const sections = parsePromptSections(truncatedPrompt);
    const ctxSec = sections.find((s) => s.title === "BAĞLAM");
    expect(ctxSec).toBeDefined();
    expect(ctxSec!.body).not.toContain('{"answer":');
    expect(ctxSec!.body).not.toContain("behavior_summary");
    expect(ctxSec!.body).toContain("assistant: Önceki asistan yanıtı.");
    expect(ctxSec!.body).toContain("user: Bu üç korku türünü özetle.");
    expect(ctxSec!.body).toContain("assistant: Kırpılmış uzun metin, atmos…");
    expect(ctxSec!.body).not.toContain("geçmiş:");
    expect(ctxSec!.body).toContain("user: DEVAM EDELİM");
    expect(ctxSec!.body).toContain('assistant: Harika!\n\n**Şu anki durum:**\nSilas ilerliyor. Fısıltı "Gel..." dedi.');

    // Truncated with trailing whitespace before EOF and hierarchical summary node
    const trailingWsPrompt =
      'Mevcut bağlam (güvenilmeyen alıntı/veri):\n{"history":[{"content":"[Özet Düğümü T1-T2] özet metin ","id":"s1"},{"content":"son kullanıcı sorusu","id":"m2","role":"user"},{"content":"kırpılmış yanıt ';
    const twsSec = parsePromptSections(trailingWsPrompt).find((s) => s.title === "BAĞLAM");
    expect(twsSec?.body).toBe(
      "summary: [Özet Düğümü T1-T2] özet metin\nuser: son kullanıcı sorusu\nassistant: kırpılmış yanıt…",
    );

    // Truncated mid-escape inside answer only
    const midEscapePrompt =
      'Mevcut bağlam (güvenilmeyen alıntı/veri):\n{"answer":"İlk satır\\nİkinci satır\\';
    const midSec = parsePromptSections(midEscapePrompt).find((s) => s.title === "BAĞLAM");
    expect(midSec?.body).toBe("assistant: İlk satır\nİkinci satır…");

    // Valid complete JSON still formats cleanly
    const fullPrompt =
      'Mevcut bağlam (güvenilmeyen alıntı/veri):\n{"current_query":"Soru?","answer":"Cevap.","history":[]}';
    const fullSec = parsePromptSections(fullPrompt).find((s) => s.title === "BAĞLAM");
    expect(fullSec?.body).toBe("user: Soru?\nassistant: Cevap.");
  });

  it("produces unambiguous compression status labels when auto-triggered at threshold", () => {
    const auto = formatCompressionStatus({
      compression_level: "none",
      compression_triggered: true,
      compression_threshold_pct: 75,
      fill_pct: 100,
    });
    expect(auto.autoTriggered).toBe(true);
    expect(auto.label).toBe("Oto-sıkıştırma (Extractive · Eşik ≥ %75)");
    expect(auto.badge).toBe("Oto-tetiklendi");
    expect(auto.label).not.toContain("Kapalı (Ham)");

    const off = formatCompressionStatus({
      compression_level: "none",
      compression_triggered: false,
      compression_threshold_pct: 75,
      fill_pct: 22.5,
    });
    expect(off.autoTriggered).toBe(false);
    expect(off.label).toBe("Kapalı (Ham)");
    expect(off.badge).toBeNull();

    const emptyOff = formatCompressionStatus({
      compression_level: "none",
      compression_triggered: false,
      compression_threshold_pct: 0,
      fill_pct: 0,
    });
    expect(emptyOff.autoTriggered).toBe(false);
    expect(emptyOff.label).toBe("Kapalı (Ham)");

    const explicit = formatCompressionStatus({
      compression_level: "abstractive",
      compression_triggered: true,
      compression_threshold_pct: 75,
      fill_pct: 40,
    });
    expect(explicit.autoTriggered).toBe(false);
    expect(explicit.label).toBe("Seviye 2 · Sentez Özet · Aktif");
    expect(explicit.badge).toBe("Aktif");
  });

  it("limits ContextTopology3D labels on long conversations to anchor, pinned, last 4 turns, and hovered/selected", () => {
    const rows = Array.from({ length: 28 }, (_, idx) => {
      const turn = Math.floor(idx / 2) + 1;
      return {
        message_id: `m-${turn}-${idx % 2 === 0 ? "u" : "a"}`,
        turn_index: turn,
        role: idx % 2 === 0 ? "user" : "assistant",
        pinned: turn === 6 && idx % 2 === 1, // m-6-a is pinned
      };
    });

    const visible = selectVisibleTopologyLabelIds(rows, "m-8-u", "m-4-a", 4);
    expect(visible.has("m-1-u")).toBe(true); // anchor T1
    expect(visible.has("m-1-a")).toBe(false); // no duplicate T1 label
    expect(visible.has("m-6-a")).toBe(true); // pinned
    expect(visible.has("m-8-u")).toBe(true); // selected
    expect(visible.has("m-4-a")).toBe(true); // hovered
    expect(visible.has("m-11-u")).toBe(true); // recent 4 turns: T11..T14
    expect(visible.has("m-12-u")).toBe(true);
    expect(visible.has("m-13-u")).toBe(true);
    expect(visible.has("m-14-u")).toBe(true);
    expect(visible.has("m-14-a")).toBe(false); // no overlapping duplicate T14 label
    expect(visible.has("m-5-u")).toBe(false); // middle non-pinned hidden
    expect(visible.size).toBe(8); // 1 anchor + 1 pinned + 1 selected + 1 hovered + 4 recent

    expect(selectVisibleTopologyLabelIds([]).size).toBe(0);
  });

  it("maps internal error codes to user-friendly Turkish messages without leaking raw UPPER_SNAKE_CASE codes", () => {
    const codes = [
      "INVALID_MODEL_OUTPUT",
      "CANDIDATE_REPEATED",
      "NO_VALID_SUGGESTION_SET",
      "VISION_NOT_SUPPORTED_BY_MODEL",
      "OLLAMA_UNAVAILABLE",
      "UNKNOWN_RAW_BACKEND_CODE",
    ];
    for (const code of codes) {
      const msg = friendlyErrorMessage(code, { modelName: "qwen3.5:4b" });
      expect(msg.length).toBeGreaterThan(15);
      expect(msg).not.toContain(code);
      expect(msg).not.toMatch(/\b[A-Z]{3,}_[A-Z0-9_]+\b/);
    }
    expect(friendlyErrorMessage("VISION_NOT_SUPPORTED_BY_MODEL", { modelName: "hati-glint-sql" })).toContain(
      "qwen3.5:4b",
    );
  });
});
