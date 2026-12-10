/**
 * Pure offline WebAudio helpers: mono 16 kHz PCM WAV encoder and localized mic error descriptions.
 */

export function encodeMonoWavBase64(
  chunks: Float32Array[],
  sourceSampleRate: number,
  targetRate = 16000,
): string {
  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  if (totalLen === 0) return "";

  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  const ratio = sourceSampleRate > targetRate ? sourceSampleRate / targetRate : 1;
  const outRate = sourceSampleRate > targetRate ? targetRate : sourceSampleRate;
  const outLen = Math.max(1, Math.floor(merged.length / ratio));

  const wavBuffer = new ArrayBuffer(44 + outLen * 2);
  const view = new DataView(wavBuffer);

  const writeStr = (pos: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) {
      view.setUint8(pos + i, s.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + outLen * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, outRate, true);
  view.setUint32(28, outRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, outLen * 2, true);

  for (let i = 0; i < outLen; i += 1) {
    const srcIdx = Math.min(merged.length - 1, Math.floor(i * ratio));
    const clamped = Math.max(-1, Math.min(1, merged[srcIdx]));
    view.setInt16(44 + i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }

  const bytes = new Uint8Array(wavBuffer);
  let binary = "";
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function describeMicError(err: unknown): string {
  const name =
    err && typeof err === "object" && "name" in err ? String((err as { name?: unknown }).name ?? "") : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Mikrofon izni reddedildi. Tarayıcı adres çubuğundan mikrofon iznini açın.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "Sistemde kullanılabilir bir mikrofon cihazı bulunamadı.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Mikrofon başka bir uygulama tarafından kullanılıyor olabilir.";
  }
  if (name === "SecurityError") {
    return "Mikrofon erişimi güvenlik politikası nedeniyle engellendi (127.0.0.1/localhost kullanın).";
  }
  return name ? `Mikrofon başlatılamadı (${name}).` : "Mikrofon erişimi başlatılamadı.";
}

export function describeSpeechError(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Ses tanıma izni verilmedi veya tarayıcı servisi engellendi.";
    case "audio-capture":
      return "Ses yakalama cihazı (mikrofon) bulunamadı veya açılamadı.";
    case "network":
      return "Tarayıcı ses tanıma servisi çevrimdışı modda ağa ulaşamadı.";
    case "no-speech":
      return "Ses algılanamadı; lütfen mikrofona daha yakın konuşun.";
    default:
      return code ? `Ses algılama hatası (${code}).` : "Mikrofon erişimi veya ses algılama başarısız oldu.";
  }
}
