import {
  DEFAULT_CEFR_LEVEL,
  DEFAULT_DAILY_QUOTA,
  DEFAULT_EVERYDAY_THEME,
  DEFAULT_LANG_PAIR,
  DEFAULT_LLM_CONFIG,
  MAX_DAILY_QUOTA,
  MIN_DAILY_QUOTA,
  type CefrLevel,
  type LangPair,
  type LlmConfig,
  type SuggestedLink,
  type SrsByWordId,
  type StorageData,
  type SuggestedPair,
  type WordPair,
  type WordSource,
  type WordStateMap,
  type WordStatus,
} from "./types.js";
import { WORD_LIST } from "../data/words.js";
import { applyStatusToSrs, isSrsDue } from "./srs.js";
import { todayKey } from "./storage-day.js";

export { todayKey };

const CEFR_SET = new Set<CefrLevel>(["A1", "A2", "B1", "B2", "C1", "C2"]);

const STORAGE_KEYS = [
  "wordStates",
  "dailyQuota",
  "lastDayKey",
  "wordsShownToday",
  "customWords",
  "activeLangPair",
  "srsByWordId",
  "llmConfig",
  "learningTheme",
  "proficiencyLevel",
  "suggestedLinks",
  "themePackDayKey",
  "themePackTheme",
  "themePackLevel",
  "wordsExposedToday",
  "wordsRevealedToday",
] as const;

function normalizeCefr(raw: unknown): CefrLevel {
  if (typeof raw === "string" && CEFR_SET.has(raw as CefrLevel)) {
    return raw as CefrLevel;
  }
  return DEFAULT_CEFR_LEVEL;
}

function normalizeIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x): x is string => typeof x === "string" && x.length > 0);
}

/** Theme used for LLM packs; empty input → everyday default. */
export function effectiveTheme(theme: string): string {
  const t = theme.trim();
  return t || DEFAULT_EVERYDAY_THEME;
}

function clampQuota(n: unknown): number {
  const v = typeof n === "number" ? n : DEFAULT_DAILY_QUOTA;
  return Math.min(MAX_DAILY_QUOTA, Math.max(MIN_DAILY_QUOTA, Math.round(v)));
}

function normalizeLangPair(raw: unknown): LangPair {
  if (
    raw &&
    typeof raw === "object" &&
    typeof (raw as LangPair).from === "string" &&
    typeof (raw as LangPair).to === "string"
  ) {
    return {
      from: (raw as LangPair).from.toLowerCase(),
      to: (raw as LangPair).to.toLowerCase(),
    };
  }
  return { ...DEFAULT_LANG_PAIR };
}

function normalizeLlmConfig(raw: unknown): LlmConfig {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_LLM_CONFIG };
  const o = raw as Partial<LlmConfig>;
  return {
    enabled: Boolean(o.enabled),
    baseUrl:
      typeof o.baseUrl === "string" && o.baseUrl.trim()
        ? o.baseUrl.replace(/\/$/, "")
        : DEFAULT_LLM_CONFIG.baseUrl,
    model:
      typeof o.model === "string" && o.model.trim()
        ? o.model.trim()
        : DEFAULT_LLM_CONFIG.model,
  };
}

function normalizeCustomWords(raw: unknown): WordPair[] {
  if (!Array.isArray(raw)) return [];
  const out: WordPair[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const w = item as Partial<WordPair>;
    if (
      typeof w.id !== "string" ||
      typeof w.pt !== "string" ||
      typeof w.en !== "string"
    ) {
      continue;
    }
    const source: WordSource =
      w.source === "llm" || w.source === "user" || w.source === "builtin"
        ? w.source
        : "llm";
    out.push({
      id: w.id,
      pt: w.pt.trim(),
      en: w.en.trim(),
      status: (w.status as WordStatus) || "learning",
      source,
      langFrom: typeof w.langFrom === "string" ? w.langFrom : undefined,
      langTo: typeof w.langTo === "string" ? w.langTo : undefined,
      tags: Array.isArray(w.tags)
        ? w.tags.filter((t) => typeof t === "string")
        : undefined,
    });
  }
  return out;
}

