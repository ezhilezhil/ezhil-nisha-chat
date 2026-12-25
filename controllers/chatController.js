const db = require('../config/db');
const { sendPushToUser } = require('../utils/pushService');

const getMessages = async (req, res) => {
    try {
        const { limit = 500, offset = 0 } = req.query;
        const [messages] = await db.execute(`
            SELECT 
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
            WHERE (m.sender_id = ? OR m.receiver_id = ?) 
              AND ((m.sender_id = ? AND (m.deleted_sender IS NULL OR m.deleted_sender = 0 OR m.deleted_sender = false)) 
                OR (m.receiver_id = ? AND (m.deleted_receiver IS NULL OR m.deleted_receiver = 0 OR m.deleted_receiver = false)))
            ORDER BY m.created_at DESC
            LIMIT ? OFFSET ?
        `, [req.user.id, req.user.id, req.user.id, req.user.id, Number(limit), Number(offset)]);
        
        // Auto-mark any unseen messages received by this user as seen in database
        try {
            const unseenIds = messages
                .filter(m => String(m.receiver_id) === String(req.user.id) && !m.is_seen)
                .map(m => m.id);

            if (unseenIds.length > 0) {
                await db.execute(
                    'UPDATE messages SET is_seen = true WHERE receiver_id = ? AND is_seen = false',
                    [req.user.id]
                );
                const io = req.app.get('io');
                if (io) {
                    io.emit('messages_seen', { messageIds: unseenIds });
                }
            }
        } catch (e) {
            console.error('Error auto-marking messages seen in getMessages:', e);
        }

        res.json(messages.reverse());
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
};

const sendMessage = async (req, res) => {
    try {
        const senderId = req.user.id;
        const { receiverId, message, messageType = 'text', mediaUrl = null, replyTo = null } = req.body;
        const targetReceiverId = receiverId || (senderId === 1 ? 2 : 1);

        const [result] = await db.execute(
            `INSERT INTO messages (sender_id, receiver_id, message, message_type, media_url, reply_to)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [senderId, targetReceiverId, message || null, messageType || 'text', mediaUrl || null, replyTo || null]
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

        const newMessage = fetchedMessages[0];
        const io = req.app.get('io');
        if (io && newMessage) {
            io.to(senderId.toString()).emit('message_received', newMessage);
            io.to(targetReceiverId.toString()).emit('message_received', newMessage);
        }

        if (newMessage) {
            sendPushToUser(targetReceiverId, newMessage);
        }

        res.status(201).json(newMessage);
    } catch (error) {
        console.error('Error in sendMessage:', error);
        res.status(500).json({ message: 'Server error' });
    }
};

const markMessagesSeen = async (req, res) => {
    try {
        const { messageIds } = req.body;
        let seenIds = [];
        if (Array.isArray(messageIds) && messageIds.length > 0) {
            const placeholders = messageIds.map(() => '?').join(',');
            await db.execute(`UPDATE messages SET is_seen = true WHERE receiver_id = ? AND id IN (${placeholders})`, [req.user.id, ...messageIds]);
            seenIds = messageIds;
        } else {
            const [unseen] = await db.execute('SELECT id FROM messages WHERE receiver_id = ? AND is_seen = false', [req.user.id]);
            seenIds = unseen.map(r => r.id);
            if (seenIds.length > 0) {
                await db.execute('UPDATE messages SET is_seen = true WHERE receiver_id = ? AND is_seen = false', [req.user.id]);
            }
        }
        const io = req.app.get('io');
        if (io && seenIds.length > 0) {
            io.emit('messages_seen', { messageIds: seenIds });
        }
        res.json({ success: true, messageIds: seenIds });
    } catch (error) {
        console.error('Error in markMessagesSeen:', error);
        res.status(500).json({ message: 'Server error' });
    }
};

const searchMessages = async (req, res) => {
    try {
        const { q } = req.query;
        if (!q) return res.json([]);
        const [messages] = await db.execute(`
            SELECT * FROM messages 
            WHERE message LIKE ? 
            ORDER BY created_at DESC 
            LIMIT 20
        `, [`%${q}%`]);
        res.json(messages);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
};

const editMessage = async (req, res) => {
    try {
        const { id } = req.params;
        const { message } = req.body;
        
        await db.execute('UPDATE messages SET message = ? WHERE id = ?', [message, id]);
        try {
            await db.execute('UPDATE messages SET is_edited = true WHERE id = ?', [id]);
        } catch (e) {}

        res.json({ message: 'Message updated successfully' });
    } catch (error) {
        console.error('Error editing message:', error);
        res.status(500).json({ message: 'Server error' });
    }
};

const deleteMessage = async (req, res) => {
    try {
        const { id } = req.params;
        const { deleteForEveryone } = req.body;
        if (deleteForEveryone) {
            await db.execute('DELETE FROM messages WHERE id = ? AND sender_id = ?', [id, req.user.id]);
        } else {
            await db.execute('UPDATE messages SET deleted_sender = true WHERE id = ? AND sender_id = ?', [id, req.user.id]);
            await db.execute('UPDATE messages SET deleted_receiver = true WHERE id = ? AND receiver_id = ?', [id, req.user.id]);
        }
        res.json({ message: 'Message deleted' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
};

const clearChat = async (req, res) => {
    try {
        const { otherUserId } = req.params;
        const myId = req.user.id;

        // Mark messages I sent to otherUserId as deleted_sender = true
        await db.execute('UPDATE messages SET deleted_sender = true WHERE sender_id = ? AND receiver_id = ?', [myId, otherUserId]);
        
        // Mark messages otherUserId sent to me as deleted_receiver = true
        await db.execute('UPDATE messages SET deleted_receiver = true WHERE sender_id = ? AND receiver_id = ?', [otherUserId, myId]);

        res.json({ message: 'Chat cleared successfully' });
    } catch (error) {
        console.error('Error clearing chat:', error);
        res.status(500).json({ message: 'Server error' });
    }
};

module.exports = { getMessages, sendMessage, markMessagesSeen, searchMessages, editMessage, deleteMessage, clearChat };
