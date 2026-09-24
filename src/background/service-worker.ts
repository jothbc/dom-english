/**
 * MV3 service worker — storage defaults, Ollama theme packs, messaging.
 */
import {
  applyThemePack,
  effectiveTheme,
  ensureStorageDefaults,
  loadStorage,
  needsThemePackRefresh,
} from "../shared/storage.js";
import {
  generateThemePack,
  testOllamaConnection,
} from "../shared/ollama.js";

chrome.runtime.onInstalled.addListener(() => {
  void ensureStorageDefaults();
});

chrome.runtime.onStartup?.addListener(() => {
  void ensureStorageDefaults();
});

type IncomingMessage =
  | { type: "dom-english-ping" }
  | { type: "dom-english-test-ollama" }
  | { type: "dom-english-generate-theme"; force?: boolean };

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
        if (!data.llmConfig.enabled) {
          sendResponse({
            ok: false,
            error: "Ative o LLM local no popup primeiro.",
          });
          return;
        }
        const theme = effectiveTheme(data.learningTheme);
        if (!msg.force && !needsThemePackRefresh(data)) {
          sendResponse({
            ok: true,
            skipped: true,
            pairs: data.customWords.length,
            links: data.suggestedLinks,
          });
          return;
        }

        const pack = await generateThemePack({
          config: data.llmConfig,
          theme,
          langFrom: data.activeLangPair.from,
          langTo: data.activeLangPair.to,
          cefrLevel: data.proficiencyLevel,
        });
        await applyThemePack({
          theme,
          level: data.proficiencyLevel,
          pairs: pack.pairs,
          links: pack.links,
        });
        sendResponse({
          ok: true,
          skipped: false,
          pairs: pack.pairs.length,
          links: pack.links,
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

  return false;
});
