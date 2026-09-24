/**
 * MV3 service worker — keeps storage defaults warm and answers ping from popup.
 */
import {
  DEFAULT_DAILY_QUOTA,
  type StorageData,
} from "../shared/types.js";

chrome.runtime.onInstalled.addListener(async () => {
  const current = await chrome.storage.local.get([
    "dailyQuota",
    "wordStates",
    "lastDayKey",
    "wordsShownToday",
  ]);
  const patch: Partial<StorageData> = {};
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
  if (Object.keys(patch).length) {
    await chrome.storage.local.set(patch);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "dom-english-ping") {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
    return true;
  }
  return false;
});
