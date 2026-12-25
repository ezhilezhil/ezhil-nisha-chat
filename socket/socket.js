const db = require('../config/db');
const { sendPushToUser } = require('../utils/pushService');

const setupSocket = (io) => {
    // Keep track of connected users (userId -> Set of socketIds)
    const connectedUsers = new Map();

    io.on('connection', (socket) => {
        console.log(`User connected: ${socket.id}`);

        socket.on('setup', async (userData) => {
            if (!userData || !userData.id) return;
            const userId = String(userData.id);
            socket.userId = userId;
            socket.join(userId);

            if (!connectedUsers.has(userId)) {
                connectedUsers.set(userId, new Set());
            }
            connectedUsers.get(userId).add(socket.id);
            
            // Mark user as online
            await db.execute('UPDATE users SET is_online = true WHERE id = ?', [userData.id]).catch(() => {});
            io.emit('user_status', { userId: userData.id, isOnline: true });
        });

        socket.on('typing', (data) => {
            socket.to(data.receiverId.toString()).emit('typing', data);
        });

        socket.on('stop_typing', (data) => {
            socket.to(data.receiverId.toString()).emit('stop_typing', data);
        });

        socket.on('profile_updated', (data) => {
            io.emit('profile_updated', data);
        });

        socket.on('update_gallery_settings', (data) => {
            io.emit('gallery_settings_updated', data);
        });

        socket.on('new_message', async (data, ack) => {
            try {
                // Save to database
                const { senderId, receiverId, message, messageType, mediaUrl, replyTo } = data;
                const [result] = await db.execute(`
                    INSERT INTO messages (sender_id, receiver_id, message, message_type, media_url, reply_to) 
                    VALUES (?, ?, ?, ?, ?, ?)
                `, [senderId, receiverId, message || null, messageType || 'text', mediaUrl || null, replyTo || null]);
                
                const newMessageId = result.insertId;
                
                const [fetchedMessages] = await db.execute(`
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
                    WHERE m.id = ?
                `, [newMessageId]);
                
                const newMessage = fetchedMessages[0];

                // Send back to sender and receiver
                io.to(senderId.toString()).emit('message_received', newMessage);
                io.to(receiverId.toString()).emit('message_received', newMessage);

                // Trigger Web Push in background for offline/backgrounded devices
                if (newMessage) {
                    sendPushToUser(receiverId, newMessage);
                }

                if (typeof ack === 'function') {
                    ack({ ok: true, message: newMessage });
                }
            } catch (error) {
                console.error('Error saving message via socket', error);
                if (typeof ack === 'function') {
                    ack({ ok: false, error: error.message });
                }
            }
        });

        socket.on('delete_message', async (data) => {
            try {
                const { messageId, senderId, receiverId, deleteForEveryone } = data;
                if (!messageId) return;

                const payload = { messageId: messageId, deleteForEveryone: Boolean(deleteForEveryone), userId: senderId };
                if (deleteForEveryone) {
                    if (senderId) io.to(senderId.toString()).emit('message_deleted', payload);
                    if (receiverId) io.to(receiverId.toString()).emit('message_deleted', payload);
                } else {
                    socket.emit('message_deleted', payload);
                }
            } catch (error) {
                console.error('Error deleting message via socket', error);
            }
        });

        socket.on('edit_message', async (data) => {
            try {
                const { messageId, senderId, receiverId, newText } = data;
                if (!messageId || !newText) return;

                const payload = { id: messageId, messageId: messageId, message: newText, newText: newText, is_edited: true };
                io.emit('message_edited', payload);
                if (senderId) io.to(senderId.toString()).emit('message_edited', payload);
                if (receiverId) io.to(receiverId.toString()).emit('message_edited', payload);

                try {
                    await db.execute('UPDATE messages SET message = ? WHERE id = ?', [newText, messageId]);
                    await db.execute('UPDATE messages SET is_edited = true WHERE id = ?', [messageId]);
                } catch (e) {}
            } catch (error) {
                console.error('Error editing message via socket', error);
            }
        });

        socket.on('mark_seen', async (data) => {
            const { messageIds, receiverId } = data; // messages that receiverId just saw
            if (!messageIds || messageIds.length === 0) return;
            
            try {
                const placeholders = messageIds.map(() => '?').join(',');
                await db.execute(`UPDATE messages SET is_seen = true WHERE id IN (${placeholders})`, messageIds);
                io.emit('messages_seen', { messageIds });
            } catch (err) {
                console.error('Error in socket mark_seen:', err);
            }
        });

        // WebRTC Signaling
        socket.on('call_user', (data) => {
            if (!data || !data.receiverId) return;
            socket.to(data.receiverId.toString()).emit('incoming_call', {
                signal: data.signal,
                callerId: data.callerId,
                callType: data.callType
            });
        });

        socket.on('answer_call', (data) => {
            if (!data || !data.callerId) return;
            socket.to(data.callerId.toString()).emit('call_answered', {
                signal: data.signal
            });
        });

        socket.on('end_call', (data) => {
            if (data.receiverId) {
                socket.to(data.receiverId.toString()).emit('call_ended');
            }
        });

        socket.on('ice_candidate', (data) => {
            if (!data || !data.receiverId) return;
            socket.to(data.receiverId.toString()).emit('ice_candidate', {
                candidate: data.candidate
            });
        });

        socket.on('disconnect', async () => {
            console.log(`User disconnected: ${socket.id}`);
            const userId = socket.userId;
            if (!userId || !connectedUsers.has(userId)) return;

            const userSockets = connectedUsers.get(userId);
            userSockets.delete(socket.id);

            if (userSockets.size === 0) {
                connectedUsers.delete(userId);
                await db.execute('UPDATE users SET is_online = false, last_seen = NOW() WHERE id = ?', [userId]).catch(() => {});
                io.emit('user_status', { userId: Number(userId) || userId, isOnline: false, lastSeen: new Date() });
            }
        });
    });
};

module.exports = setupSocket;
