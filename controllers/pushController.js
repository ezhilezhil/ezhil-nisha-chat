const {
    getPublicKey,
    saveSubscription,
    removeSubscription,
} = require('../utils/pushService');

const getVapidPublicKey = (req, res) => {
    res.json({ publicKey: getPublicKey() });
};

const subscribe = async (req, res) => {
    try {
        const { subscription } = req.body;
        await saveSubscription(req.user.id, subscription);
        res.status(201).json({ success: true });
    } catch (error) {
        console.error('Push subscribe error:', error.message);
        res.status(400).json({ message: error.message || 'Failed to save subscription' });
    }
};

const unsubscribe = async (req, res) => {
    try {
        const { endpoint } = req.body;
        await removeSubscription(req.user.id, endpoint);
        res.json({ success: true });
    } catch (error) {
        console.error('Push unsubscribe error:', error.message);
        res.status(500).json({ message: 'Failed to remove subscription' });
    }
};

module.exports = {
    getVapidPublicKey,
    subscribe,
    unsubscribe,
};
