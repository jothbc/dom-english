import type {
  CefrLevel,
  LlmConfig,
  SuggestedLink,
  SuggestedPair,
  ThemePack,
} from "./types.js";
import {
  MAX_THEME_LINKS,
  MAX_THEME_WORDS,
  MIN_THEME_LINKS,
} from "./types.js";

const DEFAULT_TIMEOUT_MS = 60_000;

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

function parsePairs(list: unknown): SuggestedPair[] {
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
    out.push({ term, translation });
    if (out.length >= MAX_THEME_WORDS) break;
  }
  return out;
}

function parseLinks(list: unknown): SuggestedLink[] {
  if (!Array.isArray(list)) return [];
  const out: SuggestedLink[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    let url = String(o.url ?? o.href ?? "").trim();
    const title = String(o.title ?? o.name ?? "").trim();
    if (!url || !title) continue;
    if (!/^https?:\/\//i.test(url)) {
      url = `https://${url.replace(/^\/+/, "")}`;
    }
    try {
      // Validate URL
      // eslint-disable-next-line no-new
      new URL(url);
    } catch {
      continue;
    }
    out.push({
      title: title.slice(0, 80),
      url,
      reason:
        typeof o.reason === "string" ? o.reason.slice(0, 120) : undefined,
    });
    if (out.length >= MAX_THEME_LINKS) break;
  }
  return out;
}

async function chatJson(opts: {
  config: LlmConfig;
  system: string;
  user: string;
  timeoutMs?: number;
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
        options: { temperature: 0.35 },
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

/**
 * Generate a themed vocabulary pool + 3–5 practice site links.
 * Links should be real public pages in the source language where those words appear.
 */
export async function generateThemePack(opts: {
  config: LlmConfig;
  theme: string;
  langFrom: string;
  langTo: string;
  cefrLevel: CefrLevel;
  wordCount?: number;
  timeoutMs?: number;
}): Promise<ThemePack> {
  const theme = opts.theme.trim();
  if (!theme) throw new OllamaError("Set a learning theme first");

  const wordCount = Math.min(
    MAX_THEME_WORDS,
    Math.max(8, opts.wordCount ?? MAX_THEME_WORDS)
  );
  const level = opts.cefrLevel;

  const system = `You help language learners practice vocabulary by theme and CEFR level.
Output JSON only with this exact shape:
{"pairs":[{"term":"deploy","translation":"implantar"}],"links":[{"title":"MDN Web Docs","url":"https://developer.mozilla.org/pt-BR/","reason":"Artigos técnicos em português"}]}

Rules:
- Theme focus: only vocabulary that fits the user's theme
- CEFR level: ${level} for the TARGET language ("${opts.langTo}") translations and overall difficulty
  - A1/A2: very common everyday words, short concrete terms
  - B1/B2: general intermediate vocabulary; light domain terms OK
  - C1/C2: advanced / nuanced / specialized terms within the theme
- Prefer words at ${level}; allow a little stretch toward the next level, never jump two levels
- term = word/short phrase (1-3 words) in language "${opts.langFrom}" that learners will encounter on pages
- translation = equivalent in language "${opts.langTo}" appropriate for CEFR ${level}
- Return ${wordCount} useful pairs (no sentences, no proper names as terms)
- links: ${MIN_THEME_LINKS} to ${MAX_THEME_LINKS} real https URLs of public sites/articles/docs in language "${opts.langFrom}" (or bilingual) where those theme words commonly appear, readable at about CEFR ${level}
- Prefer well-known domains (docs, reputable blogs, Wikipedia in that language, news)
- Never invent obviously fake domains; prefer established sites
- No markdown, no explanations outside JSON
/no_think`;

  const user = `Learning theme: "${theme}"
CEFR level: ${level}
Language pair: ${opts.langFrom} → ${opts.langTo}
Generate vocabulary + practice links for this theme and level.`;

  const parsed = await chatJson({
    config: opts.config,
    system,
    user,
    timeoutMs: opts.timeoutMs,
  });

  const pairs = parsePairs(parsed.pairs);
  const links = parseLinks(parsed.links);

  if (!pairs.length) {
    throw new OllamaError("Model returned no vocabulary for this theme");
  }

  return { pairs, links: links.slice(0, MAX_THEME_LINKS) };
}
