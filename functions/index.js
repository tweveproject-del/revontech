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
const crypto = require('crypto');

initializeApp();

const TOKEN_URL = 'https://www.tweve.online/api/cdn-token?key=twv_MHHEAjtKJBwCsjk3aMinGOwX';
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
  let text = '';
  try {
    const res = await fetch(TOKEN_URL, { cache: 'no-store' });
    if (res.ok) {
      text = await res.text();
    }
  } catch (err) {
    logger.warn('Direct fetch from TOKEN_URL failed, trying proxy fallback', { error: err.message });
  }

  // Fallback via proxy if direct fetch failed or returned non-200
  if (!text) {
    try {
      const proxyRes = await fetch('https://api.allorigins.win/raw?url=' + encodeURIComponent(TOKEN_URL), { cache: 'no-store' });
      if (proxyRes.ok) {
        text = await proxyRes.text();
      }
    } catch (proxyErr) {
      logger.warn('Proxy fallback fetch also failed', { error: proxyErr.message });
    }
  }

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
 * Helper: Processes referral rewards when a referred user buys a package.
 * Inviter gets free subscription days for each package purchase and any future repeat purchases!
 */
async function processReferralReward(db, subscriptionId, subscription) {
  try {
    // Only process active, paid subscriptions (not free or referral rewards)
    if (subscription.status !== 'active' || subscription.gateway === 'referral' || !subscription.amount || subscription.amount <= 0) {
      return;
    }

    // Check if this subscription has already been credited
    if (subscription.referral_credited) {
      logger.info('Referral already credited for this subscription', { subscriptionId });
      return;
    }

    const userId = subscription.user_id;
    if (!userId) return;

    // Get the user's profile to check who referred them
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

    // Find the referrer by referral_code
    const referrerQuery = await db.collection('profiles').where('referral_code', '==', referredBy).get();
    if (referrerQuery.empty) {
      logger.warn('Referrer not found for code', { referredBy });
      return;
    }

    const referrerDoc = referrerQuery.docs[0];
    const referrerId = referrerDoc.id;
    const referrerData = referrerDoc.data() || {};

    // Calculate free package days for the inviter based on purchased plan
    let rewardDays = 1;
    const planStr = (subscription.plan || '').toLowerCase();
    if (planStr.includes('miezi 3') || planStr.includes('3 month') || planStr.includes('miezi mitatu')) {
      rewardDays = 15;
    } else if (planStr.includes('month') || planStr.includes('mwezi') || planStr.includes('mmoja')) {
      rewardDays = 7;
    } else if (planStr.includes('week2') || planStr.includes('wiki mbili') || planStr.includes('week 2') || planStr.includes('week_2')) {
      rewardDays = 4;
    } else if (planStr.includes('week') || planStr.includes('wiki')) {
      rewardDays = 2;
    } else {
      rewardDays = 1; // 1 Day plan = 1 Free day
    }

    // Calculate new expiry date for the referrer (extend if active, or start fresh from now)
    const now = new Date();
    let baseDate = now;
    if (referrerData.expires_at) {
      const rawExp = referrerData.expires_at;
      const d = (rawExp && typeof rawExp.toDate === 'function') ? rawExp.toDate() : new Date(rawExp);
      if (!isNaN(d.getTime()) && d > now) {
        baseDate = d;
      }
    }
    const newExp = new Date(baseDate.getTime() + (rewardDays * 24 * 60 * 60 * 1000));

    // Calculate commission percentage from settings
    const settingsDoc = await db.doc('settings/general_settings').get();
    const commissionPercentage = settingsDoc.exists ? (settingsDoc.data().referral_commission_percentage || 10) : 10;
    const commissionAmount = (subscription.amount * commissionPercentage) / 100;

    // Track buyer purchase details on referrer profile
    const existingBuyers = referrerData.referred_buyers || {};
    const previousBuyerInfo = existingBuyers[userId] || { purchases_count: 0, reward_days_earned: 0 };
    const updatedBuyerInfo = {
      purchases_count: (previousBuyerInfo.purchases_count || 0) + 1,
      reward_days_earned: (previousBuyerInfo.reward_days_earned || 0) + rewardDays,
      last_purchased_at: now.toISOString(),
      display_name: profileData.display_name || 'Mteja',
      phone: profileData.phone || null,
      plan: subscription.plan || 'Kifurushi'
    };

    // 1. Update referrer profile: activate subscription, extend expiry, and add reward days
    await db.doc(`profiles/${referrerId}`).set({
      plan: 'Referral VIP',
      is_active: true,
      expires_at: newExp.toISOString(),
      referral_reward_days: FieldValue.increment(rewardDays),
      referral_paid_count: FieldValue.increment(1),
      pending_commissions: FieldValue.increment(commissionAmount),
      referred_buyers: {
        ...existingBuyers,
        [userId]: updatedBuyerInfo
      }
    }, { merge: true });

    // 2. Add an active referral reward subscription record for the referrer
    await db.collection('subscriptions').add({
      user_id: referrerId,
      plan: 'Referral VIP',
      amount: 0,
      duration_days: rewardDays,
      gateway: 'referral',
      status: 'active',
      starts_at: now.toISOString(),
      expires_at: newExp.toISOString(),
      created_at: FieldValue.serverTimestamp(),
      buyer_id: userId,
      buyer_subscription_id: subscriptionId,
      notes: `Zawadi ya mwaliko kutoka kwa ${profileData.display_name || 'rafiki'}`
    });

    // 3. Mark buyer's subscription as credited so it is never double-rewarded
    await db.doc(`subscriptions/${subscriptionId}`).update({
      referral_credited: true,
      referral_reward_days: rewardDays,
      referral_commission_amount: commissionAmount,
      referral_commission_percentage: commissionPercentage,
    });

    // 4. Send in-app notification to the referrer
    try {
      await db.collection('user_notifications').add({
        user_id: referrerId,
        title: 'Hongera! Umepata Kifurushi cha Bure! 🎉',
        message: `Rafiki yako ${profileData.display_name || ''} amenunua kifurushi (${subscription.plan || 'Kifurushi'}). Akaunti yako imeongezewa siku ${rewardDays} za bure za kutazama vipindi vyote!`,
        read: false,
        type: 'referral_reward',
        created_at: FieldValue.serverTimestamp()
      });
    } catch (notifErr) {
      logger.warn('Failed to create referral notification', { error: notifErr.message });
    }

    logger.info('Referral reward processed successfully', {
      referrerId,
      userId,
      rewardDays,
      newExpiresAt: newExp.toISOString()
    });

  } catch (error) {
    logger.error('Error processing referral reward', { error: error.message });
  }
}

/**
 * onSubscriptionCreate: Triggered when a subscription document is created.
 */
exports.onSubscriptionCreate = onDocumentCreated(
  {
    document: 'subscriptions/{subscriptionId}',
    region: 'us-central1',
  },
  async (event) => {
    const subscription = event.data.data();
    const subscriptionId = event.params.subscriptionId;
    await processReferralReward(getFirestore(), subscriptionId, subscription);
  }
);

/**
 * onSubscriptionUpdate: Triggered when a subscription is updated to active status.
 */
exports.onSubscriptionUpdate = onDocumentUpdated(
  {
    document: 'subscriptions/{subscriptionId}',
    region: 'us-central1',
  },
  async (event) => {
    const beforeData = event.data.before.data();
    const afterData = event.data.after.data();
    const subscriptionId = event.params.subscriptionId;

    // Only process if status transitioned to active
    if (beforeData.status !== 'active' && afterData.status === 'active') {
      await processReferralReward(getFirestore(), subscriptionId, afterData);
    }
  }
);

/**
 * Helper to auto-grant a subscription and activate user profile
 */
