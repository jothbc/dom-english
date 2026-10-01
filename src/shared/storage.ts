import {
  DEFAULT_CEFR_LEVEL,
  DEFAULT_DAILY_QUOTA,
  DEFAULT_EVERYDAY_THEME,
  DEFAULT_LANG_PAIR,
  DEFAULT_LLM_CONFIG,
  MAX_DAILY_QUOTA,
  MIN_DAILY_QUOTA,
  VOCAB_SHAPE_CHUNKS,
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
  "vocabShape",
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

/**
 * Drop phonetics that copy the target with accents (volume→volumë) or
 * copy the source term (gate/portão → pörtão) instead of the foreign sound.
 */
function sanitizeStoredPhonetic(
  raw: string | undefined,
  translation: string,
  term?: string
): string | undefined {
  if (!raw) return undefined;
  const p = raw.trim();
  if (!p) return undefined;
  const fold = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s]/g, "")
      .trim();
  const folded = fold(p);
  if (!folded) return undefined;
  if (folded === fold(translation)) return undefined;
  if (term && folded === fold(term)) return undefined;
  return p;
}

function clampQuota(n: unknown): number {
  const v = typeof n === "number" ? n : DEFAULT_DAILY_QUOTA;
  return Math.min(MAX_DAILY_QUOTA, Math.max(MIN_DAILY_QUOTA, Math.round(v)));
}

/** The product is Portuguese → English only. Other stored pairs are ignored. */
function normalizeLangPair(_raw: unknown): LangPair {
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
    const en = w.en.trim();
    const pt = w.pt.trim();
    out.push({
      id: w.id,
      pt,
      en,
      phonetic: sanitizeStoredPhonetic(
        typeof w.phonetic === "string" ? w.phonetic : undefined,
        en,
        pt
      ),
      status: (w.status as WordStatus) || "learning",
      source,
      langFrom: typeof w.langFrom === "string" ? w.langFrom : undefined,
      langTo: typeof w.langTo === "string" ? w.langTo : undefined,
      tags: Array.isArray(w.tags)
        ? w.tags.filter((t) => typeof t === "string")
        : undefined,
      ...normalizeExample(w.example),
    });
  }
  return out;
}

function normalizeExample(
  raw: unknown
): { example: string } | Record<string, never> {
  if (typeof raw !== "string") return {};
  const text = raw.trim();
  if (text.length < 8 || text.length > 180) return {};
  return { example: text };
}

function sameLangPair(
  word: { langFrom?: string; langTo?: string },
  langFrom: string,
  langTo: string
): boolean {
  return (
    (word.langFrom ?? "pt").toLowerCase() === langFrom.toLowerCase() &&
    (word.langTo ?? "en").toLowerCase() === langTo.toLowerCase()
  );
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
  const storedPair = current.activeLangPair as LangPair | undefined;
  if (
    !storedPair ||
    storedPair.from !== DEFAULT_LANG_PAIR.from ||
    storedPair.to !== DEFAULT_LANG_PAIR.to
  ) {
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
  // Strip phonetics that echo the source term (portão→pörtão) or the target
  if (Array.isArray(current.customWords)) {
    const cleaned = normalizeCustomWords(current.customWords);
    const changed = cleaned.some((w, i) => {
      const prev = (current.customWords as WordPair[])[i];
      return !prev || prev.phonetic !== w.phonetic;
    });
    if (changed || cleaned.length !== (current.customWords as unknown[]).length) {
      patch.customWords = cleaned;
    }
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
    vocabShape:
      typeof raw.vocabShape === "number" && raw.vocabShape > 0
        ? raw.vocabShape
        : 1,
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
  });
}

export async function setProficiencyLevel(level: CefrLevel): Promise<void> {
  const next = normalizeCefr(level);
  await chrome.storage.local.set({
    proficiencyLevel: next,
  });
}

/** Normalize source-language term for dedupe keys. */
export function normalizeTerm(term: string): string {
  return term.trim().toLowerCase();
}

/** Stable id / dedupe key: langFrom + normalized term. */
export function termKey(langFrom: string, term: string): string {
  return `${langFrom.toLowerCase()}:${normalizeTerm(term)}`;
}

/**
 * All known source terms for a language (customWords + matching builtins).
 * Used to exclude duplicates from LLM generation and merge.
 */
