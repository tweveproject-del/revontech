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
 * 
 * onSubscriptionCreate (Firestore trigger): When a subscription becomes 'active',
 * checks if the user was referred and credits the referrer with commission.
 */

const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onRequest } = require('firebase-functions/v2/https');
const { onDocumentCreated, onDocumentUpdated } = require('firebase-functions/v2/firestore');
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

/**
 * onSubscriptionCreate: Triggered when a subscription document is created or updated.
 * Credits the referrer with commission when a referred user purchases a package.
 */
exports.onSubscriptionCreate = onDocumentCreated(
  {
    document: 'subscriptions/{subscriptionId}',
    region: 'us-central1',
  },
  async (event) => {
    try {
      const subscription = event.data.data();
      const subscriptionId = event.params.subscriptionId;

      // Only process active, paid subscriptions (not referral rewards)
      if (subscription.status !== 'active' || subscription.gateway === 'referral' || !subscription.amount || subscription.amount <= 0) {
        return;
      }

      const userId = subscription.user_id;
      const db = getFirestore();

      // Get the user's profile to check if they were referred
      const profileDoc = await db.doc(`profiles/${userId}`).get();
      if (!profileDoc.exists) {
        logger.info('Profile not found for user', { userId });
        return;
      }

      const profileData = profileDoc.data();
      const referredBy = profileData.referred_by;

      if (!referredBy) {
        logger.info('User was not referred by anyone', { userId });
        return;
      }

      // Check if this subscription has already been credited
      if (subscription.referral_credited) {
        logger.info('Referral already credited for this subscription', { subscriptionId });
        return;
      }

      // Get the referrer's profile
      const referrerQuery = await db.collection('profiles').where('referral_code', '==', referredBy).get();
      if (referrerQuery.empty) {
        logger.warn('Referrer not found for code', { referredBy });
        return;
      }

      const referrerDoc = referrerQuery.docs[0];
      const referrerId = referrerDoc.id;
      const referrerData = referrerDoc.data();

      // Get commission percentage from settings (default 10%)
      const settingsDoc = await db.doc('settings/general_settings').get();
      const commissionPercentage = settingsDoc.exists ? (settingsDoc.data().referral_commission_percentage || 10) : 10;

      // Calculate commission amount
      const commissionAmount = (subscription.amount * commissionPercentage) / 100;

      logger.info('Processing referral commission', {
        referrerId,
        userId,
        amount: subscription.amount,
        commission: commissionAmount,
        percentage: commissionPercentage,
      });

      // Update referrer's pending commissions
      await db.doc(`profiles/${referrerId}`).update({
        pending_commissions: FieldValue.increment(commissionAmount),
      });

      // Mark subscription as credited
      await db.doc(`subscriptions/${subscriptionId}`).update({
        referral_credited: true,
        referral_commission_amount: commissionAmount,
        referral_commission_percentage: commissionPercentage,
      });

      logger.info('Referral commission credited successfully', {
        referrerId,
        userId,
        commissionAmount,
      });

    } catch (error) {
      logger.error('Error processing referral commission', { error: error.message });
    }
  }
);

/**
 * onSubscriptionUpdate: Triggered when a subscription is updated to active status.
 * This handles cases where subscription status changes from pending to active.
 */
exports.onSubscriptionUpdate = onDocumentUpdated(
  {
    document: 'subscriptions/{subscriptionId}',
    region: 'us-central1',
  },
  async (event) => {
    try {
      const beforeData = event.data.before.data();
      const afterData = event.data.after.data();
      const subscriptionId = event.params.subscriptionId;

      // Only process if status changed to active
      if (beforeData.status === 'active' || afterData.status !== 'active') {
        return;
      }

      // Only process paid subscriptions (not referral rewards)
      if (afterData.gateway === 'referral' || !afterData.amount || afterData.amount <= 0) {
        return;
      }

      // Check if already credited
      if (afterData.referral_credited) {
        return;
      }

      const userId = afterData.user_id;
      const db = getFirestore();

      // Get the user's profile to check if they were referred
      const profileDoc = await db.doc(`profiles/${userId}`).get();
      if (!profileDoc.exists) {
        logger.info('Profile not found for user', { userId });
        return;
      }

      const profileData = profileDoc.data();
      const referredBy = profileData.referred_by;

      if (!referredBy) {
        logger.info('User was not referred by anyone', { userId });
        return;
      }

      // Get the referrer's profile
      const referrerQuery = await db.collection('profiles').where('referral_code', '==', referredBy).get();
      if (referrerQuery.empty) {
        logger.warn('Referrer not found for code', { referredBy });
        return;
      }

      const referrerDoc = referrerQuery.docs[0];
      const referrerId = referrerDoc.id;

      // Get commission percentage from settings (default 10%)
      const settingsDoc = await db.doc('settings/general_settings').get();
      const commissionPercentage = settingsDoc.exists ? (settingsDoc.data().referral_commission_percentage || 10) : 10;

      // Calculate commission amount
      const commissionAmount = (afterData.amount * commissionPercentage) / 100;

      logger.info('Processing referral commission on status update', {
        referrerId,
        userId,
        amount: afterData.amount,
        commission: commissionAmount,
        percentage: commissionPercentage,
      });

      // Update referrer's pending commissions
      await db.doc(`profiles/${referrerId}`).update({
        pending_commissions: FieldValue.increment(commissionAmount),
      });

      // Mark subscription as credited
      await db.doc(`subscriptions/${subscriptionId}`).update({
        referral_credited: true,
        referral_commission_amount: commissionAmount,
        referral_commission_percentage: commissionPercentage,
      });

      logger.info('Referral commission credited successfully on update', {
        referrerId,
        userId,
        commissionAmount,
      });

    } catch (error) {
      logger.error('Error processing referral commission on update', { error: error.message });
    }
  }
);
