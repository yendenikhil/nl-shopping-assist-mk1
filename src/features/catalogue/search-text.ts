/** Lower-cases, strips accents (Calvé → calve) and turns punctuation into spaces. */
export function normaliseForSearch(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function searchTokens(text: string): string[] {
  const normalised = normaliseForSearch(text);
  return normalised ? normalised.split(' ') : [];
}