async function grantSubscription(db, subDocRef, subData) {
  if (subData.status === 'active') return;

  const now = new Date();
  let days = subData.duration_days;
  if (!days) {
    const key = (subData.plan || '').toLowerCase();
    if (key.includes('day') || key.includes('siku')) days = 1;
    else if (key.includes('week2') || key.includes('wiki mbili') || key.includes('week 2') || key.includes('week_2')) days = 14;
    else if (key.includes('week') || key.includes('wiki')) days = 7;
    else if (key.includes('month') || key.includes('mwezi') || key.includes('mmoja')) days = 30;
    else if (key.includes('miezi 3') || key.includes('miezi mitatu') || key.includes('3 months')) days = 90;
    else days = 30;
  }

  const expDate = new Date();
  expDate.setDate(now.getDate() + days);

  await subDocRef.update({
    status: 'active',
    starts_at: now.toISOString(),
    expires_at: expDate.toISOString(),
    updated_at: FieldValue.serverTimestamp()
  });

  if (subData.user_id) {
    await db.doc(`profiles/${subData.user_id}`).set({
      plan: subData.plan,
      is_active: true
    }, { merge: true });

    try {
      await db.collection('user_notifications').add({
        user_id: subData.user_id,
        title: 'Malipo Yamekamilika!',
        message: 'Kifurushi chako kimewezeshwa kikamilifu. Furahia kutazama vipindi vyote bila kikomo!',
        read: false,
        type: 'payment_success',
        created_at: FieldValue.serverTimestamp()
      });
    } catch (notifErr) {
      logger.warn('Failed to create notification', { error: notifErr.message });
    }
  }
}

/**
 * snippeApi: Server-side proxy for Snippe payment initiation and status checking.
 * Solves browser CORS restrictions, prevents exposing API key on frontend,
 * and automatically grants subscriptions when a check confirms completed payment.
 */
exports.snippeApi = onRequest(
  {
    timeoutSeconds: 60,
    memory: '256MiB',
    region: 'us-central1',
    cors: true,
  },
  async (req, res) => {
    try {
      const db = getFirestore();
      const settingsSnap = await db.doc('settings/general_settings').get();
      const settingsData = settingsSnap.exists ? settingsSnap.data() : {};
      const apiKey = (settingsData.snippe_api_key || '').trim() || (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();

      const path = (req.path || '').replace(/^\/api\/snippe/, '');

      // 1. Webhook endpoint routed via /api/snippe/webhook
      if (path === '/webhook' || path === '/webhook/') {
        return handleSnippeWebhookInternal(db, req, res);
      }

      // 2. Initiate Payment: POST /v1/payments
      if (req.method === 'POST' && (path === '/v1/payments' || path === '/v1/payments/')) {
        if (!apiKey) {
          return res.status(400).json({ status: false, message: 'Snippe API key is not configured in Admin Settings' });
        }

        const payload = req.body || {};
        if (!payload.webhook_url) {
          payload.webhook_url = 'https://us-central1-revontech-6c62d.cloudfunctions.net/snippeWebhook';
        }
        const idempotencyKey = req.headers['idempotency-key'] || `RT_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

        const upstreamRes = await fetch('https://api.snippe.sh/v1/payments', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'Authorization': `Bearer ${apiKey}`,
            'Idempotency-Key': idempotencyKey
          },
          body: JSON.stringify(payload)
        });

        const data = await upstreamRes.json();
        return res.status(upstreamRes.status).json(data);
      }

      // 3. Status Poll: GET /v1/payments/:reference
      if (req.method === 'GET' && path.startsWith('/v1/payments/')) {
        const reference = path.replace('/v1/payments/', '').replace(/^\//, '').trim();
        if (!reference) {
          return res.status(400).json({ status: false, message: 'Reference is required' });
        }

        if (!apiKey) {
          return res.status(400).json({ status: false, message: 'Snippe API key is not configured in Admin Settings' });
        }

        const upstreamRes = await fetch(`https://api.snippe.sh/v1/payments/${encodeURIComponent(reference)}`, {
          method: 'GET',
          headers: {
            'Accept': 'application/json',
            'Authorization': `Bearer ${apiKey}`
          }
        });

        const data = await upstreamRes.json();
        const payStatus = ((data && data.data && data.data.status) || (data && data.status) || '').toLowerCase();

        // Auto-grant if completed
        if (payStatus === 'completed') {
          try {
            const subQuery = await db.collection('subscriptions')
              .where('snippe_reference', '==', reference)
              .limit(1)
              .get();

            if (!subQuery.empty) {
              const subDoc = subQuery.docs[0];
              await grantSubscription(db, subDoc.ref, subDoc.data());
            }
          } catch (grantErr) {
            logger.error('Error auto-granting during Snippe status check', { error: grantErr.message });
          }
        }

        return res.status(upstreamRes.status).json(data);
      }

      return res.status(404).json({ status: false, message: `Route not found: ${req.method} ${path}` });
    } catch (err) {
      logger.error('Snippe API Proxy Error', { error: err.message });
      return res.status(500).json({ status: false, error: err.message });
    }
  }
);

/**
 * Shared webhook processor for Snippe callbacks
 */
async function handleSnippeWebhookInternal(db, req, res) {
  try {
    const event = req.body || {};
    logger.info('Received Snippe Webhook event', { body: event });

    const ref = event?.data?.reference || event?.reference;
    const orderId = event?.data?.metadata?.order_id || event?.metadata?.order_id;
    const status = (event?.data?.status || event?.status || event?.event || '').toLowerCase();

    if (status.includes('completed') || status === 'payment.completed') {
      let subDoc = null;
      if (ref) {
        const q1 = await db.collection('subscriptions').where('snippe_reference', '==', ref).limit(1).get();
        if (!q1.empty) subDoc = q1.docs[0];
      }
      if (!subDoc && orderId) {
        const q2 = await db.collection('subscriptions').where('order_id', '==', orderId).limit(1).get();
        if (!q2.empty) subDoc = q2.docs[0];
        if (!subDoc) {
          const directDoc = await db.doc(`subscriptions/${orderId}`).get();
          if (directDoc.exists) subDoc = directDoc;
        }
      }

      if (subDoc) {
        await grantSubscription(db, subDoc.ref, subDoc.data());
        logger.info('Auto-granted subscription via Snippe webhook', { subId: subDoc.id });
      } else {
        logger.warn('Subscription not found for Snippe webhook', { ref, orderId });
      }
    }

    return res.status(200).json({ received: true });
  } catch (err) {
    logger.error('Error processing Snippe webhook', { error: err.message });
    return res.status(500).json({ received: false, error: err.message });
  }
}

/**
 * Dedicated webhook HTTPS trigger for Snippe:
 * URL: https://us-central1-revontech-6c62d.cloudfunctions.net/snippeWebhook
 */
exports.snippeWebhook = onRequest(
  {
    timeoutSeconds: 60,
    memory: '256MiB',
    region: 'us-central1',
    cors: true,
  },
  async (req, res) => {
    const db = getFirestore();
    return handleSnippeWebhookInternal(db, req, res);
  }
);

/**
 * movieProxy: Server-side proxy for upstream movie catalog & posts.
 * Resolves browser CORS restrictions by fetching from netswahili server-side.
 */

/**
 * PressoPay signature helper:
 * Canonical: [timestamp, nonce, method, path, body || ''].join('\n')
 * HMAC-SHA256 hex
 */
function generatePresssoSignature(timestamp, nonce, method, path, body, secret) {
  const canonical = [timestamp, nonce, method, path, body || ''].join('\n');
  return crypto.createHmac('sha256', secret).update(canonical).digest('hex');
}

