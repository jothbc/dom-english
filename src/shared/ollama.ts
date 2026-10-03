import {
  buildTranslationSystemPrompt,
  buildUsageReviewSystemPrompt,
  type TutorChatMessage,
} from "./tutor.js";
import type {
  CefrLevel,
  LlmConfig,
  SuggestedPair,
  ThemePack,
} from "./types.js";
import {
  MAX_THEME_WORDS,
  THEME_PACK_WORD_COUNT,
} from "./types.js";
import { acceptLearnerPhonetic } from "./phonetic.js";
import { respellEnglish } from "./respell.js";

const DEFAULT_TIMEOUT_MS = 90_000;
/** Words-only JSON for one theme pack. Context length stays the Modelfile value. */
const THEME_WORDS_TIMEOUT_MS = 4 * 60_000;
const THEME_WORDS_NUM_PREDICT = 6144;
/** Usage sentences, one focused call per chunk of pairs. */
const EXAMPLE_BATCH = 25;
const EXAMPLE_NUM_PREDICT = 4096;

export class OllamaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OllamaError";
  }
}

function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/$/, "")}${path}`;
}

export async function testOllamaConnection(
  config: Pick<LlmConfig, "baseUrl">,
  timeoutMs = 8_000
): Promise<{ ok: true; models: string[] } | { ok: false; error: string }> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(joinUrl(config.baseUrl, "/api/tags"), {
      signal: ctrl.signal,
    });
    clearTimeout(t);
    if (!res.ok) {
      return { ok: false, error: `Ollama HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      models?: Array<{ name?: string }>;
    };
    const models = (data.models ?? [])
      .map((m) => m.name)
      .filter((n): n is string => Boolean(n));
    return { ok: true, models };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === "AbortError"
        ? "Ollama timeout — is it running?"
        : "Ollama offline? Start it and check the URL.";
    return { ok: false, error: msg };
  }
}

interface ChatResponse {
  message?: { content?: string };
  error?: string;
}

/** Index of the closing brace for the object that starts at `start`, or -1. */
function findObjectEnd(text: string, start: number): number {
  if (text[start] !== "{") return -1;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escape) {
        escape = false;
        continue;
      }
      if (c === "\\") {
        escape = true;
        continue;
      }
      if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Pull every finished object out of a truncated `{"pairs":[...]}` body.
 * A num_predict cutoff leaves the last element unclosed; the earlier ones are usable.
 */
function salvagePairObjects(text: string): unknown[] {
  const pairsKey = text.search(/"pairs"\s*:/);
  const arrayAt = text.indexOf("[", pairsKey >= 0 ? pairsKey : 0);
  if (arrayAt < 0) return [];
  const objects: unknown[] = [];
  let i = arrayAt + 1;
  while (i < text.length) {
    while (i < text.length && /[\s,]/.test(text[i] ?? "")) i++;
    if (text[i] !== "{") break;
    const end = findObjectEnd(text, i);
    if (end < 0) break;
    try {
      objects.push(JSON.parse(text.slice(i, end + 1)));
    } catch {
      break;
    }
    i = end + 1;
  }
  return objects;
}

function parseJsonObject(raw: string): Record<string, unknown> {
  let text = stripThink(raw).trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) text = fence[1].trim();

  const asObject = (value: unknown): Record<string, unknown> | undefined => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    return undefined;
  };

  try {
    const parsed = asObject(JSON.parse(text));
    if (parsed) return parsed;
  } catch {
    /* fall through */
  }

  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const parsed = asObject(JSON.parse(text.slice(start, end + 1)));
      if (parsed) return parsed;
    } catch {
      /* truncated tail */
    }
  }

  const salvaged = salvagePairObjects(text);
  if (salvaged.length) return { pairs: salvaged };
  throw new OllamaError("Model returned invalid JSON");
}

/**
 * Informal phonetic of the TARGET word for the learner's orthography.
 * Rejects IPA, copies of either word, and spellings of a Portuguese meaning.
 */
function parsePhonetic(
  raw: unknown,
  translation: string,
  term?: string
): string | undefined {
  return acceptLearnerPhonetic(raw, translation, term);
}

