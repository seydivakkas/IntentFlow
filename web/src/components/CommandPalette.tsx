import React, { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useStudio, type PageId, type SugViewMode, type ThemePref } from "../context/StudioContext";
import { api, LocalApiError } from "../lib/api";

const ALL_PAGES: ReadonlyArray<{ id: PageId; label: string }> = [
  { id: "P01", label: "Akıllı sohbet" },
  { id: "P02", label: "Bağlam ve niyet" },
  { id: "P03", label: "Öneri laboratuvarı" },
  { id: "P04", label: "Prompt laboratuvarı" },
  { id: "P05", label: "Davranışsal bellek" },
  { id: "P06", label: "Sistem ve performans" },
  { id: "P07", label: "Model yöneticisi" },
  { id: "P08", label: "Gelişmiş ayarlar" },
];

export const CommandPalette: React.FC = () => {
  const {
    cmdOpen,
    setCmdOpen,
    setPage,
    apiOk,
    cid,
    conversationData,
    lastConsent,
    setLastConsent,
    inspectorOpen,
    setInspectorOpen,
    setSugView,
    setThemePref,
    enable3D,
    setEnable3D,
    setPreviewPrompt,
    setPinnedSuggestionIds,
    setDraftEditOpen,
    refreshAll,
    showToast,
  } = useStudio();

  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const convoConsent = Boolean(conversationData?.conversation?.consent);

  const close = () => {
    setQuery("");
    setCmdOpen(false);
  };

  const createConvo = async () => {
    try {
      const created = await api.createConversation(lastConsent);
      setPinnedSuggestionIds([]);
      setPreviewPrompt(null);
      setDraftEditOpen(false);
      await refreshAll(created.id);
      setPage("P01");
      showToast("Yeni konuşma oluşturuldu.");
      close();
    } catch (err) {
      showToast(err instanceof LocalApiError ? err.code : "Hata");
    }
  };

  const setStyle = async (style: "Dengeli" | "Akademik" | "Uygulamalı") => {
    try {
      await api.updateConfig({ suggestion_style: style });
      await refreshAll();
      showToast(`Öneri stratejisi '${style}' olarak kaydedildi.`);
      close();
    } catch (err) {
      showToast(err instanceof LocalApiError ? err.code : "Hata");
    }
  };

  const toggleLearning = async () => {
    if (!cid) return;
    try {
      const next = !convoConsent;
      await api.resetLearning(cid, next);
      setLastConsent(next);
      await refreshAll(cid);
      showToast(next ? "Davranışsal öğrenme açıldı." : "Davranışsal öğrenme kapatıldı.");
      close();
    } catch (err) {
      showToast(err instanceof LocalApiError ? err.code : "Hata");
    }
  };

  const filteredPages = ALL_PAGES.filter((p) => !q || `${p.id} ${p.label}`.toLowerCase().includes(q));

  return (
    <Dialog.Root
      open={cmdOpen}
      onOpenChange={(open) => {
        if (!open) close();
        else setCmdOpen(true);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="if-modal-backdrop" />
        <Dialog.Content className="if-modal if-stack if-dialog-content">
          <div className="if-between">
            <Dialog.Title style={{ margin: 0, fontSize: "1rem", fontWeight: 700 }}>Hızlı komut</Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="if-btn if-btn-xs" aria-label="Hızlı komutu kapat">
                Kapat (ESC)
              </button>
            </Dialog.Close>
          </div>
          <Dialog.Description className="sr-only">
            Sayfalar, tema, öneri stratejisi ve hızlı eylemler arasında arama yapın.
          </Dialog.Description>

          <div>
            <label htmlFor="cmd-palette-search" className="if-composer-label">
              Komut veya sayfa ara
            </label>
            <input
              id="cmd-palette-search"
              className="if-input"
              placeholder="Sayfa adı, tema, strateji, 3D, yeni konuşma..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

        {filteredPages.length > 0 && (
          <div className="if-stack" style={{ gap: 5 }}>
            <small className="if-muted" style={{ fontWeight: 700 }}>
              Sayfalar
            </small>
            <div className="if-grid-2" style={{ gap: 6 }}>
              {filteredPages.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="if-btn if-between"
                  onClick={() => {
                    setPage(p.id);
                    close();
                  }}
                >
                  <span>{p.label}</span>
                  <span className="mono if-muted" style={{ fontSize: 11 }}>
                    {p.id}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="if-stack" style={{ gap: 8 }}>
          <small className="if-muted" style={{ fontWeight: 700 }}>
            Hızlı eylemler
          </small>

          {apiOk && (!q || ["yeni", "konuşma", "sohbet", "oluştur"].some((k) => q.includes(k))) && (
            <button type="button" className="if-btn if-btn-primary if-btn-block" onClick={() => void createConvo()}>
              + Yeni konuşma oluştur
            </button>
          )}

          {(!q || ["inspector", "boru", "panel", "canlı"].some((k) => q.includes(k))) && (
            <button
              type="button"
              className="if-btn if-btn-block"
              onClick={() => {
                setInspectorOpen(!inspectorOpen);
                close();
              }}
            >
              {inspectorOpen ? "Canlı Boru Hattı'nı kapat" : "Canlı Boru Hattı'nı aç"}
            </button>
          )}

          {(!q || ["3d", "webgl", "sahne", "görsel"].some((k) => q.includes(k))) && (
            <button
              type="button"
              className="if-btn if-btn-block"
              onClick={() => {
                setEnable3D(!enable3D);
                showToast(!enable3D ? "3D WebGL sahneleri açıldı." : "3D WebGL sahneleri 2D moda alındı.");
                close();
              }}
            >
              {enable3D ? "3D WebGL sahnelerini kapat (2D mod)" : "3D WebGL sahnelerini aç"}
            </button>
          )}

          {(!q || ["görünüm", "geniş", "kompakt", "gizle", "öneri"].some((k) => q.includes(k))) && (
            <div className="if-grid-3" style={{ gap: 6 }}>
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
                  className="if-btn if-btn-sm"
                  onClick={() => {
                    setSugView(mode);
                    showToast(`Öneri görünümü '${lbl}' olarak ayarlandı.`);
                    close();
                  }}
                >
                  Görünüm: {lbl}
                </button>
              ))}
            </div>
          )}

          {apiOk && (!q || ["strateji", "dengeli", "akademik", "uygulamalı"].some((k) => q.includes(k))) && (
            <div className="if-grid-3" style={{ gap: 6 }}>
              {(["Dengeli", "Akademik", "Uygulamalı"] as const).map((s) => (
                <button key={s} type="button" className="if-btn if-btn-sm" onClick={() => void setStyle(s)}>
                  Strateji: {s}
                </button>
              ))}
            </div>
          )}

          {apiOk && cid && (!q || ["öğrenme", "bellek", "rıza"].some((k) => q.includes(k))) && (
            <button type="button" className="if-btn if-btn-block" onClick={() => void toggleLearning()}>
              {convoConsent ? "Davranışsal öğrenmeyi kapat" : "Davranışsal öğrenmeyi aç"}
            </button>
          )}

          {(!q || ["tema", "açık", "koyu", "gündüz", "gece", "sistem", "renk"].some((k) => q.includes(k))) && (
            <div className="if-grid-3" style={{ gap: 6 }}>
              {(
                [
                  ["Açık", "light"],
                  ["Koyu", "dark"],
                  ["Sistem", "auto"],
                ] as ReadonlyArray<[string, ThemePref]>
              ).map(([lbl, pref]) => (
                <button
                  key={pref}
                  type="button"
                  className="if-btn if-btn-sm"
                  onClick={() => {
                    setThemePref(pref);
                    close();
                  }}
                >
                  Tema: {lbl}
                </button>
              ))}
            </div>
          )}
        </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
