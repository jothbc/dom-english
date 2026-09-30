import type { WordStatus } from "../shared/types.js";
import {
  markTranslationRevealed,
  setWordStatus,
} from "../shared/storage.js";

export interface TooltipPayload {
  wordId: string;
  pt: string;
  en: string;
  status: WordStatus;
  /** Informal phonetic of the target word (`en`) for the learner. */
  phonetic?: string;
  /** BCP-47-ish code for speechSynthesis (langTo). */
  speakLang?: string;
  /** Highlight sits inside an <a href> — show Ctrl/Cmd+click hint. */
  insideLink?: boolean;
}

let host: HTMLDivElement | null = null;
let shadow: ShadowRoot | null = null;
let hideTimer: ReturnType<typeof setTimeout> | null = null;

const STYLES = `
:host { all: initial; }
.panel {
  position: fixed;
  z-index: 2147483646;
  min-width: 200px;
  max-width: 280px;
  padding: 12px 14px;
  border-radius: 10px;
  background: #1e293b;
  color: #f8fafc;
  font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  font-size: 13px;
  line-height: 1.4;
  box-shadow: 0 8px 28px rgba(15, 23, 42, 0.45);
  border: 1px solid rgba(148, 163, 184, 0.35);
}
.word {
  font-size: 15px;
  font-weight: 600;
  margin-bottom: 6px;
}
.pronounce {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
button.speak {
  flex: 0 0 auto;
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: #334155;
  color: #f8fafc;
  line-height: 0;
}
button.speak:hover { background: #475569; }
button.speak:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
button.speak svg {
  width: 16px;
  height: 16px;
  fill: currentColor;
}
.phonetic {
  color: #cbd5e1;
  font-size: 13px;
  font-style: italic;
  letter-spacing: 0.02em;
}
.phonetic:empty { display: none; }
.translation {
  color: #94a3b8;
  margin-bottom: 10px;
  font-size: 13px;
}
.prompt {
  font-size: 12px;
  color: #94a3b8;
  margin-bottom: 8px;
}
.label {
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #64748b;
  margin: 10px 0 6px;
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
button {
  cursor: pointer;
  border: none;
  border-radius: 6px;
  padding: 6px 10px;
  font-size: 12px;
  font-weight: 600;
  color: #0f172a;
  background: #e2e8f0;
}
button:hover { filter: brightness(1.05); }
button.reveal {
  background: #facc15;
  width: 100%;
  margin-bottom: 4px;
}
button.active-learning { background: #fde68a; }
button.active-learned { background: #86efac; }
button.active-reinforce { background: #fda4af; }
.hint {
  margin-top: 8px;
  font-size: 11px;
  color: #64748b;
}
.link-hint {
  margin-top: 6px;
  font-size: 11px;
  color: #94a3b8;
}
`;