/** Keep a short target-language sentence that actually contains the chunk. */
function parseExample(raw: unknown, translation: string): string | undefined {
  if (typeof raw !== "string") return undefined;
  const text = raw.trim().replace(/^["']+|["']+$/g, "").trim();
  const chunk = translation.trim().toLowerCase();
  if (!text || !chunk || text.length < 8 || text.length > 180) return undefined;
  if (text.toLowerCase() === chunk) return undefined;
  if (!text.toLowerCase().includes(chunk)) return undefined;
  return text;
}

function parsePairs(list: unknown, limit = MAX_THEME_WORDS): SuggestedPair[] {
  if (!Array.isArray(list)) return [];
  const out: SuggestedPair[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const term = String(o.term ?? o.pt ?? o.source ?? "").trim();
    const translation = String(
      o.translation ?? o.en ?? o.target ?? ""
    ).trim();
    if (!term || !translation) continue;
    if (term.split(/\s+/).length > 5) continue;
    if (translation.split(/\s+/).length > 6) continue;
    if (/[.!?。]/.test(term) || /[.!?。]/.test(translation)) continue;
    const phonetic = parsePhonetic(
      o.phonetic ?? o.pronunciation ?? o.respelling,
      translation,
      term
    );
    const example = parseExample(
      o.example ?? o.sentence ?? o.context,
      translation
    );
    out.push({
      term,
      translation,
      ...(phonetic ? { phonetic } : {}),
      ...(example ? { example } : {}),
    });
    if (out.length >= limit) break;
  }
  return out;
}

function learnerLangName(code: string): string {
  const c = code.toLowerCase();
  if (c === "pt") return "Portuguese (Brazilian)";
  if (c === "en") return "English";
  return code;
}

function targetLangName(code: string): string {
  return learnerLangName(code);
}

function phoneticPromptExamples(): string {
  return `Phonetic = how the ENGLISH translation sounds, written with ordinary Brazilian letters.
Say the English word, then spell that sound. Never spell the Portuguese meaning.

Spelling rules:
- One chunk per English word, same order, separated by spaces. Hyphens only inside a word.
- Keep every word, including short ones: "to" is "tu", "of" is "óv", "it" is "ít".
- Walk the English word syllable by syllable, left to right. Do not move a consonant into the next syllable.
- The loud syllable is the only one with a strong vowel. A weak middle vowel (the uh sound) is "â" or "ã", never ô, é, or ó.
- English short "i" (dis, bit, sit) is "i", never "é".
- Mark that loud syllable with â ê í ó ú. English "j" is "j" or "dj". "sh" is "x" or "ch". "th" is "d", "t", or "f".
- Ending -age (leverage, manage, page) sounds like "idj", never "agem", "eij", or "kaar".
- Every consonant you write must be audible in the English word.

Examples (English → Brazilian spelling):
- gate (PT term "portão") → gueit (NOT "portão" / NOT "pörtão")
- uncle → âncou
- volume → vólium (NOT "volumë")
- chocolate → chóclêt
- people → píipou
- manager → mênijer
- folder → fóuder
- give up → guiv âp
- to leverage → tu lé-vê-ridj
- disconnect → discãnékt (loud syllable is the last one: dis + câ + nékt)
WRONG for "to leverage": "álá-van-kaar", "alavancár" (that is Portuguese alavancar; leverage has no n and no k).
WRONG for "disconnect": "déskôntêkt" (that uses é instead of i, stresses the weak middle vowel, and glues the n onto the wrong syllable).
NEVER put the Portuguese term, a synonym, or a lightly accented copy of either word in "phonetic".`;
}

interface ChatTurn {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Drop leaked reasoning blocks from models that ignore think:false. */
function stripThink(raw: string): string {
  return raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

async function postChat(opts: {
  config: LlmConfig;
  messages: ChatTurn[];
  timeoutMs?: number;
  temperature?: number;
  /** When true, ask Ollama for a JSON object (vocabulary generation). */
  json?: boolean;
  timeoutMessage?: string;
  numPredict?: number;
}): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(joinUrl(opts.config.baseUrl, "/api/chat"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: opts.config.model,
        stream: false,
        think: false,
        ...(opts.json ? { format: "json" as const } : {}),
        options: {
          temperature: opts.temperature ?? 0.45,
          ...(opts.numPredict ? { num_predict: opts.numPredict } : {}),
        },
        messages: opts.messages,
      }),
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof Error && err.name === "AbortError") {
      throw new OllamaError(
        opts.timeoutMessage ??
          "Ollama timeout — try qwen3:8b or a shorter theme"
      );
    }
    throw new OllamaError("Ollama offline? Start it and check the URL.");
  }
  clearTimeout(timer);

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new OllamaError(
      `Ollama HTTP ${res.status}${body ? `: ${body.slice(0, 120)}` : ""}`
    );
  }

  const data = (await res.json()) as ChatResponse;
  if (data.error) throw new OllamaError(data.error);
  const content = data.message?.content ?? "";
  if (!content.trim()) throw new OllamaError("Empty model response");
  return content;
}

