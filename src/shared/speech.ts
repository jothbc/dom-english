const LANG_BCP47: Record<string, string> = {
  en: "en-US",
  pt: "pt-BR",
  es: "es-ES",
};

/** Map a short lang code to a BCP-47 tag speechSynthesis / SpeechRecognition accept. */
export function resolveSpeakLang(code?: string): string {
  if (!code) return "en-US";
  const c = code.toLowerCase();
  if (LANG_BCP47[c]) return LANG_BCP47[c];
  if (c.includes("-")) return c;
  return c;
}

export function cancelSpeech(): void {
  if (typeof speechSynthesis === "undefined") return;
  speechSynthesis.cancel();
}

export interface SpeakTextHooks {
  rate?: number;
  /** Fired when the utterance finishes on its own. */
  onEnd?: () => void;
  /** `error` is the SpeechSynthesisErrorEvent.error code (e.g. "interrupted"). */
  onError?: (error: string) => void;
}

/**
 * Speak `text` in `lang` (short code or BCP-47). Cancels any in-flight utterance.
 * Returns false when the API is missing or the text is empty.
 */
export function speakText(
  text: string,
  lang: string,
  hooks?: SpeakTextHooks
): boolean {
  if (typeof speechSynthesis === "undefined") {
    hooks?.onError?.("unsupported");
    return false;
  }
  const spoken = text.trim();
  if (!spoken) {
    hooks?.onError?.("empty");
    return false;
  }

  speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(spoken);
  utterance.lang = resolveSpeakLang(lang);
  utterance.rate = hooks?.rate ?? 0.9;

  const applyVoice = (): void => {
    const voices = speechSynthesis.getVoices();
    const prefix = utterance.lang.slice(0, 2).toLowerCase();
    const match =
      voices.find((v) => v.lang.toLowerCase() === utterance.lang.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
    if (match) utterance.voice = match;
  };

  utterance.onend = () => hooks?.onEnd?.();
  utterance.onerror = (ev) => hooks?.onError?.(ev.error || "error");

  const start = (): void => {
    applyVoice();
    speechSynthesis.speak(utterance);
  };

  // Chrome often drops speak() that runs in the same turn as cancel().
  window.setTimeout(start, 40);
  return true;
}
