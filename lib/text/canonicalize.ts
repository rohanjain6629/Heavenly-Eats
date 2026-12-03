// canonicalize (CLAUDE.md §4.4): NFKC → lowercase → ASCII quotes/dashes → strip soft hyphens and
// zero-width chars → join "-\n" hyphenation → non-alphanumeric runs to one space → trim.
// canonicalizeWithMap also records, for every output char, the range of the original string it came
// from, so a match in canonical text can be mapped back to the exact span in the stored doc.

const PUNCT_MAP: Record<string, string> = {
  "‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'",
  "“": '"', "”": '"', "„": '"', "‟": '"', "″": '"',
  "‐": "-", "‑": "-", "‒": "-", "–": "-", "—": "-", "―": "-", "−": "-",
};
const INVISIBLE = /[­​-‍⁠﻿]/g;
const ALNUM = /[\p{L}\p{N}]/u;

export interface CanonicalText {
  text: string;
  starts: number[]; // starts[i] = index in the original where output char i came from
  ends: number[]; // ends[i] = exclusive end of that original range
}

export interface CanonicalizeOptions {
  // Join "glu-\nten" into "gluten" (default true). Turn off to keep real hyphenated words split at a line break.
  joinHyphenation?: boolean;
}

const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });

export function canonicalizeWithMap(input: string, opts: CanonicalizeOptions = {}): CanonicalText {
  const joinHyphenation = opts.joinHyphenation ?? true;

  // 1. Per grapheme: NFKC, lowercase, map punctuation, drop invisible chars. Keep the origin range.
  const chars: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  for (const { segment, index } of segmenter.segment(input)) {
    const t = segment.normalize("NFKC").toLowerCase().replace(INVISIBLE, "");
    for (const ch of t) {
      chars.push(PUNCT_MAP[ch] ?? ch);
      starts.push(index);
      ends.push(index + segment.length);
    }
  }

  // 2. Join line-break hyphenation: alnum "-" [spaces] "\n" [whitespace] alnum → drop the hyphen and break.
  const keep = chars.map(() => true);
  if (joinHyphenation) {
    for (let i = 1; i < chars.length; i++) {
      if (chars[i] !== "-" || !ALNUM.test(chars[i - 1])) continue;
      let j = i + 1;
      while (j < chars.length && (chars[j] === " " || chars[j] === "\t" || chars[j] === "\r")) j++;
      if (chars[j] !== "\n") continue;
      while (j < chars.length && /\s/.test(chars[j])) j++;
      if (j < chars.length && ALNUM.test(chars[j])) for (let k = i; k < j; k++) keep[k] = false;
    }
  }

  // 3. Non-alphanumeric runs → one space; trim.
  const out: CanonicalText = { text: "", starts: [], ends: [] };
  let text = "";
  let pendingSpace = -1;
  for (let i = 0; i < chars.length; i++) {
    if (!keep[i]) continue;
    if (ALNUM.test(chars[i])) {
      if (pendingSpace >= 0 && text.length > 0) {
        text += " ";
        out.starts.push(starts[pendingSpace]);
        out.ends.push(ends[pendingSpace]);
      }
      pendingSpace = -1;
      text += chars[i];
      out.starts.push(starts[i]);
      out.ends.push(ends[i]);
    } else if (pendingSpace < 0) {
      pendingSpace = i;
    }
  }
  out.text = text;
  return out;
}

export function canonicalize(input: string, opts?: CanonicalizeOptions): string {
  return canonicalizeWithMap(input, opts).text;
}

// The original text behind canonical chars [from, to).
export function originalSpan(source: string, c: CanonicalText, from: number, to: number): string {
  return source.slice(c.starts[from], c.ends[to - 1]);
}
