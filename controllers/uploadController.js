const db = require('../config/db');
const path = require('path');
const fs = require('fs');

const IMGBB_KEYS = [
    '2d8cb3bfae6f4a8647ba78db7f342732',
    '9d865c3bb3bca51871a9ee08316109ce'
];

let cloudinary;
try {
    cloudinary = require('cloudinary').v2;
    if (process.env.CLOUDINARY_URL || (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET)) {
        cloudinary.config({
            cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
            api_key: process.env.CLOUDINARY_API_KEY,
            api_secret: process.env.CLOUDINARY_API_SECRET,
            secure: true
        });
    }
} catch (e) {
    console.warn('Cloudinary not initialized:', e.message);
}

const isCloudinaryConfigured = () => {
    return Boolean(
        process.env.CLOUDINARY_URL || 
        (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET)
    );
};

const uploadToCloudinary = (fileBuffer, options) => {
    return new Promise((resolve, reject) => {
        if (!cloudinary) return reject(new Error('Cloudinary not available'));
        const uploadStream = cloudinary.uploader.upload_stream(options, (error, result) => {
            if (error) return reject(error);
            resolve(result);
        });
        uploadStream.end(fileBuffer);
    });
};

/**
 * Uploads an image buffer to ImgBB CDN (Permanent, zero expiration)
 */
const uploadToImgBB = async (buffer) => {
    const base64Str = buffer.toString('base64');
    for (const key of IMGBB_KEYS) {
        try {
            const body = new URLSearchParams();
            body.append('image', base64Str);

            const res = await fetch(`https://api.imgbb.com/1/upload?key=${key}`, {
                method: 'POST',
                body: body,
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
            });

            if (!res.ok) continue;
            const data = await res.json();
            if (data && data.success && data.data && (data.data.url || data.data.display_url)) {
                return data.data.url || data.data.display_url;
            }
        } catch (err) {
            console.warn('ImgBB upload key error:', err.message);
        }
    }
    throw new Error('ImgBB upload failed');
};

/**
 * Uploads an image buffer to Freeimage.host CDN (Permanent backup)
 */
const uploadToFreeimage = async (buffer) => {
    const base64Str = buffer.toString('base64');
    const body = new URLSearchParams();
    body.append('key', '6d207e02198a847aa98d0a2a901485a5');
    body.append('action', 'upload');
    body.append('source', base64Str);
    body.append('format', 'json');

    const res = await fetch('https://freeimage.host/api/1/upload', {
        method: 'POST',
        body: body,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    });

    if (!res.ok) throw new Error('Freeimage HTTP error');
    const data = await res.json();
    if (data && data.image && data.image.url) {
        return data.image.url;
    }
    throw new Error('Freeimage upload failed');
};

/**
 * Saves media permanently:
 * 1. Cloudinary (if env is set)
 * 2. ImgBB CDN (Permanent, zero expiration)
 * 3. Freeimage.host CDN (Permanent backup)
 * 4. Catbox CDN (Permanent high-speed video/image host)
 * 5. MySQL media_storage table (LONGBLOB) & local disk cache
 */
