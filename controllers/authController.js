const jwt = require('jsonwebtoken');
const db = require('../config/db');

const getDefaultAvatar = (userObj) => {
    if (!userObj) return '/uploads/images/nisha-avatar.jpg';
    const username = (userObj.username || '').toLowerCase();
    if (username.includes('ezhil') || userObj.id === 1) {
        return '/uploads/images/ezhil-avatar.png';
    }
    return '/uploads/images/nisha-avatar.jpg';
};

const login = async (req, res) => {
    try {
        const rawUsername = req.body.username;
        const rawPassword = req.body.password;
        const bcrypt = require('bcrypt');

        const cleanUsername = (rawUsername || '').trim().toLowerCase();
        const cleanPassword = (rawPassword || '').trim();

        let user = null;

        // 1. Direct match (case-insensitive & trimmed)
        const [users] = await db.execute('SELECT * FROM users WHERE LOWER(TRIM(username)) = ?', [cleanUsername]);
        if (users.length > 0) {
            user = users[0];
        } else {
            // 2. Alias fallback matching for Nisha & Ezhil
            if (cleanUsername === 'nisha' || cleanUsername === 'nishaa' || cleanUsername === 'nishaaa') {
                const [nishaUsers] = await db.execute('SELECT * FROM users WHERE id = 2');
                if (nishaUsers.length > 0) user = nishaUsers[0];
            } else if (cleanUsername === 'ezhil' || cleanUsername === 'ezhilarasu') {
                const [ezhilUsers] = await db.execute('SELECT * FROM users WHERE id = 1');
                if (ezhilUsers.length > 0) user = ezhilUsers[0];
            }
        }

        if (!user) {
            return res.status(401).json({ message: 'Invalid credentials' });
        }

        const isMatch = await bcrypt.compare(cleanPassword, user.password);

        if (!isMatch) {
            return res.status(401).json({ message: 'Invalid credentials' });
        }

        const token = jwt.sign(
            { id: user.id, username: user.username },
            process.env.JWT_SECRET || 'fallback_secret_key',
            { expiresIn: '365d' }
        );

        const defaultAvatar = getDefaultAvatar(user);
        const avatar = user.avatar || defaultAvatar;
        if (!user.avatar) {
            await db.execute('UPDATE users SET avatar = ? WHERE id = ?', [defaultAvatar, user.id]).catch(() => {});
        }

        res.json({
            token,
            user: {
                id: user.id,
                name: user.name,
                username: user.username,
                avatar: avatar,
                about: user.about
            }
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
};

const getProfile = async (req, res) => {
    try {
        const [users] = await db.execute('SELECT id, name, username, avatar, about, is_online, last_seen FROM users WHERE id = ?', [req.user.id]);
        if (users.length === 0) return res.status(404).json({ message: 'User not found' });
        const userObj = users[0];
        const defaultAvatar = getDefaultAvatar(userObj);
        if (!userObj.avatar) {
            userObj.avatar = defaultAvatar;
            await db.execute('UPDATE users SET avatar = ? WHERE id = ?', [defaultAvatar, userObj.id]).catch(() => {});
        }
        res.json(userObj);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
};

const updateProfile = async (req, res) => {
    try {
        const { name, about, avatar } = req.body;
        
        // Fetch current to avoid overwriting with null
        const [current] = await db.execute('SELECT id, username, name, about, avatar FROM users WHERE id = ?', [req.user.id]);
        if (current.length === 0) return res.status(404).json({ message: 'User not found' });
        
        const defaultAvatar = getDefaultAvatar(current[0]);
        const newName = name !== undefined ? name : current[0].name;
        const newAbout = about !== undefined ? about : current[0].about;
        const newAvatar = avatar !== undefined ? avatar : (current[0].avatar || defaultAvatar);
        
        await db.execute('UPDATE users SET name = ?, about = ?, avatar = ? WHERE id = ?', [newName, newAbout, newAvatar, req.user.id]);
        res.json({ message: 'Profile updated' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
};

const getOtherProfile = async (req, res) => {
    try {
        let otherUserId = req.params.id;
        if (!otherUserId || otherUserId === 'undefined' || otherUserId === 'other') {
            const [others] = await db.execute('SELECT id FROM users WHERE id != ? LIMIT 1', [req.user.id]);
            if (others.length > 0) otherUserId = others[0].id;
        }
        const [users] = await db.execute('SELECT id, name, username, avatar, about, is_online, last_seen FROM users WHERE id = ?', [otherUserId]);
        if (users.length === 0) return res.status(404).json({ message: 'User not found' });
        const userObj = users[0];
        const defaultAvatar = getDefaultAvatar(userObj);
        if (!userObj.avatar) {
            userObj.avatar = defaultAvatar;
            await db.execute('UPDATE users SET avatar = ? WHERE id = ?', [defaultAvatar, userObj.id]).catch(() => {});
        }
        if (userObj.last_seen) {
            userObj.last_seen = new Date(userObj.last_seen).toISOString();
        }
        res.json(userObj);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
};

const getGallerySettings = async (req, res) => {
    try {
        const [rows] = await db.execute('SELECT setting_value FROM app_settings WHERE setting_key = ?', ['gallery_popup']);
        if (rows.length > 0 && rows[0].setting_value) {
            try {
                const parsed = JSON.parse(rows[0].setting_value);
                return res.json(parsed);
            } catch (e) {
                return res.json({ enabled: true, text: rows[0].setting_value, url: 'https://nisha.byterztech.com/' });
            }
        }
        res.json({ enabled: true, text: 'Hi Mu View Our Photos', url: 'https://nisha.byterztech.com/' });
    } catch (error) {
        console.error('Error fetching gallery settings:', error);
        res.status(500).json({ enabled: true, text: 'Hi Mu View Our Photos', url: 'https://nisha.byterztech.com/' });
    }
};

const updateGallerySettings = async (req, res) => {
    try {
        const isEzhil = req.user.id === 1 || (req.user.username || '').toLowerCase().includes('ezhil');
        if (!isEzhil) {
            return res.status(403).json({ message: 'Access denied: Admin only' });
        }

        const { enabled, text, url } = req.body;
        const settingObj = {
            enabled: enabled !== undefined ? Boolean(enabled) : true,
            text: (text || 'Hi Mu View Our Photos').trim(),
            url: (url || 'https://nisha.byterztech.com/').trim()
        };

        const jsonStr = JSON.stringify(settingObj);

        await db.execute(
            'INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
            ['gallery_popup', jsonStr]
        );

        res.json({ message: 'Gallery settings updated', settings: settingObj });
    } catch (error) {
        console.error('Error updating gallery settings:', error);
        res.status(500).json({ message: 'Server error updating settings' });
    }
};

module.exports = { login, getProfile, updateProfile, getOtherProfile, getGallerySettings, updateGallerySettings };
