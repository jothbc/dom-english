import type {
  CefrLevel,
  LlmConfig,
  SuggestedPair,
  ThemePack,
} from "./types.js";
import {
  MAX_THEME_WORDS,
  THEME_PACK_BATCH_SIZE,
  THEME_PACK_MAX_BATCHES,
  THEME_PACK_WORD_COUNT,
} from "./types.js";

const DEFAULT_TIMEOUT_MS = 90_000;
/** How many known terms to mention in each prompt (client filter is authoritative). */
const EXCLUDE_PROMPT_CAP = 120;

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

function parseJsonObject(raw: string): Record<string, unknown> {
  let text = raw.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) text = fence[1].trim();

  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    /* fall through */
  }

  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    const parsed = JSON.parse(text.slice(start, end + 1));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  }
  throw new OllamaError("Model returned invalid JSON");
}

/** Reject IPA / exotic phonetic alphabets; keep informal respelling. */
function looksLikeIpa(s: string): boolean {
  return /[əɪæɒʊθðʃʒŋɡˈˌːɨʉøœɐɤɯɸβχɣʎɻɾ̩̥̆]/u.test(s);
}

/** Strip accents/case for comparing cognate lookalikes. */
function foldLetters(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, "")
    .trim();
}

/**
 * Informal phonetic of the TARGET word for the learner's orthography.
 * Rejects IPA and "phonetics" that are just the target spelled with accents
 * (e.g. volume → volumë), which do not teach the foreign pronunciation.
 */
function parsePhonetic(
  raw: unknown,
  translation: string
): string | undefined {
  if (typeof raw !== "string") return undefined;
  let p = raw.trim().replace(/^[/[\(]+|[/\]\)]+$/g, "").trim();
  if (!p || p.length > 48) return undefined;
  if (looksLikeIpa(p)) return undefined;
  if (/[.!?。]/.test(p)) return undefined;
  const foldedPh = foldLetters(p);
  const foldedTr = foldLetters(translation);
  if (!foldedPh) return undefined;
  // Same letters as the English word → not a useful BR respelling
  if (foldedPh === foldedTr) return undefined;
  return p;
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
    if (term.split(/\s+/).length > 3) continue;
    if (translation.split(/\s+/).length > 4) continue;
    if (/[.!?。]/.test(term) || /[.!?。]/.test(translation)) continue;
    const phonetic = parsePhonetic(
      o.phonetic ?? o.pronunciation ?? o.respelling,
      translation
    );
    out.push({
      term,
      translation,
      ...(phonetic ? { phonetic } : {}),
    });
    if (out.length >= limit) break;
  }
  return out;
}

function learnerLangName(code: string): string {
  const c = code.toLowerCase();
  if (c === "pt") return "Portuguese (Brazilian)";
  if (c === "en") return "English";
  if (c === "es") return "Spanish";
  return code;
}

function targetLangName(code: string): string {
  return learnerLangName(code);
}

function phoneticPromptExamples(langFrom: string, langTo: string): string {
  const from = langFrom.toLowerCase();
  const to = langTo.toLowerCase();
  if (from === "pt" && to === "en") {
    return `Examples (English sound → Brazilian respelling):
  - uncle → âncou (NOT "uncle")
  - volume → vólium (NOT "volumë" / NOT "volume" — English sounds like VAH-lee-uhm)
  - chocolate → chóclêt (NOT Portuguese "chocolate")
  - people → píipou
  - manager → mênijer
  - folder → fóuder`;
  }
  if (from === "en" && to === "pt") {
    return `Examples (Portuguese sound → English respelling):
  - obrigado → oh-bree-GAH-doo
  - coração → koh-rah-SOWN`;
  }
  if (from === "es" && to === "en") {
    return `Examples (English sound → Spanish respelling):
  - uncle → áncol
  - volume → vólium
  - people → píipol`;
  }
  return `Spell how the "${to}" word sounds using ordinary "${from}" letters so the learner can approximate the foreign pronunciation.`;
}