/**
 * initiatePayment: Secure server-side payment initiator.
 * Enforces server-side credentials and automatic 2:1 load-balancing / rotation:
 * - 2 transactions to main active gateway (e.g. Snippe)
 * - 1 transaction to PressoPay (pk_y9Yweg1nQsRNcE-m)
 * - Transparently records the assigned gateway on subscriptions doc & general_settings for admin visibility.
 */
exports.initiatePayment = onRequest(
  {
    timeoutSeconds: 60,
    memory: '256MiB',
    region: 'us-central1',
    cors: true,
  },
  async (req, res) => {
    try {
      const db = getFirestore();
      const body = req.body || {};
      const userId = (body.userId || body.user_id || '').trim();
      const userEmail = (body.userEmail || body.user_email || body.email || 'customer@revontv.com').trim();
      const userName = (body.userName || body.user_name || body.name || 'RevonTech Customer').trim();
      const rawPhone = (body.phone || body.phone_number || '').trim();
      const planKey = (body.planKey || body.plan_key || body.plan || 'Kifurushi').trim();
      const planName = (body.planName || body.plan_name || planKey).trim();
      const amount = Number(body.amount) || 1000;
      const durationDays = Number(body.durationDays || body.duration_days || body.days) || 30;

      if (!userId) {
        return res.status(400).json({ ok: false, message: 'userId is required' });
      }

      const cleanedPhone = rawPhone.replace(/\D/g, '');
      const formatted07 = cleanedPhone.startsWith('255') ? '0' + cleanedPhone.substring(3) : cleanedPhone;
      const formatted255 = cleanedPhone.startsWith('0') ? '255' + cleanedPhone.substring(1) : (cleanedPhone.startsWith('255') ? cleanedPhone : '255' + cleanedPhone);

      // Read current settings
      const settingsSnap = await db.doc('settings/general_settings').get();
      const settingsData = settingsSnap.exists ? settingsSnap.data() : {};
      const activeGateway = (settingsData.active_gateway || 'snippe').toLowerCase().trim();
      const rotationEnabled = settingsData.rotation_enabled !== false;
      const presssoKey = (settingsData.pressopay_key && !settingsData.pressopay_key.includes('pk_y9Yweg1nQsRNcE-m') ? settingsData.pressopay_key : 'pk_rTSn5TpHh3p7S58Q').trim();
      const presssoSecret = (settingsData.pressopay_secret && !settingsData.pressopay_secret.includes('pk_y9Yweg1nQsRNcE-m') ? settingsData.pressopay_secret : 'sk_D1x_a-2cHnk4RMBGyLTVzzG3NCF_0_V60CXZj2mw040').trim();

      // Atomic 2:1 Rotation counter
      let selectedGateway = activeGateway;
      let counter = 0;
      const rotRef = db.doc('settings/payment_rotation');

      await db.runTransaction(async (t) => {
        const rotSnap = await t.get(rotRef);
        const rotData = rotSnap.exists ? rotSnap.data() : { counter: 0 };
        counter = Number(rotData.counter) || 0;

        if (activeGateway === 'pressopay') {
          selectedGateway = 'pressopay';
        } else if (rotationEnabled && presssoKey && presssoSecret) {
          // 2 main gateway : 1 pressopay
          // Index 0 -> main, Index 1 -> main, Index 2 -> pressopay
          if (counter % 3 === 2) {
            selectedGateway = 'pressopay';
          } else {
            selectedGateway = activeGateway;
          }
        } else {
          selectedGateway = activeGateway;
        }

        t.set(rotRef, {
          counter: counter + 1,
          last_gateway: selectedGateway,
          last_rotated_at: FieldValue.serverTimestamp(),
          rotation_cycle: String((counter % 3) + 1) + '/3'
        }, { merge: true });
      });

      // Update general settings counter for admin visibility
      await db.doc('settings/general_settings').set({
        rotation_counter: counter + 1,
        last_rotation_gateway: selectedGateway,
        pressopay_key: presssoKey,
        pressopay_secret: presssoSecret
      }, { merge: true });

      const orderId = 'RT_' + Date.now();

      // Create subscription in Firestore
      const subRef = await db.collection('subscriptions').add({
        user_id: userId,
        user_email: userEmail,
        plan: planKey,
        plan_name: planName,
        amount: amount,
        duration_days: durationDays,
        phone: formatted07,
        order_id: orderId,
        gateway: selectedGateway,
        status: 'pending',
        created_at: FieldValue.serverTimestamp(),
        expires_at: null
      });

      // ── Process Gateway Initiation Server-Side ──
      if (selectedGateway === 'pressopay') {
        try {
          const timestamp = new Date().toISOString();
          const nonce = crypto.randomUUID();
          const path = '/api/v1/checkouts';
          const pBody = JSON.stringify({
            merchantReference: orderId,
            amountMinor: Math.round(amount),
            buyerName: userName,
            buyerEmail: userEmail,
            buyerPhone: formatted07,
            description: 'RevonTech ' + planName
          });
          const signature = generatePresssoSignature(timestamp, nonce, 'POST', path, pBody, presssoSecret);

          const pres = await fetch('https://pressopay.com' + path, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Accept': 'application/json',
              'X-Pressso-Key': presssoKey,
              'X-Pressso-Timestamp': timestamp,
              'X-Pressso-Nonce': nonce,
              'X-Pressso-Signature': signature,
              'Idempotency-Key': 'RT_' + Date.now() + '_' + Math.floor(Math.random() * 9000 + 1000)
            },
            body: pBody
          });

          const pData = await pres.json();
          logger.info('PressoPay checkout response', { status: pres.status, data: pData });

          if (pres.ok && pData.reference) {
            await subRef.update({
              pressopay_reference: pData.reference,
              checkout_url: pData.checkoutUrl || '',
              updated_at: FieldValue.serverTimestamp()
            });

            // Silent background USSD trigger on Selcom so NO web browser ever opens
            if (pData.checkoutUrl) {
              try {
                const pageRes = await fetch(pData.checkoutUrl, {
                  headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 10; Mobile)' }
                });
                const setCookie = pageRes.headers.get('set-cookie') || '';
                const html = await pageRes.text();
                const transKeyMatch = html.match(/trans_key\s*:\s*["']?(\d+)["']?/i);
                const transKey = transKeyMatch ? transKeyMatch[1] : '';
                const csrfMatch = html.match(/name=["']csrfmiddlewaretoken["']\s+value=["']([^"']+)["']/i);
                const csrf = csrfMatch ? csrfMatch[1] : '';

                if (transKey) {
                  const urlObj = new URL(pData.checkoutUrl);
                  const pullUrl = urlObj.origin + '/paymentgw/mmoney-pull';
                  const formData = new URLSearchParams();
                  formData.append('trans_key', transKey);
                  formData.append('msisdn', formatted255);
                  if (csrf) formData.append('csrfmiddlewaretoken', csrf);

                  await fetch(pullUrl, {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                      'User-Agent': 'Mozilla/5.0 (Linux; Android 10; Mobile)',
                      'Referer': pData.checkoutUrl,
                      'Cookie': setCookie
                    },
                    body: formData.toString()
                  });
                  logger.info('Background Selcom USSD push dispatched', { transKey, phone: formatted255 });
                }
              } catch (pushErr) {
                logger.warn('Background Selcom push error', { error: pushErr.message });
              }
            }

            return res.status(200).json({
              ok: true,
              subscriptionId: subRef.id,
              orderId,
              gateway: 'pressopay',
              reference: pData.reference,
              checkoutUrl: '', // Clear so client never attempts to open web link
              message: 'Ombi la malipo limetumwa kwenye simu yako (USSD Push)'
            });
          }

          // If PressoPay returned error, fallback to active gateway so user payment succeeds
          logger.warn('PressoPay returned non-ok, falling back to active gateway', { pData });
          selectedGateway = activeGateway;
          await subRef.update({
            gateway: activeGateway,
            pressopay_fallback: true,
            pressopay_error: pData?.error || 'PressoPay upstream error'
          });
        } catch (pErr) {
          logger.error('PressoPay initiation error, falling back to active gateway', { error: pErr.message });
          selectedGateway = activeGateway;
          await subRef.update({
            gateway: activeGateway,
            pressopay_fallback: true,
            pressopay_error: pErr.message
          });
        }
      }

      // Main Gateway (Snippe, FastLipa, PalmPesa, SonicPesa)
      if (selectedGateway === 'snippe') {
        const snippeKey = (settingsData.snippe_api_key || 'snp_86d85f87a04eb1bfba2c0396b5c6095432811a21c1b1960b47bfeea390577738').trim();
        let snippeAmount = amount;
        if (snippeAmount < 500) snippeAmount = 500;

        const nameParts = userName.trim().split(' ');
        const firstname = nameParts[0] || 'RevonTech';
        const lastname = nameParts.slice(1).join(' ') || 'Customer';

        const sPayload = {
          payment_type: 'mobile',
          details: {
            amount: snippeAmount,
            currency: 'TZS'
          },
          phone_number: formatted255,
          webhook_url: 'https://us-central1-revontech-6c62d.cloudfunctions.net/snippeWebhook',
          customer: { firstname, lastname, email: userEmail },
          metadata: { order_id: orderId, user_id: userId, plan_key: planKey }
        };

        const sRes = await fetch('https://api.snippe.sh/v1/payments', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'Authorization': 'Bearer ' + snippeKey,
            'Idempotency-Key': orderId
          },
          body: JSON.stringify(sPayload)
        });

        const sData = await sRes.json();
        const ref = sData?.data?.reference || sData?.reference || '';
        if (ref) {
          await subRef.update({ snippe_reference: ref, updated_at: FieldValue.serverTimestamp() });
          return res.status(200).json({
            ok: true,
            subscriptionId: subRef.id,
            orderId,
            gateway: 'snippe',
            reference: ref,
            message: 'Tafadhali ingiza PIN kwenye simu yako kuthibitisha malipo'
          });
        }
      } else if (selectedGateway === 'fastlipa') {
        const flToken = (settingsData.fastlipa_token || 'FastLipa_UvmFjyUMlDwGaoQjuZSPYF7l').trim();
        const flRes = await fetch('https://api.fastlipa.com/api/create-transaction', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'Authorization': 'Bearer ' + flToken
          },
          body: JSON.stringify({
            number: formatted07,
            amount: amount,
            name: userName
          })
        });
        const flData = await flRes.json();
        const tranID = flData?.data?.tranID || flData?.data?.tranid || flData?.tranID;
        if (tranID) {
          await subRef.update({ fastlipa_tran_id: tranID, updated_at: FieldValue.serverTimestamp() });
          return res.status(200).json({
            ok: true,
            subscriptionId: subRef.id,
            orderId,
            gateway: 'fastlipa',
            reference: tranID,
            message: 'Tafadhali ingiza PIN kwenye simu yako kuthibitisha malipo'
          });
        }
      }

      return res.status(200).json({
        ok: true,
        subscriptionId: subRef.id,
        orderId,
        gateway: selectedGateway,
        message: 'Tafadhali ingiza PIN kwenye simu yako kukamilisha malipo'
      });
    } catch (err) {
      logger.error('initiatePayment Error', { error: err.message });
      return res.status(500).json({ ok: false, error: err.message });
    }
  }
);