async function chatJson(opts: {
  config: LlmConfig;
  system: string;
  user: string;
  timeoutMs?: number;
  temperature?: number;
  numPredict?: number;
}): Promise<Record<string, unknown>> {
  const content = await postChat({
    config: opts.config,
    timeoutMs: opts.timeoutMs,
    temperature: opts.temperature,
    json: true,
    numPredict: opts.numPredict,
    messages: [
      { role: "system", content: opts.system },
      { role: "user", content: opts.user },
    ],
  });
  return parseJsonObject(content);
}

/**
 * One free-text tutor turn (not JSON). `messages` is prior user/assistant
 * history; `system` is sent separately on every call.
 */
export async function chatTutorTurn(opts: {
  config: LlmConfig;
  system: string;
  messages: TutorChatMessage[];
  timeoutMs?: number;
}): Promise<string> {
  const content = await postChat({
    config: opts.config,
    timeoutMs: opts.timeoutMs ?? 45_000,
    temperature: 0.7,
    json: false,
    timeoutMessage: "Ollama timeout — the tutor took too long to answer",
    messages: [
      { role: "system", content: opts.system },
      ...opts.messages.map((m) => ({
        role: m.role,
        content: m.content,
      })),
    ],
  });
  const spoken = stripThink(content);
  if (!spoken) throw new OllamaError("Empty model response");
  if (spoken.length <= 800) return spoken;
  return `${spoken.slice(0, 800).trim()}…`;
}

/**
 * Which still-learning words the learner actually produced.
 * Ids outside `words` are dropped.
 */
export async function judgeLearnerUsage(opts: {
  config: LlmConfig;
  words: Array<{ id: string; term: string; translation: string }>;
  userLines: string[];
}): Promise<string[]> {
  if (!opts.words.length || !opts.userLines.length) return [];
  const listing = opts.words
    .map((word) => `${word.id} | ${word.term} → ${word.translation}`)
    .join("\n");
  const speech = opts.userLines.join("\n").slice(0, 12_000);
  const data = await chatJson({
    config: opts.config,
    system: buildUsageReviewSystemPrompt(),
    user: `Study words:\n${listing}\n\nLearner lines:\n${speech}`,
    timeoutMs: 45_000,
    temperature: 0.1,
  });
  const raw = data.learnedIds;
  if (!Array.isArray(raw)) return [];
  const allowed = new Set(opts.words.map((word) => word.id));
  return raw.filter(
    (id): id is string => typeof id === "string" && allowed.has(id)
  );
}

/** Plain translation of one tutor line into the learner's language. */
export async function translateTutorLine(opts: {
  config: LlmConfig;
  text: string;
  langFrom: string;
  langTo: string;
}): Promise<string> {
  const text = opts.text.trim().slice(0, 800);
  if (!text) throw new OllamaError("Empty text");
  const content = await postChat({
    config: opts.config,
    timeoutMs: 30_000,
    temperature: 0.2,
    json: false,
    timeoutMessage: "Ollama timeout — the translation took too long",
    messages: [
      {
        role: "system",
        content: buildTranslationSystemPrompt(opts.langFrom, opts.langTo),
      },
      { role: "user", content: text },
    ],
  });
  const translated = stripThink(content);
  if (!translated) throw new OllamaError("Empty model response");
  if (translated.length <= 800) return translated;
  return `${translated.slice(0, 800).trim()}…`;
}

function normalizeExcludeTerm(term: string): string {
  return term.trim().toLowerCase();
}