async function chatJson(opts: {
  config: LlmConfig;
  system: string;
  user: string;
  timeoutMs?: number;
  temperature?: number;
}): Promise<Record<string, unknown>> {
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
        format: "json",
        think: false,
        options: { temperature: opts.temperature ?? 0.45 },
        messages: [
          { role: "system", content: opts.system },
          { role: "user", content: opts.user },
        ],
      }),
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof Error && err.name === "AbortError") {
      throw new OllamaError("Ollama timeout — try qwen3:8b or a shorter theme");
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
  if (!content) throw new OllamaError("Empty model response");
  return parseJsonObject(content);
}

function normalizeExcludeTerm(term: string): string {
  return term.trim().toLowerCase();
}

function pickExcludeSample(terms: string[], cap: number, salt: number): string[] {
  if (terms.length <= cap) return [...terms];
  // Deterministic window so successive batches see different slices
  const start = salt % terms.length;
  const out: string[] = [];
  for (let i = 0; i < terms.length && out.length < cap; i++) {
    out.push(terms[(start + i) % terms.length]);
  }
  return out;
}

/**
 * One Ollama batch of themed vocabulary pairs (no practice links).
 */
export async function generateThemePackBatch(opts: {
  config: LlmConfig;
  theme: string;
  langFrom: string;
  langTo: string;
  cefrLevel: CefrLevel;
  wordCount: number;
  excludeTerms: string[];
  batchIndex: number;
  timeoutMs?: number;
}): Promise<SuggestedPair[]> {
  const theme = opts.theme.trim();
  if (!theme) throw new OllamaError("Set a learning theme first");

  const wordCount = Math.min(
    MAX_THEME_WORDS,
    Math.max(8, opts.wordCount)
  );
  const level = opts.cefrLevel;
  const excludeSample = pickExcludeSample(
    opts.excludeTerms.map(normalizeExcludeTerm).filter(Boolean),
    EXCLUDE_PROMPT_CAP,
    opts.batchIndex * 37
  );
  const excludeBlock = excludeSample.length
    ? `\nAlready known — never repeat these terms:\n${excludeSample.join(", ")}`
    : "";

  const learner = learnerLangName(opts.langFrom);
  const target = targetLangName(opts.langTo);
  const phoneticExamples = phoneticPromptExamples(opts.langFrom, opts.langTo);
  const system = `You help language learners practice vocabulary by theme and CEFR level.
Output JSON only with this exact shape:
{"pairs":[{"term":"tio","translation":"uncle","phonetic":"âncou"}]}

Rules:
- Theme focus: only vocabulary that fits the user's theme
- CEFR level: ${level} for the TARGET language ("${opts.langTo}") translations and overall difficulty
  - A1/A2: very common everyday words, short concrete terms
  - B1/B2: general intermediate vocabulary; light domain terms OK
  - C1/C2: advanced / nuanced / specialized terms within the theme
- Prefer words at ${level}; allow a little stretch toward the next level, never jump two levels
- term = word/short phrase (1-3 words) in language "${opts.langFrom}" that learners will encounter on pages
- translation = equivalent in language "${opts.langTo}" appropriate for CEFR ${level}
- phonetic = how the TRANSLATION sounds when spoken in ${target}, respelt with ordinary ${learner} letters so a ${learner} speaker can approximate that foreign sound
  - Think: "how would I write the ${target} pronunciation for a Brazilian/learner notebook?" — NOT how the cognate is read in ${learner}
  - NEVER IPA, never slash notation (/…/)
  - NEVER copy the translation with only accent marks (volume→volumë is WRONG)
  - NEVER use the ${learner} pronunciation of a cognate; use the ${target} pronunciation
  - Keep phonetic short (about 1–4 syllables of informal spelling)
${phoneticExamples}
- Return exactly ${wordCount} useful NEW pairs (no sentences, no proper names as terms)
- Do not repeat any term from the exclusion list
- Prefer variety; avoid near-duplicates of excluded terms
- No markdown, no explanations outside JSON
/no_think`;

  const user = `Learning theme: "${theme}"
CEFR level: ${level}
Language pair: ${opts.langFrom} → ${opts.langTo} (learner speaks ${opts.langFrom}; learning ${opts.langTo})
For each pair, phonetic must encode the ${opts.langTo} pronunciation of "translation" using ${opts.langFrom} spelling habits (e.g. PT learner + EN word "volume" → phonetic "vólium", never "volumë").
Batch ${opts.batchIndex + 1}: generate ${wordCount} fresh vocabulary pairs with correct informal phonetics.${excludeBlock}`;

  const parsed = await chatJson({
    config: opts.config,
    system,
    user,
    timeoutMs: opts.timeoutMs,
    temperature: 0.4 + Math.min(0.35, opts.batchIndex * 0.02),
  });

  return parsePairs(parsed.pairs, wordCount);
}