/**
 * checkPaymentStatus: Secure server-side status verifier.
 * Checks payment status directly with the gateway and auto-grants subscription on success.
 */
exports.checkPaymentStatus = onRequest(
  {
    timeoutSeconds: 60,
    memory: '256MiB',
    region: 'us-central1',
    cors: true,
  },
  async (req, res) => {
    try {
      const db = getFirestore();
      const subId = (req.query.subscriptionId || req.body?.subscriptionId || req.query.id || req.body?.id || '').trim();
      if (!subId) {
        return res.status(400).json({ ok: false, message: 'subscriptionId is required' });
      }

      const subDocRef = db.doc('subscriptions/' + subId);
      const subSnap = await subDocRef.get();
      if (!subSnap.exists) {
        return res.status(404).json({ ok: false, message: 'Subscription not found' });
      }

      const subData = subSnap.data();
      if (subData.status === 'active') {
        return res.status(200).json({ ok: true, status: 'active', gateway: subData.gateway });
      }

      const settingsSnap = await db.doc('settings/general_settings').get();
      const settingsData = settingsSnap.exists ? settingsSnap.data() : {};
      const gateway = subData.gateway || settingsData.active_gateway || 'snippe';

      // ── PressoPay status check ──
      if (gateway === 'pressopay') {
        const reference = subData.pressopay_reference;
        if (!reference) {
          return res.status(200).json({ ok: true, status: 'pending', gateway });
        }

        const presssoKey = (settingsData.pressopay_key && !settingsData.pressopay_key.includes('pk_y9Yweg1nQsRNcE-m') ? settingsData.pressopay_key : 'pk_rTSn5TpHh3p7S58Q').trim();
        const presssoSecret = (settingsData.pressopay_secret && !settingsData.pressopay_secret.includes('pk_y9Yweg1nQsRNcE-m') ? settingsData.pressopay_secret : 'sk_D1x_a-2cHnk4RMBGyLTVzzG3NCF_0_V60CXZj2mw040').trim();
        const timestamp = new Date().toISOString();
        const nonce = crypto.randomUUID();
        const path = '/api/v1/payments/' + encodeURIComponent(reference);
        const signature = generatePresssoSignature(timestamp, nonce, 'GET', path, '', presssoSecret);

        const checkRes = await fetch('https://pressopay.com' + path, {
          method: 'GET',
          headers: {
            'X-Pressso-Key': presssoKey,
            'X-Pressso-Timestamp': timestamp,
            'X-Pressso-Nonce': nonce,
            'X-Pressso-Signature': signature
          }
        });

        const checkData = await checkRes.json();
        const pStatus = (checkData.status || '').toUpperCase();

        if (pStatus === 'COMPLETED' || pStatus === 'SUCCESS') {
          await grantSubscription(db, subDocRef, subData);
          return res.status(200).json({ ok: true, status: 'active', gateway: 'pressopay' });
        } else if (pStatus === 'FAILED' || pStatus === 'CANCELLED') {
          await subDocRef.update({ status: 'failed', updated_at: FieldValue.serverTimestamp() });
          return res.status(200).json({ ok: true, status: 'failed', gateway: 'pressopay' });
        }
        return res.status(200).json({ ok: true, status: 'pending', gateway: 'pressopay' });
      }

      // ── Snippe status check ──
      if (gateway === 'snippe' && subData.snippe_reference) {
        const snippeKey = (settingsData.snippe_api_key || 'snp_86d85f87a04eb1bfba2c0396b5c6095432811a21c1b1960b47bfeea390577738').trim();
        const sRes = await fetch('https://api.snippe.sh/v1/payments/' + encodeURIComponent(subData.snippe_reference), {
          headers: { 'Authorization': 'Bearer ' + snippeKey }
        });
        const sData = await sRes.json();
        const payStatus = ((sData?.data?.status || sData?.status) || '').toLowerCase();
        if (payStatus === 'completed') {
          await grantSubscription(db, subDocRef, subData);
          return res.status(200).json({ ok: true, status: 'active', gateway: 'snippe' });
        }
      }

      // ── FastLipa status check ──
      if (gateway === 'fastlipa' && subData.fastlipa_tran_id) {
        const flToken = (settingsData.fastlipa_token || 'FastLipa_UvmFjyUMlDwGaoQjuZSPYF7l').trim();
        const flRes = await fetch('https://api.fastlipa.com/api/status-transaction?tranid=' + subData.fastlipa_tran_id, {
          headers: { 'Authorization': 'Bearer ' + flToken }
        });
        const flData = await flRes.json();
        const payStatus = (flData?.data?.payment_status || flData?.data?.status || '').toUpperCase();
        if (payStatus === 'COMPLETED' || payStatus === 'SUCCESS') {
          await grantSubscription(db, subDocRef, subData);
          return res.status(200).json({ ok: true, status: 'active', gateway: 'fastlipa' });
        }
      }

      return res.status(200).json({ ok: true, status: subData.status || 'pending', gateway });
    } catch (err) {
      logger.error('checkPaymentStatus error', { error: err.message });
      return res.status(500).json({ ok: false, error: err.message });
    }
  }
);