export function collectExistingTerms(
  data: StorageData,
  langFrom?: string,
  opts?: { includeCustom?: boolean }
): string[] {
  const from = (langFrom ?? data.activeLangPair.from).toLowerCase();
  const seen = new Set<string>();
  const includeCustom = opts?.includeCustom !== false;

  if (includeCustom) {
    for (const w of data.customWords) {
      const wFrom = (w.langFrom ?? "pt").toLowerCase();
      if (wFrom !== from) continue;
      const t = normalizeTerm(w.pt);
      if (t) seen.add(t);
    }
  }

  for (const w of WORD_LIST) {
    const wFrom = (w.langFrom ?? "pt").toLowerCase();
    if (wFrom !== from) continue;
    const t = normalizeTerm(w.pt);
    if (t) seen.add(t);
  }

  return [...seen];
}

export interface MergeThemePackResult {
  added: number;
  skipped: number;
  totalForLang: number;
  /** True when this generate replaced the pre-chunk pool for the active pair. */
  replacedLegacy: boolean;
}

export interface UpdatePhoneticsResult {
  updated: number;
  total: number;
  missing: number;
}

/**
 * Apply regenerated phonetics onto customWords for the active language pair.
 * Matches by termKey (langFrom + term).
 */
export async function applyPhoneticsToCustomWords(
  items: Array<{ term: string; translation: string; phonetic: string }>
): Promise<UpdatePhoneticsResult> {
  const data = await loadStorage();
  const langFrom = data.activeLangPair.from;
  const byTerm = new Map<string, string>();
  for (const item of items) {
    const ph = sanitizeStoredPhonetic(
      item.phonetic,
      item.translation,
      item.term
    );
    if (!ph) continue;
    byTerm.set(termKey(langFrom, item.term), ph);
  }

  let updated = 0;
  let total = 0;
  const next = data.customWords.map((w) => {
    const wFrom = (w.langFrom ?? "pt").toLowerCase();
    if (wFrom !== langFrom) return w;
    total++;
    const key = termKey(langFrom, w.pt);
    const phonetic = byTerm.get(key);
    if (!phonetic || phonetic === w.phonetic) return w;
    updated++;
    return { ...w, phonetic };
  });

  if (updated > 0) {
    await chrome.storage.local.set({ customWords: next });
  }

  const missing = Math.max(0, total - updated);
  return { updated, total, missing };
}

/**
 * Which customWords (active lang) still need a usable phonetic.
 */
export async function listWordsNeedingPhonetic(): Promise<
  Array<{ term: string; translation: string }>
> {
  const data = await loadStorage();
  const langFrom = data.activeLangPair.from;
  const out: Array<{ term: string; translation: string }> = [];
  for (const w of data.customWords) {
    if ((w.langFrom ?? "pt").toLowerCase() !== langFrom) continue;
    const ok = sanitizeStoredPhonetic(w.phonetic, w.en, w.pt);
    if (ok) continue;
    out.push({ term: w.pt, translation: w.en });
  }
  return out;
}

/**
 * All customWords for active lang (force full phonetic refresh).
 */
export async function listWordsForPhoneticRefresh(): Promise<
  Array<{ term: string; translation: string }>
> {
  const data = await loadStorage();
  const langFrom = data.activeLangPair.from;
  return data.customWords
    .filter((w) => (w.langFrom ?? "pt").toLowerCase() === langFrom)
    .map((w) => ({ term: w.pt, translation: w.en }));
}

/**
 * Append new LLM pairs into customWords. Never overwrites existing termKeys.
 * Does not write practice-site links. Drops phonetics that are cognate lookalikes.
 */