const saveMedia = async (file, subfolder, resourceType = 'auto') => {
    if (!file) throw new Error('No file provided');

    const originalName = file.originalname || 'upload';
    const cleanOriginalName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const filename = `${Date.now()}-${cleanOriginalName}`;
    const mimeType = file.mimetype || 'application/octet-stream';
    const buffer = file.buffer || (file.path ? fs.readFileSync(file.path) : null);

    if (!buffer) {
        throw new Error('File buffer is empty');
    }

    // 1. Try Cloudinary if keys are provided
    if (isCloudinaryConfigured()) {
        try {
            const result = await uploadToCloudinary(buffer, {
                folder: `ezhil_nisha_chat/${subfolder}`,
                resource_type: resourceType,
                public_id: `${Date.now()}_${path.parse(cleanOriginalName).name}`
            });
            if (result && result.secure_url) {
                return result.secure_url;
            }
        } catch (cloudErr) {
            console.error('Cloudinary upload failed:', cloudErr.message);
        }
    }

    // 2. For images: Upload to ImgBB or Freeimage CDN (Permanent public HTTPS URL)
    if (subfolder === 'images' || mimeType.startsWith('image/')) {
        try {
            const imgbbUrl = await uploadToImgBB(buffer);
            if (imgbbUrl) {
                console.log('Image uploaded to permanent ImgBB CDN:', imgbbUrl);
                return imgbbUrl;
            }
        } catch (imgbbErr) {
            console.warn('ImgBB upload error, trying Freeimage:', imgbbErr.message);
        }

        try {
            const freeimageUrl = await uploadToFreeimage(buffer);
            if (freeimageUrl) {
                console.log('Image uploaded to permanent Freeimage CDN:', freeimageUrl);
                return freeimageUrl;
            }
        } catch (freeErr) {
            console.warn('Freeimage upload error:', freeErr.message);
        }
    }

    // 3. For small voice notes / audio (< 250KB): Store as Base64 Data URI
    if (buffer.length < 250000 && (subfolder === 'audio' || mimeType.startsWith('audio/'))) {
        const base64Data = buffer.toString('base64');
        return `data:${mimeType};base64,${base64Data}`;
    }

    // 4. Try MySQL media_storage table
    try {
        await db.execute(
            'INSERT INTO media_storage (filename, original_name, mime_type, size, data) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data), size = VALUES(size)',
            [filename, originalName, mimeType, buffer.length, buffer]
        );
    } catch (dbErr) {
        console.warn('MySQL media_storage save notice:', dbErr.message);
    }

    // 5. Local disk cache
    try {
        const dir = path.join(__dirname, `../uploads/${subfolder}`);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        const filePath = path.join(dir, filename);
        fs.writeFileSync(filePath, buffer);
    } catch (fsErr) {
        console.warn('Local disk cache write failed:', fsErr.message);
    }

    return `/api/upload/media/${filename}`;
};

const uploadImage = async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ message: 'No image uploaded' });
        const url = await saveMedia(req.file, 'images', 'image');
        res.json({ url });
    } catch (error) {
        console.error('Error uploading image:', error);
        res.status(500).json({ message: 'Failed to upload image' });
    }
};

const uploadVideo = async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ message: 'No video uploaded' });
        const url = await saveMedia(req.file, 'videos', 'video');
        res.json({ url });
    } catch (error) {
        console.error('Error uploading video:', error);
        res.status(500).json({ message: 'Failed to upload video' });
    }
};

const uploadAudio = async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ message: 'No audio uploaded' });
        const url = await saveMedia(req.file, 'audio', 'auto');
        res.json({ url });
    } catch (error) {
        console.error('Error uploading audio:', error);
        res.status(500).json({ message: 'Failed to upload audio' });
    }
};

/**
 * Streams media file from local disk cache or restores from MySQL database
 */
const getMediaFile = async (req, res) => {
    try {
        const rawFilename = req.params.filename;
        if (!rawFilename) return res.status(400).send('Filename required');
        
        const filename = path.basename(rawFilename);

        // Check local disk cache across folders
        const possibleFolders = ['images', 'audio', 'videos', ''];
        for (const folder of possibleFolders) {
            const diskPath = path.join(__dirname, '../uploads', folder, filename);
            if (fs.existsSync(diskPath)) {
                res.set('Cache-Control', 'public, max-age=31536000, immutable');
                return res.sendFile(diskPath);
            }
        }

        // If not on local disk, fetch from MySQL database if media_storage exists
        try {
            const [rows] = await db.execute(
                'SELECT mime_type, data, size FROM media_storage WHERE filename = ? LIMIT 1',
                [filename]
            );

            if (rows && rows.length > 0) {
                const media = rows[0];
                const mimeType = media.mime_type || 'application/octet-stream';
                const dataBuffer = Buffer.isBuffer(media.data) ? media.data : Buffer.from(media.data);

                let targetSubfolder = 'images';
                if (mimeType.startsWith('audio') || filename.includes('voice')) targetSubfolder = 'audio';
                else if (mimeType.startsWith('video')) targetSubfolder = 'videos';

                const cacheDir = path.join(__dirname, '../uploads', targetSubfolder);
                if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true });
                const cachedFilePath = path.join(cacheDir, filename);
                fs.writeFileSync(cachedFilePath, dataBuffer);

                res.set('Cache-Control', 'public, max-age=31536000, immutable');
                return res.sendFile(cachedFilePath);
            }
        } catch (dbErr) {
            console.error('Error fetching media from DB:', dbErr.message);
        }

        return res.status(404).send('Media not found');
    } catch (error) {
        console.error('Error retrieving media file:', error);
        res.status(500).send('Error retrieving media');
    }
};

module.exports = { uploadImage, uploadVideo, uploadAudio, getMediaFile, saveMedia };