/**
 * One Ollama response of themed vocabulary pairs (no practice links).
 * `excludeTerms` is the full stored list for this language, not a sample.
 */
export async function generateThemePackBatch(opts: {
  config: LlmConfig;
  theme: string;
  langFrom: string;
  langTo: string;
  cefrLevel: CefrLevel;
  wordCount: number;
  excludeTerms: string[];
  timeoutMs?: number;
}): Promise<SuggestedPair[]> {
  const theme = opts.theme.trim();
  if (!theme) throw new OllamaError("Set a learning theme first");

  const wordCount = Math.min(
    MAX_THEME_WORDS,
    Math.max(8, opts.wordCount)
  );
  const level = opts.cefrLevel;
  const known = [
    ...new Set(opts.excludeTerms.map(normalizeExcludeTerm).filter(Boolean)),
  ];
  const excludeBlock = known.length
    ? `Source terms already stored in the learner database. Never output any of these terms again:\n${known
        .map((term) => `- ${term}`)
        .join("\n")}\n\n`
    : "";

  const system = `You help language learners practice vocabulary by theme and CEFR level.
Output JSON only with this exact shape:
{"pairs":[{"term":"desistir","translation":"give up"}]}

Rules:
- Theme focus: only vocabulary that fits the user's theme
- CEFR level: ${level} for the TARGET language ("${opts.langTo}") translations and overall difficulty
  - A1/A2: very common everyday words and short chunks
  - B1/B2: general intermediate vocabulary; light domain terms and collocations OK
  - C1/C2: advanced / nuanced chunks within the theme
- Prefer items at ${level}; allow a little stretch toward the next level, never jump two levels
- Mix the set: about half single concrete words (car, bus), about half chunks of 2–4 words that need company (phrasal verbs, collocations, fixed frames)
- term = the source-language word or chunk (1–5 words) in "${opts.langFrom}" that can appear on a web page. No full sentence. No period, question mark, or exclamation mark.
- translation = the equivalent word or chunk (1–6 words) in "${opts.langTo}". No full sentence and no . ! ?
- No phonetic, no example sentence, no extra fields
- Return exactly ${wordCount} useful NEW pairs (no proper names as terms)
- Do not repeat any source term from the stored list above
- Prefer variety; avoid near-duplicates of excluded terms
- No markdown, no explanations outside JSON
/no_think`;

  const user = `${excludeBlock}Learning theme: "${theme}"
CEFR level: ${level}
Language pair: ${opts.langFrom} → ${opts.langTo} (learner speaks ${opts.langFrom}; learning ${opts.langTo})
Generate ${wordCount} new term/translation pairs that are not in the stored list.`;

  const parsed = await chatJson({
    config: opts.config,
    system,
    user,
    timeoutMs: opts.timeoutMs ?? THEME_WORDS_TIMEOUT_MS,
    temperature: 0.5,
    numPredict: THEME_WORDS_NUM_PREDICT,
  });

  return parsePairs(parsed.pairs, wordCount);
}

function pairMatchKey(term: string, translation: string): string {
  return `${term.trim().toLowerCase()}::${translation.trim().toLowerCase()}`;
}

/**
 * One short target-language sentence per pair. Does not invent new words.
 */