export async function mergeThemePack(opts: {
  theme: string;
  level: CefrLevel;
  pairs: SuggestedPair[];
}): Promise<MergeThemePackResult> {
  const data = await loadStorage();
  const day = todayKey();
  const level = normalizeCefr(opts.level);
  const langFrom = data.activeLangPair.from;
  const langTo = data.activeLangPair.to;
  const themeTag = effectiveTheme(opts.theme).trim();
  const hasIncoming = opts.pairs.some(
    (pair) => pair.term.trim() && pair.translation.trim()
  );
  const replacedLegacy =
    (data.vocabShape ?? 1) < VOCAB_SHAPE_CHUNKS && hasIncoming;

  let pool = data.customWords;
  let wordStates = data.wordStates;
  let srsByWordId = data.srsByWordId;
  let wordsExposedToday = data.wordsExposedToday;
  let wordsRevealedToday = data.wordsRevealedToday;

  if (replacedLegacy) {
    const dropped = new Set(
      pool
        .filter((word) => sameLangPair(word, langFrom, langTo))
        .map((word) => word.id)
    );
    pool = pool.filter((word) => !dropped.has(word.id));
    if (dropped.size) {
      wordStates = { ...wordStates };
      srsByWordId = { ...srsByWordId };
      for (const id of dropped) {
        delete wordStates[id];
        delete srsByWordId[id];
      }
      wordsExposedToday = wordsExposedToday.filter((id) => !dropped.has(id));
      wordsRevealedToday = wordsRevealedToday.filter((id) => !dropped.has(id));
    }
  }

  const existingKeys = new Set(
    pool
      .filter((w) => (w.langFrom ?? "pt").toLowerCase() === langFrom)
      .map((w) => termKey(langFrom, w.pt))
  );
  // Also block builtins so we do not duplicate the fallback lexicon
  for (const w of WORD_LIST) {
    if ((w.langFrom ?? "pt").toLowerCase() !== langFrom) continue;
    existingKeys.add(termKey(langFrom, w.pt));
  }

  const merged = [...pool];
  let added = 0;
  let skipped = 0;
  const batchSeen = new Set<string>();

  for (const p of opts.pairs) {
    const pt = p.term.trim();
    const en = p.translation.trim();
    if (!pt || !en) {
      skipped++;
      continue;
    }
    const key = termKey(langFrom, pt);
    if (batchSeen.has(key) || existingKeys.has(key)) {
      skipped++;
      continue;
    }
    batchSeen.add(key);
    existingKeys.add(key);
    const phonetic = sanitizeStoredPhonetic(p.phonetic, en, pt);
    const example = normalizeExample(p.example);
    merged.push({
      id: key,
      pt,
      en,
      ...(phonetic ? { phonetic } : {}),
      ...example,
      status: "learning",
      source: "llm",
      langFrom,
      langTo,
      tags: [themeTag, level],
    });
    added++;
  }

  const totalForLang = merged.filter(
    (w) => (w.langFrom ?? "pt").toLowerCase() === langFrom
  ).length;

  await chrome.storage.local.set({
    proficiencyLevel: level,
    customWords: merged,
    suggestedLinks: [],
    themePackDayKey: day,
    themePackTheme: themeTag.toLowerCase(),
    themePackLevel: level,
    vocabShape: VOCAB_SHAPE_CHUNKS,
    wordStates,
    srsByWordId,
    wordsExposedToday,
    wordsRevealedToday,
    // New pack should reshuffle today's list from the enlarged pool
    wordsShownToday: [],
  });

  return { added, skipped, totalForLang, replacedLegacy };
}

