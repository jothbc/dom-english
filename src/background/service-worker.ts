/**
 * MV3 service worker — storage defaults, Ollama theme packs, voice tutor.
 */
import {
  chatTutorTurn,
  generatePhoneticsForPairs,
  generateThemePack,
  testOllamaConnection,
  translateTutorLine,
} from "../shared/ollama.js";
import {
  applyPhoneticsToCustomWords,
  collectExistingTerms,
  effectiveTheme,
  ensureStorageDefaults,
  getTodaysWords,
  listWordsForPhoneticRefresh,
  loadStorage,
  mergeThemePack,
} from "../shared/storage.js";
import {
  TUTOR_BOOTSTRAP_USER,
  buildTutorSystemPrompt,
  capTutorHistory,
  sanitizeTutorHistory,
  type TutorChatMessage,
} from "../shared/tutor.js";
import { THEME_PACK_WORD_COUNT, type LlmConfig } from "../shared/types.js";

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
  | { type: "dom-english-refresh-phonetics" }
  | { type: "dom-english-voice-bootstrap" }
  | {
      type: "dom-english-voice-turn";
      history?: unknown;
      userText?: unknown;
    }
  | { type: "dom-english-voice-translate"; text?: unknown };

async function tutorSystemFromStorage(): Promise<{
  system: string;
  llmConfig: LlmConfig;
  langTo: string;
  langFrom: string;
  cefr: string;
  theme: string;
}> {
  const data = await loadStorage();
  const today = await getTodaysWords();
  const theme = effectiveTheme(data.learningTheme);
  const system = buildTutorSystemPrompt({
    langFrom: data.activeLangPair.from,
    langTo: data.activeLangPair.to,
    cefr: data.proficiencyLevel,
    theme,
    todayWords: today.map((w) => ({ term: w.pt, translation: w.en })),
  });
  return {
    system,
    llmConfig: data.llmConfig,
    langTo: data.activeLangPair.to,
    langFrom: data.activeLangPair.from,
    cefr: data.proficiencyLevel,
    theme,
  };
}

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

  if (msg?.type === "dom-english-voice-bootstrap") {
    void (async () => {
      try {
        const ctx = await tutorSystemFromStorage();
        const reply = await chatTutorTurn({
          config: ctx.llmConfig,
          system: ctx.system,
          messages: [{ role: "user", content: TUTOR_BOOTSTRAP_USER }],
        });
        const history: TutorChatMessage[] = [
          { role: "assistant", content: reply },
        ];
        sendResponse({
          ok: true,
          reply,
          history,
          langTo: ctx.langTo,
          langFrom: ctx.langFrom,
          cefr: ctx.cefr,
          theme: ctx.theme,
        });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Tutor greeting failed",
        });
      }
    })();
    return true;
  }

  if (msg?.type === "dom-english-voice-turn") {
    void (async () => {
      try {
        const userText =
          typeof msg.userText === "string" ? msg.userText.trim() : "";
        if (!userText) {
          sendResponse({ ok: false, error: "Empty utterance" });
          return;
        }
        const ctx = await tutorSystemFromStorage();
        const withUser = capTutorHistory([
          ...sanitizeTutorHistory(msg.history),
          { role: "user", content: userText.slice(0, 2000) },
        ]);
        const reply = await chatTutorTurn({
          config: ctx.llmConfig,
          system: ctx.system,
          messages: withUser,
        });
        const history = capTutorHistory([
          ...withUser,
          { role: "assistant", content: reply },
        ]);
        sendResponse({
          ok: true,
          reply,
          history,
          langTo: ctx.langTo,
          langFrom: ctx.langFrom,
          cefr: ctx.cefr,
          theme: ctx.theme,
        });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Tutor turn failed",
        });
      }
    })();
    return true;
  }

  if (msg?.type === "dom-english-voice-translate") {
    void (async () => {
      try {
        const text = typeof msg.text === "string" ? msg.text.trim() : "";
        if (!text) {
          sendResponse({ ok: false, error: "Empty text" });
          return;
        }
        const data = await loadStorage();
        const translation = await translateTutorLine({
          config: data.llmConfig,
          text,
          langFrom: data.activeLangPair.from,
          langTo: data.activeLangPair.to,
        });
        sendResponse({ ok: true, translation });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Translation failed",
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
