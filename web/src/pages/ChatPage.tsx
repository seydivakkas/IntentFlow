import React, { useEffect, useRef, useState } from "react";
import {
  RefreshCw,
  Send,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Pin,
  Mic,
  MicOff,
  ImagePlus,
  Wand2,
  FileText,
  Volume2,
  Square,
  X,
} from "lucide-react";
import type { RankedSuggestionCard, SuggestionStyle, TruncationInfo } from "@shared/types";
import { LiveInspector } from "../components/LiveInspector";
import { SuggestionCard } from "../components/SuggestionCard";
import { useStudio, type SugViewMode } from "../context/StudioContext";
import { api, LocalApiError, newRequestKey } from "../lib/api";
import { describeMicError, describeSpeechError, encodeMonoWavBase64 } from "../lib/audio";
import {
  backendMode,
  dash,
  findPrediction,
  findSnapshot,
  latestMetrics,
  modelDisplayName,
} from "../lib/format";

export const ChatPage: React.FC = () => {
  const {
    apiOk,
    apiError,
    health,
    config,
    cid,
    conversationData,
    analysis,
    exportData,
    busy,
    busyLabel,
    setBusyState,
    refreshAll,
    refreshConversation,
    inspectorOpen,
    setInspectorOpen,
    setInspectorTab,
    sugView,
    setSugView,
    showScores,
    showPromptBanner,
    pinnedSuggestionIds,
    setPinnedSuggestionIds,
    setPreviewPrompt,
    draftEditText,
    setDraftEditText,
    draftEditOpen,
    setDraftEditOpen,
    lastConsent,
    setLastConsent,
    setPage,
    showToast,
  } = useStudio();

  const [input, setInput] = useState("");
  const [newConvOpen, setNewConvOpen] = useState(false);
  const [newConsent, setNewConsent] = useState(lastConsent);
  const [fbPrompt, setFbPrompt] = useState<{ card: RankedSuggestionCard; rating: 1 | -1 } | null>(null);
  const [showJsonTrace, setShowJsonTrace] = useState(false);

  // Modern composer states: + menu, image/file attachments, image-gen mode, voice dictation & TTS
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [attachedImages, setAttachedImages] = useState<Array<{ id: string; name: string; dataUrl: string }>>([]);
  const [imageGenMode, setImageGenMode] = useState(false);
  const [generatedImages, setGeneratedImages] = useState<
    Array<{ id: string; prompt: string; dataUrl: string; model: string }>
  >([]);
  const [listening, setListening] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [streamingUserText, setStreamingUserText] = useState<string | null>(null);
  const [streamingAssistantText, setStreamingAssistantText] = useState<string>("");
  const [streamingStageNote, setStreamingStageNote] = useState<string | null>(null);
  const [streamingTruncation, setStreamingTruncation] = useState<TruncationInfo | null>(null);

  const plusWrapRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const audioRecorderRef = useRef<{ stop: () => Promise<void>; abort: () => void } | null>(null);

  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextHeight = Math.min(Math.max(el.scrollHeight, 54), 380);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > 380 ? "auto" : "hidden";
  }, [input]);

  useEffect(() => {
    if (!plusMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (plusWrapRef.current && !plusWrapRef.current.contains(e.target as Node)) {
        setPlusMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [plusMenuOpen]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      audioRecorderRef.current?.abort();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const mName = apiOk ? modelDisplayName(config, health) : "-";
  const provLbl = apiOk && config ? config.MODEL_PROVIDER.toUpperCase() : "-";
  const modeLbl = apiOk ? backendMode(config) : "-";
  const latest = conversationData?.latest ?? null;
  const messages = conversationData?.messages ?? [];
  const enabled = Boolean(conversationData?.conversation?.consent);
  const pinnedMsgSet = new Set(analysis?.pinned_message_ids ?? []);
  const latestRunMeta = latestMetrics(latest?.model_runs);

  const snap = findSnapshot(exportData, latest?.turn_id);
  const pred = findPrediction(exportData, snap?.id);
  const activeIntent = pred?.data?.next_intent ?? pred?.data?.current ?? null;

  const createNewConversation = async () => {
    setBusyState(true, "Yeni konuşma oluşturuluyor...");
    try {
      const created = await api.createConversation(newConsent);
      setLastConsent(newConsent);
      setPinnedSuggestionIds([]);
      setPreviewPrompt(null);
      setDraftEditOpen(false);
      setFbPrompt(null);
      setNewConvOpen(false);
      await refreshAll(created.id);
      showToast("Yeni konuşma oluşturuldu.");
    } catch (err) {
      showToast(`Hata: ${err instanceof LocalApiError ? err.code : "LOCAL_API_ERROR"}`);
    } finally {
      setBusyState(false);
    }
  };

  const sendUserQuery = async (text: string) => {
    const clean = text.trim();
    if (imageGenMode) {
      if (!clean || busy) return;
      setBusyState(true, "Yerel model ile görüntü oluşturuluyor...");
      try {
        const res = await api.generateImage(clean);
        const raw = res.image_base64.startsWith("data:")
          ? res.image_base64
          : `data:image/png;base64,${res.image_base64}`;
        setGeneratedImages((prev) => [
          ...prev,
          { id: newRequestKey(), prompt: clean, dataUrl: raw, model: res.model },
        ]);
        setInput("");
        setImageGenMode(false);
        showToast(`Görüntü oluşturuldu (${res.model}).`);
      } catch (err) {
        const code = err instanceof LocalApiError ? err.code : "IMAGE_GEN_ERROR";
        if (code === "IMAGE_GEN_MODEL_NOT_INSTALLED") {
          showToast(
            "Yerel Ollama'da görüntü üretme modeli yüklü değil (örn. ollama pull x/z-image-turbo).",
          );
        } else {
          showToast(`Görüntü oluşturulamadı: ${code}`);
        }
      } finally {
        setBusyState(false);
      }
      return;
    }

    const queryToSend = clean || (attachedImages.length > 0 ? "Bu görseli analiz et ve açıkla." : "");
    if (!cid || !queryToSend || busy) return;
    const imgs = attachedImages.map((img) => img.dataUrl);
    setPreviewPrompt(null);
    setInput("");
    setAttachedImages([]);
    setStreamingUserText(queryToSend);
    setStreamingAssistantText("");
    setStreamingStageNote(`${mName} yanıt üretiyor...`);
    setBusyState(true, `${mName} yanıt üretiyor...`);
    try {
      await api.sendMessageStream(
        cid,
        queryToSend,
        newRequestKey(),
        {
          onToken: (delta) => {
            setStreamingAssistantText((prev) => prev + delta);
          },
          onAnswer: (payload) => {
            setStreamingAssistantText(payload.assistant_text);
            if (payload.truncation?.truncated) {
              setStreamingTruncation(payload.truncation);
            }
            setStreamingStageNote("Yanıt hazır; takip önerileri arka planda hazırlanıyor...");
            setBusyState(true, "Yanıt hazır; takip önerileri hazırlanıyor...");
          },
        },
        imgs.length > 0 ? imgs : undefined,
      );
      await refreshAll(cid);
    } catch (err) {
      const code = err instanceof LocalApiError ? err.code : "LOCAL_API_ERROR";
      if (code === "VISION_NOT_SUPPORTED_BY_MODEL") {
        showToast(
          `Seçili model (${mName}) görsel (vision) desteklemiyor. Model yöneticisinden (P07) qwen3.5:4b veya gemma4:12b gibi görsel destekli bir model seçin.`,
        );
      } else {
        showToast(`Yanıt alınamadı: ${code}`);
      }
    } finally {
      setStreamingUserText(null);
      setStreamingAssistantText("");
      setStreamingStageNote(null);
      setStreamingTruncation(null);
      setBusyState(false);
    }
  };

  const handleImageFiles = (files: FileList | null) => {
    if (!files) return;
    const remaining = Math.max(0, 3 - attachedImages.length);
    Array.from(files)
      .slice(0, remaining)
      .forEach((file) => {
        if (file.size > 5 * 1024 * 1024) {
          showToast(`${file.name} 5 MB sınırını aşıyor.`);
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === "string" ? reader.result : "";
          if (dataUrl) {
            setAttachedImages((prev) => [...prev.slice(0, 2), { id: newRequestKey(), name: file.name, dataUrl }]);
          }
        };
        reader.readAsDataURL(file);
      });
  };

  const handleTextFile = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (file.size > 512 * 1024) {
      showToast("Metin dosyası en fazla 512 KB olabilir.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      if (content) {
        setInput((prev) =>
          `${prev ? prev + "\n\n" : ""}[Dosya: ${file.name}]\n${content}`.slice(0, config?.MAX_INPUT_CHARS ?? 32000),
        );
        showToast(`${file.name} mesaj kutusuna eklendi.`);
      }
    };
    reader.readAsText(file, "utf-8");
  };

  const toggleVoiceInput = async () => {
    if (listening) {
      if (audioRecorderRef.current) {
        const rec = audioRecorderRef.current;
        audioRecorderRef.current = null;
        setListening(false);
        await rec.stop();
        return;
      }
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    // 1. Pre-flight microphone permission & hardware check via getUserMedia
    let micStream: MediaStream | null = null;
    if (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
      try {
        micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        showToast(describeMicError(err));
        return;
      }
    }

    // 2. If a local offline Whisper binary is installed, record crisp mono PCM WAV cleanly offline
    let localSttAvailable = false;
    try {
      const st = await api.speechStatus();
      localSttAvailable = st.available;
    } catch {
      localSttAvailable = false;
    }

    const AudioCtx =
      typeof window !== "undefined"
        ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
        : undefined;

    if (localSttAvailable && micStream && AudioCtx) {
      try {
        const ctx = new AudioCtx();
        if (ctx.state === "suspended") {
          await ctx.resume();
        }
        const source = ctx.createMediaStreamSource(micStream);
        const processor = ctx.createScriptProcessor(4096, 1, 1);
        const silentGain = ctx.createGain();
        silentGain.gain.value = 0;

        const chunks: Float32Array[] = [];
        const maxSamples = ctx.sampleRate * 45;
        let recorded = 0;

        processor.onaudioprocess = (ev) => {
          if (recorded >= maxSamples) return;
          const ch = ev.inputBuffer.getChannelData(0);
          chunks.push(new Float32Array(ch));
          recorded += ch.length;
        };

        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(ctx.destination);

        const cleanupAudio = () => {
          processor.onaudioprocess = null;
          try {
            source.disconnect();
            processor.disconnect();
            silentGain.disconnect();
          } catch {
            // ignore disconnect errors
          }
          micStream?.getTracks().forEach((t) => t.stop());
          void ctx.close().catch(() => undefined);
        };

        audioRecorderRef.current = {
          abort: cleanupAudio,
          stop: async () => {
            const sampleRate = ctx.sampleRate || 16000;
            cleanupAudio();
            const b64 = encodeMonoWavBase64(chunks, sampleRate, 16000);
            if (!b64) {
              showToast("Ses kaydı boş; tekrar deneyin.");
              return;
            }
            setBusyState(true, "Ses yerel Whisper motoru ile metne dönüştürülüyor...");
            try {
              const res = await api.transcribeAudio(b64);
              if (res.text) {
                setInput((prev) => (prev ? `${prev} ${res.text}` : res.text));
                showToast(`Ses metne dönüştürüldü (${res.model}).`);
              } else {
                showToast("Ses kaydında anlaşılır konuşma algılanmadı.");
              }
            } catch (err) {
              const code = err instanceof LocalApiError ? err.code : "SPEECH_ERROR";
              showToast(`Ses çözümleme hatası: ${code}`);
            } finally {
              setBusyState(false);
            }
          },
        };

        setListening(true);
        showToast("Yerel ses kaydı başladı... Bitirmek için tekrar mikrofon düğmesine basın.");
        return;
      } catch (err) {
        micStream.getTracks().forEach((t) => t.stop());
        showToast(describeMicError(err));
        return;
      }
    }

    // Release probe stream before handing microphone to browser SpeechRecognition
    micStream?.getTracks().forEach((t) => t.stop());

    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: ((e: { error?: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: ((e: { error?: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };
    const Rec = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!Rec) {
      showToast("Bu tarayıcıda SpeechRecognition yok; çevrimdışı ses için yerel whisper kurabilirsiniz.");
      return;
    }
    try {
      const rec = new Rec();
      rec.lang = "tr-TR";
      rec.interimResults = false;
      rec.onresult = (e) => {
        const transcript = Array.from(e.results)
          .map((r) => r[0]?.transcript ?? "")
          .join(" ")
          .trim();
        if (transcript) {
          setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
        }
      };
      rec.onerror = (e) => {
        setListening(false);
        showToast(describeSpeechError(String(e?.error ?? "")));
      };
      rec.onend = () => setListening(false);
      recognitionRef.current = rec;
      setListening(true);
      rec.start();
    } catch (err) {
      setListening(false);
      showToast(describeMicError(err));
    }
  };

  const toggleSpeakMessage = (msgId: string, text: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      showToast("Bu tarayıcıda sesli okuma (SpeechSynthesis) desteklenmiyor.");
      return;
    }
    if (speakingMsgId === msgId) {
      window.speechSynthesis.cancel();
      setSpeakingMsgId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "tr-TR";
    utter.onend = () => setSpeakingMsgId(null);
    utter.onerror = () => setSpeakingMsgId(null);
    setSpeakingMsgId(msgId);
    window.speechSynthesis.speak(utter);
  };

  const executeCard = async (card: RankedSuggestionCard) => {
    if (!cid || busy) return;
    setPreviewPrompt(null);
    setStreamingUserText(card.label);
    setStreamingAssistantText("");
    setStreamingStageNote("Öneri genişletildi; yerel model yanıt akışı başlatılıyor...");
    setBusyState(true, "Öneri genişletildi; yerel model yanıt akışı başlatılıyor...");
    try {
      await api.executeSuggestionStream(cid, card.id, newRequestKey(), {
        onToken: (delta) => {
          setStreamingAssistantText((prev) => prev + delta);
        },
        onAnswer: (payload) => {
          setStreamingAssistantText(payload.assistant_text);
          setStreamingStageNote("Yanıt hazır; yeni takip önerileri hazırlanıyor...");
          setBusyState(true, "Yanıt hazır; yeni takip önerileri hazırlanıyor...");
        },
      });
      await refreshAll(cid);
    } catch (err) {
      showToast(`Çalıştırma hatası: ${err instanceof LocalApiError ? err.code : "LOCAL_API_ERROR"}`);
    } finally {
      setStreamingUserText(null);
      setStreamingAssistantText("");
      setStreamingStageNote(null);
      setStreamingTruncation(null);
      setBusyState(false);
    }
  };

  const refreshCards = async (
    turnId: string,
    opts: {
      pinnedIdsOverride?: string[];
      excludeIntents?: string[];
      excludeLabels?: string[];
      style?: SuggestionStyle;
      count?: number;
      preserveExisting?: boolean;
      toastMsg?: string;
    } = {},
  ) => {
    if (!cid || busy) return;
    setBusyState(true, "Alternatif öneriler yerel modelden üretiliyor...");
    try {
      await api.refreshSuggestions(cid, turnId, {
        pinned_ids: opts.pinnedIdsOverride ?? pinnedSuggestionIds,
        exclude_intents: opts.excludeIntents ?? [],
        exclude_labels: opts.excludeLabels ?? [],
        ...(opts.style ? { style: opts.style } : {}),
        ...(opts.count !== undefined ? { count: opts.count } : {}),
        ...(opts.preserveExisting ? { preserve_existing: true } : {}),
      });
      await refreshAll(cid);
      showToast(opts.toastMsg ?? "Alternatif öneriler üretildi.");
    } catch (err) {
      showToast(`Yenileme hatası: ${err instanceof LocalApiError ? err.code : "LOCAL_API_ERROR"}`);
    } finally {
      setBusyState(false);
    }
  };

  const openPreview = async (card: RankedSuggestionCard) => {
    if (!cid) return;
    try {
      const prev = await api.previewSuggestion(cid, card.id);
      setPreviewPrompt(prev);
      setInspectorOpen(true);
      setInspectorTab("prompt");
      showToast("Prompt önizlemesi Inspector'da açıldı.");
    } catch (err) {
      showToast(`Önizleme alınamadı: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    }
  };

  const toggleMsgPin = async (msgId: string, currentlyPinned: boolean) => {
    if (!cid) return;
    try {
      await api.pinMessage(cid, msgId, !currentlyPinned);
      await refreshConversation(cid);
      showToast(currentlyPinned ? "Mesaj çıpası kaldırıldı." : "Mesaj bağlam çıpası olarak sabitlendi.");
    } catch (err) {
      showToast(`Sabitleme güncellenemedi: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    }
  };

  const handleRate = async (card: RankedSuggestionCard, rating: 1 | -1) => {
    if (!cid || !latest) return;
    if (!enabled) {
      setFbPrompt({ card, rating });
      return;
    }
    if (rating === -1) {
      try {
        await api.feedback(cid, card.id, -1);
      } catch {
        // continue refreshing
      }
      const nextPinned = pinnedSuggestionIds.filter((p) => p !== card.id);
      setPinnedSuggestionIds(nextPinned);
      await refreshCards(latest.turn_id, {
        pinnedIdsOverride: nextPinned,
        excludeIntents: [card.intent],
        excludeLabels: [card.label],
        toastMsg: "Olumsuz geri bildirim kaydedildi; yeni aday getirildi.",
      });
    } else {
      try {
        await api.feedback(cid, card.id, 1);
        await refreshConversation(cid);
        showToast("Olumlu geri bildirim kaydedildi.");
      } catch (err) {
        showToast(`Geri bildirim hatası: ${err instanceof LocalApiError ? err.code : "HATA"}`);
      }
    }
  };

  const enableConsentAndRate = async () => {
    if (!cid || !fbPrompt) return;
    const pending = fbPrompt;
    setBusyState(true, "Davranışsal öğrenme açılıyor...");
    try {
      await api.resetLearning(cid, true);
      setLastConsent(true);
      await api.feedback(cid, pending.card.id, pending.rating);
      setFbPrompt(null);
      if (pending.rating === -1 && latest && latest.status === "complete") {
        const nextPinned = pinnedSuggestionIds.filter((p) => p !== pending.card.id);
        setPinnedSuggestionIds(nextPinned);
        await api.refreshSuggestions(cid, latest.turn_id, {
          pinned_ids: nextPinned,
          exclude_intents: [pending.card.intent],
          exclude_labels: [pending.card.label],
        });
        await refreshAll(cid);
        showToast("Öğrenme açıldı, geri bildirim kaydedildi ve yeni aday getirildi.");
      } else {
        await refreshAll(cid);
        showToast("Öğrenme açıldı ve geri bildiriminiz kaydedildi.");
      }
    } catch (err) {
      showToast(`Hata: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    } finally {
      setBusyState(false);
    }
  };

  return (
    <div className="if-stack">
      {/* Top Status & Action Strip */}
      <div className="if-between">
        <span className="if-pill if-pill-accent">
          {mName} · {provLbl} · {modeLbl} · Strateji: {dash(config?.suggestion_style)} · Öğrenme:{" "}
          {enabled ? "Açık" : "Kapalı"}
        </span>

        <div className="if-row">
          <button type="button" className="if-btn if-btn-sm" onClick={() => setInspectorOpen(!inspectorOpen)}>
            {inspectorOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
            <span>{inspectorOpen ? "Inspector'ı kapat" : "Canlı Boru Hattı"}</span>
          </button>

          <div style={{ position: "relative" }}>
            <button
              type="button"
              className="if-btn if-btn-sm if-btn-primary"
              disabled={busy || !apiOk}
              onClick={() => setNewConvOpen((v) => !v)}
            >
              <Plus size={14} />
              <span>Yeni konuşma</span>
            </button>
            {newConvOpen && (
              <div
                className="if-panel if-stack"
                style={{
                  position: "absolute",
                  right: 0,
                  top: "calc(100% + 6px)",
                  width: 260,
                  zIndex: 30,
                  gap: 10,
                }}
              >
                <label className="if-row" style={{ fontSize: 13, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={newConsent}
                    onChange={(e) => setNewConsent(e.target.checked)}
                  />
                  <span>Davranışsal öğrenmeye izin ver</span>
                </label>
                <div className="if-row">
                  <button
                    type="button"
                    className="if-btn if-btn-primary if-btn-sm"
                    style={{ flex: 1 }}
                    disabled={busy}
                    onClick={() => void createNewConversation()}
                  >
                    Oluştur
                  </button>
                  <button type="button" className="if-btn if-btn-sm" onClick={() => setNewConvOpen(false)}>
                    Vazgeç
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {!apiOk && <div className="if-alert-danger">Yerel API erişilemiyor: {dash(apiError)}</div>}

      {apiOk && config && !config.model_loaded && (
        <div className="if-alert-warn if-between">
          <span>
            Yerel LLM şu an yüklü değil ({dash(config.model_error)}). Sahte/demo yanıt üretilmez; Model
            yöneticisinden yerel bir model seçip uygulayın.
          </span>
          <button type="button" className="if-btn if-btn-primary if-btn-sm" onClick={() => setPage("P07")}>
            Model yöneticisine git (P07)
          </button>
        </div>
      )}

      {apiOk && (!cid || !conversationData) ? (
        <div className="if-panel" style={{ textAlign: "center", padding: "36px 20px" }}>
          <h3 style={{ margin: "0 0 6px" }}>Henüz aktif bir konuşma yok</h3>
          <p className="if-muted" style={{ margin: "0 0 14px" }}>
            Başlamak için sağ üstteki <strong>Yeni konuşma</strong> düğmesini kullanın.
          </p>
          <button
            type="button"
            className="if-btn if-btn-primary"
            disabled={busy}
            onClick={() => void createNewConversation()}
          >
            + Yeni konuşma başlat
          </button>
        </div>
      ) : (
        <div className={`if-chat-layout ${inspectorOpen ? "with-inspector" : ""}`}>
          <div className="if-stack if-chat-main">
            {/* Messages Thread — DESIGN.md Section 3: Right User vs Left Assistant, role="log" aria-live="polite" */}
            {messages.length === 0 && streamingUserText === null ? (
              <div className="if-panel" style={{ textAlign: "center", padding: "32px 20px" }}>
                <h2 style={{ margin: "0 0 6px", fontSize: "1.125rem" }}>{mName} Çalışma Alanı</h2>
                <p className="if-muted" style={{ margin: 0 }}>
                  Aşağıya bir soru yazın; yerel model yanıtı ve bağlama özel takip adımları otomatik hazırlanır.
                </p>
              </div>
            ) : (
              <div className="if-chat-log" role="log" aria-live="polite" aria-label="Sohbet geçmişi">
                {messages.map((msg, idx) => {
                  const prevRole = idx > 0 ? messages[idx - 1].role : null;
                  const gapClass = prevRole === null ? "" : prevRole === msg.role ? "gap-same" : "gap-diff";
                  const isPinned = pinnedMsgSet.has(msg.id);
                  const isLastAssistant = msg.role === "assistant" && idx === messages.length - 1;
                  const lat = typeof latestRunMeta.latency_ms === "number" ? latestRunMeta.latency_ms : null;
                  const tps =
                    typeof latestRunMeta.tokens_per_second_end_to_end === "number"
                      ? latestRunMeta.tokens_per_second_end_to_end
                      : null;

                  return (
                    <article
                      key={msg.id}
                      className={`if-msg ${msg.role} ${gapClass}`}
                      aria-label={msg.role === "user" ? "Senin mesajın" : `Asistan (${mName}) yanıtı`}
                    >
                      <div className="if-between">
                        <div className="if-row" style={{ gap: 8 }}>
                          <span className="if-msg-sender">
                            {msg.role === "user" ? "Sen" : `Asistan · ${mName}`}
                          </span>
                          {isPinned && <span className="if-pin-pill">Sabitli (Çıpa)</span>}
                        </div>
                        <div className="if-row" style={{ gap: 8 }}>
                          {msg.created_at && (
                            <time className="if-msg-time mono">{msg.created_at.slice(11, 16)}</time>
                          )}
                          {msg.role === "assistant" && (
                            <button
                              type="button"
                              className={`if-btn if-btn-xs ${speakingMsgId === msg.id ? "if-btn-primary" : ""}`}
                              aria-label={speakingMsgId === msg.id ? "Sesli okumayı durdur" : "Yanıtı sesli oku"}
                              aria-pressed={speakingMsgId === msg.id}
                              onClick={() => toggleSpeakMessage(msg.id, msg.content)}
                            >
                              {speakingMsgId === msg.id ? (
                                <Square size={11} aria-hidden="true" />
                              ) : (
                                <Volume2 size={12} aria-hidden="true" />
                              )}
                              <span>{speakingMsgId === msg.id ? "Durdur" : "Sesli oku"}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className={`if-btn if-btn-xs if-btn-msg-pin ${isPinned && msg.role !== "user" ? "if-btn-primary" : ""}`}
                            aria-pressed={isPinned}
                            disabled={busy}
                            onClick={() => void toggleMsgPin(msg.id, isPinned)}
                          >
                            <Pin size={12} aria-hidden="true" />
                            <span>{isPinned ? "Sabitli" : "Sabitle"}</span>
                          </button>
                        </div>
                      </div>
                      <div className="if-msg-body">{msg.content}</div>
                      {isLastAssistant && (lat !== null || tps !== null || Array.isArray(latestRunMeta?.tool_trace)) && (
                        <div className="if-muted mono" style={{ fontSize: "0.75rem", marginTop: 8 }}>
                          {[
                            lat !== null ? `${(lat / 1000).toFixed(1)} sn` : null,
                            tps !== null ? `${tps.toFixed(1)} token/sn` : null,
                            Array.isArray(latestRunMeta?.tool_trace) && latestRunMeta.tool_trace.length > 0
                              ? `Araçlar: ${(latestRunMeta.tool_trace as Array<{ name?: string }>)
                                  .map((t) => t.name)
                                  .filter(Boolean)
                                  .join(", ")}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      )}
                    </article>
                  );
                })}
                {streamingUserText !== null && (
                  <>
                    <article className="if-msg user gap-diff" aria-label="Gönderilen mesajınız">
                      <div className="if-between">
                        <span className="if-msg-sender">Sen</span>
                        <span className="if-msg-time mono">şimdi</span>
                      </div>
                      <div className="if-msg-body">{streamingUserText}</div>
                    </article>
                    <article className="if-msg assistant gap-diff" aria-label="Canlı asistan yanıtı">
                      <div className="if-between">
                        <span className="if-msg-sender">Asistan · {mName}</span>
                        <span className="if-msg-time mono">akış</span>
                      </div>
                      <div className="if-msg-body">
                        {streamingAssistantText || streamingStageNote || "Yanıt bekleniyor..."}
                      </div>
                      {streamingAssistantText && streamingStageNote && (
                        <div className="if-muted mono" style={{ fontSize: "0.75rem", marginTop: 8 }}>
                          {streamingStageNote}
                        </div>
                      )}
                    </article>
                  </>
                )}
              </div>
            )}

            {/* Context / Query Truncation Notice */}
            {(streamingTruncation?.truncated || latest?.truncation?.truncated) && (() => {
              const tr = streamingTruncation?.truncated ? streamingTruncation : latest?.truncation;
              if (!tr) return null;
              return (
                <div className="if-alert-warn" role="status" aria-live="polite">
                  <strong>Bağlam bütçesi uyarısı ({tr.max_prompt_tokens} token sınırı):</strong>{" "}
                  {tr.query_truncated && (
                    <span>
                      Gönderilen sorgu {tr.original_query_chars.toLocaleString("tr-TR")} karakterden{" "}
                      {tr.kept_query_chars.toLocaleString("tr-TR")} karaktere deterministik olarak kısaltıldı (
                      {tr.dropped_query_chars.toLocaleString("tr-TR")} karakter dışarıda bırakıldı).{" "}
                    </span>
                  )}
                  {tr.history_truncated && (
                    <span>
                      Eski konuşma geçmişinden {tr.dropped_history_messages} mesaj pencere dışına alındı.
                    </span>
                  )}
                </div>
              );
            })()}

            {/* Last Expanded Prompt Summary Banner */}
            {latest?.expanded_prompt && showPromptBanner && (
              <div className="if-panel-soft if-between">
                <div>
                  <small style={{ color: "var(--if-accent)", fontWeight: 750 }}>SON GENİŞLETİLEN PROMPT</small>
                  <div className="if-muted" style={{ fontSize: 12 }}>
                    Şablon: {dash(latest.expanded_prompt.template_version)} · Token:{" "}
                    {dash(latest.expanded_prompt.token_count)}
                  </div>
                </div>
                <button type="button" className="if-btn if-btn-sm" onClick={() => setPage("P04")}>
                  Prompt laboratuvarında incele (P04)
                </button>
              </div>
            )}

            {/* v3 Suggestions Bar — always left-to-right cards directly below prompt/reply, configurable 1–5 */}
            {latest && latest.status === "complete" && latest.suggestions.length > 0 && (
              <div className="if-panel if-stack">
                {sugView === "hidden" ? (
                  <div className="if-between">
                    <span className="if-muted">
                      Sonraki adımlar gizlendi (
                      <strong>
                        {latest.suggestions.length} aday
                        {pinnedSuggestionIds.length > 0 ? ` · ${pinnedSuggestionIds.length} sabit` : ""}
                      </strong>
                      )
                    </span>
                    <button type="button" className="if-btn if-btn-sm" onClick={() => setSugView("wide")}>
                      Önerileri göster
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="if-between">
                      <div>
                        <strong style={{ fontSize: 15 }}>Sonraki adımlar</strong>
                        <div className="if-muted" style={{ fontSize: 12 }}>
                          {latest.suggestions.length} aday
                          {pinnedSuggestionIds.length > 0 ? ` · ${pinnedSuggestionIds.length} sabit` : ""} · Strateji:{" "}
                          {dash(config?.suggestion_style)}
                        </div>
                      </div>

                      <div className="if-row" style={{ gap: 8 }}>
                        <div className="if-segmented" aria-label="Takip kart sayısı (1-5)">
                          {([1, 2, 3, 4, 5] as const).map((n) => {
                            const activeCount = config?.NUM_SUGGESTIONS ?? latest.suggestions.length;
                            return (
                              <button
                                key={n}
                                type="button"
                                disabled={busy}
                                title={`${n} takip kartı`}
                                className={`if-seg-btn mono ${activeCount === n ? "active" : ""}`}
                                onClick={() => {
                                  if (activeCount !== n || latest.suggestions.length !== n) {
                                    void refreshCards(latest.turn_id, {
                                      count: n,
                                      preserveExisting: true,
                                      toastMsg: `Takip kartı sayısı ${n} olarak güncellendi.`,
                                    });
                                  }
                                }}
                              >
                                {n}
                              </button>
                            );
                          })}
                        </div>

                        <div className="if-segmented" aria-label="Öneri stratejisi">
                          {(["Dengeli", "Akademik", "Uygulamalı"] as const).map((s) => (
                            <button
                              key={s}
                              type="button"
                              disabled={busy}
                              className={`if-seg-btn ${config?.suggestion_style === s ? "active" : ""}`}
                              onClick={() => {
                                if (config?.suggestion_style !== s) {
                                  void refreshCards(latest.turn_id, {
                                    style: s,
                                    toastMsg: `Strateji '${s}' olarak güncellendi ve yeni öneriler üretildi.`,
                                  });
                                }
                              }}
                            >
                              {s}
                            </button>
                          ))}
                        </div>

                        <div className="if-segmented" aria-label="Görünüm modu">
                          {(
                            [
                              ["Geniş", "wide"],
                              ["Kompakt", "compact"],
                              ["Gizle", "hidden"],
                            ] as ReadonlyArray<[string, SugViewMode]>
                          ).map(([lbl, mode]) => (
                            <button
                              key={mode}
                              type="button"
                              disabled={busy}
                              className={`if-seg-btn ${sugView === mode ? "active" : ""}`}
                              onClick={() => setSugView(mode)}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>

                        <button
                          type="button"
                          className="if-btn if-btn-sm"
                          disabled={busy}
                          onClick={() => {
                            const targetN = config?.NUM_SUGGESTIONS ?? latest.suggestions.length;
                            if (pinnedSuggestionIds.length >= targetN) {
                              showToast(
                                `${targetN} önerinin tamamı sabitli; yenilemek için en az birinin sabitlemesini kaldırın.`,
                              );
                            } else {
                              void refreshCards(latest.turn_id, {
                                toastMsg: "Alternatif öneriler yerel modelden üretildi.",
                              });
                            }
                          }}
                        >
                          <RefreshCw size={13} />
                          <span>Farklı öneriler</span>
                        </button>
                      </div>
                    </div>

                    {fbPrompt && !enabled && (
                      <div className="if-alert-warn if-between">
                        <span>
                          Geri bildirimle sıralamayı kişiselleştirmek için Davranışsal Öğrenme'yi etkinleştirin.
                        </span>
                        <div className="if-row">
                          <button
                            type="button"
                            className="if-btn if-btn-primary if-btn-sm"
                            disabled={busy}
                            onClick={() => void enableConsentAndRate()}
                          >
                            Öğrenmeyi etkinleştir ve kaydet
                          </button>
                          <button type="button" className="if-btn if-btn-sm" onClick={() => setFbPrompt(null)}>
                            Vazgeç
                          </button>
                        </div>
                      </div>
                    )}

                    <div className={`if-sugg-row ${sugView === "compact" ? "compact" : ""}`}>
                      {latest.suggestions.map((card, rIdx) => (
                        <SuggestionCard
                          key={card.id}
                          card={card}
                          rankIdx={rIdx}
                          isPinned={pinnedSuggestionIds.includes(card.id)}
                          showScores={showScores}
                          compact={sugView === "compact"}
                          outputFormat={dash(config?.output_format)}
                          maxPromptTokens={config?.MAX_PROMPT_TOKENS ?? "-"}
                          busy={busy}
                          onExecute={(c) => void executeCard(c)}
                          onEdit={(c) => {
                            setDraftEditText(c.label);
                            setDraftEditOpen(true);
                            showToast("Öneri düzenleme kutusuna aktarıldı.");
                          }}
                          onTogglePin={(c) => {
                            setPinnedSuggestionIds((prev) => {
                              if (prev.includes(c.id)) {
                                showToast("Sabitleme kaldırıldı.");
                                return prev.filter((id) => id !== c.id);
                              }
                              showToast("Öneri sabitlendi; yenilemede korunur.");
                              return [...prev, c.id];
                            });
                          }}
                          onPreview={(c) => void openPreview(c)}
                          onRate={(c, r) => void handleRate(c, r)}
                          onDismiss={(c) => {
                            const nextPinned = pinnedSuggestionIds.filter((id) => id !== c.id);
                            setPinnedSuggestionIds(nextPinned);
                            void refreshCards(latest.turn_id, {
                              pinnedIdsOverride: nextPinned,
                              excludeIntents: [c.intent],
                              excludeLabels: [c.label],
                              toastMsg: "Öneri kaldırıldı; yerine yeni aday getirildi.",
                            });
                          }}
                        />
                      ))}
                    </div>

                    <div>
                      <button
                        type="button"
                        className="if-btn if-btn-xs"
                        onClick={() => setShowJsonTrace((v) => !v)}
                      >
                        {showJsonTrace ? "JSON izlerini gizle" : "Öneri ve model izleri (JSON)"}
                      </button>
                      {showJsonTrace && (
                        <pre className="if-code" style={{ marginTop: 8 }}>
                          {JSON.stringify({ suggestions: latest.suggestions, model_runs: latest.model_runs }, null, 2)}
                        </pre>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {latest && latest.status === "suggestions_failed" && (
              <div className="if-alert-warn if-between">
                <span>
                  Yanıt kaydedildi ancak {config?.NUM_SUGGESTIONS ?? 3} geçerli takip önerisi üretilemedi:{" "}
                  {dash(latest.error_code)}
                </span>
                <button
                  type="button"
                  className="if-btn if-btn-sm"
                  disabled={busy}
                  onClick={() =>
                    void refreshCards(latest.turn_id, {
                      toastMsg: "Takip önerileri yeniden üretildi.",
                    })
                  }
                >
                  <RefreshCw size={13} aria-hidden="true" />
                  <span>Önerileri yeniden üret</span>
                </button>
              </div>
            )}

            {/* Inline Draft Edit Box */}
            {draftEditOpen && (
              <div className="if-panel if-stack" style={{ gap: 10 }}>
                <strong>Öneriyi düzenle ve gönder</strong>
                <textarea
                  className="if-textarea"
                  rows={3}
                  value={draftEditText}
                  onChange={(e) => setDraftEditText(e.target.value)}
                />
                <div className="if-row">
                  <button
                    type="button"
                    className="if-btn if-btn-primary if-btn-sm"
                    disabled={busy || !draftEditText.trim()}
                    onClick={() => {
                      const q = draftEditText.trim();
                      setDraftEditOpen(false);
                      setDraftEditText("");
                      void sendUserQuery(q);
                    }}
                  >
                    Düzenlenen sorguyu gönder
                  </button>
                  <button
                    type="button"
                    className="if-btn if-btn-sm"
                    onClick={() => setDraftEditOpen(false)}
                  >
                    Düzenlemeyi kapat
                  </button>
                </div>
              </div>
            )}

            {/* Pending Progress Banner */}
            {busy && (
              <div className="if-alert-ok if-between">
                <span>{busyLabel || "Yerel işlem sürüyor..."}</span>
                <span className="mono" style={{ fontSize: 12 }}>
                  ● çalışıyor
                </span>
              </div>
            )}

            {generatedImages.length > 0 && (
              <div className="if-stack" style={{ gap: 10 }}>
                {generatedImages.map((g) => (
                  <div key={g.id} className="if-panel">
                    <div className="if-between">
                      <strong>Oluşturulan Görüntü · {g.model}</strong>
                      <button
                        type="button"
                        className="if-btn if-btn-xs"
                        onClick={() => setGeneratedImages((prev) => prev.filter((x) => x.id !== g.id))}
                      >
                        Kaldır
                      </button>
                    </div>
                    <div className="if-muted" style={{ fontSize: "0.8125rem", marginTop: 4 }}>
                      İstem: {g.prompt}
                    </div>
                    <img src={g.dataUrl} alt={g.prompt} className="if-gen-img" />
                  </div>
                ))}
              </div>
            )}

            {/* Chat Composer (Sticky Bottom Dock) — + menu (image/gen/file), voice button, visible label & aria-label */}
            <div className="if-composer-dock">
              <input
                ref={imageInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                multiple
                className="sr-only"
                aria-hidden="true"
                tabIndex={-1}
                onChange={(e) => {
                  handleImageFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.json,.csv,.py,.ts,.tsx,.js"
                className="sr-only"
                aria-hidden="true"
                tabIndex={-1}
                onChange={(e) => {
                  handleTextFile(e.target.files);
                  e.target.value = "";
                }}
              />

              <form
                className="if-panel if-composer"
                style={{ padding: 12 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendUserQuery(input);
                }}
              >
                <div className="if-composer-head">
                  <label htmlFor="chat-composer-input" className="if-composer-label">
                    {imageGenMode ? "Görüntü oluşturma istemi (yerel Ollama)" : `Mesajınız (${mName})`}
                  </label>
                  {input.length > 0 && (
                    <span className="if-composer-meta">
                      {input.length.toLocaleString("tr-TR")} / {(config?.MAX_INPUT_CHARS ?? 32000).toLocaleString("tr-TR")} karakter
                    </span>
                  )}
                </div>

                {(imageGenMode || attachedImages.length > 0) && (
                  <div className="if-attach-strip">
                    {imageGenMode && (
                      <span className="if-mode-chip">
                        <Wand2 size={13} aria-hidden="true" />
                        <span>Görüntü oluşturma modu</span>
                        <button
                          type="button"
                          className="if-btn if-btn-xs"
                          aria-label="Görüntü oluşturma modundan çık"
                          onClick={() => setImageGenMode(false)}
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      </span>
                    )}
                    {attachedImages.map((img) => (
                      <div key={img.id} className="if-attach-thumb">
                        <img src={img.dataUrl} alt={img.name} />
                        <span>{img.name}</span>
                        <button
                          type="button"
                          className="if-btn if-btn-xs"
                          aria-label={`${img.name} görselini kaldır`}
                          onClick={() => setAttachedImages((prev) => prev.filter((x) => x.id !== img.id))}
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="if-row" style={{ gap: 8, alignItems: "stretch" }}>
                  <div className="if-composer-plus-wrap" ref={plusWrapRef}>
                    <button
                      type="button"
                      className="if-btn"
                      aria-label="Ekle ve mod seç"
                      aria-expanded={plusMenuOpen}
                      aria-haspopup="menu"
                      disabled={busy}
                      onClick={() => setPlusMenuOpen((v) => !v)}
                    >
                      <Plus size={16} aria-hidden="true" />
                    </button>

                    {plusMenuOpen && (
                      <div className="if-composer-menu" role="menu" aria-label="Ekleme seçenekleri">
                        <button
                          type="button"
                          role="menuitem"
                          className="if-composer-menu-item"
                          onClick={() => {
                            setPlusMenuOpen(false);
                            imageInputRef.current?.click();
                          }}
                        >
                          <ImagePlus size={16} aria-hidden="true" />
                          <span>Görsel ekle</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="if-composer-menu-item"
                          onClick={() => {
                            setPlusMenuOpen(false);
                            setImageGenMode(true);
                            showToast("Görüntü oluşturma modu açıldı.");
                          }}
                        >
                          <Wand2 size={16} aria-hidden="true" />
                          <span>Görüntü oluşturma</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="if-composer-menu-item"
                          onClick={() => {
                            setPlusMenuOpen(false);
                            fileInputRef.current?.click();
                          }}
                        >
                          <FileText size={16} aria-hidden="true" />
                          <span>Dosya / Metin ekle</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <textarea
                    ref={composerRef}
                    id="chat-composer-input"
                    className="if-textarea"
                    rows={2}
                    style={{ flex: 1, resize: "vertical" }}
                    placeholder={
                      imageGenMode
                        ? "Oluşturmak istediğiniz görüntüyü tarif edin..."
                        : "Sorunuzu yazın... (Enter: gönder, Shift+Enter: yeni satır)"
                    }
                    value={input}
                    maxLength={config?.MAX_INPUT_CHARS ?? 32000}
                    disabled={busy}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void sendUserQuery(input);
                      }
                    }}
                  />

                  <button
                    type="button"
                    className={`if-btn if-btn-mic ${listening ? "listening" : ""}`}
                    aria-label={listening ? "Ses kaydını durdur ve yazıya çevir" : "Sesle mesaj yaz"}
                    aria-pressed={listening}
                    disabled={busy}
                    onClick={() => void toggleVoiceInput()}
                    title={listening ? "Kaydı durdur" : "Sesle yaz (Mikrofon)"}
                  >
                    {listening ? <MicOff size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
                  </button>

                  <button
                    type="submit"
                    className="if-btn if-btn-primary"
                    aria-label={imageGenMode ? "Görüntü oluştur" : "Mesajı gönder"}
                    style={{ paddingInline: 18 }}
                    disabled={busy || (!input.trim() && attachedImages.length === 0)}
                  >
                    <Send size={15} aria-hidden="true" />
                    <span>{imageGenMode ? "Oluştur" : "Gönder"}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>

          {inspectorOpen && <LiveInspector latest={latest} />}
        </div>
      )}
    </div>
  );
};
