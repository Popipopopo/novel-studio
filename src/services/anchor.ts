/**
 * Anchor envelope — the way we locate a comment / revision in a chapter
 * without relying on fragile character offsets.
 *
 * Each anchor = { prefix, target, suffix }.
 *   - `target` is the actual text the mark covers (or the text that will be
 *     replaced, for a revision)
 *   - `prefix` is up to N characters immediately BEFORE the target
 *   - `suffix` is up to N characters immediately AFTER the target
 *
 * Matching uses NFC-normalized canonical plain text. If `prefix+target+suffix`
 * appears exactly once, we're unique. Otherwise:
 *   - 0 matches → "missing" (manuscript changed or deleted the span)
 *   - >1 matches → "ambiguous" (same sentence appears twice; author must
 *     disambiguate)
 *
 * Why this and not `target` alone: when someone writes a repeated sentence
 * like "她没有回答。" twice in a chapter, target alone is ambiguous. Prefix
 * and suffix deterministically disambiguate without a stored offset.
 */

export interface Anchor {
  prefix: string;
  target: string;
  suffix: string;
}

export const DEFAULT_ANCHOR_WINDOW = 24;

export function buildAnchor(
  plainText: string,
  from: number,
  to: number,
  window = DEFAULT_ANCHOR_WINDOW
): Anchor {
  const t = plainText.normalize('NFC');
  const target = t.slice(from, to);
  const prefix = t.slice(Math.max(0, from - window), from);
  const suffix = t.slice(to, Math.min(t.length, to + window));
  return { prefix, target, suffix };
}

export type AnchorMatch =
  | { kind: 'unique'; from: number; to: number }
  | { kind: 'missing' }
  | { kind: 'ambiguous'; count: number };

export function matchAnchor(plainText: string, anchor: Anchor): AnchorMatch {
  const t = plainText.normalize('NFC');
  const { prefix, target, suffix } = anchor;

  // 1. Find all positions of the exact prefix+target+suffix
  const probe = prefix + target + suffix;
  if (probe.length > 0) {
    const hits = findAll(t, probe);
    if (hits.length === 1) {
      const p = hits[0] + prefix.length;
      return { kind: 'unique', from: p, to: p + target.length };
    }
    if (hits.length > 1) return { kind: 'ambiguous', count: hits.length };
  }

  // 2. Degrade: look for target alone; prefix/suffix might have been edited.
  const bare = findAll(t, target);
  if (bare.length === 1) {
    return { kind: 'unique', from: bare[0], to: bare[0] + target.length };
  }
  if (bare.length === 0) return { kind: 'missing' };

  // 3. Multiple bare matches → pick the one whose surroundings best resemble
  // our stored prefix/suffix, but only if similarity is strongly above the
  // rest. Otherwise report ambiguous.
  const scored = bare.map((p) => ({
    p,
    score:
      commonSuffixLen(t.slice(Math.max(0, p - prefix.length), p), prefix) +
      commonPrefixLen(
        t.slice(p + target.length, p + target.length + suffix.length),
        suffix
      ),
  }));
  scored.sort((a, b) => b.score - a.score);
  if (scored.length > 1 && scored[0].score >= scored[1].score + 4) {
    return { kind: 'unique', from: scored[0].p, to: scored[0].p + target.length };
  }
  return { kind: 'ambiguous', count: bare.length };
}

function findAll(haystack: string, needle: string): number[] {
  if (needle.length === 0) return [];
  const out: number[] = [];
  let i = 0;
  while (true) {
    const p = haystack.indexOf(needle, i);
    if (p === -1) return out;
    out.push(p);
    i = p + 1; // overlaps allowed
  }
}

function commonPrefixLen(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}
function commonSuffixLen(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(a.length - 1 - i) === b.charCodeAt(b.length - 1 - i))
    i++;
  return i;
}

/**
 * Overlap check between two [from,to] ranges on the same plain text.
 * Used to decide whether accepting one pending revision invalidates
 * another one that targets the same span.
 */
export function rangesOverlap(a: [number, number], b: [number, number]): boolean {
  return a[0] < b[1] && b[0] < a[1];
}
