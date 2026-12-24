/**
 * Estimates LLM token counts client-side without external APIs.
 *
 * NOTE: Exact token counts vary by model tokenizer (GPT / Claude / Gemini).
 * These figures are practical estimates based on character class density:
 * - Natural prose averages ~4.0 characters per token in BPE tokenizers.
 * - Code, symbols, punctuation, and numeric tables average ~2.8–3.3 chars/token.
 * - Non-ASCII / Unicode math or CJK characters often map to 1–2 tokens each.
 */

export function estimateTokens(text) {
  if (!text || text.length === 0) {
    return {
      tokens: 0,
      chars: 0,
      words: 0,
      lines: 0,
      minTokens: 0,
      maxTokens: 0,
    };
  }

  const chars = text.length;
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const lines = text.split('\n').length;

  // Classify character buckets for a more realistic heuristic than naive chars/4
  let alphaNumCount = 0;
  let whitespaceCount = 0;
  let symbolCount = 0;
  let nonAsciiCount = 0;

  for (let i = 0; i < chars; i += 1) {
    const code = text.charCodeAt(i);
    if (code > 127) {
      nonAsciiCount += 1;
    } else if (
      (code >= 48 && code <= 57) || // 0-9
      (code >= 65 && code <= 90) || // A-Z
      (code >= 97 && code <= 122) // a-z
    ) {
      alphaNumCount += 1;
    } else if (code === 32 || code === 9 || code === 10 || code === 13) {
      whitespaceCount += 1;
    } else {
      symbolCount += 1;
    }
  }

  // Approximate token contribution per bucket
  // Words/letters ~ 4.3 chars/token, symbols/brackets ~ 1.8 chars/token,
  // whitespace runs mostly merge with adjacent tokens (~ 6 chars/token),
  // non-ASCII ~ 1.4 chars/token.
  const charBased =
    alphaNumCount / 4.3 +
    symbolCount / 1.85 +
    whitespaceCount / 6.2 +
    nonAsciiCount / 1.4;

  // Cross-check with word/punctuation chunk heuristic (~1.28 tokens per word + symbol overhead)
  const chunkBased = words * 1.18 + symbolCount * 0.14 + nonAsciiCount * 0.45;

  const blended = Math.max(1, Math.round(charBased * 0.65 + chunkBased * 0.35));
  const minTokens = Math.max(1, Math.round(blended * 0.9));
  const maxTokens = Math.max(minTokens, Math.round(blended * 1.12));

  return {
    tokens: blended,
    chars,
    words,
    lines,
    minTokens,
    maxTokens,
  };
}

/**
 * Compares raw extracted text against cleaned text and returns full statistics.
 */
export function compareTextMetrics(rawCharCount, cleanedText) {
  const cleanedStats = estimateTokens(cleanedText);
  const safeRaw = Math.max(rawCharCount || 0, cleanedStats.chars);
  const removedChars = Math.max(0, safeRaw - cleanedStats.chars);
  const reductionPercent = safeRaw > 0 ? (removedChars / safeRaw) * 100 : 0;

  return {
    originalChars: safeRaw,
    cleanedChars: cleanedStats.chars,
    removedChars,
    reductionPercent,
    estimatedTokens: cleanedStats.tokens,
    minTokens: cleanedStats.minTokens,
    maxTokens: cleanedStats.maxTokens,
    words: cleanedStats.words,
    lines: cleanedStats.lines,
  };
}
