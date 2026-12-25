const crypto = require('crypto');
const webpush = require('web-push');
const db = require('../config/db');

const DEFAULT_PUBLIC_KEY = 'BALCaAIzAJh2Tlc2WreCjryWfntGapVtYwB8n1djlgj7GHp78PC0BGitQP3Oq24qbosm-FI_nNO5NQNiiE1yI8Y';
const DEFAULT_PRIVATE_KEY = '6y13M_N74mCYSyDVVNtKR66jEGbV0zmnGEWqWAhTH_Q';

const getVapidKeys = () => ({
    subject: process.env.VAPID_SUBJECT || 'mailto:admin@ezhilnisha.chat',
    publicKey: process.env.VAPID_PUBLIC_KEY || DEFAULT_PUBLIC_KEY,
    privateKey: process.env.VAPID_PRIVATE_KEY || DEFAULT_PRIVATE_KEY,
});

const { subject, publicKey, privateKey } = getVapidKeys();
webpush.setVapidDetails(subject, publicKey, privateKey);

const hashEndpoint = (endpoint) =>
    crypto.createHash('sha256').update(String(endpoint)).digest('hex');

const getPublicKey = () => getVapidKeys().publicKey;

const saveSubscription = async (userId, subscription) => {
    if (!userId || !subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
        throw new Error('Invalid push subscription');
    }
    const endpointHash = hashEndpoint(subscription.endpoint);
    await db.execute(
        `INSERT INTO push_subscriptions (user_id, endpoint_hash, endpoint, p256dh, auth)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           user_id = VALUES(user_id),
           endpoint = VALUES(endpoint),
           p256dh = VALUES(p256dh),
           auth = VALUES(auth),
           updated_at = CURRENT_TIMESTAMP`,
        [userId, endpointHash, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth]
    );
};

const removeSubscription = async (userId, endpoint) => {
    if (!userId || !endpoint) return;
    const endpointHash = hashEndpoint(endpoint);
    await db.execute(
        'DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint_hash = ?',
        [userId, endpointHash]
    );
};

const formatMessagePreview = (msg) => {
    const type = msg?.message_type || 'text';
    const text = (msg?.message || '').trim();
    if (type === 'image') return text ? `📷 Photo: ${text}` : '📷 Sent a photo';
    if (type === 'video') return text ? `🎥 Video: ${text}` : '🎥 Sent a video';
    if (type === 'audio' || type === 'voice') return '🎤 Voice message';
    return text || 'Sent a new message';
};

const sendPushToUser = async (receiverId, msg) => {
    try {
        const [subs] = await db.execute(
            'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?',
            [receiverId]
        );
        if (!subs || subs.length === 0) return;

        const payload = JSON.stringify({
            title: msg?.sender_name || 'New Message ❤️',
            body: formatMessagePreview(msg),
            icon: '/favicon.svg',
            badge: '/favicon.svg',
            tag: `chat-msg-${msg?.id || Date.now()}`,
            messageId: msg?.id || null,
            senderId: msg?.sender_id || null,
            url: '/',
            timestamp: Date.now(),
        });

        await Promise.allSettled(
            subs.map(async (sub) => {
                try {
                    await webpush.sendNotification(
                        {
                            endpoint: sub.endpoint,
                            keys: { p256dh: sub.p256dh, auth: sub.auth },
                        },
                        payload,
                        { TTL: 86400, urgency: 'high' }
                    );
                } catch (err) {
                    // Remove expired or unsubscribed endpoints
                    if (err?.statusCode === 404 || err?.statusCode === 410) {
                        await db.execute('DELETE FROM push_subscriptions WHERE id = ?', [sub.id]).catch(() => {});
                    } else {
                        console.error('Web Push delivery error:', err?.statusCode || err?.message);
                    }
                }
            })
        );
    } catch (error) {
        console.error('sendPushToUser error:', error.message);
    }
};

module.exports = {
    getPublicKey,
    saveSubscription,
    removeSubscription,
    sendPushToUser,
};
