const db = require('../config/db');

const BIRTHDAY_MONTH = 12; // December
const BIRTHDAY_DAY = 3;    // 3rd

const DEFAULT_BIRTHDAY_WISH =
    "🎂🎉 Happy Birthday Nisha! ❤️✨ Wishing you a day filled with endless love, joy, laughter, and all the happiness in the world! Have the most magical birthday ever! 🥳🎈💖";

/**
 * Returns current date/time components in Asia/Kolkata (IST, UTC+5:30).
 */
const getISTParts = (date = new Date()) => {
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
        hour12: false,
    });
    const parts = {};
    for (const part of formatter.formatToParts(date)) {
        if (part.type !== 'literal') {
            parts[part.type] = parseInt(part.value, 10);
        }
    }
    return parts;
};

/**
 * Checks if it is currently Dec 3 in IST and sends the automatic birthday wish
 * from Ezhil to Nisha once per year.
 */
const checkAndSendBirthdayWish = async (io) => {
    try {
        const ist = getISTParts();
        if (ist.month !== BIRTHDAY_MONTH || ist.day !== BIRTHDAY_DAY) {
            return;
        }

        const settingKey = `birthday_wish_sent_${ist.year}`;

        // Ensure app_settings table exists
        await db.execute(`
            CREATE TABLE IF NOT EXISTS app_settings (
                setting_key VARCHAR(255) PRIMARY KEY,
                setting_value TEXT
            )
        `);

        // Check if already sent this year
        const [existing] = await db.execute(
            'SELECT setting_value FROM app_settings WHERE setting_key = ?',
            [settingKey]
        );
        if (existing.length > 0 && existing[0].setting_value === 'true') {
            return;
        }

        // Resolve Ezhil (sender) and Nisha (receiver) IDs
        const [ezhilRows] = await db.execute(
            "SELECT id FROM users WHERE LOWER(username) LIKE '%ezhil%' OR id = 1 ORDER BY id ASC LIMIT 1"
        );
        const [nishaRows] = await db.execute(
            "SELECT id FROM users WHERE LOWER(username) LIKE '%nisha%' OR id = 2 ORDER BY id ASC LIMIT 1"
        );

        const senderId = ezhilRows.length > 0 ? ezhilRows[0].id : 1;
        const receiverId = nishaRows.length > 0 ? nishaRows[0].id : 2;

        // Atomically mark as sent before inserting to prevent race conditions
        await db.execute(
            'INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
            [settingKey, 'true']
        );

        const [result] = await db.execute(
            `INSERT INTO messages (sender_id, receiver_id, message, message_type, media_url, reply_to)
             VALUES (?, ?, ?, 'text', NULL, NULL)`,
            [senderId, receiverId, DEFAULT_BIRTHDAY_WISH]
        );

        const newMessageId = result.insertId;
        const [fetchedMessages] = await db.execute(
            `SELECT 
                m.*, 
                u.name as sender_name, 
                u.avatar as sender_avatar,
                r.message as reply_message,
                r.media_url as reply_media_url,
                r.message_type as reply_message_type,
                ru.name as reply_sender_name
            FROM messages m
            JOIN users u ON m.sender_id = u.id
            LEFT JOIN messages r ON m.reply_to = r.id
            LEFT JOIN users ru ON r.sender_id = ru.id
            WHERE m.id = ?`,
            [newMessageId]
        );

        if (fetchedMessages.length > 0 && io) {
            const newMessage = fetchedMessages[0];
            io.to(senderId.toString()).emit('message_received', newMessage);
            io.to(receiverId.toString()).emit('message_received', newMessage);
            io.emit('birthday_celebration', { year: ist.year });
        }

        console.log(`[BirthdayScheduler] Sent automatic Dec 3 birthday wish for ${ist.year} (message id: ${newMessageId})`);
    } catch (error) {
        console.error('[BirthdayScheduler] Error:', error.message);
    }
};

/**
 * Starts the birthday scheduler. Checks every 10 seconds so it fires
 * right at 12:00:00 AM IST on December 3.
 */
const startBirthdayScheduler = (io) => {
    // Run an immediate check on startup (in case server booted on Dec 3)
    setTimeout(() => checkAndSendBirthdayWish(io), 3000);

    // Poll every 10 seconds
    return setInterval(() => checkAndSendBirthdayWish(io), 10000);
};

module.exports = { startBirthdayScheduler, checkAndSendBirthdayWish };
