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
  margin-bottom: 8px;
}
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
`;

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

  panel.append(word, prompt, revealBtn, translation, label, row, hint);
  root.appendChild(panel);
  positionPanel(panel, anchor);

  panel.addEventListener("mouseenter", clearHide);
  panel.addEventListener("mouseleave", () => {
    hideTimer = setTimeout(hideTooltip, 200);
  });
}

export function scheduleHideTooltip(ms = 250): void {
  clearHide();
  hideTimer = setTimeout(hideTooltip, ms);
}