const SPEAK_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>`;

const LANG_BCP47: Record<string, string> = {
  en: "en-US",
  pt: "pt-BR",
  es: "es-ES",
};

export function resolveSpeakLang(code?: string): string {
  if (!code) return "en-US";
  const c = code.toLowerCase();
  if (LANG_BCP47[c]) return LANG_BCP47[c];
  if (c.includes("-")) return c;
  return c;
}

function speakWord(text: string, lang: string): void {
  if (typeof speechSynthesis === "undefined") return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = resolveSpeakLang(lang);
  u.rate = 0.9;
  const voices = speechSynthesis.getVoices();
  const prefix = u.lang.slice(0, 2).toLowerCase();
  const match =
    voices.find((v) => v.lang.toLowerCase() === u.lang.toLowerCase()) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
  if (match) u.voice = match;
  speechSynthesis.speak(u);
}

function ensureHost(): ShadowRoot {
  if (host && shadow) return shadow;
  host = document.createElement("div");
  host.id = "dom-english-tooltip-host";
  host.style.all = "initial";
  host.style.position = "fixed";
  host.style.zIndex = "2147483646";
  host.style.top = "0";
  host.style.left = "0";
  document.documentElement.appendChild(host);
  shadow = host.attachShadow({ mode: "open" });
  return shadow;
}

function clearHide(): void {
  if (hideTimer) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
}

export function hideTooltip(): void {
  clearHide();
  if (typeof speechSynthesis !== "undefined") {
    speechSynthesis.cancel();
  }
  if (shadow) shadow.innerHTML = "";
}

function positionPanel(panel: HTMLElement, anchor: HTMLElement): void {
  const rect = anchor.getBoundingClientRect();
  const pw = 240;
  let top = rect.bottom + 8;
  let left = rect.left;
  requestAnimationFrame(() => {
    const pr = panel.getBoundingClientRect();
    const h = pr.height || 120;
    const w = pr.width || pw;
    if (top + h > window.innerHeight - 8) {
      top = Math.max(8, rect.top - h - 8);
    }
    if (left + w > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - w - 8);
    }
    panel.style.top = `${Math.round(top)}px`;
    panel.style.left = `${Math.round(left)}px`;
  });
}

export function showTooltip(
  anchor: HTMLElement,
  payload: TooltipPayload
): void {
  clearHide();
  const root = ensureHost();
  root.innerHTML = "";

  const style = document.createElement("style");
  style.textContent = STYLES;
  root.appendChild(style);

  const panel = document.createElement("div");
  panel.className = "panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Dom English");

  // Target word as shown on the page (no translation leaked yet)
  const word = document.createElement("div");
  word.className = "word";
  word.textContent = payload.en;

  const pronounce = document.createElement("div");
  pronounce.className = "pronounce";

  const speakBtn = document.createElement("button");
  speakBtn.type = "button";
  speakBtn.className = "speak";
  speakBtn.setAttribute("aria-label", `Ouvir pronúncia de ${payload.en}`);
  speakBtn.title = "Ouvir pronúncia";
  speakBtn.innerHTML = SPEAK_ICON;
  const canSpeak = typeof speechSynthesis !== "undefined";
  speakBtn.disabled = !canSpeak;
  speakBtn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (!canSpeak) {
      hint.textContent = "Áudio não disponível neste navegador";
      return;
    }
    speakWord(payload.en, payload.speakLang || "en");
  });

  const phoneticEl = document.createElement("span");
  phoneticEl.className = "phonetic";
  if (payload.phonetic) {
    phoneticEl.textContent = payload.phonetic;
    phoneticEl.title =
      "Como se pronuncia a palavra no idioma alvo (fonética aproximada na sua língua)";
  }

  pronounce.append(speakBtn, phoneticEl);

  const prompt = document.createElement("div");
  prompt.className = "prompt";
  prompt.textContent = "Conseguiu entender pelo contexto?";

  const revealBtn = document.createElement("button");
  revealBtn.type = "button";
  revealBtn.className = "reveal";
  revealBtn.textContent = "Mostrar tradução";

  const translation = document.createElement("div");
  translation.className = "translation";
  translation.hidden = true;
  translation.textContent = payload.pt;

  const label = document.createElement("div");
  label.className = "label";
  label.textContent = "Marcar como";
  label.hidden = true;

  const row = document.createElement("div");
  row.className = "row";
  row.hidden = true;

  const statuses: Array<{ key: WordStatus; label: string }> = [
    { key: "learning", label: "Learning" },
    { key: "learned", label: "Learned" },
    { key: "reinforce", label: "Reinforce" },
  ];

  const hint = document.createElement("div");
  hint.className = "hint";
  hint.textContent = "Salvo só neste navegador";

  const linkHint = document.createElement("div");
  linkHint.className = "link-hint";
  if (payload.insideLink) {
    const isMac =
      typeof navigator !== "undefined" &&
      /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    linkHint.textContent = isMac
      ? "⌘+clique para abrir o link"
      : "Ctrl+clique para abrir o link";
  } else {
    linkHint.hidden = true;
  }

  function paintStatusButtons(active: WordStatus): void {
    for (const b of row.querySelectorAll("button")) {
      b.classList.remove(
        "active-learning",
        "active-learned",
        "active-reinforce"
      );
    }
    const match = [...row.querySelectorAll("button")].find(
      (b) => b.textContent === statuses.find((s) => s.key === active)?.label
    );
    if (match) match.classList.add(`active-${active}`);
  }

  for (const s of statuses) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = s.label;
    if (payload.status === s.key) {
      btn.classList.add(`active-${s.key}`);
    }
    btn.addEventListener("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      try {
        await setWordStatus(payload.wordId, s.key);
      } catch (err) {
        console.warn("[Dom English] setWordStatus failed", err);
        hint.textContent = "Erro ao salvar status";
        return;
      }
      payload.status = s.key;
      anchor.dataset.status = s.key;
      paintStatusButtons(s.key);
      hint.textContent = `Salvo: ${s.label}`;
    });
    row.appendChild(btn);
  }

  async function revealTranslation(): Promise<void> {
    try {
      await markTranslationRevealed(payload.wordId);
    } catch (err) {
      console.warn("[Dom English] markTranslationRevealed failed", err);
      hint.textContent = "Erro ao salvar";
      return;
    }
    payload.status = "reinforce";
    anchor.dataset.status = "reinforce";
    revealBtn.hidden = true;
    prompt.hidden = true;
    translation.hidden = false;
    label.hidden = false;
    row.hidden = false;
    paintStatusButtons("reinforce");
    hint.textContent = "Revelou a tradução — marcado para reforço";
    positionPanel(panel, anchor);
  }

  revealBtn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    void revealTranslation();
  });

  panel.append(
    word,
    pronounce,
    prompt,
    revealBtn,
    translation,
    label,
    row,
    hint,
    linkHint
  );
  root.appendChild(panel);
  positionPanel(panel, anchor);

  // Chrome may load voices asynchronously
  if (canSpeak && speechSynthesis.getVoices().length === 0) {
    speechSynthesis.addEventListener("voiceschanged", () => {}, {
      once: true,
    });
  }

  panel.addEventListener("mouseenter", clearHide);
  panel.addEventListener("mouseleave", () => {
    hideTimer = setTimeout(hideTooltip, 200);
  });
}

export function scheduleHideTooltip(ms = 250): void {
  clearHide();
  hideTimer = setTimeout(hideTooltip, ms);
}