export async function generateExamplesForPairs(opts: {
  config: LlmConfig;
  langTo: string;
  pairs: Array<{ term: string; translation: string }>;
  timeoutMs?: number;
}): Promise<Array<{ term: string; translation: string; example: string }>> {
  const input = opts.pairs.filter(
    (p) => p.term.trim() && p.translation.trim()
  );
  if (!input.length) return [];

  const target = targetLangName(opts.langTo);
  const out: Array<{ term: string; translation: string; example: string }> =
    [];

  for (let i = 0; i < input.length; i += EXAMPLE_BATCH) {
    const batch = input.slice(i, i + EXAMPLE_BATCH);
    const listed = batch
      .map(
        (p, idx) =>
          `${idx + 1}. term="${p.term}" translation="${p.translation}"`
      )
      .join("\n");
    const system = `You write one short example sentence per vocabulary pair.
Output JSON only:
{"items":[{"term":"desistir","translation":"give up","example":"I will not give up today."}]}

Rules:
- example = ONE spoken sentence in ${target}
- The sentence must contain "translation" exactly as written
- Not a definition. Under 15 words. No extra fields
- Return one item per input pair (same term + translation)
- No markdown outside JSON
/no_think`;
    const user = `Language of each example: ${target}
Pairs:
${listed}`;

    let parsed: Record<string, unknown>;
    try {
      parsed = await chatJson({
        config: opts.config,
        system,
        user,
        timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        temperature: 0.4,
        numPredict: EXAMPLE_NUM_PREDICT,
      });
    } catch {
      continue;
    }

    const items = Array.isArray(parsed.items)
      ? parsed.items
      : Array.isArray(parsed.pairs)
        ? parsed.pairs
        : [];
    const byKey = new Map<string, string>();
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, unknown>;
      const term = String(o.term ?? o.pt ?? "").trim();
      const translation = String(
        o.translation ?? o.en ?? o.target ?? ""
      ).trim();
      const example = parseExample(
        o.example ?? o.sentence ?? o.context,
        translation
      );
      if (!term || !translation || !example) continue;
      byKey.set(pairMatchKey(term, translation), example);
    }
    for (const p of batch) {
      const example = byKey.get(pairMatchKey(p.term, p.translation));
      if (!example) continue;
      out.push({ term: p.term, translation: p.translation, example });
    }
  }

  return out;
}

export type ThemePackStep = "words" | "examples" | "phonetics";

/**
 * Three Ollama passes: pairs, then example sentences, then phonetics.
 * Stored terms are sent in the first prompt and filtered again before save.
 * Later passes reuse the model already loaded by the first call.
 */
export async function generateThemePack(opts: {
  config: LlmConfig;
  theme: string;
  langFrom: string;
  langTo: string;
  cefrLevel: CefrLevel;
  excludeTerms?: string[];
  targetCount?: number;
  timeoutMs?: number;
  onProgress?: (step: ThemePackStep) => void;
}): Promise<ThemePack> {
  const target = Math.min(
    MAX_THEME_WORDS,
    Math.max(8, opts.targetCount ?? THEME_PACK_WORD_COUNT)
  );
  const blocked = new Set(
    (opts.excludeTerms ?? []).map(normalizeExcludeTerm).filter(Boolean)
  );

  opts.onProgress?.("words");
  const batch = await generateThemePackBatch({
    config: opts.config,
    theme: opts.theme,
    langFrom: opts.langFrom,
    langTo: opts.langTo,
    cefrLevel: opts.cefrLevel,
    wordCount: target,
    excludeTerms: [...blocked],
    timeoutMs: opts.timeoutMs,
  });

  const accepted: SuggestedPair[] = [];
  for (const p of batch) {
    const key = normalizeExcludeTerm(p.term);
    if (!key || blocked.has(key)) continue;
    blocked.add(key);
    accepted.push({ term: p.term, translation: p.translation });
    if (accepted.length >= target) break;
  }

  if (!accepted.length) {
    throw new OllamaError("Model returned no new vocabulary for this theme");
  }

  opts.onProgress?.("examples");
  const examples = await generateExamplesForPairs({
    config: opts.config,
    langTo: opts.langTo,
    pairs: accepted.map((p) => ({
      term: p.term,
      translation: p.translation,
    })),
    timeoutMs: opts.timeoutMs,
  });
  const exampleByKey = new Map(
    examples.map((item) => [
      pairMatchKey(item.term, item.translation),
      item.example,
    ])
  );
  for (const pair of accepted) {
    const example = exampleByKey.get(
      pairMatchKey(pair.term, pair.translation)
    );
    if (example) pair.example = example;
  }

  opts.onProgress?.("phonetics");
  const phonetics = await generatePhoneticsForPairs({
    config: opts.config,
    langFrom: opts.langFrom,
    langTo: opts.langTo,
    pairs: accepted.map((p) => ({
      term: p.term,
      translation: p.translation,
    })),
    timeoutMs: opts.timeoutMs,
  });
  const phoneticByKey = new Map(
    phonetics.map((item) => [
      pairMatchKey(item.term, item.translation),
      item.phonetic,
    ])
  );
  for (const pair of accepted) {
    const phonetic = phoneticByKey.get(
      pairMatchKey(pair.term, pair.translation)
    );
    if (phonetic) pair.phonetic = phonetic;
  }

  return { pairs: accepted };
}

