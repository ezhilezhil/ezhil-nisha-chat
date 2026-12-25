const express = require('express');
const http = require('http');
const cors = require('cors');
const dotenv = require('dotenv');
const helmet = require('helmet');
const path = require('path');
const fs = require('fs');
const { Server } = require('socket.io');

dotenv.config();

const app = express();
const server = http.createServer(app);

// Middleware
app.use(helmet({
    crossOriginResourcePolicy: false,
}));
app.use(cors({
    origin: (origin, callback) => callback(null, true),
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    credentials: true,
}));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Connect DB and run migrations
const db = require('./config/db');

// Serve static uploads
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Fallback for /uploads when file is not on local ephemeral disk (restores from MySQL media_storage)
app.use('/uploads', async (req, res, next) => {
    try {
        const filename = path.basename(req.path);
        if (!filename) return next();

        const [rows] = await db.execute(
            'SELECT mime_type, data FROM media_storage WHERE filename = ? LIMIT 1',
            [filename]
        );

        if (rows && rows.length > 0) {
            const media = rows[0];
            const mimeType = media.mime_type || 'application/octet-stream';
            const dataBuffer = Buffer.isBuffer(media.data) ? media.data : Buffer.from(media.data);

            // Re-cache locally and stream via sendFile for full HTTP 206 Range video support
            try {
                let targetSubfolder = 'images';
                if (req.path.includes('/audio') || mimeType.startsWith('audio') || filename.includes('voice')) {
                    targetSubfolder = 'audio';
                } else if (req.path.includes('/videos') || mimeType.startsWith('video')) {
                    targetSubfolder = 'videos';
                }
                const cacheDir = path.join(__dirname, 'uploads', targetSubfolder);
                if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true });
                const cachedFilePath = path.join(cacheDir, filename);
                fs.writeFileSync(cachedFilePath, dataBuffer);

                res.set('Cache-Control', 'public, max-age=31536000, immutable');
                return res.sendFile(cachedFilePath);
            } catch (cacheErr) {
                res.set('Content-Type', mimeType);
                res.set('Cache-Control', 'public, max-age=31536000, immutable');
                return res.send(dataBuffer);
            }
        }
        next();
    } catch (err) {
        console.error('Error restoring upload from database:', err.message);
        next();
    }
});


// Routes
app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/chat', require('./routes/chatRoutes'));
app.use('/api/upload', require('./routes/uploadRoutes'));
app.use('/api/push', require('./routes/pushRoutes'));

// Setup Socket.IO with 100MB buffer for media
const io = new Server(server, {
    cors: {
        origin: (origin, callback) => callback(null, true),
        methods: ['GET', 'POST'],
        credentials: true
    },
    maxHttpBufferSize: 1e8 // 100MB buffer for media packets
});

const setupSocket = require('./socket/socket');
setupSocket(io);
app.set('io', io);

const { startBirthdayScheduler } = require('./utils/birthdayScheduler');
startBirthdayScheduler(io);

// Basic route for testing
app.get('/', (req, res) => {
    res.send('API is running...');
});

const PORT = process.env.PORT || 5000;

server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
