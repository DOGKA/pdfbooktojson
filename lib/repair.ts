import type { LanguageCode } from "./languages";

type Dict = Map<string, number>;

const dictCache = new Map<LanguageCode, Promise<Dict | null>>();

export function loadDictionary(lang: LanguageCode): Promise<Dict | null> {
  if (lang === "other") return Promise.resolve(null);
  if (!dictCache.has(lang)) {
    dictCache.set(
      lang,
      fetch(`/dict/${lang}.txt`)
        .then((r) => (r.ok ? r.text() : Promise.reject()))
        .then((txt) => {
          const dict: Dict = new Map();
          for (const line of txt.split("\n")) {
            const [word, count] = line.trim().split(" ");
            if (word) dict.set(word, Number(count) || 1);
          }
          return dict;
        })
        .catch(() => null)
    );
  }
  return dictCache.get(lang)!;
}

// Broken ligatures usually keep only their first letter ("fi" -> "f", "Th" -> "T")
// or vanish completely. Each rule: [case-sensitive letter before the gap, or "" for anywhere; text to insert].
const RULES: [string, string][] = [
  ["f", "i"], ["f", "l"], ["f", "f"], ["f", "fi"], ["f", "fl"], ["f", "t"],
  ["F", "i"], ["F", "l"], ["F", "f"],
  ["T", "h"], ["t", "h"],
  ["", "fi"], ["", "fl"], ["", "ff"], ["", "ffi"], ["", "ffl"], ["", "th"],
];

const MIN_EVIDENCE = 5;
const FREQ_RATIO = 50;

type Candidate = { fixed: string; rule: number };

function candidates(word: string, dict: Dict, allowed?: Set<number>): Candidate[] {
  const out: Candidate[] = [];
  RULES.forEach(([after, insert], rule) => {
    if (allowed && !allowed.has(rule)) return;
    for (let i = after ? 1 : 0; i <= word.length; i++) {
      if (after && word[i - 1] !== after) continue;
      const fixed = word.slice(0, i) + insert + word.slice(i);
      if (dict.has(fixed.toLowerCase())) out.push({ fixed, rule });
    }
  });
  return out.sort((a, b) => dict.get(b.fixed.toLowerCase())! - dict.get(a.fixed.toLowerCase())!);
}

const WORD = /\p{L}+/gu;

/** Restores letters lost from broken ligatures, using word frequencies of the book's language. */
export function repairLigatures(texts: string[], dict: Dict | null): { texts: string[]; fixed: number } {
  if (!dict) return { texts, fixed: 0 };

  const unique = new Set<string>();
  for (const t of texts) for (const w of t.match(WORD) ?? []) unique.add(w);
  const freq = (w: string) => dict.get(w.toLowerCase());

  // Evidence: non-words that become a real word with a single rule.
  const evidence = new Array(RULES.length).fill(0);
  for (const w of unique) {
    if (w.length < 2 || freq(w)) continue;
    const best = candidates(w, dict)[0];
    if (best) evidence[best.rule]++;
  }
  const active = new Set(evidence.flatMap((n, i) => (n >= MIN_EVIDENCE ? [i] : [])));
  if (!active.size) return { texts, fixed: 0 };

  const fixes = new Map<string, string>();
  for (const w of unique) {
    if (w.length < 2) continue;
    const best = candidates(w, dict, active)[0];
    if (!best) continue;
    const known = freq(w);
    // Real-but-rare words are replaced only when far more likely a damaged common word ("Tis" -> "This").
    if (!known || freq(best.fixed)! >= known * FREQ_RATIO) fixes.set(w, best.fixed);
  }

  let fixed = 0;
  const out = texts.map((t) =>
    t.replace(WORD, (w) => {
      const f = fixes.get(w);
      if (!f) return w;
      fixed++;
      return f;
    })
  );
  return { texts: out, fixed };
}
