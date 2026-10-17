/**
 * Utility functions for robust video stream URL handling.
 */

/**
 * Builds an authorized stream URL by:
 * 1. Stripping any stale/hardcoded `/tok_[^/]+/` segment embedded in the URL path.
 * 2. Stripping any existing stale `cdntoken` parameter.
 * 3. Appending the latest `cdntoken=<token>` parameter if a token is provided.
 */
export function buildStreamUrl(rawUrl: string, token?: string): string {
  if (!rawUrl) return '';

  // 1. Strip any embedded /tok_.../ path segment so the fresh query token is respected by the CDN
  let clean = rawUrl.replace(/\/tok_[^/]+/, '');

  // 2. Remove any previous cdntoken query parameter
  clean = clean
    .replace(/([?&])cdntoken=[^&#]*/g, '$1')
    .replace(/\?&/, '?')
    .replace(/[?&]$/, '');

  // 3. Append current fresh token if available
  const trimmed = (token || '').trim();
  if (!trimmed) return clean;

  const separator = clean.includes('?') ? '&' : '?';
  return `${clean}${separator}cdntoken=${encodeURIComponent(trimmed)}`;
}

/**
 * Strips temporary tokens from a channel URL before saving to database.
 */
export function sanitizeChannelUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  return rawUrl
    .replace(/\/tok_[^/]+/, '')
    .replace(/([?&])cdntoken=[^&#]*/g, '$1')
    .replace(/\?&/, '?')
    .replace(/[?&]$/, '')
    .trim();
}