function normalizeLinks(raw: unknown): SuggestedLink[] {
  if (!Array.isArray(raw)) return [];
  const out: SuggestedLink[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Partial<SuggestedLink>;
    if (typeof o.url !== "string" || typeof o.title !== "string") continue;
    out.push({
      title: o.title,
      url: o.url,
      reason: typeof o.reason === "string" ? o.reason : undefined,
    });
  }
  return out;
}

function normalizeSrs(raw: unknown): SrsByWordId {
  if (!raw || typeof raw !== "object") return {};
  const out: SrsByWordId = {};
  for (const [id, v] of Object.entries(raw as SrsByWordId)) {
    if (!v || typeof v !== "object") continue;
    out[id] = {
      ease: typeof v.ease === "number" ? v.ease : 2.5,
      intervalDays: typeof v.intervalDays === "number" ? v.intervalDays : 0,
      dueDayKey: typeof v.dueDayKey === "string" ? v.dueDayKey : todayKey(),
      reps: typeof v.reps === "number" ? v.reps : 0,
      lapses: typeof v.lapses === "number" ? v.lapses : 0,
      lastReviewedAt:
        typeof v.lastReviewedAt === "string"
          ? v.lastReviewedAt
          : new Date().toISOString(),
    };
  }
  return out;
}

/** Seed missing keys without wiping prior data. */
export async function ensureStorageDefaults(): Promise<void> {
  const current = await chrome.storage.local.get([...STORAGE_KEYS]);
  const patch: Record<string, unknown> = {};
  if (typeof current.dailyQuota !== "number") {
    patch.dailyQuota = DEFAULT_DAILY_QUOTA;
  }
  if (!current.wordStates || typeof current.wordStates !== "object") {
    patch.wordStates = {};
  }
  if (typeof current.lastDayKey !== "string") {
    patch.lastDayKey = "";
  }
  if (!Array.isArray(current.wordsShownToday)) {
    patch.wordsShownToday = [];
  }
  if (!Array.isArray(current.customWords)) {
    patch.customWords = [];
  }
  if (!current.activeLangPair) {
    patch.activeLangPair = { ...DEFAULT_LANG_PAIR };
  }
  if (!current.srsByWordId || typeof current.srsByWordId !== "object") {
    patch.srsByWordId = {};
  }
  if (!current.llmConfig || typeof current.llmConfig !== "object") {
    patch.llmConfig = { ...DEFAULT_LLM_CONFIG };
  }
  if (typeof current.learningTheme !== "string") {
    patch.learningTheme = "";
  }
  if (!current.proficiencyLevel) {
    patch.proficiencyLevel = DEFAULT_CEFR_LEVEL;
  }
  if (!Array.isArray(current.suggestedLinks)) {
    patch.suggestedLinks = [];
  }
  if (typeof current.themePackDayKey !== "string") {
    patch.themePackDayKey = "";
  }
  if (typeof current.themePackTheme !== "string") {
    patch.themePackTheme = "";
  }
  if (typeof current.themePackLevel !== "string") {
    patch.themePackLevel = "";
  }
  if (!Array.isArray(current.wordsExposedToday)) {
    patch.wordsExposedToday = [];
  }
  if (!Array.isArray(current.wordsRevealedToday)) {
    patch.wordsRevealedToday = [];
  }
  if (Object.keys(patch).length) {
    await chrome.storage.local.set(patch);
  }
}

export async function loadStorage(): Promise<StorageData> {
  const raw = await chrome.storage.local.get([...STORAGE_KEYS]);
  return {
    wordStates: (raw.wordStates as WordStateMap) ?? {},
    dailyQuota: clampQuota(raw.dailyQuota),
    lastDayKey: typeof raw.lastDayKey === "string" ? raw.lastDayKey : "",
    wordsShownToday: Array.isArray(raw.wordsShownToday)
      ? (raw.wordsShownToday as string[])
      : [],
    customWords: normalizeCustomWords(raw.customWords),
    activeLangPair: normalizeLangPair(raw.activeLangPair),
    srsByWordId: normalizeSrs(raw.srsByWordId),
    llmConfig: normalizeLlmConfig(raw.llmConfig),
    learningTheme:
      typeof raw.learningTheme === "string" ? raw.learningTheme : "",
    proficiencyLevel: normalizeCefr(raw.proficiencyLevel),
    suggestedLinks: normalizeLinks(raw.suggestedLinks),
    themePackDayKey:
      typeof raw.themePackDayKey === "string" ? raw.themePackDayKey : "",
    themePackTheme:
      typeof raw.themePackTheme === "string" ? raw.themePackTheme : "",
    themePackLevel:
      typeof raw.themePackLevel === "string" &&
      CEFR_SET.has(raw.themePackLevel as CefrLevel)
        ? (raw.themePackLevel as CefrLevel)
        : "",
    wordsExposedToday: normalizeIdList(raw.wordsExposedToday),
    wordsRevealedToday: normalizeIdList(raw.wordsRevealedToday),
  };
}