const PHONETIC_REFRESH_BATCH = 20;

/**
 * Regenerate informal phonetics for existing term/translation pairs (no new words).
 * Returns only pairs that got a usable phonetic for the TARGET pronunciation.
 */
export async function generatePhoneticsForPairs(opts: {
  config: LlmConfig;
  langFrom: string;
  langTo: string;
  pairs: Array<{ term: string; translation: string }>;
  timeoutMs?: number;
}): Promise<Array<{ term: string; translation: string; phonetic: string }>> {
  const input = opts.pairs.filter(
    (p) => p.term.trim() && p.translation.trim()
  );
  if (!input.length) return [];

  const out: Array<{ term: string; translation: string; phonetic: string }> =
    [];
  const pending: Array<{ term: string; translation: string }> = [];
  for (const pair of input) {
    const spelled = respellEnglish(pair.translation);
    const phonetic = parsePhonetic(spelled, pair.translation, pair.term);
    if (phonetic) {
      out.push({
        term: pair.term,
        translation: pair.translation,
        phonetic,
      });
    } else {
      pending.push(pair);
    }
  }
  if (!pending.length) return out;

  const learner = learnerLangName(opts.langFrom);
  const target = targetLangName(opts.langTo);
  const phoneticExamples = phoneticPromptExamples();

  for (let i = 0; i < pending.length; i += PHONETIC_REFRESH_BATCH) {
    const batch = pending.slice(i, i + PHONETIC_REFRESH_BATCH);
    const listed = batch
      .map(
        (p, idx) =>
          `${idx + 1}. term="${p.term}" translation="${p.translation}"`
      )
      .join("\n");

    const system = `You write informal pronunciation guides for language learners.
Output JSON only:
{"items":[{"term":"volume","translation":"volume","phonetic":"vólium"}]}

Rules:
- For each input pair, phonetic = how "translation" sounds in ${target}, respelt with ordinary ${learner} letters
- Encode the FOREIGN (${target}) pronunciation of "translation", NOT the ${learner} word in "term"
- Example: term=portão translation=gate → phonetic=gueit (NOT portão, NOT pörtão)
- NEVER IPA; NEVER slash notation
- NEVER copy the translation with only accent marks (volume→volumë is WRONG; use vólium)
- Spell every English word, left to right. "to leverage" is "tu lé-vê-ridj", never a short Portuguese lookalike.
${phoneticExamples}
- Return one item per input pair (same term + translation)
- No markdown outside JSON
/no_think`;

    const user = `Language pair: ${opts.langFrom} → ${opts.langTo} (learner speaks ${opts.langFrom})
Write how each TRANSLATION sounds in ${opts.langFrom} letters (English word → Brazilian notebook spelling). Never echo the term field.
Words:
${listed}`;

    let parsed: Record<string, unknown>;
    try {
      parsed = await chatJson({
        config: opts.config,
        system,
        user,
        timeoutMs: opts.timeoutMs,
        temperature: 0.25,
      });
    } catch {
      continue;
    }

    const items = Array.isArray(parsed.items)
      ? parsed.items
      : Array.isArray(parsed.pairs)
        ? parsed.pairs
        : [];

    const byKey = new Map<string, string>();
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, unknown>;
      const term = String(o.term ?? o.pt ?? "").trim();
      const translation = String(
        o.translation ?? o.en ?? o.target ?? ""
      ).trim();
      const phonetic = parsePhonetic(
        o.phonetic ?? o.pronunciation ?? o.respelling,
        translation,
        term
      );
      if (!translation || !phonetic) continue;
      const key = `${term.toLowerCase()}::${translation.toLowerCase()}`;
      byKey.set(key, phonetic);
      // Also index by translation alone as fallback
      byKey.set(`::${translation.toLowerCase()}`, phonetic);
    }

    for (const p of batch) {
      const key = `${p.term.toLowerCase()}::${p.translation.toLowerCase()}`;
      const phonetic =
        byKey.get(key) || byKey.get(`::${p.translation.toLowerCase()}`);
      if (!phonetic) continue;
      out.push({
        term: p.term,
        translation: p.translation,
        phonetic,
      });
    }
  }

  return out;
}
