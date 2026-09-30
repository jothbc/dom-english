/**
 * MV3 service worker — storage defaults, Ollama theme packs, messaging.
 */
import {
  applyPhoneticsToCustomWords,
  collectExistingTerms,
  effectiveTheme,
  ensureStorageDefaults,
  listWordsForPhoneticRefresh,
  loadStorage,
  mergeThemePack,
} from "../shared/storage.js";
import {
  generatePhoneticsForPairs,
  generateThemePack,
  testOllamaConnection,
} from "../shared/ollama.js";
import { THEME_PACK_WORD_COUNT } from "../shared/types.js";

chrome.runtime.onInstalled.addListener(() => {
  void ensureStorageDefaults();
});

chrome.runtime.onStartup?.addListener(() => {
  void ensureStorageDefaults();
});

type IncomingMessage =
  | { type: "dom-english-ping" }
  | { type: "dom-english-test-ollama" }
  | { type: "dom-english-generate-theme" }
  | { type: "dom-english-refresh-phonetics" };

chrome.runtime.onMessage.addListener((msg: IncomingMessage, _sender, sendResponse) => {
  if (msg?.type === "dom-english-ping") {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
    return false;
  }

  if (msg?.type === "dom-english-test-ollama") {
    void (async () => {
      try {
        const data = await loadStorage();
        const result = await testOllamaConnection(data.llmConfig);
        sendResponse(result);
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Unknown error",
        });
      }
    })();
    return true;
  }

  if (msg?.type === "dom-english-generate-theme") {
    void (async () => {
      try {
        const data = await loadStorage();
        const theme = effectiveTheme(data.learningTheme);
        const excludeTerms = collectExistingTerms(data);

        const pack = await generateThemePack({
          config: data.llmConfig,
          theme,
          langFrom: data.activeLangPair.from,
          langTo: data.activeLangPair.to,
          cefrLevel: data.proficiencyLevel,
          excludeTerms,
          targetCount: THEME_PACK_WORD_COUNT,
        });

        const merged = await mergeThemePack({
          theme,
          level: data.proficiencyLevel,
          pairs: pack.pairs,
        });

        sendResponse({
          ok: true,
          pairs: merged.added,
          skipped: merged.skipped,
          total: merged.totalForLang,
          generated: pack.pairs.length,
        });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Theme generation failed",
        });
      }
    })();
    return true;
  }

  if (msg?.type === "dom-english-refresh-phonetics") {
    void (async () => {
      try {
        const data = await loadStorage();
        const words = await listWordsForPhoneticRefresh();
        if (!words.length) {
          sendResponse({
            ok: true,
            updated: 0,
            total: 0,
            generated: 0,
            message: "Nenhuma palavra no pool para este idioma",
          });
          return;
        }

        const generated = await generatePhoneticsForPairs({
          config: data.llmConfig,
          langFrom: data.activeLangPair.from,
          langTo: data.activeLangPair.to,
          pairs: words,
        });

        const applied = await applyPhoneticsToCustomWords(generated);
        sendResponse({
          ok: true,
          updated: applied.updated,
          total: applied.total,
          generated: generated.length,
          missing: Math.max(0, words.length - generated.length),
        });
      } catch (err) {
        sendResponse({
          ok: false,
          error:
            err instanceof Error ? err.message : "Phonetic refresh failed",
        });
      }
    })();
    return true;
  }

  return false;
});