/**
 * Fill a themed vocabulary pool via multiple Ollama batches.
 * Client-side dedupe against `excludeTerms` is authoritative.
 */
export async function generateThemePack(opts: {
  config: LlmConfig;
  theme: string;
  langFrom: string;
  langTo: string;
  cefrLevel: CefrLevel;
  excludeTerms?: string[];
  targetCount?: number;
  batchSize?: number;
  maxBatches?: number;
  timeoutMs?: number;
}): Promise<ThemePack> {
  const target = opts.targetCount ?? THEME_PACK_WORD_COUNT;
  const batchSize = opts.batchSize ?? THEME_PACK_BATCH_SIZE;
  const maxBatches = opts.maxBatches ?? THEME_PACK_MAX_BATCHES;

  const blocked = new Set(
    (opts.excludeTerms ?? []).map(normalizeExcludeTerm).filter(Boolean)
  );
  const accepted: SuggestedPair[] = [];
  let emptyStreak = 0;

  for (let batchIndex = 0; batchIndex < maxBatches; batchIndex++) {
    if (accepted.length >= target) break;

    const need = Math.min(batchSize, target - accepted.length);
    const batch = await generateThemePackBatch({
      config: opts.config,
      theme: opts.theme,
      langFrom: opts.langFrom,
      langTo: opts.langTo,
      cefrLevel: opts.cefrLevel,
      wordCount: need,
      excludeTerms: [...blocked],
      batchIndex,
      timeoutMs: opts.timeoutMs,
    });

    let addedThisBatch = 0;
    for (const p of batch) {
      const key = normalizeExcludeTerm(p.term);
      if (!key || blocked.has(key)) continue;
      blocked.add(key);
      accepted.push(p);
      addedThisBatch++;
      if (accepted.length >= target) break;
    }

    if (addedThisBatch === 0) {
      emptyStreak++;
      if (emptyStreak >= 3) break;
    } else {
      emptyStreak = 0;
    }
  }

  if (!accepted.length) {
    throw new OllamaError("Model returned no new vocabulary for this theme");
  }

  return { pairs: accepted.slice(0, target) };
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

  const learner = learnerLangName(opts.langFrom);
  const target = targetLangName(opts.langTo);
  const phoneticExamples = phoneticPromptExamples(opts.langFrom, opts.langTo);
  const out: Array<{ term: string; translation: string; phonetic: string }> =
    [];

  for (let i = 0; i < input.length; i += PHONETIC_REFRESH_BATCH) {
    const batch = input.slice(i, i + PHONETIC_REFRESH_BATCH);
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
- Encode the FOREIGN (${target}) pronunciation, NOT how a cognate is read in ${learner}
- NEVER IPA; NEVER slash notation
- NEVER copy the translation with only accent marks (volume→volumë is WRONG; use vólium)
- Keep each phonetic short (1–4 informal syllables)
${phoneticExamples}
- Return one item per input pair (same term + translation)
- No markdown outside JSON
/no_think`;

    const user = `Language pair: ${opts.langFrom} → ${opts.langTo} (learner speaks ${opts.langFrom})
Write phonetics for these ${batch.length} existing words:
${listed}`;

    const parsed = await chatJson({
      config: opts.config,
      system,
      user,
      timeoutMs: opts.timeoutMs,
      temperature: 0.25,
    });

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
        translation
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
