export type WordStatus = "learning" | "learned" | "reinforce";

export interface WordPair {
  id: string;
  pt: string;
  en: string;
  status: WordStatus;
}

export interface WordStateMap {
  [wordId: string]: WordStatus;
}

export interface StorageData {
  wordStates: WordStateMap;
  dailyQuota: number;
  lastDayKey: string;
  wordsShownToday: string[];
}

export const DEFAULT_DAILY_QUOTA = 5;
export const MIN_DAILY_QUOTA = 1;
export const MAX_DAILY_QUOTA = 15;
export const MAX_REPLACEMENTS_PER_PAGE = 80;
