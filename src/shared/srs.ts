import {
  DEFAULT_SRS_EASE,
  type SrsState,
  type WordStatus,
} from "./types.js";
import { todayKey } from "./storage-day.js";

function addDays(dayKey: string, days: number): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + Math.max(0, Math.round(days)));
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function defaultSrsState(now = todayKey()): SrsState {
  return {
    ease: DEFAULT_SRS_EASE,
    intervalDays: 0,
    dueDayKey: now,
    reps: 0,
    lapses: 0,
    lastReviewedAt: new Date().toISOString(),
  };
}

/**
 * Map Learning / Learned / Reinforce to a light SM-2 schedule.
 * Learning → due tomorrow; Reinforce → due today / ease down;
 * Learned → longer interval / ease up.
 */
export function applyStatusToSrs(
  prev: SrsState | undefined,
  status: WordStatus,
  day = todayKey()
): SrsState {
  const base = prev ?? defaultSrsState(day);
  const nowIso = new Date().toISOString();

  if (status === "reinforce") {
    const ease = Math.max(1.3, base.ease - 0.2);
    return {
      ease,
      intervalDays: 0,
      dueDayKey: day,
      reps: base.reps,
      lapses: base.lapses + 1,
      lastReviewedAt: nowIso,
    };
  }

  if (status === "learning") {
    return {
      ease: base.ease,
      intervalDays: 1,
      dueDayKey: addDays(day, 1),
      reps: base.reps + 1,
      lapses: base.lapses,
      lastReviewedAt: nowIso,
    };
  }

  // learned
  const ease = Math.min(3.0, base.ease + 0.15);
  const prevInterval = Math.max(1, base.intervalDays || 1);
  const intervalDays =
    base.reps === 0 ? 3 : Math.min(30, Math.round(prevInterval * ease));
  return {
    ease,
    intervalDays,
    dueDayKey: addDays(day, intervalDays),
    reps: base.reps + 1,
    lapses: base.lapses,
    lastReviewedAt: nowIso,
  };
}

export function isSrsDue(srs: SrsState | undefined, day = todayKey()): boolean {
  if (!srs) return true;
  return srs.dueDayKey <= day;
}
