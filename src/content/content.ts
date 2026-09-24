import { WORD_LIST } from "../data/words.js";
import {
  getTodaysWords,
  loadStorage,
  markWordsExposed,
} from "../shared/storage.js";
import {
  MAX_REPLACEMENTS_PER_PAGE,
  type WordStatus,
} from "../shared/types.js";
import {
  hideTooltip,
  showTooltip,
  type TooltipPayload,
} from "./tooltip.js";
import cssText from "./content.css";

const SKIP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEXTAREA",
  "INPUT",
  "SELECT",
  "OPTION",
  "CODE",
  "PRE",
  "KBD",
  "SAMP",
  "SVG",
  "MATH",
  "IFRAME",
]);

interface ActiveWord {
  id: string;
  pt: string;
  en: string;
  status: WordStatus;
  ptLower: string;
}

let replacementCount = 0;
let pattern: RegExp | null = null;
let byPtLower = new Map<string, ActiveWord>();
const pendingExposed = new Set<string>();
let exposeFlushTimer: ReturnType<typeof setTimeout> | null = null;

function queueExposure(wordId: string): void {
  pendingExposed.add(wordId);
  if (exposeFlushTimer) return;
  exposeFlushTimer = setTimeout(() => {
    exposeFlushTimer = null;
    const ids = [...pendingExposed];
    pendingExposed.clear();
    if (ids.length) void markWordsExposed(ids);
  }, 400);
}