export function pairMatchesLang(w: WordPair, pair: LangPair): boolean {
  const from = (w.langFrom ?? "pt").toLowerCase();
  const to = (w.langTo ?? "en").toLowerCase();
  return from === pair.from && to === pair.to;
}

/**
 * When a theme pack exists, use it as the active lexicon (scoped learning).
 * Otherwise fall back to the builtin everyday list.
 */
export async function getLexicon(pair?: LangPair): Promise<WordPair[]> {
  const data = await loadStorage();
  const lang = pair ?? data.activeLangPair;
  const themeWords = data.customWords.filter(
    (w) => pairMatchesLang(w, lang) && (w.source === "llm" || !w.source)
  );

  // Theme pack (including everyday LLM pack) wins when present
  if (themeWords.length > 0) {
    return themeWords;
  }

  const byId = new Map<string, WordPair>();
  for (const w of WORD_LIST) {
    const normalized: WordPair = {
      ...w,
      source: w.source ?? "builtin",
      langFrom: w.langFrom ?? "pt",
      langTo: w.langTo ?? "en",
    };
    if (pairMatchesLang(normalized, lang)) {
      byId.set(normalized.id, normalized);
    }
  }
  return [...byId.values()];
}

export async function setDailyQuota(quota: number): Promise<void> {
  await chrome.storage.local.set({ dailyQuota: clampQuota(quota) });
}

export async function setActiveLangPair(pair: LangPair): Promise<void> {
  await chrome.storage.local.set({
    activeLangPair: {
      from: pair.from.toLowerCase(),
      to: pair.to.toLowerCase(),
    },
    wordsShownToday: [],
    // Force theme pack refresh for the new language pair
    themePackDayKey: "",
  });
}

export async function setLlmConfig(
  partial: Partial<LlmConfig>
): Promise<LlmConfig> {
  const data = await loadStorage();
  const merged: LlmConfig = { ...data.llmConfig };
  if (typeof partial.enabled === "boolean") merged.enabled = partial.enabled;
  if (typeof partial.baseUrl === "string" && partial.baseUrl.trim()) {
    merged.baseUrl = partial.baseUrl.trim();
  }
  if (typeof partial.model === "string" && partial.model.trim()) {
    merged.model = partial.model.trim();
  }
  const next = normalizeLlmConfig(merged);
  await chrome.storage.local.set({ llmConfig: next });
  return next;
}

export async function setLearningTheme(theme: string): Promise<void> {
  const trimmed = theme.trim();
  await chrome.storage.local.set({
    learningTheme: trimmed,
    // Invalidate pack so the next generate uses the new theme
    themePackDayKey: "",
    themePackTheme: "",
    themePackLevel: "",
  });
}

export async function setProficiencyLevel(level: CefrLevel): Promise<void> {
  const next = normalizeCefr(level);
  await chrome.storage.local.set({
    proficiencyLevel: next,
    themePackDayKey: "",
    themePackLevel: "",
  });
}

