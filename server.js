const express = require('express');
const fg = require('fast-glob');
const fs = require('fs');
const path = require('path');
const exifParser = require('exif-parser');

const app = express();
const PORT = 3000;

app.use(express.static('public'));
app.use(express.json());

app.get('/api/scan-stream', async (req, res) => {
    const folderPath = req.query.path;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    if (!folderPath || !fs.existsSync(folderPath)) {
        res.write(`data: ${JSON.stringify({ error: "Klasör bulunamadı!" })}\n\n`);
        return res.end();
    }

    try {
        res.write(`data: ${JSON.stringify({ status: "Dosyalar taranıyor..." })}\n\n`);
        
        // Sadece web uyumlu formatları alıyoruz
        const files = await fg(['**/*.{jpg,jpeg,png,webp,gif,mp4,webm,mov}'], {
            cwd: folderPath,
            absolute: true,
            objectMode: false,
            caseSensitiveMatch: false 
        });

        const total = files.length;
        res.write(`data: ${JSON.stringify({ status: "Tarihler okunuyor...", total: total })}\n\n`);

        const results = [];
        let processed = 0;

        for (const filePath of files) {
            const fileName = path.basename(filePath);
            const isVid = isVideo(fileName);
            
            let fileData = {
                path: filePath,
                name: fileName,
                type: isVid ? 'video' : 'image',
                category: categorize(filePath, fileName),
                lat: null,
                lon: null,
                date: 0 
            };

            let fd = null;
            try {
                const stats = fs.statSync(filePath);
                fileData.date = stats.mtimeMs; // Varsayılan olarak dosya değiştirilme tarihi

                // Resimler için EXIF'ten gerçek çekim tarihini almaya çalış
                if (!isVid && stats.size > 0) {
                    const bufferSize = Math.min(65536, stats.size);
                    const buffer = Buffer.alloc(bufferSize);
                    fd = fs.openSync(filePath, 'r');
                    fs.readSync(fd, buffer, 0, bufferSize, 0);
                    
                    const parser = exifParser.create(buffer);
                    const result = parser.parse();
                    
                    if (result.tags?.GPSLatitude && result.tags?.GPSLongitude) {
                        fileData.lat = result.tags.GPSLatitude;
                        fileData.lon = result.tags.GPSLongitude;
                    }
                    if (result.tags?.DateTimeOriginal) {
                        fileData.date = result.tags.DateTimeOriginal * 1000;
                    }
                }
            } catch (readErr) {
                // Hata varsa varsayılan date kalır
            } finally {
                if (fd) try { fs.closeSync(fd); } catch(e) {}
            }

            results.push(fileData);
            processed++;

            if (processed % 50 === 0 || processed === total) {
                const percent = Math.round((processed / total) * 100);
                res.write(`data: ${JSON.stringify({ progress: percent, processed, total })}\n\n`);
            }
        }

        res.write(`data: ${JSON.stringify({ complete: true, data: results })}\n\n`);
        res.end();

    } catch (err) {
        console.error("Hata:", err);
        res.write(`data: ${JSON.stringify({ error: "Sunucu hatası." })}\n\n`);
        res.end();
    }
});

app.get('/media', (req, res) => {
    try {
        const p = req.query.path;
        if (fs.existsSync(p)) res.sendFile(p);
        else res.status(404).send('Dosya Yok');
    } catch (e) { res.status(404).send('Hata'); }
});

function isVideo(name) { return /\.(mp4|mov|webm)$/i.test(name); }

function categorize(fullPath, fileName) {
    const p = fullPath.toLowerCase();
    const n = fileName.toLowerCase();
    if (isVideo(n)) return 'video';
    if (p.includes('whatsapp') || n.includes('wa0')) return 'whatsapp';
    if (p.includes('instagram') || p.includes('facebook')) return 'instagram';
    if (p.includes('screen') || p.includes('ekran') || p.includes('snapchat')) return 'screenshot';
    if (p.includes('dcim') || p.includes('camera')) return 'camera';
    return 'other';
}

app.listen(PORT, () => {
    console.log(`Sunucu çalışıyor: http://localhost:${PORT}`);
});