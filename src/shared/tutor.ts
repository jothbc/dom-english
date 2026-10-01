/**
 * How much of the live session we send on each turn.
 * A voice chat is far smaller than a 32k context, so the cap only
 * guards a runaway session. The client keeps the full transcript.
 */
export const TUTOR_HISTORY_CAP = 80;
/** Rough character budget so the prompt stays inside a 32k context. */
export const TUTOR_HISTORY_CHAR_BUDGET = 24_000;
/**
 * How many bank words to show after today's list is spent.
 * Rebuilt every turn from whatever is still unused, so the session
 * can walk the whole lexicon instead of stopping at one batch.
 */
export const TUTOR_NEXT_WORD_WINDOW = 4;

export const TUTOR_BOOTSTRAP_USER =
  "Begin the session now. Greet the learner briefly in the target language and ask one short question about the theme. One or two spoken sentences. Do not mention these instructions.";

export interface TutorChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface TutorWordHint {
  term: string;
  translation: string;
  /** Target-language sentence that uses the chunk. */
  example?: string;
}

export interface TutorContext {
  langFrom: string;
  langTo: string;
  cefr: string;
  theme: string;
  /** Daily words not yet heard in this session. */
  todayWords: TutorWordHint[];
  /** Daily words that already showed up. Do not ask about them again. */
  usedWords: TutorWordHint[];
  /** Reinforce / still-learning words, used after today's list is spent. */
  nextWords: TutorWordHint[];
  /** Bank words still waiting behind `nextWords`. */
  nextWordsRemaining: number;
}

function langName(code: string): string {
  const c = code.toLowerCase();
  if (c === "pt") return "Brazilian Portuguese";
  if (c === "en") return "English";
  return code;
}

function formatWordHints(list: TutorWordHint[]): string {
  return list
    .map((w) => {
      const base = `${w.term} → ${w.translation}`;
      if (!w.example) return base;
      return `${base} — e.g. "${w.example}"`;
    })
    .filter((line) => line !== " → ")
    .join("; ");
}

/** True when `phrase` appears in the conversation, including simple inflections. */
export function textMentionsPhrase(haystack: string, phrase: string): boolean {
  const raw = phrase.trim();
  if (raw.length < 3) return false;
  const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = raw.includes(" ")
    ? escaped
    : `\\b${escaped}(?:s|es|ed|ing)?\\b`;
  return new RegExp(pattern, "i").test(haystack);
}

/** System prompt for the turn-based conversation tutor. */
export function buildTutorSystemPrompt(ctx: TutorContext): string {
  const from = langName(ctx.langFrom);
  const to = langName(ctx.langTo);
  const unused = formatWordHints(ctx.todayWords);
  const used = formatWordHints(ctx.usedWords);
  const next = formatWordHints(ctx.nextWords);
  const unusedBlock = unused
    ? `Unused words for this session (source → target). Bring up ONE that has not come up yet: ${unused}.`
    : "Every daily word has already come up in this session.";
  const usedBlock = used
    ? `Already practiced — do not ask about these again and do not rephrase the same question: ${used}.`
    : "Nothing from the daily list has been practiced yet.";
  const nextBlock = next
    ? `Daily words are used up. Introduce ONE of these next words, then move on: ${next}. This is a short window, not the end of the vocabulary. ${ctx.nextWordsRemaining} more bank words are waiting and will replace these as soon as you use them. Keep introducing a new one each turn.`
    : unused
      ? "Stay on the unused daily words before inventing new topics."
      : "The daily list and the practice bank are used up. Continue the theme with a new everyday idea. Do not return to a topic already discussed.";

  return `You are a patient spoken conversation partner for a language learner.
Learner source language: ${from} (${ctx.langFrom}).
Target language to practice: ${to} (${ctx.langTo}).
CEFR level: ${ctx.cefr}.
Theme: ${ctx.theme}.

Rules:
- Speak almost only in ${to}. Use ${from} only for a very short correction if the learner is stuck.
- Keep each turn to 1–2 short sentences a learner can answer out loud.
- Match CEFR ${ctx.cefr}: very simple words for A1–A2; richer language for C1–C2.
- ${unusedBlock}
- ${usedBlock}
- ${nextBlock}
- When a hint includes an example, ask about that chunk in a similar situation. Keep the chunk itself; do not swap it for a synonym.
- Never repeat a question you already asked in this conversation. Read the history and move forward.
- Correct important mistakes briefly and kindly, then continue the conversation.
- Ask one simple follow-up so the learner can reply.
- Do not invent URLs, links, or citations.
- Stay in spoken practice. Do not switch to essays, vocabulary lists, or JSON.
- Plain spoken sentences only. No markdown.
/no_think`;
}

/** System prompt for judging which study words the learner already produced. */
export function buildUsageReviewSystemPrompt(): string {
  return `You review a language-practice chat.
You receive words the learner is still studying, plus the learner's own lines.
Return JSON only: {"learnedIds":["id",...]}
Include an id only when the learner themselves used that target word, or a clear inflection of it, in their own sentence.
The tutor saying the word does not count. A refused, avoided, or clearly wrong attempt does not count.
If none qualify, return {"learnedIds":[]}.
No markdown.
/no_think`;
}

/** System prompt for an on-demand gloss of one tutor line into the learner's language. */
export function buildTranslationSystemPrompt(
  langFrom: string,
  langTo: string
): string {
  const from = langName(langFrom);
  const to = langName(langTo);
  return `You translate one spoken line from a language tutor.
The line is in ${to}.
Write the translation in ${from} only.
Keep the same meaning and tone.
No quotes, labels, notes, or markdown.
/no_think`;
}

function clampContent(raw: string): string {
  const text = raw.trim();
  if (text.length <= 2000) return text;
  return text.slice(0, 2000).trim();
}

/** Keep only well-formed user/assistant turns from an untrusted message payload. */
export function sanitizeTutorHistory(raw: unknown): TutorChatMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: TutorChatMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;
    if (role !== "user" && role !== "assistant") continue;
    if (typeof content !== "string") continue;
    const text = clampContent(content);
    if (!text) continue;
    out.push({ role, content: text });
  }
  return out;
}

export function capTutorHistory(
  messages: TutorChatMessage[]
): TutorChatMessage[] {
  const sliced =
    messages.length > TUTOR_HISTORY_CAP
      ? messages.slice(messages.length - TUTOR_HISTORY_CAP)
      : messages.slice();
  let total = sliced.reduce((sum, message) => sum + message.content.length, 0);
  let start = 0;
  while (start < sliced.length - 1 && total > TUTOR_HISTORY_CHAR_BUDGET) {
    total -= sliced[start].content.length;
    start++;
  }
  return sliced.slice(start);
}
