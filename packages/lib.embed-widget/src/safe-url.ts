// Feed text is untrusted: a URL is only ever used when it is plain http(s). A relative URL is
// resolved against `base` (the platform host), so `javascript:`, `data:` and the like never pass.
export const toSafeUrl = (raw: unknown, base: string): string | null => {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return null;
  }
  try {
    const url = new URL(raw.trim(), base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
};
