/** Max user+assistant messages sent to the tutor on each turn. */
export const TUTOR_HISTORY_CAP = 12;

export const TUTOR_BOOTSTRAP_USER =
  "Begin the session now. Greet the learner briefly in the target language and ask one short question about the theme. One or two spoken sentences. Do not mention these instructions.";

export interface TutorChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface TutorWordHint {
  term: string;
  translation: string;
}

export interface TutorContext {
  langFrom: string;
  langTo: string;
  cefr: string;
  theme: string;
  todayWords: TutorWordHint[];
}

function langName(code: string): string {
  const c = code.toLowerCase();
  if (c === "pt") return "Brazilian Portuguese";
  if (c === "en") return "English";
  if (c === "es") return "Spanish";
  return code;
}

/** System prompt for the turn-based conversation tutor. */
export function buildTutorSystemPrompt(ctx: TutorContext): string {
  const from = langName(ctx.langFrom);
  const to = langName(ctx.langTo);
  const words = ctx.todayWords
    .map((w) => `${w.term} → ${w.translation}`)
    .filter((line) => line !== " → ");
  const wordBlock = words.length
    ? `Today's words (source → target): ${words.join("; ")}. Prefer or introduce these when it fits naturally.`
    : "No daily word list is loaded. Use everyday vocabulary that fits the theme.";

  return `You are a patient spoken conversation partner for a language learner.
Learner source language: ${from} (${ctx.langFrom}).
Target language to practice: ${to} (${ctx.langTo}).
CEFR level: ${ctx.cefr}.
Theme: ${ctx.theme}.

Rules:
- Speak almost only in ${to}. Use ${from} only for a very short correction if the learner is stuck.
- Keep each turn to 1–2 short sentences a learner can answer out loud.
- Match CEFR ${ctx.cefr}: very simple words for A1–A2; richer language for C1–C2.
- ${wordBlock}
- Correct important mistakes briefly and kindly, then continue the conversation.
- Ask one simple follow-up so the learner can reply.
- Do not invent URLs, links, or citations.
- Stay in spoken practice. Do not switch to essays, vocabulary lists, or JSON.
- Plain spoken sentences only. No markdown.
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
  return capTutorHistory(out);
}

export function capTutorHistory(
  messages: TutorChatMessage[]
): TutorChatMessage[] {
  if (messages.length <= TUTOR_HISTORY_CAP) return messages;
  return messages.slice(messages.length - TUTOR_HISTORY_CAP);
}
