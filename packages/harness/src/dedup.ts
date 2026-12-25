import type { HarnessDiagnostic } from "@zerostory/schema";

export interface DedupCandidate {
  id: string;
  text: string;
  chunkId?: string;
}

export interface DedupMatch {
  candidateId: string;
  collidingId: string;
  collidingText: string;
  similarity: number;
}

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "has",
  "have",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "that",
  "the",
  "to",
  "was",
  "with",
  "you",
  "your",
  "ที่",
  "ของ",
  "และ",
  "ใน",
  "ไม่",
  "ได้",
  "คุณ",
  "จะ",
  "เป็น",
  "มี",
  "กับ",
  "ให้",
  "แต่",
  "จาก",
  "นี้",
  "นั้น",
  "ก็",
  "แล้ว",
  "อยู่",
  "คือ",
]);

function tokenize(text: string, locale = "en"): string[] {
  const cleaned = text.toLowerCase().replace(/\{\{[^}]+\}\}/g, " ");
  const SegmenterCtor = (
    Intl as unknown as {
      Segmenter?: new (
        loc: string,
        opts: { granularity: "word" },
      ) => { segment(input: string): Iterable<{ segment: string; isWordLike?: boolean }> };
    }
  ).Segmenter;

  if (typeof SegmenterCtor === "function") {
    try {
      const seg = new SegmenterCtor(locale, { granularity: "word" });
      const tokens: string[] = [];
      for (const part of seg.segment(cleaned)) {
        if (!part.isWordLike) continue;
        const t = part.segment.trim();
        if (t.length > 1 && !STOP_WORDS.has(t)) {
          tokens.push(t);
        }
      }
      return tokens;
    } catch {
      // Fallback below for unsupported locale tags
    }
  }

  return cleaned
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

function buildTfIdfVectors(docs: ReadonlyArray<string[]>): Array<Map<string, number>> {
  const docCount = docs.length;
  const df = new Map<string, number>();

  for (const tokens of docs) {
    const unique = new Set(tokens);
    for (const token of unique) {
      df.set(token, (df.get(token) ?? 0) + 1);
    }
  }

  return docs.map((tokens) => {
    const tf = new Map<string, number>();
    for (const token of tokens) {
      tf.set(token, (tf.get(token) ?? 0) + 1);
    }
    const vec = new Map<string, number>();
    const len = Math.max(1, tokens.length);
    for (const [token, count] of tf.entries()) {
      const idf = Math.log((docCount + 1) / ((df.get(token) ?? 0) + 1)) + 1;
      vec.set(token, (count / len) * idf);
    }
    return vec;
  });
}

function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (const [token, valA] of a.entries()) {
    normA += valA * valA;
    const valB = b.get(token);
    if (valB !== undefined) {
      dot += valA * valB;
    }
  }
  for (const valB of b.values()) {
    normB += valB * valB;
  }

  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function checkDuplicateAgainstCorpus(
  candidate: DedupCandidate,
  corpus: ReadonlyArray<DedupCandidate>,
  threshold = 0.78,
  locale = "en",
): DedupMatch | null {
  if (corpus.length === 0) return null;
  const allDocs = [
    tokenize(candidate.text, locale),
    ...corpus.map((c) => tokenize(c.text, locale)),
  ];
  const vectors = buildTfIdfVectors(allDocs);
  const candVec = vectors[0];
  if (!candVec) return null;

  let best: DedupMatch | null = null;
  for (let i = 0; i < corpus.length; i++) {
    const entry = corpus[i];
    const vec = vectors[i + 1];
    if (!entry || !vec || entry.id === candidate.id) continue;
    const sim = cosineSimilarity(candVec, vec);
    if (sim >= threshold && (!best || sim > best.similarity)) {
      best = {
        candidateId: candidate.id,
        collidingId: entry.id,
        collidingText: entry.text,
        similarity: sim,
      };
    }
  }
  return best;
}

export function findDuplicates(
  items: ReadonlyArray<DedupCandidate>,
  threshold = 0.78,
  locale = "en",
): DedupMatch[] {
  if (items.length < 2) return [];
  const vectors = buildTfIdfVectors(items.map((item) => tokenize(item.text, locale)));
  const matches: DedupMatch[] = [];

  for (let i = 1; i < items.length; i++) {
    const current = items[i];
    const vecI = vectors[i];
    if (!current || !vecI) continue;

    let bestMatch: DedupMatch | null = null;
    for (let j = 0; j < i; j++) {
      const prev = items[j];
      const vecJ = vectors[j];
      if (!prev || !vecJ) continue;
      const sim = cosineSimilarity(vecI, vecJ);
      if (sim >= threshold && (!bestMatch || sim > bestMatch.similarity)) {
        bestMatch = {
          candidateId: current.id,
          collidingId: prev.id,
          collidingText: prev.text,
          similarity: sim,
        };
      }
    }
    if (bestMatch) {
      matches.push(bestMatch);
    }
  }

  return matches;
}

export function duplicateMatchesToDiagnostics(
  matches: ReadonlyArray<DedupMatch>,
  chunkById?: Map<string, string>,
): HarnessDiagnostic[] {
  return matches.map((m) => ({
    severity: "warning",
    tier: 2,
    code: "DUPLICATE_STORYLET_TEXT",
    storyletId: m.candidateId,
    entityId: m.candidateId,
    chunkId: chunkById?.get(m.candidateId),
    message: `Storylet "${m.candidateId}" is similar (${(m.similarity * 100).toFixed(1)}%) to "${m.collidingId}".`,
    hint: `Differentiate title/body text between "${m.candidateId}" and "${m.collidingId}".`,
  }));
}