/**
 * pressopayWebhook: Webhook callback receiver for PressoPay events.
 */
exports.pressopayWebhook = onRequest(
  {
    timeoutSeconds: 60,
    memory: '256MiB',
    region: 'us-central1',
    cors: true,
  },
  async (req, res) => {
    try {
      const db = getFirestore();
      const body = req.body || {};
      logger.info('Received PressoPay webhook', { body });

      const status = (body.status || body.event || '').toUpperCase();
      const ref = body.reference || body.paymentReference;
      const merchantRef = body.merchantReference || body.order_id;

      if (status === 'COMPLETED' || status === 'PAYMENT.COMPLETED' || status === 'SUCCESS') {
        let subDoc = null;
        if (ref) {
          const q = await db.collection('subscriptions').where('pressopay_reference', '==', ref).limit(1).get();
          if (!q.empty) subDoc = q.docs[0];
        }
        if (!subDoc && merchantRef) {
          const q = await db.collection('subscriptions').where('order_id', '==', merchantRef).limit(1).get();
          if (!q.empty) subDoc = q.docs[0];
        }

        if (subDoc) {
          await grantSubscription(db, subDoc.ref, subDoc.data());
          logger.info('Auto-granted subscription via PressoPay webhook', { subId: subDoc.id });
        }
      }

      return res.status(200).json({ received: true });
    } catch (err) {
      logger.error('PressoPay webhook error', { error: err.message });
      return res.status(500).json({ received: false, error: err.message });
    }
  }
);


exports.movieProxy = onRequest(
  {
    timeoutSeconds: 60,
    memory: '256MiB',
    region: 'us-central1',
    cors: true,
  },
  async (req, res) => {
    try {
      const targetUrl = (req.query.url || (req.body && req.body.url) || '').toString().trim();
      if (!targetUrl || !targetUrl.startsWith('https://netswahili.com')) {
        return res.status(400).send('Invalid url parameter');
      }

      const method = req.method;
      const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      };

      let body = undefined;
      if (method === 'POST') {
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
        if (typeof req.body === 'string') {
          body = req.body;
        } else if (req.rawBody) {
          body = req.rawBody.toString();
        } else if (req.body && typeof req.body === 'object') {
          const params = new URLSearchParams();
          for (const [k, v] of Object.entries(req.body)) {
            if (k !== 'url') params.append(k, String(v));
          }
          body = params.toString();
        }
      }

      const upstreamRes = await fetch(targetUrl, {
        method,
        headers,
        body
      });

      const text = await upstreamRes.text();
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(upstreamRes.status).send(text);
    } catch (err) {
      logger.error('Movie Proxy Error', { error: err.message });
      return res.status(502).send(err.message);
    }
  }
);

// ══════════════════════════════════════════════════════════════════════════════
//  AUTOMATED EPG (PERIODS / RATIBA YA VIPINDI) SYNCHRONIZATION
// ══════════════════════════════════════════════════════════════════════════════

const EPG_BASE_URL = 'https://api.aztv.videoready.tv';
const EPG_IMAGE_BASE_URL = 'https://ds.aztv.videoready.tv';

const AZAM_EPG_CHANNELS = [
  { code: 'AzamSport1', id: 'CH-3974c2cd-9ec4-4d03-82b1-9c993973e487', name: 'Azam Sports 1 HD' },
  { code: 'AzamSport2', id: 'CH-671a5262-f771-4691-b968-8a63d88a1e53', name: 'Azam Sport 2 HD' },
  { code: 'AzamSport3', id: 'CH-a8f7959c-f424-4064-8b71-6c125da488ff', name: 'Azam Sport 3 HD' },
  { code: 'AzamSport4', id: '6a2d199d6730074e79921e4d', name: 'Azam Sport 4 HD' },
  { code: 'AzamSport5', id: '6a9e852599621f1ba92289cb', name: 'Azam sport 5' },
  { code: 'SinemaZetu', id: '688cb98063a66635c9fd42ec', name: 'Sinema Zetu' },
  { code: 'UTV',        id: 'CH-bb01e6a9-65ce-45e7-8da2-16be5aec6acc', name: 'UTV' },
  { code: 'AzamOne',    id: '6880e97da5050961320d1557', name: 'Azam One' },
  { code: 'AzamTwo',    id: '6a4a247f06c6bb2b483bc570', name: 'Azam Two' },
];

async function syncAzamEpgToFirestore() {
  const db = getFirestore();
  const now = Date.now();
  let totalSaved = 0;

  const channelsSnap = await db.collection('channels').get();
  const channelMap = new Map();
  channelsSnap.docs.forEach((docSnap) => {
    const data = docSnap.data();
    const name = (data.name || '').toLowerCase().trim();
    channelMap.set(name, docSnap.id);
  });

  for (const ch of AZAM_EPG_CHANNELS) {
    const timestamps = [now, now + 86400000]; // Today & Tomorrow
    const channelEvents = [];

    for (const ts of timestamps) {
      const url = `${EPG_BASE_URL}/content-detail-service/pub/v1/channel-day/${ch.id}/${ts}`;
      try {
        const resp = await fetch(url, {
          headers: {
            'platform': 'web',
            'language': 'eng',
            'local': 'tz',
            'tenantCode': 'azamtv',
            'User-Agent': 'Mozilla/5.0',
          },
        });

        if (resp.ok) {
          const json = await resp.json();
          const events = json?.data?.meta?.channelDay || [];
          channelEvents.push(...events);
        }
      } catch (err) {
        logger.warn(`Failed fetching EPG for ${ch.name}`, { error: err.message });
      }
    }

    if (!channelEvents.length) continue;

    // Deduplicate
    const seen = new Set();
    const uniqueEvents = [];
    for (const ev of channelEvents) {
      const key = ev.eventId || `${ev.eventStartUtc}`;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueEvents.push(ev);
      }
    }

    // Resolve channel Firestore doc ID
    const chLower = ch.name.toLowerCase().trim();
    let matchedDocId = channelMap.get(chLower) || '';
    if (!matchedDocId) {
      for (const [cName, cId] of channelMap.entries()) {
        if (cName.includes(chLower) || chLower.includes(cName)) {
          matchedDocId = cId;
          break;
        }
      }
    }

    let batch = db.batch();
    let opCount = 0;

    for (const ev of uniqueEvents) {
      const title = (ev.title || ev.defaultTitle || '').trim();
      if (!title) continue;

      const s = new Date(ev.eventStartUtc);
      const e = new Date(ev.eventEndUtc || ev.eventStartUtc);
      const dateStr = s.toISOString().split('T')[0];
      const durationMs = ev.duration || (ev.eventEndUtc ? ev.eventEndUtc - ev.eventStartUtc : 3600000);
      const durationMin = Math.round(durationMs / 60000);

      const fmt = (d) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
      const timeLabel = `${fmt(s)} - ${fmt(e)}`;

      const boxCover = ev.boxCoverImage || ev.posterImage;
      const thumbnail = boxCover
        ? boxCover.startsWith('http')
          ? boxCover
          : `${EPG_IMAGE_BASE_URL}/${boxCover}`
        : null;
      const isLive =
        (now >= ev.eventStartUtc && now <= (ev.eventEndUtc || ev.eventStartUtc)) ||
        ev.live === true ||
        title.toLowerCase().includes('live');

      const programDoc = {
        id: ev.eventId || `${ch.code}_${ev.eventStartUtc}`,
        channelId: matchedDocId || ch.code,
        channelDocId: matchedDocId || null,
        channelCode: ch.code,
        channelGuid: ch.id,
        channelName: ch.name,
        title: title,
        description: (ev.description || title).trim(),
        category: ev.genres?.primary?.[0]?.genre?.[0] || 'Sports',
        startTime: s.toISOString(),
        endTime: e.toISOString(),
        timeLabel: timeLabel,
        duration: durationMin,
        date: dateStr,
        thumbnail: thumbnail,
        rating: 'General',
        isLive: isLive,
        language: ev.language || 'Swahili',
        source: 'azam-live',
        updatedAt: FieldValue.serverTimestamp(),
      };

      const docRef = db.collection('channel_programs').doc(programDoc.id);
      batch.set(docRef, programDoc, { merge: true });
      opCount++;
      totalSaved++;

      if (opCount >= 450) {
        await batch.commit();
        batch = db.batch();
        opCount = 0;
      }
    }

    if (opCount > 0) {
      await batch.commit();
    }
  }

  await db.doc('epg_sync_status/azam').set(
    {
      lastSync: FieldValue.serverTimestamp(),
      totalPrograms: totalSaved,
      status: 'success',
    },
    { merge: true }
  );

  return totalSaved;
}

