/**
 * MV3 service worker — storage defaults, Ollama theme packs, voice tutor.
 */
import {
  chatTutorTurn,
  generatePhoneticsForPairs,
  generateThemePack,
  judgeLearnerUsage,
  testOllamaConnection,
  translateTutorLine,
} from "../shared/ollama.js";
import {
  applyPhoneticsToCustomWords,
  collectExistingTerms,
  effectiveTheme,
  ensureStorageDefaults,
  getLexicon,
  getTodaysWords,
  listWordsForPhoneticRefresh,
  loadStorage,
  mergeThemePack,
} from "../shared/storage.js";
import {
  TUTOR_BOOTSTRAP_USER,
  TUTOR_NEXT_WORD_WINDOW,
  buildTutorSystemPrompt,
  capTutorHistory,
  sanitizeTutorHistory,
  textMentionsPhrase,
  type TutorChatMessage,
  type TutorWordHint,
} from "../shared/tutor.js";
import {
  THEME_PACK_WORD_COUNT,
  VOCAB_SHAPE_CHUNKS,
  type LlmConfig,
} from "../shared/types.js";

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
  | { type: "dom-english-voice-translate"; text?: unknown }
  | { type: "dom-english-voice-review"; history?: unknown };

function mentionedInChat(
  blob: string,
  term: string,
  translation: string
): boolean {
  return (
    textMentionsPhrase(blob, translation) || textMentionsPhrase(blob, term)
  );
}

async function tutorSystemFromStorage(
  history: TutorChatMessage[] = []
): Promise<{
  system: string;
  llmConfig: LlmConfig;
  langTo: string;
  langFrom: string;
  cefr: string;
  theme: string;
}> {
  const data = await loadStorage();
  const today = await getTodaysWords();
  const lexicon = await getLexicon(data.activeLangPair);
  const theme = effectiveTheme(data.learningTheme);
  const blob = history.map((message) => message.content).join("\n");
  const todayIds = new Set(today.map((word) => word.id));

  const toHint = (word: {
    pt: string;
    en: string;
    example?: string;
  }): TutorWordHint => ({
    term: word.pt,
    translation: word.en,
    ...(word.example ? { example: word.example } : {}),
  });
  const unusedToday: TutorWordHint[] = [];
  const usedToday: TutorWordHint[] = [];
  for (const word of today) {
    const hint = toHint(word);
    if (mentionedInChat(blob, word.pt, word.en)) usedToday.push(hint);
    else unusedToday.push(hint);
  }

  const queued =
    unusedToday.length > 0
      ? []
      : lexicon
          .map((word) => ({
            word,
            status: data.wordStates[word.id] ?? word.status,
          }))
          .filter(
            (item) =>
              !todayIds.has(item.word.id) &&
              item.status !== "learned" &&
              !mentionedInChat(blob, item.word.pt, item.word.en)
          )
          .sort((a, b) => {
            const rank = (status: string) => (status === "reinforce" ? 0 : 1);
            return rank(a.status) - rank(b.status);
          });
  const nextWords: TutorWordHint[] = queued
    .slice(0, TUTOR_NEXT_WORD_WINDOW)
    .map((item) => toHint(item.word));
  const nextWordsRemaining = Math.max(
    0,
    queued.length - nextWords.length
  );

  const system = buildTutorSystemPrompt({
    langFrom: data.activeLangPair.from,
    langTo: data.activeLangPair.to,
    cefr: data.proficiencyLevel,
    theme,
    todayWords: unusedToday,
    usedWords: usedToday,
    nextWords,
    nextWordsRemaining,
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
        const legacyPool = (data.vocabShape ?? 1) < VOCAB_SHAPE_CHUNKS;
        const excludeTerms = collectExistingTerms(data, undefined, {
          includeCustom: !legacyPool,
        });

        const pack = await generateThemePack({
          config: data.llmConfig,
          theme,
          langFrom: data.activeLangPair.from,
          langTo: data.activeLangPair.to,
          cefrLevel: data.proficiencyLevel,
          excludeTerms,
          targetCount: THEME_PACK_WORD_COUNT,
          onProgress: (step) => {
            const message =
              step === "words"
                ? `1/3 Gerando ${THEME_PACK_WORD_COUNT} palavras…`
                : step === "examples"
                  ? "2/3 Escrevendo frases de uso…"
                  : "3/3 Gerando fonética…";
            void chrome.runtime
              .sendMessage({
                type: "dom-english-generate-progress",
                message,
              })
              .catch(() => undefined);
          },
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
          examples: pack.pairs.filter((pair) => pair.example).length,
          phonetics: pack.pairs.filter((pair) => pair.phonetic).length,
          replacedLegacy: merged.replacedLegacy,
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
        const session = [
          ...sanitizeTutorHistory(msg.history),
          { role: "user" as const, content: userText.slice(0, 2000) },
        ];
        const ctx = await tutorSystemFromStorage(session);
        const withUser = capTutorHistory(session);
        const reply = await chatTutorTurn({
          config: ctx.llmConfig,
          system: ctx.system,
          messages: withUser,
        });
        const history = [
          ...session,
          { role: "assistant" as const, content: reply },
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
          error: err instanceof Error ? err.message : "Tutor turn failed",
        });
      }
    })();
    return true;
  }

  if (msg?.type === "dom-english-voice-review") {
    void (async () => {
      try {
        const session = sanitizeTutorHistory(msg.history);
        const userLines = session
          .filter((message) => message.role === "user")
          .map((message) => message.content);
        const userBlob = userLines.join("\n");
        const data = await loadStorage();
        const lexicon = await getLexicon(data.activeLangPair);
        const candidates = lexicon
          .filter((word) => {
            const status = data.wordStates[word.id] ?? word.status;
            return (
              status === "learning" &&
              (textMentionsPhrase(userBlob, word.en) ||
                textMentionsPhrase(userBlob, word.pt))
            );
          })
          .slice(0, 40)
          .map((word) => ({
            id: word.id,
            term: word.pt,
            translation: word.en,
          }));
        const learnedIds = await judgeLearnerUsage({
          config: data.llmConfig,
          words: candidates,
          userLines,
        });
        sendResponse({ ok: true, learnedIds });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Usage review failed",
          learnedIds: [],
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
            message: "Nenhuma palavra em aprendizado neste idioma",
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
