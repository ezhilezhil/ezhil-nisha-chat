const express = require('express');
const router = express.Router();
const { uploadImage, uploadVideo, uploadAudio, getMediaFile } = require('../controllers/uploadController');
const { protect } = require('../middleware/authMiddleware');
const multer = require('multer');

// Memory storage to hold buffer for Cloudinary / MySQL database storage
const storage = multer.memoryStorage();

const uploadImg = multer({ 
    storage,
    limits: { fileSize: 25 * 1024 * 1024 } // 25MB
});

const uploadVid = multer({ 
    storage,
    limits: { fileSize: 50 * 1024 * 1024 } // 50MB
});

const uploadAud = multer({ 
    storage,
    limits: { fileSize: 25 * 1024 * 1024 } // 25MB
});

router.post('/image', protect, uploadImg.single('image'), uploadImage);
router.post('/video', protect, uploadVid.single('video'), uploadVideo);
router.post('/audio', protect, uploadAud.single('audio'), uploadAudio);
router.get('/media/:filename', getMediaFile);

module.exports = router;


