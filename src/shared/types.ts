export type WordStatus = "learning" | "learned" | "reinforce";

export type WordSource = "builtin" | "user" | "llm";

/** CEFR proficiency for target-language vocabulary difficulty. */
export type CefrLevel = "A1" | "A2" | "B1" | "B2" | "C1" | "C2";

export interface LangPair {
  from: string;
  to: string;
}

/** Source-language term (`pt`) is matched on the page; `en` is the replacement. */
export interface WordPair {
  id: string;
  /** Term in langFrom (historically Portuguese). */
  pt: string;
  /** Translation in langTo (historically English). */
  en: string;
  /**
   * Informal phonetic spelling of the TARGET word (`en`) for speakers of
   * langFrom — not IPA. Must encode the TARGET-language pronunciation
   * (e.g. PT→EN: volume → "vólium", never "volumë").
   */
  phonetic?: string;
  /**
   * One short target-language sentence that uses `en`.
   * Shown in the tooltip and sent to the tutor. Never highlighted on the page.
   */
  example?: string;
  status: WordStatus;
  source?: WordSource;
  langFrom?: string;
  langTo?: string;
  tags?: string[];
}

export interface WordStateMap {
  [wordId: string]: WordStatus;
}

/** Light SM-2-style spaced-repetition state (no alarms). */
export interface SrsState {
  ease: number;
  intervalDays: number;
  dueDayKey: string;
  reps: number;
  lapses: number;
  lastReviewedAt: string;
}

export type SrsByWordId = Record<string, SrsState>;

export interface LlmConfig {
  enabled: boolean;
  baseUrl: string;
  model: string;
}

export interface SuggestedPair {
  term: string;
  translation: string;
  /** Informal phonetic of `translation` for speakers of the source language. */
  phonetic?: string;
  /** One short target-language sentence that uses `translation`. */
  example?: string;
  context?: string;
}

/** @deprecated Kept for migrating older installs; no longer generated. */
export interface SuggestedLink {
  title: string;
  url: string;
  reason?: string;
}

export interface ThemePack {
  pairs: SuggestedPair[];
}

export interface StorageData {
  wordStates: WordStateMap;
  dailyQuota: number;
  lastDayKey: string;
  wordsShownToday: string[];
  /** Theme-generated vocabulary (source: llm). */
  customWords: WordPair[];
  activeLangPair: LangPair;
  srsByWordId: SrsByWordId;
  llmConfig: LlmConfig;
  /** Free-text learning theme, e.g. "tecnologia front-end". */
  learningTheme: string;
  /** CEFR level for vocabulary difficulty (target language). */
  proficiencyLevel: CefrLevel;
  /** @deprecated Legacy site suggestions; no longer written by generation. */
  suggestedLinks: SuggestedLink[];
  /** Day key when the current theme pack was generated. */
  themePackDayKey: string;
  /** Theme string used for the current pack (detect changes). */
  themePackTheme: string;
  /** CEFR level used for the current pack (detect changes). */
  themePackLevel: CefrLevel | "";
  /** Word ids actually highlighted on a page today. */
  wordsExposedToday: string[];
  /** Word ids whose translation was revealed today (needs reinforce). */
  wordsRevealedToday: string[];
  /** See VOCAB_SHAPE_CHUNKS. Missing or 1 means the LLM pool is still loose words. */
  vocabShape: number;
}

export const DEFAULT_DAILY_QUOTA = 5;
export const MIN_DAILY_QUOTA = 1;
export const MAX_DAILY_QUOTA = 15;
export const MAX_REPLACEMENTS_PER_PAGE = 80;

export const DEFAULT_LANG_PAIR: LangPair = { from: "pt", to: "en" };

/** Used when the user leaves the theme input empty. */
export const DEFAULT_EVERYDAY_THEME = "dia a dia";

export const DEFAULT_CEFR_LEVEL: CefrLevel = "B1";

export const CEFR_LEVEL_OPTIONS: Array<{
  id: CefrLevel;
  label: string;
}> = [
  { id: "A1", label: "A1 — iniciante" },
  { id: "A2", label: "A2 — básico" },
  { id: "B1", label: "B1 — intermediário" },
  { id: "B2", label: "B2 — intermediário alto" },
  { id: "C1", label: "C1 — avançado" },
  { id: "C2", label: "C2 — proficiência" },
];

export const DEFAULT_LLM_CONFIG: LlmConfig = {
  enabled: true,
  baseUrl: "http://127.0.0.1:11434",
  model: "qwen3:8b",
};

export const LLM_MODEL_OPTIONS = [
  "qwen3:8b",
  "qwen3-fast",
  "llama3.1:8b",
] as const;

export const DEFAULT_SRS_EASE = 2.5;
/** Target vocabulary count from one "Gerar palavras" click. */
export const THEME_PACK_WORD_COUNT = 300;
/** Words requested per Ollama batch while filling the pack. */
export const THEME_PACK_BATCH_SIZE = 25;
/** Max Ollama round-trips per generation (stops early when target is met). */
export const THEME_PACK_MAX_BATCHES = 20;
/** Max pairs accepted from a single model response. */
export const MAX_THEME_WORDS = THEME_PACK_BATCH_SIZE;
/**
 * Lexicon shape. 1 = loose words only.
 * 2 = words or short chunks, each with an example sentence.
 * The next Gerar palavras replaces the active pair's LLM pool when stored shape is older.
 */
export const VOCAB_SHAPE_CHUNKS = 2;
