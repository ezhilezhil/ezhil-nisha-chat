const express = require('express');
const router = express.Router();
const { getMessages, sendMessage, markMessagesSeen, searchMessages, editMessage, deleteMessage, clearChat } = require('../controllers/chatController');
const { protect } = require('../middleware/authMiddleware');

router.get('/', protect, getMessages);
router.post('/', protect, sendMessage);
router.post('/seen', protect, markMessagesSeen);
router.get('/search', protect, searchMessages);
router.put('/:id', protect, editMessage);
router.delete('/clear/:otherUserId', protect, clearChat);
router.delete('/:id', protect, deleteMessage);

module.exports = router;
