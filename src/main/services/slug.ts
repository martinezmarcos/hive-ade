/** For a branch or a folder. `fallback` is for text without a single Latin letter or digit. */
export const slug = (text: string, fallback: string): string =>
  text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-$/, '') || fallback
