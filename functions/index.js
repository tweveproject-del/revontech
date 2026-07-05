/**
 * Firebase Cloud Functions for RevonTech.
 *
 * refreshCdnToken (scheduled): Every 2 minutes, fetches the latest CDN token
 * from tweve.online and writes it to Firestore doc `tokens/global`. The user
 * website reads that doc (via onSnapshot) so playback always has a fresh token
 * without any client-side CORS worries.
 *
 * refreshCdnTokenHttp (HTTPS): Manual trigger for the same logic — useful for
 * testing or for the admin panel to force a refresh from the UI.
 */

const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onRequest } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

initializeApp();

const TOKEN_URL = 'https://www.tweve.online/api/cdn-token';
const TOKEN_DOC_PATH = 'tokens/global';

/** Parse a raw response body (JSON or plain text) into a clean token string. */
function parseTokenResponse(raw) {
  let value = '';
  try {
    const j = JSON.parse(raw);
    value = j.token || j.value || j.cdntoken || j.data || '';
  } catch (_e) {
    value = raw;
  }
  return (value || '').toString().trim().replace(/^"|"$/g, '');
}

async function fetchAndStoreToken() {
  const res = await fetch(TOKEN_URL, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Upstream ${TOKEN_URL} returned HTTP ${res.status}`);
  }
  const text = await res.text();
  const value = parseTokenResponse(text);
  if (!value || value.length < 10) {
    throw new Error('Upstream returned empty or too-short token');
  }

  const db = getFirestore();
  await db.doc(TOKEN_DOC_PATH).set(
    {
      value,
      source: 'auto',
      updated_at: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  return value;
}

exports.refreshCdnToken = onSchedule(
  {
    schedule: 'every 2 minutes',
    timeoutSeconds: 60,
    memory: '256MiB',
    region: 'us-central1',
    retryCount: 2,
  },
  async () => {
    try {
      const value = await fetchAndStoreToken();
      logger.info('Refreshed CDN token', { length: value.length });
    } catch (err) {
      logger.error('CDN token refresh failed', { error: err.message });
      throw err;
    }
  }
);

exports.refreshCdnTokenHttp = onRequest(
  {
    timeoutSeconds: 60,
    memory: '256MiB',
    region: 'us-central1',
    cors: true,
  },
  async (_req, res) => {
    try {
      const value = await fetchAndStoreToken();
      res.status(200).json({ ok: true, length: value.length });
    } catch (err) {
      logger.error('Manual CDN token refresh failed', { error: err.message });
      res.status(502).json({ ok: false, error: err.message });
    }
  }
);
