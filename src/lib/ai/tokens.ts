// Conservative token estimate shared by the context builder and the compaction
// cascade.
//
// Exact tokenization is model-specific; the Co-Pilot only needs a stable,
// conservative estimate to avoid dropping the system prompt or the current
// question. CJK characters count as one token, other characters as a quarter
// token, which over-estimates English and under-estimates dense code.

const CJK = /[⺀-鿿가-힯豈-﫿]/u;

export function estimateTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const char of String(text ?? '')) {
    if (CJK.test(char)) cjk += 1;
    else other += 1;
  }
  return Math.ceil(cjk + other / 4);
}
