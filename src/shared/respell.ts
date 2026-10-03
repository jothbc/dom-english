/**
 * American English pronunciation (CMU dictionary) written with Brazilian letters.
 * The small local LLM is not asked to invent these sounds.
 */
import { dictionary } from "cmu-pronouncing-dictionary";

const VOWEL = new Set([
  "AA",
  "AE",
  "AH",
  "AO",
  "AW",
  "AY",
  "EH",
  "ER",
  "EY",
  "IH",
  "IY",
  "OW",
  "OY",
  "UH",
  "UW",
]);

function lookupPhones(word: string): string | undefined {
  const hit = dictionary[word];
  if (hit) return hit;
  if (word.endsWith("'s") && word.length > 2) {
    const stem = dictionary[word.slice(0, -2)];
    if (stem) return `${stem} S`;
  }
  if (word.endsWith("ies") && word.length > 4) {
    const stem = dictionary[`${word.slice(0, -3)}y`];
    if (stem) return `${stem} Z`;
  }
  if (word.endsWith("es") && word.length > 3) {
    const stem = dictionary[word.slice(0, -2)];
    if (stem) return `${stem} S`;
  }
  if (word.endsWith("s") && word.length > 2) {
    const stem = dictionary[word.slice(0, -1)];
    if (stem) return `${stem} S`;
  }
  return undefined;
}

function vowelLetters(base: string, stressed: boolean, next: string | undefined): string {
  if (base === "AH" && !stressed && next === "N") return "ã";
  switch (base) {
    case "AA":
      return stressed ? "á" : "a";
    case "AE":
      return stressed ? "é" : "e";
    case "AH":
      return stressed ? "â" : "a";
    case "AO":
      return stressed ? "ó" : "o";
    case "AW":
      return "áu";
    case "AY":
      return "ái";
    case "EH":
      return stressed ? "é" : "e";
    case "ER":
      return "êr";
    case "EY":
      return "êi";
    case "IH":
      return stressed ? "í" : "i";
    case "IY":
      return stressed ? "í" : "i";
    case "OW":
      return "ôu";
    case "OY":
      return "ói";
    case "UH":
    case "UW":
      return "u";
    default:
      return "";
  }
}

function consonantLetters(base: string, next: string | undefined): string {
  if (base === "NG" && (next === "K" || next === "G")) return "n";
  if (base === "Y" && next === "UW") return "i";
  switch (base) {
    case "B":
      return "b";
    case "CH":
      return "ch";
    case "D":
      return "d";
    case "DH":
      return "d";
    case "F":
      return "f";
    case "G":
      return "g";
    case "HH":
      return "r";
    case "JH":
      return "dj";
    case "K":
      return ["AA", "AH", "AO", "AW", "OW", "UH", "UW"].includes(next ?? "")
        ? "c"
        : "k";
    case "L":
      return "l";
    case "M":
      return "m";
    case "N":
      return "n";
    case "NG":
      return "ng";
    case "P":
      return "p";
    case "R":
      return "r";
    case "S":
      return "s";
    case "SH":
      return "x";
    case "T":
      return "t";
    case "TH":
      return "f";
    case "V":
      return "v";
    case "W":
      return "u";
    case "Y":
      return "i";
    case "Z":
    case "ZH":
      return "z";
    default:
      return "";
  }
}

function respellPhones(arpabet: string): string {
  const phones = arpabet.split(/\s+/).filter(Boolean);
  let out = "";
  for (let i = 0; i < phones.length; i++) {
    const raw = phones[i] ?? "";
    const stressed = raw.endsWith("1") || raw.endsWith("2");
    const base = raw.replace(/[012]/g, "");
    const next = (phones[i + 1] ?? "").replace(/[012]/g, "");
    const piece = VOWEL.has(base)
      ? vowelLetters(base, stressed, next)
      : consonantLetters(base, next);
    if (!piece) continue;
    if (out.endsWith("g") && /^[eéêií]/.test(piece)) out += "u";
    out += piece;
  }
  return out;
}

/**
 * Brazilian spelling of an English word or short chunk.
 * Undefined when any word is missing from the dictionary.
 */
export function respellEnglish(translation: string): string | undefined {
  const words = translation
    .toLowerCase()
    .split(/[\s-]+/)
    .map((word) => word.replace(/[^a-z']/g, ""))
    .filter(Boolean);
  if (!words.length) return undefined;
  const parts: string[] = [];
  for (const word of words) {
    const phones = lookupPhones(word);
    if (!phones) return undefined;
    const spelled = respellPhones(phones);
    if (!spelled) return undefined;
    parts.push(spelled);
  }
  return parts.join(" ");
}