function injectStyles(): void {
  if (document.getElementById("dom-english-styles")) return;
  const style = document.createElement("style");
  style.id = "dom-english-styles";
  style.textContent = cssText;
  (document.head || document.documentElement).appendChild(style);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildMatcher(words: ActiveWord[]): void {
  byPtLower = new Map(words.map((w) => [w.ptLower, w]));
  const sorted = [...words].sort((a, b) => b.pt.length - a.pt.length);
  const alts = sorted.map((w) => escapeRegExp(w.pt)).join("|");
  pattern = alts
    ? new RegExp(`(?<![\\p{L}\\p{N}_])(${alts})(?![\\p{L}\\p{N}_])`, "giu")
    : null;
}

function shouldSkipNode(node: Node): boolean {
  const el =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as Element)
      : node.parentElement;
  if (!el) return true;
  if (el.closest?.(".dom-english-word, #dom-english-tooltip-host")) {
    return true;
  }
  let cur: Element | null = el;
  while (cur) {
    if (SKIP_TAGS.has(cur.tagName)) return true;
    if (cur instanceof HTMLElement) {
      if (cur.isContentEditable) return true;
      if (cur.getAttribute("contenteditable") === "true") return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

function preserveCase(original: string, replacement: string): string {
  if (original === original.toUpperCase()) return replacement.toUpperCase();
  if (
    original.length > 0 &&
    original[0] === original[0].toUpperCase() &&
    original.slice(1) === original.slice(1).toLowerCase()
  ) {
    return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

function wrapMatch(matchText: string, word: ActiveWord): HTMLSpanElement {
  const span = document.createElement("span");
  span.className = "dom-english-word";
  span.dataset.wordId = word.id;
  span.dataset.pt = word.pt;
  span.dataset.en = word.en;
  span.dataset.status = word.status;
  span.setAttribute("tabindex", "0");
  span.setAttribute("role", "button");
  // Do not leak the translation in title/aria — reveal only via tooltip button
  const shown = preserveCase(matchText, word.en);
  span.setAttribute("aria-label", `Palavra para aprender: ${shown}`);
  span.textContent = shown;
  queueExposure(word.id);
  return span;
}

function processTextNode(textNode: Text): void {
  if (!pattern || replacementCount >= MAX_REPLACEMENTS_PER_PAGE) return;
  if (shouldSkipNode(textNode)) return;

  const text = textNode.nodeValue;
  if (!text || !text.trim()) return;

  pattern.lastIndex = 0;
  if (!pattern.test(text)) return;
  pattern.lastIndex = 0;

  const frag = document.createDocumentFragment();
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  let changed = false;

  while ((m = pattern.exec(text)) !== null) {
    if (replacementCount >= MAX_REPLACEMENTS_PER_PAGE) break;
    const matched = m[1] ?? m[0];
    const word = byPtLower.get(matched.toLowerCase());
    if (!word) continue;

    if (m.index > lastIndex) {
      frag.appendChild(document.createTextNode(text.slice(lastIndex, m.index)));
    }
    frag.appendChild(wrapMatch(matched, word));
    lastIndex = m.index + matched.length;
    replacementCount++;
    changed = true;
  }

  if (!changed) return;
  if (lastIndex < text.length) {
    frag.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
  textNode.parentNode?.replaceChild(frag, textNode);
}

function walk(root: Node): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (replacementCount >= MAX_REPLACEMENTS_PER_PAGE) {
        return NodeFilter.FILTER_REJECT;
      }
      if (shouldSkipNode(node)) return NodeFilter.FILTER_REJECT;
      const v = node.nodeValue;
      if (!v || !v.trim()) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const nodes: Text[] = [];
  let n: Node | null;
  while ((n = walker.nextNode())) {
    nodes.push(n as Text);
  }
  for (const t of nodes) {
    processTextNode(t);
    if (replacementCount >= MAX_REPLACEMENTS_PER_PAGE) break;
  }
}

function payloadFromEl(el: HTMLElement): TooltipPayload | null {
  const wordId = el.dataset.wordId;
  const pt = el.dataset.pt;
  const en = el.dataset.en;
  if (!wordId || !pt || !en) return null;
  const status = (el.dataset.status as WordStatus) || "learning";
  return { wordId, pt, en, status };
}

function onActivate(target: EventTarget | null): void {
  const el =
    target instanceof Element
      ? target.closest<HTMLElement>(".dom-english-word")
      : null;
  if (!el) {
    hideTooltip();
    return;
  }
  const payload = payloadFromEl(el);
  if (!payload) return;
  showTooltip(el, payload);
}

function bindEvents(): void {
  document.addEventListener(
    "click",
    (ev) => {
      const t = ev.target;
      if (!(t instanceof Element)) {
        hideTooltip();
        return;
      }
      // Shadow-retargeted clicks land on the host. Do not steal them —
      // otherwise hideTooltip() runs before Learning/Learned/Reinforce.
      if (t.closest("#dom-english-tooltip-host")) {
        return;
      }
      if (t.closest(".dom-english-word")) {
        ev.stopPropagation();
        onActivate(t);
        return;
      }
      hideTooltip();
    },
    true
  );

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") hideTooltip();
    if (
      (ev.key === "Enter" || ev.key === " ") &&
      ev.target instanceof HTMLElement &&
      ev.target.classList.contains("dom-english-word")
    ) {
      ev.preventDefault();
      onActivate(ev.target);
    }
  });

  document.addEventListener(
    "focusin",
    (ev) => {
      if (
        ev.target instanceof HTMLElement &&
        ev.target.classList.contains("dom-english-word")
      ) {
        onActivate(ev.target);
      }
    },
    true
  );
}

async function init(): Promise<void> {
  if (!document.documentElement) return;

  injectStyles();
  bindEvents();

  try {
    const todays = await getTodaysWords();
    const words: ActiveWord[] = todays.map((w) => ({
      id: w.id,
      pt: w.pt,
      en: w.en,
      status: w.status,
      ptLower: w.pt.toLowerCase(),
    }));

    if (words.length === 0) {
      const data = await loadStorage();
      if (
        data.activeLangPair.from === "pt" &&
        data.activeLangPair.to === "en" &&
        !data.learningTheme.trim()
      ) {
        for (const w of WORD_LIST.slice(0, 5)) {
          words.push({
            id: w.id,
            pt: w.pt,
            en: w.en,
            status: w.status,
            ptLower: w.pt.toLowerCase(),
          });
        }
      }
    }

    buildMatcher(words);
    if (document.body) walk(document.body);

    let pending = false;
    const mo = new MutationObserver(() => {
      if (pending || replacementCount >= MAX_REPLACEMENTS_PER_PAGE) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        if (document.body) walk(document.body);
      });
    });
    mo.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  } catch (err) {
    console.warn("[Dom English] init failed", err);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.wordStates) return;
    const states = changes.wordStates.newValue as
      | Record<string, WordStatus>
      | undefined;
    if (!states) return;
    document.querySelectorAll<HTMLElement>(".dom-english-word").forEach((el) => {
      const id = el.dataset.wordId;
      if (id && states[id]) {
        el.dataset.status = states[id];
      }
    });
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => void init());
} else {
  void init();
}