function slugId(term: string, translation: string): string {
  const base = `${term}-${translation}`
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  return `theme-${base || "word"}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Replace theme vocabulary + suggested links from an LLM pack. */
export async function applyThemePack(opts: {
  theme: string;
  level: CefrLevel;
  pairs: SuggestedPair[];
  links: SuggestedLink[];
}): Promise<void> {
  const data = await loadStorage();
  const day = todayKey();
  const level = normalizeCefr(opts.level);
  const words: WordPair[] = [];
  const seen = new Set<string>();

  for (const p of opts.pairs) {
    const pt = p.term.trim();
    const en = p.translation.trim();
    if (!pt || !en) continue;
    const key = pt.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    words.push({
      id: slugId(pt, en),
      pt,
      en,
      status: "learning",
      source: "llm",
      langFrom: data.activeLangPair.from,
      langTo: data.activeLangPair.to,
      tags: [opts.theme.trim(), level],
    });
  }

  await chrome.storage.local.set({
    proficiencyLevel: level,
    customWords: words,
    suggestedLinks: opts.links,
    themePackDayKey: day,
    themePackTheme: effectiveTheme(opts.theme).toLowerCase(),
    themePackLevel: level,
    wordsShownToday: [],
  });
}

export async function clearThemePack(): Promise<void> {
  await chrome.storage.local.set({
    customWords: [],
    suggestedLinks: [],
    themePackDayKey: "",
    themePackTheme: "",
    themePackLevel: "",
    wordsShownToday: [],
  });
}

/** True when we should call the LLM for a fresh theme pack. */
export function needsThemePackRefresh(data: StorageData): boolean {
  if (!data.llmConfig.enabled) return false;
  const theme = effectiveTheme(data.learningTheme);
  const day = todayKey();
  if (data.themePackTheme !== theme.toLowerCase()) return true;
  if (data.themePackLevel !== data.proficiencyLevel) return true;
  if (data.themePackDayKey !== day) return true;
  if (!data.customWords.length) return true;
  return false;
}

/** Record that words were actually highlighted on a page. */
export async function markWordsExposed(wordIds: string[]): Promise<void> {
  if (!wordIds.length) return;
  const data = await loadStorage();
  const set = new Set(data.wordsExposedToday);
  let changed = false;
  for (const id of wordIds) {
    if (!set.has(id)) {
      set.add(id);
      changed = true;
    }
  }
  if (!changed) return;
  await chrome.storage.local.set({ wordsExposedToday: [...set] });
}

/**
 * User asked to see the translation → needs reinforce later.
 */
export async function markTranslationRevealed(wordId: string): Promise<void> {
  const data = await loadStorage();
  const revealed = new Set(data.wordsRevealedToday);
  revealed.add(wordId);
  const exposed = new Set(data.wordsExposedToday);
  exposed.add(wordId);

  const wordStates = { ...data.wordStates, [wordId]: "reinforce" as const };
  const srsByWordId = {
    ...data.srsByWordId,
    [wordId]: applyStatusToSrs(data.srsByWordId[wordId], "reinforce"),
  };

  await chrome.storage.local.set({
    wordsRevealedToday: [...revealed],
    wordsExposedToday: [...exposed],
    wordStates,
    srsByWordId,
  });
}

export async function setWordStatus(
  wordId: string,
  status: WordStatus
): Promise<void> {
  const data = await loadStorage();
  const wordStates = { ...data.wordStates, [wordId]: status };
  const srsByWordId = {
    ...data.srsByWordId,
    [wordId]: applyStatusToSrs(data.srsByWordId[wordId], status),
  };
  await chrome.storage.local.set({ wordStates, srsByWordId });
}

export interface ReviewStats {
  dueToday: number;
  learning: number;
  learned: number;
  reinforce: number;
  themeWordCount: number;
}

export async function getReviewStats(): Promise<ReviewStats> {
  const data = await loadStorage();
  const lexicon = await getLexicon(data.activeLangPair);
  const day = todayKey();
  let dueToday = 0;
  let learning = 0;
  let learned = 0;
  let reinforce = 0;

  for (const w of lexicon) {
    const status = data.wordStates[w.id] ?? w.status;
    if (status === "learning") learning++;
    else if (status === "learned") learned++;
    else reinforce++;
    if (isSrsDue(data.srsByWordId[w.id], day)) dueToday++;
  }

  return {
    dueToday,
    learning,
    learned,
    reinforce,
    themeWordCount: data.customWords.filter((w) =>
      pairMatchesLang(w, data.activeLangPair)
    ).length,
  };
}

/**
 * End-of-day rule: exposed + never revealed → learned;
 * revealed already handled as reinforce when clicked.
 */
async function applyImplicitDayOutcomes(data: StorageData): Promise<{
  wordStates: WordStateMap;
  srsByWordId: SrsByWordId;
}> {
  const revealed = new Set(data.wordsRevealedToday);
  let wordStates = { ...data.wordStates };
  let srsByWordId = { ...data.srsByWordId };

  for (const id of data.wordsExposedToday) {
    if (revealed.has(id)) {
      // Already reinforce from markTranslationRevealed; keep
      if (wordStates[id] !== "reinforce") {
        wordStates[id] = "reinforce";
        srsByWordId[id] = applyStatusToSrs(srsByWordId[id], "reinforce");
      }
      continue;
    }
    // Saw the word on the page and never needed the translation → learned
    wordStates[id] = "learned";
    srsByWordId[id] = applyStatusToSrs(srsByWordId[id], "learned");
  }

  return { wordStates, srsByWordId };
}

/**
 * Pick up to N words for "today". Rotates when the calendar day changes.
 * On day change, applies implicit learned/reinforce from DOM exposure.
 * Priority: SRS due → reinforce → learning → learned.
 */
export async function getTodaysWords(): Promise<
  Array<WordPair & { status: WordStatus }>
> {
  const data = await loadStorage();
  const key = todayKey();
  let {
    wordsShownToday,
    lastDayKey,
    dailyQuota,
    wordStates,
    srsByWordId,
  } = data;

  if (lastDayKey && lastDayKey !== key) {
    const rolled = await applyImplicitDayOutcomes(data);
    wordStates = rolled.wordStates;
    srsByWordId = rolled.srsByWordId;
    wordsShownToday = [];
    lastDayKey = key;
    await chrome.storage.local.set({
      lastDayKey: key,
      wordsShownToday: [],
      wordsExposedToday: [],
      wordsRevealedToday: [],
      wordStates,
      srsByWordId,
    });
  } else if (!lastDayKey || lastDayKey !== key) {
    wordsShownToday = [];
    lastDayKey = key;
  }

  const lexicon = await getLexicon(data.activeLangPair);
  const byId = new Map(lexicon.map((w) => [w.id, w]));
  const resolveStatus = (id: string): WordStatus =>
    wordStates[id] ?? byId.get(id)?.status ?? "learning";

  let selectedIds = wordsShownToday.filter((id) => byId.has(id));

  if (selectedIds.length < dailyQuota) {
    const used = new Set(selectedIds);
    const candidates = lexicon.filter((w) => !used.has(w.id)).sort((a, b) => {
      const rank = (id: string) => {
        const due = isSrsDue(srsByWordId[id], key);
        if (due) return 0;
        const s = resolveStatus(id);
        if (s === "reinforce") return 1;
        if (s === "learning") return 2;
        return 3;
      };
      return rank(a.id) - rank(b.id);
    });

    const themeKey = effectiveTheme(data.learningTheme);
    const seed = hashString(
      `${key}:${data.activeLangPair.from}-${data.activeLangPair.to}:${themeKey}`
    );
    const shuffled = seededShuffle(candidates, seed);
    const dueFirst = [
      ...shuffled.filter((w) => isSrsDue(srsByWordId[w.id], key)),
      ...shuffled.filter((w) => !isSrsDue(srsByWordId[w.id], key)),
    ];
    for (const w of dueFirst) {
      if (selectedIds.length >= dailyQuota) break;
      selectedIds.push(w.id);
    }

    await chrome.storage.local.set({
      lastDayKey: key,
      wordsShownToday: selectedIds,
      dailyQuota,
      wordStates,
      srsByWordId,
    });
  } else if (selectedIds.length > dailyQuota) {
    selectedIds = selectedIds.slice(0, dailyQuota);
    await chrome.storage.local.set({
      lastDayKey: key,
      wordsShownToday: selectedIds,
    });
  } else if (lastDayKey !== data.lastDayKey || wordsShownToday.length === 0) {
    await chrome.storage.local.set({
      lastDayKey: key,
      wordsShownToday: selectedIds,
    });
  }

  return selectedIds
    .map((id) => {
      const base = byId.get(id)!;
      return { ...base, status: resolveStatus(id) };
    })
    .slice(0, dailyQuota);
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededShuffle<T>(arr: T[], seed: number): T[] {
  const a = [...arr];
  let s = seed || 1;
  for (let i = a.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
