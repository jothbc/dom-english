/**
 * Informal Brazilian respelling of an English chunk.
 * Drops IPA, copies of the source term, and spellings that follow a
 * Portuguese meaning instead of the English sounds (to leverage → álá-van-kaar).
 */

const IPA_RE =
  /[əɪæɒʊθðʃʒŋɡˈˌːɨʉøœɐɤɯɸβχɣʎɻɾ̩̥̆]/u;

function foldLetters(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array<number>(b.length + 1);
  const cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j]!;
  }
  return prev[b.length]!;
}

function similarity(a: string, b: string): number {
  if (!a && !b) return 1;
  const max = Math.max(a.length, b.length);
  if (!max) return 1;
  return 1 - levenshtein(a, b) / max;
}

/** Consonant sounds we expect to hear in the English word. */
function englishConsonants(word: string): string[] {
  const s = foldLetters(word);
  const out: string[] = [];
  let i = 0;
  while (i < s.length) {
    if (s.startsWith("age", i) && i > 0 && i + 3 === s.length) {
      out.push("j");
      break;
    }
    if (i === 0 && /^(kn|gn|wr|ps)/.test(s)) {
      i += 1;
      continue;
    }
    const two = s.slice(i, i + 2);
    if (two === "th") {
      out.push("th");
      i += 2;
      continue;
    }
    if (two === "sh" || two === "ch") {
      out.push("sh");
      i += 2;
      continue;
    }
    if (two === "ph") {
      out.push("f");
      i += 2;
      continue;
    }
    if (two === "ck") {
      out.push("k");
      i += 2;
      continue;
    }
    if (two === "ng") {
      out.push("ng");
      i += 2;
      continue;
    }
    if (two === "wh") {
      i += 2;
      continue;
    }
    if (two === "gh") {
      i += 2;
      continue;
    }
    if (two === "mb" && i + 2 === s.length) {
      out.push("m");
      break;
    }
    if (s.startsWith("tion", i) || s.startsWith("sion", i)) {
      out.push("sh");
      out.push("n");
      i += 4;
      continue;
    }
    const c = s[i]!;
    i += 1;
    if ("aeiouywh".includes(c)) continue;
    if (c === "c") {
      const next = s[i];
      out.push(next === "e" || next === "i" || next === "y" ? "s" : "k");
      continue;
    }
    if (c === "q") {
      out.push("k");
      if (s[i] === "u") i += 1;
      continue;
    }
    if (c === "x") {
      out.push("k");
      out.push("s");
      continue;
    }
    if (c === "g" || c === "j") {
      out.push(c === "j" ? "j" : "g");
      continue;
    }
    out.push(c);
  }
  return collapseDoubles(out);
}

/** Consonants actually written in the Brazilian respelling. */
function phoneticConsonants(word: string): string[] {
  const s = foldLetters(word);
  const out: string[] = [];
  let i = 0;
  while (i < s.length) {
    const two = s.slice(i, i + 2);
    if (two === "dj") {
      out.push("j");
      i += 2;
      continue;
    }
    if (two === "ch") {
      out.push("sh");
      i += 2;
      continue;
    }
    if (two === "nh") {
      out.push("n");
      i += 2;
      continue;
    }
    if (two === "lh") {
      out.push("l");
      i += 2;
      continue;
    }
    if (two === "ph") {
      out.push("f");
      i += 2;
      continue;
    }
    if (two === "qu") {
      out.push("k");
      i += 2;
      continue;
    }
    const c = s[i]!;
    i += 1;
    if ("aeiouywh".includes(c)) continue;
    if (c === "c") {
      const next = s[i];
      out.push(next === "e" || next === "i" || next === "y" ? "s" : "k");
      continue;
    }
    if (c === "q" || c === "k") {
      out.push("k");
      continue;
    }
    if (c === "x") {
      out.push("sh");
      continue;
    }
    if (c === "j" || c === "g") {
      out.push(c === "j" ? "j" : "g");
      continue;
    }
    out.push(c);
  }
  return collapseDoubles(out);
}

function collapseDoubles(sounds: string[]): string[] {
  return sounds.filter((sound, idx) => idx === 0 || sound !== sounds[idx - 1]);
}

function soundsMatch(expected: string, written: string): boolean {
  if (expected === written) return true;
  const groups: Record<string, string[]> = {
    th: ["t", "d", "f"],
    sh: ["s", "x", "ch"],
    g: ["j"],
    j: ["g", "d"],
    k: ["c", "q"],
    s: ["z", "c"],
    z: ["s"],
    f: ["v"],
    v: ["f"],
    ng: ["n", "g"],
  };
  return groups[expected]?.includes(written) ?? false;
}

function consonantAlignment(
  expected: string[],
  written: string[]
): { matched: number; extras: number } {
  const used = new Array<boolean>(written.length).fill(false);
  let cursor = 0;
  let matched = 0;
  for (const sound of expected) {
    let found = -1;
    for (let j = cursor; j < written.length; j++) {
      if (!used[j] && soundsMatch(sound, written[j]!)) {
        found = j;
        break;
      }
    }
    if (found >= 0) {
      used[found] = true;
      matched += 1;
      cursor = found + 1;
    }
  }
  const extras = used.filter((flag) => !flag).length;
  return { matched, extras };
}

/**
 * Accept a learner phonetic, or return undefined when it should not be shown.
 * `translation` is the English chunk; `term` is the Portuguese source, if any.
 */
export function acceptLearnerPhonetic(
  raw: unknown,
  translation: string,
  term?: string
): string | undefined {
  if (typeof raw !== "string") return undefined;
  const phonetic = raw
    .trim()
    .replace(/^[/[\(]+|[/\]\)]+$/g, "")
    .trim()
    .replace(/\s+/g, " ");
  if (!phonetic || phonetic.length > 96) return undefined;
  if (IPA_RE.test(phonetic)) return undefined;
  if (/[.!?。]/.test(phonetic)) return undefined;

  const foldedPh = foldLetters(phonetic);
  const foldedTr = foldLetters(translation);
  if (!foldedPh || !foldedTr) return undefined;
  if (foldedPh === foldedTr) return undefined;
  if (term && foldedPh === foldLetters(term)) return undefined;

  if (term) {
    const foldedTerm = foldLetters(term);
    const simTerm = similarity(foldedPh, foldedTerm);
    const simTranslation = similarity(foldedPh, foldedTr);
    const cognate = similarity(foldedTerm, foldedTr) >= 0.72;
    // Portuguese word with a light spelling twist, not the English sound.
    if (!cognate && simTerm >= 0.72 && simTranslation < 0.55) return undefined;
  }

  const expected = translation
    .split(/\s+/)
    .filter(Boolean)
    .flatMap(englishConsonants);
  const written = phoneticConsonants(phonetic);
  if (expected.length >= 2) {
    const { matched, extras } = consonantAlignment(expected, written);
    if (matched / expected.length < 0.5) return undefined;
    // Consonants that are not in the English word (n/k inside "leverage").
    if (extras >= 2) return undefined;
    const onset = expected[0];
    const head = written.slice(0, 2);
    if (onset && !head.some((sound) => soundsMatch(onset, sound))) {
      return undefined;
    }
  }

  return phonetic;
}