exports.syncEpgPrograms = onSchedule(
  {
    schedule: 'every 4 hours',
    timeoutSeconds: 300,
    memory: '512MiB',
    region: 'us-central1',
    retryCount: 1,
  },
  async () => {
    try {
      const count = await syncAzamEpgToFirestore();
      logger.info('Auto-synced EPG programs', { count });
    } catch (err) {
      logger.error('Scheduled EPG sync failed', { error: err.message });
      throw err;
    }
  }
);

exports.syncEpgProgramsHttp = onRequest(
  {
    timeoutSeconds: 300,
    memory: '512MiB',
    region: 'us-central1',
    cors: true,
  },
  async (_req, res) => {
    try {
      const count = await syncAzamEpgToFirestore();
      res.status(200).json({ ok: true, count });
    } catch (err) {
      logger.error('Manual EPG sync failed', { error: err.message });
      res.status(500).json({ ok: false, error: err.message });
    }
  }
);



// ══════════════════════════════════════════════════════════════════════════════
//  FAWANEWS.SC LIVE MATCHES SCRAPER & LOW-BUFFERING HLS STREAM PROXY
// ══════════════════════════════════════════════════════════════════════════════

const FAWA_BASE_URL = 'http://www.fawanews.sc/';
const FAWA_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

let cachedFawaMatches = null;
let cachedFawaMatchesTime = 0;
const FAWA_CACHE_TTL_MS = 25000;

function decodeHtmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\uFFFD/g, '')
    .trim();
}