/** @deprecated Use mergeThemePack — kept name alias for older call sites. */
export async function applyThemePack(opts: {
  theme: string;
  level: CefrLevel;
  pairs: SuggestedPair[];
}): Promise<MergeThemePackResult> {
  return mergeThemePack(opts);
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
 * Priority: SRS due → reinforce → learning.
 * Status "learned" is never selected (including on a new day).
 */
export type TodayWord = WordPair & {
  status: WordStatus;
  /** True if this word was highlighted on a page today. */
  exposed: boolean;
};

export interface RefillResult {
  words: TodayWord[];
  added: number;
  /** How many slots are still empty after refill (pool exhausted). */
  shortfall: number;
  dailyQuota: number;
}

function pickCandidatesToFill(opts: {
  lexicon: WordPair[];
  selectedIds: string[];
  dailyQuota: number;
  resolveStatus: (id: string) => WordStatus;
  srsByWordId: SrsByWordId;
  dayKey: string;
  themeKey: string;
  langFrom: string;
  langTo: string;
}): string[] {
  const {
    lexicon,
    selectedIds,
    dailyQuota,
    resolveStatus,
    srsByWordId,
    dayKey,
    themeKey,
    langFrom,
    langTo,
  } = opts;
  const next = [...selectedIds];
  if (next.length >= dailyQuota) return next;

  const used = new Set(next);
  const candidates = lexicon
    .filter((w) => !used.has(w.id) && resolveStatus(w.id) !== "learned")
    .sort((a, b) => {
      const rank = (id: string) => {
        const due = isSrsDue(srsByWordId[id], dayKey);
        if (due) return 0;
        const s = resolveStatus(id);
        if (s === "reinforce") return 1;
        return 2;
      };
      return rank(a.id) - rank(b.id);
    });

  const seed = hashString(`${dayKey}:${langFrom}-${langTo}:${themeKey}`);
  const shuffled = seededShuffle(candidates, seed);
  const dueFirst = [
    ...shuffled.filter((w) => isSrsDue(srsByWordId[w.id], dayKey)),
    ...shuffled.filter((w) => !isSrsDue(srsByWordId[w.id], dayKey)),
  ];
  for (const w of dueFirst) {
    if (next.length >= dailyQuota) break;
    next.push(w.id);
  }
  return next;
}

export async function getTodaysWords(): Promise<TodayWord[]> {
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
  const exposedSet = new Set(data.wordsExposedToday);

  // Drop sticky ids that became learned (or left the lexicon)
  let selectedIds = wordsShownToday.filter(
    (id) => byId.has(id) && resolveStatus(id) !== "learned"
  );

  const beforeLen = selectedIds.length;
  if (selectedIds.length < dailyQuota) {
    selectedIds = pickCandidatesToFill({
      lexicon,
      selectedIds,
      dailyQuota,
      resolveStatus,
      srsByWordId,
      dayKey: key,
      themeKey: effectiveTheme(data.learningTheme),
      langFrom: data.activeLangPair.from,
      langTo: data.activeLangPair.to,
    });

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
  } else if (
    lastDayKey !== data.lastDayKey ||
    wordsShownToday.length !== selectedIds.length ||
    wordsShownToday.some((id, i) => id !== selectedIds[i]) ||
    beforeLen !== selectedIds.length
  ) {
    await chrome.storage.local.set({
      lastDayKey: key,
      wordsShownToday: selectedIds,
    });
  }

  return selectedIds
    .map((id) => {
      const base = byId.get(id)!;
      return {
        ...base,
        status: resolveStatus(id),
        exposed: exposedSet.has(id),
      };
    })
    .slice(0, dailyQuota);
}

/**
 * Explicitly refill today's sticky list up to dailyQuota (after marking learned).
 */
export async function refillTodaysWords(): Promise<RefillResult> {
  const data = await loadStorage();
  const key = todayKey();
  const dailyQuota = data.dailyQuota;
  const lexicon = await getLexicon(data.activeLangPair);
  const byId = new Map(lexicon.map((w) => [w.id, w]));
  const resolveStatus = (id: string): WordStatus =>
    data.wordStates[id] ?? byId.get(id)?.status ?? "learning";
  const exposedSet = new Set(data.wordsExposedToday);

  let selectedIds = (data.wordsShownToday ?? []).filter(
    (id) => byId.has(id) && resolveStatus(id) !== "learned"
  );
  const before = selectedIds.length;

  selectedIds = pickCandidatesToFill({
    lexicon,
    selectedIds,
    dailyQuota,
    resolveStatus,
    srsByWordId: data.srsByWordId,
    dayKey: key,
    themeKey: effectiveTheme(data.learningTheme),
    langFrom: data.activeLangPair.from,
    langTo: data.activeLangPair.to,
  });

  if (selectedIds.length > dailyQuota) {
    selectedIds = selectedIds.slice(0, dailyQuota);
  }

  await chrome.storage.local.set({
    lastDayKey: key,
    wordsShownToday: selectedIds,
  });

  const words: TodayWord[] = selectedIds.map((id) => {
    const base = byId.get(id)!;
    return {
      ...base,
      status: resolveStatus(id),
      exposed: exposedSet.has(id),
    };
  });

  return {
    words,
    added: Math.max(0, selectedIds.length - before),
    shortfall: Math.max(0, dailyQuota - selectedIds.length),
    dailyQuota,
  };
}

/** Lexicon rows for the DB panel (active lang pair). */
export async function listLexiconForDb(): Promise<
  Array<WordPair & { status: WordStatus; exposed: boolean }>
> {
  const data = await loadStorage();
  const lexicon = await getLexicon(data.activeLangPair);
  const exposedSet = new Set(data.wordsExposedToday);
  return lexicon.map((w) => ({
    ...w,
    status: data.wordStates[w.id] ?? w.status ?? "learning",
    exposed: exposedSet.has(w.id),
  }));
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
