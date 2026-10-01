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
  phonetic?: string;
  example?: string;
  langTo: string;
}

let pattern: RegExp | null = null;
let byPtLower = new Map<string, ActiveWord>();
const pendingExposed = new Set<string>();
let exposeFlushTimer: ReturnType<typeof setTimeout> | null = null;
let rescanTimer: ReturnType<typeof setTimeout> | null = null;
const pendingRescanRoots = new Set<Node>();

function liveHighlightCount(): number {
  return document.querySelectorAll(".dom-english-word").length;
}

function canAddHighlight(): boolean {
  return liveHighlightCount() < MAX_REPLACEMENTS_PER_PAGE;
}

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
  span.dataset.langTo = word.langTo;
  if (word.phonetic) span.dataset.phonetic = word.phonetic;
  if (word.example) span.dataset.example = word.example;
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
  if (!pattern || !canAddHighlight()) return;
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
    if (!canAddHighlight()) break;
    const matched = m[1] ?? m[0];
    const word = byPtLower.get(matched.toLowerCase());
    if (!word) continue;

    if (m.index > lastIndex) {
      frag.appendChild(document.createTextNode(text.slice(lastIndex, m.index)));
    }
    frag.appendChild(wrapMatch(matched, word));
    lastIndex = m.index + matched.length;
    changed = true;
  }

  if (!changed) return;
  if (lastIndex < text.length) {
    frag.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
  textNode.parentNode?.replaceChild(frag, textNode);
}

function walk(root: Node): void {
  if (!pattern || !canAddHighlight()) return;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!canAddHighlight()) return NodeFilter.FILTER_REJECT;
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
    if (!canAddHighlight()) break;
  }
}

/** Queue a debounced rescan of mutated subtrees (SPA / infinite list). */
function scheduleRescan(roots: Node[]): void {
  for (const root of roots) {
    if (!root || root.nodeType === Node.DOCUMENT_NODE) {
      if (document.body) pendingRescanRoots.add(document.body);
      continue;
    }
    // Text nodes: walk their parent element
    if (root.nodeType === Node.TEXT_NODE) {
      const parent = root.parentNode;
      if (parent) pendingRescanRoots.add(parent);
      continue;
    }
    pendingRescanRoots.add(root);
  }
  if (rescanTimer) return;
  rescanTimer = setTimeout(() => {
    rescanTimer = null;
    const rootsToWalk = [...pendingRescanRoots];
    pendingRescanRoots.clear();
    if (!rootsToWalk.length) return;
    // Prefer scoped walks; if many roots or body itself, one body walk is enough
    const hasBody = rootsToWalk.some(
      (r) => r === document.body || r === document.documentElement
    );
    if (hasBody || rootsToWalk.length > 12) {
      if (document.body) walk(document.body);
      return;
    }
    for (const root of rootsToWalk) {
      if (!root.isConnected) continue;
      walk(root);
      if (!canAddHighlight()) break;
    }
  }, 80);
}

function collectMutationRoots(mutations: MutationRecord[]): Node[] {
  const roots: Node[] = [];
  for (const m of mutations) {
    if (m.type === "characterData" && m.target) {
      roots.push(m.target);
      continue;
    }
    if (m.type === "childList") {
      for (const node of m.addedNodes) {
        // Ignore our own highlight wrappers to avoid feedback loops
        if (
          node instanceof Element &&
          (node.classList?.contains("dom-english-word") ||
            node.id === "dom-english-tooltip-host")
        ) {
          continue;
        }
        roots.push(node);
      }
    }
  }
  return roots;
}

function payloadFromEl(el: HTMLElement): TooltipPayload | null {
  const wordId = el.dataset.wordId;
  const pt = el.dataset.pt;
  const en = el.dataset.en;
  if (!wordId || !pt || !en) return null;
  const status = (el.dataset.status as WordStatus) || "learning";
  const phonetic = el.dataset.phonetic || undefined;
  const example = el.dataset.example || undefined;
  const speakLang = el.dataset.langTo || "en";
  return { wordId, pt, en, status, phonetic, example, speakLang };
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
  const insideLink = Boolean(el.closest("a[href]"));
  showTooltip(el, { ...payload, insideLink });
}

/** Modifier click (or non-primary button) should keep native link navigation. */
function isLinkPassthroughClick(ev: MouseEvent): boolean {
  return ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey || ev.button !== 0;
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
      const wordEl = t.closest<HTMLElement>(".dom-english-word");
      if (wordEl) {
        // Ctrl/Cmd(+Shift/Alt) click: let the browser follow the parent link
        if (isLinkPassthroughClick(ev) && wordEl.closest("a[href]")) {
          hideTooltip();
          return;
        }
        // Plain click: open tooltip and block navigation when inside a link
        if (wordEl.closest("a[href]")) {
          ev.preventDefault();
        }
        ev.stopPropagation();
        onActivate(wordEl);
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
    const storage = await loadStorage();
    const defaultLangTo = storage.activeLangPair.to;
    const words: ActiveWord[] = todays.map((w) => ({
      id: w.id,
      pt: w.pt,
      en: w.en,
      status: w.status,
      ptLower: w.pt.toLowerCase(),
      phonetic: w.phonetic,
      example: w.example,
      langTo: w.langTo ?? defaultLangTo,
    }));

    if (words.length === 0) {
      if (
        storage.activeLangPair.from === "pt" &&
        storage.activeLangPair.to === "en" &&
        !storage.learningTheme.trim()
      ) {
        for (const w of WORD_LIST.slice(0, 5)) {
          words.push({
            id: w.id,
            pt: w.pt,
            en: w.en,
            status: w.status,
            ptLower: w.pt.toLowerCase(),
            phonetic: w.phonetic,
            example: w.example,
            langTo: w.langTo ?? "en",
          });
        }
      }
    }

    buildMatcher(words);
    if (document.body) walk(document.body);

    const mo = new MutationObserver((mutations) => {
      if (!pattern || !canAddHighlight()) return;
      const roots = collectMutationRoots(mutations);
      if (!roots.length) return;
      scheduleRescan(roots);
    });
    mo.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    // Soft navigations (SPA): URL may change before/after large DOM swaps.
    // MutationObserver handles the DOM; this nudges a body rescan as backup.
    const softNavRescan = (): void => {
      scheduleRescan([document.body].filter(Boolean) as Node[]);
    };
    window.addEventListener("popstate", softNavRescan);
    window.addEventListener("hashchange", softNavRescan);
    const wrapHistory = (method: "pushState" | "replaceState"): void => {
      const orig = history[method].bind(history);
      history[method] = function (
        this: History,
        ...args: Parameters<History["pushState"]>
      ) {
        const ret = orig(...args);
        softNavRescan();
        return ret;
      };
    };
    try {
      wrapHistory("pushState");
      wrapHistory("replaceState");
    } catch {
      /* some pages freeze history; observer still covers DOM */
    }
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
