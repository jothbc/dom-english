import {
  DEFAULT_DAILY_QUOTA,
  MAX_DAILY_QUOTA,
  MIN_DAILY_QUOTA,
  type StorageData,
  type WordStateMap,
  type WordStatus,
} from "./types.js";
import { WORD_LIST } from "../data/words.js";

const STORAGE_KEYS = [
  "wordStates",
  "dailyQuota",
  "lastDayKey",
  "wordsShownToday",
] as const;

export function todayKey(): string {
  // Local calendar day (browser timezone)
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function clampQuota(n: unknown): number {
  const v = typeof n === "number" ? n : DEFAULT_DAILY_QUOTA;
  return Math.min(MAX_DAILY_QUOTA, Math.max(MIN_DAILY_QUOTA, Math.round(v)));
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
  };
}

export async function setDailyQuota(quota: number): Promise<void> {
  await chrome.storage.local.set({ dailyQuota: clampQuota(quota) });
}

export async function setWordStatus(
  wordId: string,
  status: WordStatus
): Promise<void> {
  const data = await loadStorage();
  const wordStates = { ...data.wordStates, [wordId]: status };
  await chrome.storage.local.set({ wordStates });
}

/**
 * Pick up to N words for "today". Rotates when the calendar day changes.
 * Prefer learning/reinforce over learned; fill from stub list.
 */
export async function getTodaysWords(): Promise<
  Array<(typeof WORD_LIST)[number] & { status: WordStatus }>
> {
  const data = await loadStorage();
  const key = todayKey();
  let { wordsShownToday, lastDayKey, dailyQuota, wordStates } = data;

  if (lastDayKey !== key) {
    wordsShownToday = [];
    lastDayKey = key;
  }

  const byId = new Map(WORD_LIST.map((w) => [w.id, w]));
  const resolveStatus = (id: string): WordStatus =>
    wordStates[id] ?? byId.get(id)?.status ?? "learning";

  // Keep existing today's picks if still valid
  let selectedIds = wordsShownToday.filter((id) => byId.has(id));

  if (selectedIds.length < dailyQuota) {
    const used = new Set(selectedIds);
    const candidates = WORD_LIST.filter((w) => !used.has(w.id)).sort(
      (a, b) => {
        const rank = (id: string) => {
          const s = resolveStatus(id);
          if (s === "reinforce") return 0;
          if (s === "learning") return 1;
          return 2; // learned last
        };
        return rank(a.id) - rank(b.id);
      }
    );

    // Deterministic-ish daily shuffle: seed by day key
    const seed = hashString(key);
    const shuffled = seededShuffle(candidates, seed);
    for (const w of shuffled) {
      if (selectedIds.length >= dailyQuota) break;
      selectedIds.push(w.id);
    }

    await chrome.storage.local.set({
      lastDayKey: key,
      wordsShownToday: selectedIds,
      dailyQuota,
      wordStates,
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