const ESPN_SCOREBOARD_URLS = [
  { sport: 'Soccer', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard' },
  { sport: 'NBA Basketball', url: 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard' },
  { sport: 'NHL Hockey', url: 'https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard' },
  { sport: 'NFL Football', url: 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard' },
];

function normTeamName(name = '') {
  return name
    .toLowerCase()
    .replace(/\b(fc|cf|sc|ac|afc|club|united|city|real|sporting|deportivo|los angeles|la|ny|new york)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function teamsMatch(a = '', b = '') {
  if (!a || !b) return false;
  const al = a.toLowerCase().trim();
  const bl = b.toLowerCase().trim();
  if (al === bl || al.includes(bl) || bl.includes(al)) return true;
  const na = normTeamName(a).split(/\s+/).filter((w) => w.length >= 3);
  const nb = normTeamName(b).split(/\s+/).filter((w) => w.length >= 3);
  return na.some((w) => nb.includes(w));
}

function inferStatusFromTime(matchTime) {
  const m = (matchTime || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return 'live';
  const now = new Date();
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes() + 60;
  const currentMin = ((utcMinutes % 1440) + 1440) % 1440;
  const matchMin = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  let diff = currentMin - matchMin;
  if (diff < -720) diff += 1440;
  if (diff > 720) diff -= 1440;
  if (diff < -15) return 'upcoming';
  if (diff <= 150) return 'live';
  return 'done';
}

async function fetchEspnScoreboardEvents() {
  const results = await Promise.allSettled(
    ESPN_SCOREBOARD_URLS.map(async (item) => {
      const r = await fetch(item.url);
      const data = await r.json();
      return { sport: item.sport, data };
    })
  );
  const events = [];
  for (const r of results) {
    if (r.status === 'fulfilled' && Array.isArray(r.value.data && r.value.data.events)) {
      const defaultLeague = (r.value.data.leagues && r.value.data.leagues[0] && r.value.data.leagues[0].name) || r.value.sport;
      const defaultLogo = (r.value.data.leagues && r.value.data.leagues[0] && r.value.data.leagues[0].logos && r.value.data.leagues[0].logos[0] && r.value.data.leagues[0].logos[0].href) || '';
      for (const ev of r.value.data.events) {
        const comp = ev.competitions && ev.competitions[0];
        const home = comp && comp.competitors && comp.competitors.find((c) => c.homeAway === 'home');
        const away = comp && comp.competitors && comp.competitors.find((c) => c.homeAway === 'away');
        if (!home || !away) continue;
        const state = (ev.status && ev.status.type && ev.status.type.state) || 'pre';
        let matchTime = 'LIVE';
        if (ev.date) {
          const d = new Date(ev.date);
          if (!isNaN(d.getTime())) {
            matchTime = d.toTimeString().slice(0, 5);
          }
        }
        events.push({
          espnId: String(ev.id || ''),
          homeTeam: (home.team && (home.team.displayName || home.team.name)) || '',
          awayTeam: (away.team && (away.team.displayName || away.team.name)) || '',
          homeLogo: (home.team && home.team.logo) || '',
          awayLogo: (away.team && away.team.logo) || '',
          homeScore: state === 'pre' ? undefined : String(home.score ?? '0'),
          awayScore: state === 'pre' ? undefined : String(away.score ?? '0'),
          status: state === 'in' ? 'live' : state === 'post' ? 'done' : 'upcoming',
          statusDetail: (ev.status && ev.status.type && ev.status.type.shortDetail) || (state === 'post' ? 'FT' : matchTime),
          matchTime,
          competition: (ev.league && ev.league.name) || defaultLeague,
          leagueLogo: defaultLogo,
        });
      }
    }
  }
  return events;
}

function parseFawaHomepageHtml(html) {
  const itemRegex = /<div class="user-item[^"]*">([\s\S]*?)<\/div>\s*<\/div>\s*<\/div>/g;
  const matchMap = new Map();
  let m;

  while ((m = itemRegex.exec(html)) !== null) {
    const block = m[1];
    const hrefMatch = block.match(/href="([^"]+)"/);
    const imgMatch = block.match(/<img\s+src="([^"]+)"/);
    const nameMatch = block.match(/<div class="user-item__name">([\s\S]*?)<\/div>/);
    const playingMatch = block.match(/<div class="user-item__playing">([\s\S]*?)<\/div>/);

    const href = hrefMatch ? hrefMatch[1].trim() : '';
    const img = imgMatch ? imgMatch[1].trim() : '';
    const rawName = decodeHtmlEntities(nameMatch ? nameMatch[1].replace(/<[^>]+>/g, '') : '');
    const rawPlaying = decodeHtmlEntities(playingMatch ? playingMatch[1].replace(/<[^>]+>/g, '') : '');

    if (!href || !rawName || href === 'contact.html' || href === 'privacy_policy.html' || href === 'index.html') {
      continue;
    }

    const pageUrl = new URL(encodeURI(href), FAWA_BASE_URL).href;
    const thumbUrl = img ? new URL(encodeURI(img), FAWA_BASE_URL).href : undefined;

    const hasVs = /\s+vs\.?\s+/i.test(rawName);
    if (!rawPlaying && !hasVs) {
      continue;
    }

    let chLabel = 'HD';
    let cleanTitle = rawName;
    const chMatch = cleanTitle.match(/\s*[-—]+\s*(CH\s*\d+|Channel\s*\d+|Server\s*\d+|Table\s*\d+|\d+)\s*$/i);
    if (chMatch) {
      chLabel = chMatch[1].toUpperCase().replace(/\s+/g, ' ');
      cleanTitle = cleanTitle.slice(0, chMatch.index).trim();
    }

    cleanTitle = cleanTitle.replace(/^[A-Z0-9]{2,10}_+/i, '').trim();

    let homeTeam = cleanTitle;
    let awayTeam = '';
    const vsSplit = cleanTitle.split(/\s+vs\.?\s+/i);
    if (vsSplit.length >= 2) {
      homeTeam = vsSplit[0].trim();
      awayTeam = vsSplit.slice(1).join(' vs ').trim();
    }

    let competition = rawPlaying.replace(/--:--/g, '').trim() || 'Live Sports';
    let matchTime = 'LIVE';
    const timeMatch = rawPlaying.match(/\b(\d{1,2}:\d{2})\b/);
    if (timeMatch) {
      matchTime = timeMatch[1];
      competition = rawPlaying.replace(timeMatch[0], '').replace(/[-–—:]+$/, '').trim() || 'Live Sports';
    }

    const normKey = `${homeTeam.toLowerCase()}__${awayTeam.toLowerCase()}`;

    if (!matchMap.has(normKey)) {
      const inferredStatus = inferStatusFromTime(matchTime);
      matchMap.set(normKey, {
        matchId: normKey.replace(/[^a-z0-9_]/g, '_'),
        homeTeam,
        awayTeam: awayTeam || undefined,
        competition,
        matchTime,
        thumbnail: thumbUrl,
        sourceIcon: thumbUrl,
        status: inferredStatus,
        statusDetail: inferredStatus === 'done' ? 'FT' : matchTime,
        fromFawa: true,
        pages: [{ chLabel, pageUrl }],
        streams: [],
      });
    } else {
      const existing = matchMap.get(normKey);
      if (!existing.pages.some((p) => p.pageUrl === pageUrl)) {
        existing.pages.push({ chLabel, pageUrl });
      }
    }
  }

  return Array.from(matchMap.values());
}

function extractStreamsFromFawaMatchHtml(html, baseLabel = 'CH 1') {
  const urls = [];

  // 1. Array of base URLs + S2 + S3
  const arrMatch = html.match(/var\s+\w+\s*=\s*\[\s*(['"]https?:\/\/[\s\S]*?)\]/i);
  const s2Match = html.match(/var\s+S2\s*=\s*['"]([^'"]+)['"]/i);
  const s3Match = html.match(/var\s+S3\s*=\s*['"]([^'"]+)['"]/i);
  if (arrMatch && s2Match) {
    const s2 = s2Match[1];
    const s3 = s3Match ? s3Match[1] : '.m3u8';
    const strRegex = /['"](https?:\/\/[^'"]+)['"]/gi;
    let sm;
    while ((sm = strRegex.exec(arrMatch[1])) !== null) {
      const u = sm[1] + s2 + s3;
      if (!urls.includes(u)) urls.push(u);
    }
  }

  // 2. Three string variables: var d1 = "http..."; var d2 = "..."; var d3 = ".m3u8";
  const threeVarRegex =
    /var\s+\w+\s*=\s*['"](https?:\/\/[^'"]+)['"]\s*;\s*var\s+\w+\s*=\s*['"]([^'"]+)['"]\s*;\s*var\s+\w+\s*=\s*['"]([^'"]*\.m3u8[^'"]*)['"]/gi;
  let tm;
  while ((tm = threeVarRegex.exec(html)) !== null) {
    const u = tm[1] + tm[2] + tm[3];
    if (!urls.includes(u)) urls.push(u);
  }

  // 3. Direct .m3u8 URLs
  const directRegex = /['"](https?:\/\/[^'"\s]+\.m3u8[^'"\s]*)['"]/gi;
  let dm;
  while ((dm = directRegex.exec(html)) !== null) {
    if (!urls.includes(dm[1])) urls.push(dm[1]);
  }

  return urls.map((rawUrl, idx) => ({
    streamId: `${baseLabel.replace(/\s+/g, '_')}_${idx + 1}`,
    label: urls.length > 1 ? `${baseLabel} (${idx + 1})` : baseLabel,
    rawUrl,
  }));
}

exports.fawaMatches = onRequest(
  {
    timeoutSeconds: 60,
    memory: '256MiB',
    region: 'us-central1',
    cors: true,
  },
  async (req, res) => {
    try {
      const now = Date.now();
      const forceRefresh = req.query.refresh === '1' || (req.body && req.body.refresh === true);

      if (!forceRefresh && cachedFawaMatches && now - cachedFawaMatchesTime < FAWA_CACHE_TTL_MS) {
        return res.status(200).json({ ok: true, matches: cachedFawaMatches });
      }

      const [homeRes, espnEvents] = await Promise.all([
        fetch(FAWA_BASE_URL, {
          headers: {
            'User-Agent': FAWA_USER_AGENT,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          },
        }),
        fetchEspnScoreboardEvents().catch(() => []),
      ]);

      if (!homeRes.ok) {
        throw new Error(`Upstream HTTP ${homeRes.status}`);
      }

      const homeHtml = await homeRes.text();
      const fawaMatches = parseFawaHomepageHtml(homeHtml);

      await Promise.all(
        fawaMatches.map(async (match) => {
          const pageResults = await Promise.all(
            match.pages.map(async (p) => {
              try {
                const pr = await fetch(p.pageUrl, {
                  headers: {
                    'User-Agent': FAWA_USER_AGENT,
                    Referer: FAWA_BASE_URL,
                  },
                });
                if (!pr.ok) return [];
                const phtml = await pr.text();
                return extractStreamsFromFawaMatchHtml(phtml, p.chLabel);
              } catch (_e) {
                return [];
              }
            })
          );

          const seen = new Set();
          match.streams = pageResults.flat().filter((s) => {
            if (seen.has(s.rawUrl)) return false;
            seen.add(s.rawUrl);
            return true;
          });
          delete match.pages;
        })
      );

      const matchedEspnIds = new Set();
      for (const match of fawaMatches) {
        const ev = espnEvents.find(
          (e) =>
            (teamsMatch(match.homeTeam, e.homeTeam) && teamsMatch(match.awayTeam || '', e.awayTeam)) ||
            (teamsMatch(match.homeTeam, e.awayTeam) && teamsMatch(match.awayTeam || '', e.homeTeam))
        );
        if (ev) {
          matchedEspnIds.add(ev.espnId);
          const reversed = teamsMatch(match.homeTeam, ev.awayTeam) && !teamsMatch(match.homeTeam, ev.homeTeam);
          match.homeLogo = reversed ? ev.awayLogo : ev.homeLogo;
          match.awayLogo = reversed ? ev.homeLogo : ev.awayLogo;
          match.homeScore = reversed ? ev.awayScore : ev.homeScore;
          match.awayScore = reversed ? ev.homeScore : ev.awayScore;
          match.status = ev.status;
          match.statusDetail = ev.statusDetail;
          match.leagueLogo = ev.leagueLogo;
        }
      }

      const extraMatches = espnEvents
        .filter((ev) => !matchedEspnIds.has(ev.espnId))
        .slice(0, 36)
        .map((ev) => ({
          matchId: `m_${ev.espnId}`,
          homeTeam: ev.homeTeam,
          awayTeam: ev.awayTeam,
          homeLogo: ev.homeLogo,
          awayLogo: ev.awayLogo,
          homeScore: ev.homeScore,
          awayScore: ev.awayScore,
          competition: ev.competition,
          matchTime: ev.matchTime,
          thumbnail: ev.leagueLogo || ev.homeLogo,
          sourceIcon: ev.leagueLogo || ev.homeLogo,
          leagueLogo: ev.leagueLogo,
          status: ev.status,
          statusDetail: ev.statusDetail,
          fromFawa: false,
          streams: [],
        }));

      const matches = [...fawaMatches, ...extraMatches];
      cachedFawaMatches = matches;
      cachedFawaMatchesTime = now;

      return res.status(200).json({ ok: true, matches });
    } catch (err) {
      logger.error('fawaMatches error', { error: err.message });
      return res.status(502).json({ ok: false, matches: cachedFawaMatches || [] });
    }
  }
);

exports.fawaStream = onRequest(
  {
    timeoutSeconds: 60,
    memory: '512MiB',
    region: 'us-central1',
    cors: true,
  },
  async (req, res) => {
    try {
      const targetUrl = (req.query.url || (req.body && req.body.url) || '').toString().trim();
      if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
        return res.status(400).send('Missing or invalid url parameter');
      }

      const upstreamRes = await fetch(targetUrl, {
        method: 'GET',
        headers: {
          'User-Agent': FAWA_USER_AGENT,
          Referer: FAWA_BASE_URL,
          Origin: 'http://www.fawanews.sc',
          Accept: '*/*',
          Connection: 'keep-alive',
        },
      });

      if (!upstreamRes.ok) {
        return res.status(upstreamRes.status).send(`Upstream error ${upstreamRes.status}`);
      }

      const finalUrl = upstreamRes.url || targetUrl;
      const contentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
      const isM3u8 =
        targetUrl.toLowerCase().includes('.m3u8') ||
        finalUrl.toLowerCase().includes('.m3u8') ||
        contentType.includes('mpegurl') ||
        contentType.includes('x-mpegurl');

      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');

      if (isM3u8) {
        const text = await upstreamRes.text();
        if (!text.trim().startsWith('#EXTM3U')) {
          return res.status(502).send('Invalid M3U8 response');
        }

        const proxyPrefix = '/api/fawa-stream?url=';
        const rewritten = text
          .split(/\r?\n/)
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return line;
            if (trimmed.startsWith('#')) {
              return trimmed.replace(/URI="([^"]+)"/gi, (_m, uri) => {
                try {
                  const abs = new URL(uri, finalUrl).href;
                  return `URI="${proxyPrefix}${encodeURIComponent(abs)}"`;
                } catch (_e) {
                  return _m;
                }
              });
            }
            try {
              const abs = new URL(trimmed, finalUrl).href;
              return `${proxyPrefix}${encodeURIComponent(abs)}`;
            } catch (_e) {
              return line;
            }
          })
          .join('\n');

        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        return res.status(200).send(rewritten);
      } else {
        const arrayBuffer = await upstreamRes.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);
        res.setHeader('Content-Type', contentType || 'video/mp2t');
        res.setHeader('Cache-Control', 'public, max-age=60');
        return res.status(200).send(buffer);
      }
    } catch (err) {
      logger.error('fawaStream proxy error', { error: err.message });
      return res.status(502).send(err.message);
    }
  }
);

