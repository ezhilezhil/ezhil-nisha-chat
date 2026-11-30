const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const db = require('./config/db');

async function exportVoiceMessages() {
  try {
    console.log('Connecting to database and fetching voice messages...');
    const [rows] = await db.execute(`
      SELECT m.*, u.name as sender_name 
      FROM messages m 
      LEFT JOIN users u ON m.sender_id = u.id 
      WHERE m.message_type IN ('audio', 'voice') 
         OR m.media_url LIKE '%audio%' 
         OR m.media_url LIKE '%.webm' 
         OR m.media_url LIKE '%.mp3' 
         OR m.media_url LIKE '%.wav'
         OR m.media_url LIKE '%.ogg'
         OR m.media_url LIKE '%.m4a'
      ORDER BY m.created_at ASC
    `);

    console.log(`Found ${rows.length} voice message records.`);

    if (rows.length === 0) {
      // Let's also check all messages with media_url
      const [allMedia] = await db.execute(`SELECT m.*, u.name as sender_name FROM messages m LEFT JOIN users u ON m.sender_id = u.id WHERE m.media_url IS NOT NULL AND m.media_url != ''`);
      console.log(`Total messages with media_url: ${allMedia.length}`);
      console.log(allMedia);
    } else {
      console.log(rows);
    }

    const exportDir = path.join(__dirname, 'exported_voice_notes');
    if (!fs.existsSync(exportDir)) {
      fs.mkdirSync(exportDir, { recursive: true });
    }

    let downloadedCount = 0;
    for (const msg of rows) {
      let url = msg.media_url;
      if (!url) continue;
      if (!url.startsWith('http')) {
        url = `https://ezhil-nisha-chat.onrender.com${url.startsWith('/') ? '' : '/'}${url}`;
      }

      console.log(`Downloading [ID ${msg.id}] ${msg.sender_name} (${msg.created_at}): ${url}`);
      const ext = path.extname(url.split('?')[0]) || '.webm';
      const cleanDate = (msg.created_at || '').replace(/[: ]/g, '-');
      const filename = `voice_${msg.id}_${msg.sender_name || 'user'}_${cleanDate}${ext}`;
      const destPath = path.join(exportDir, filename);

      try {
        await new Promise((resolve, reject) => {
          const getter = url.startsWith('https') ? https : http;
          getter.get(url, (res) => {
            if (res.statusCode === 200) {
              const fileStream = fs.createWriteStream(destPath);
              res.pipe(fileStream);
              fileStream.on('finish', () => {
                fileStream.close();
                console.log(`Saved: ${filename}`);
                downloadedCount++;
                resolve();
              });
            } else {
              console.log(`Failed to fetch ${url} (status ${res.statusCode})`);
              resolve();
            }
          }).on('error', (err) => {
            console.error(`Error downloading ${url}:`, err.message);
            resolve();
          });
        });
      } catch (err) {
        console.error(`Error processing msg ${msg.id}:`, err);
      }
    }

    console.log(`\nDone! Successfully exported ${downloadedCount} voice messages to ${exportDir}`);
  } catch (err) {
    console.error('Error fetching voice messages:', err);
  } finally {
    process.exit();
  }
}

exportVoiceMessages();
