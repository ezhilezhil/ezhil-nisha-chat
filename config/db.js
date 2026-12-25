const mysql = require('mysql2');
const dotenv = require('dotenv');

dotenv.config();

const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'ezhil_nisha_chat',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
    dateStrings: true
});

const promisePool = pool.promise();

// Auto-run schema migrations on startup
const initDb = async () => {
    try {
        await promisePool.execute(`
            CREATE TABLE IF NOT EXISTS media_storage (
                id INT AUTO_INCREMENT PRIMARY KEY,
                filename VARCHAR(255) NOT NULL UNIQUE,
                original_name VARCHAR(255),
                mime_type VARCHAR(100) NOT NULL,
                size INT NOT NULL,
                data LONGBLOB NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        `);

        await promisePool.execute(`
            CREATE TABLE IF NOT EXISTS push_subscriptions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                endpoint_hash CHAR(64) NOT NULL UNIQUE,
                endpoint TEXT NOT NULL,
                p256dh TEXT NOT NULL,
                auth TEXT NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        `);

        // Ensure users.avatar, messages.message, and messages.media_url can hold full Base64 without size limits
        await promisePool.execute(`
            ALTER TABLE users MODIFY avatar LONGTEXT DEFAULT NULL
        `).catch(() => {});

        await promisePool.execute(`
            ALTER TABLE users MODIFY about TEXT DEFAULT NULL
        `).catch(() => {});

        await promisePool.execute(`
            ALTER TABLE messages MODIFY message LONGTEXT DEFAULT NULL
        `).catch(() => {});

        await promisePool.execute(`
            ALTER TABLE messages MODIFY media_url LONGTEXT DEFAULT NULL
        `).catch(() => {});

        await promisePool.execute(`
            ALTER TABLE messages MODIFY message_type VARCHAR(50) DEFAULT 'text'
        `).catch(() => {});

        console.log('Database schema & media_storage initialized successfully');
    } catch (err) {
        console.error('Error initializing database schema:', err.message);
    }
};

initDb();

module.exports = promisePool;