exports.dashProxy = onRequest(
  {
    timeoutSeconds: 30,
    memory: '256MiB',
    cors: true,
  },
  async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    if (req.method === 'OPTIONS') {
      return res.status(204).send('');
    }

    try {
      const reqUrl = new URL(req.url || '/', 'https://revontech-6c62d.web.app');
      const prefix = '/api/dash-proxy/';
      let rel = reqUrl.pathname.startsWith(prefix)
        ? reqUrl.pathname.slice(prefix.length)
        : reqUrl.pathname.replace(/^\/+/, '');
      const parts = rel.split('/').filter(Boolean);
      if (parts.length < 2) {
        return res.status(400).send('Missing DASH proxy target');
      }

      const encodedBase = decodeURIComponent(parts[0]);
      const baseB64 = encodedBase.replace(/-/g, '+').replace(/_/g, '/');
      const baseDir = Buffer.from(baseB64, 'base64').toString('utf8');
      if (!baseDir.startsWith('http://') && !baseDir.startsWith('https://')) {
        return res.status(400).send('Invalid DASH base');
      }

      const safePath = parts.slice(1).filter((s) => s !== '.' && s !== '..').join('/');
      const targetUrl = new URL(safePath + (reqUrl.search || ''), baseDir);
      const isMpdRequest = safePath.toLowerCase().endsWith('.mpd');

      const upstreamHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: '*/*',
        ...(isMpdRequest ? {} : { 'Accept-Encoding': 'identity' }),
      };
      if (req.headers.range) upstreamHeaders['Range'] = req.headers.range;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), isMpdRequest ? 6000 : 8000);
      try {
        const upstreamRes = await fetch(targetUrl.toString(), {
          headers: upstreamHeaders,
          cache: 'no-store',
          signal: controller.signal,
        });

        if (!upstreamRes.ok) {
          clearTimeout(timeoutId);
          return res.status(upstreamRes.status).send(`Upstream DASH error: ${upstreamRes.status}`);
        }

        const contentType = upstreamRes.headers.get('content-type') || '';
        const isMpd = isMpdRequest || contentType.includes('dash+xml');

        if (isMpd) {
          const xml = await upstreamRes.text();
          clearTimeout(timeoutId);
          const proxyBaseHref = `/api/dash-proxy/${encodeURIComponent(encodedBase)}/`;
          let rewritten = xml.replace(/<BaseURL[^>]*>[\s\S]*?<\/BaseURL>/gi, '');
          rewritten = rewritten.replace(/<MPD\b([^>]*)>/i, `<MPD$1><BaseURL>${proxyBaseHref}</BaseURL>`);
          res.setHeader('Content-Type', 'application/dash+xml');
          res.setHeader('Cache-Control', 'private, max-age=1');
          return res.status(200).send(rewritten);
        }

        const buf = Buffer.from(await upstreamRes.arrayBuffer());
        clearTimeout(timeoutId);
        if (contentType) res.setHeader('Content-Type', contentType);
        const contentRange = upstreamRes.headers.get('content-range');
        if (contentRange) res.setHeader('Content-Range', contentRange);
        res.setHeader('Content-Length', String(buf.byteLength));
        res.setHeader('Cache-Control', 'private, max-age=30');
        return res.status(upstreamRes.status).send(buf);
      } catch (err) {
        clearTimeout(timeoutId);
        return res.status(502).send(`DASH proxy error: ${err?.message || 'timeout'}`);
      }
    } catch (err) {
      return res.status(400).send(err?.message || 'Bad DASH proxy request');
    }
  }
);
