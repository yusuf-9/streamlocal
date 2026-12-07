const express = require('express');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');

const app = express();
const PORT = process.env.PORT || 3000;
const UPLOAD_DIR = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// Strict patterns so a client can never write outside its own folder.
const ID_RE = /^[a-f0-9]{32}$/;
const FILE_RE = /^(init\.mp4|seg_\d{3,}\.m4s)$/;

// Per-video record: { complete: boolean, files: { 'init.mp4': 0, 'seg_000.m4s': 4.17, ... } }
// Kept in memory and mirrored to manifest.json (a database row in a real system).
const videos = new Map();

async function getVideo(id) {
  if (!ID_RE.test(id)) return null;
  if (videos.has(id)) return videos.get(id);
  try {
    const v = JSON.parse(await fsp.readFile(path.join(UPLOAD_DIR, id, 'manifest.json'), 'utf8'));
    videos.set(id, v);
    return v;
  } catch {
    return null;
  }
}
const saveVideo = (id, v) =>
  fsp.writeFile(path.join(UPLOAD_DIR, id, 'manifest.json'), JSON.stringify(v));

app.use(express.static(path.join(__dirname, 'public')));

// 1. Create an upload session.
app.post('/api/videos', async (req, res, next) => {
  try {
    const id = crypto.randomBytes(16).toString('hex');
    await fsp.mkdir(path.join(UPLOAD_DIR, id), { recursive: true });
    const video = { complete: false, files: {} };
    videos.set(id, video);
    await saveVideo(id, video);
    res.json({ id });
  } catch (e) { next(e); }
});

// 2. Upload one file (init.mp4 or a segment). The body is the raw bytes, with no body parser,
//    so it streams straight to disk without being held in memory.
app.put('/api/videos/:id/files/:name', async (req, res, next) => {
  try {
    const { id, name } = req.params;
    const video = await getVideo(id);
    if (!video) return res.status(404).json({ error: 'unknown video' });
    if (!FILE_RE.test(name)) return res.status(400).json({ error: 'bad file name' });

    const dir = path.join(UPLOAD_DIR, id);
    const tmp = path.join(dir, name + '.part');
    await pipeline(req, fs.createWriteStream(tmp));
    await fsp.rename(tmp, path.join(dir, name)); // only appears once fully written

    video.files[name] = parseFloat(req.get('X-Segment-Duration')) || 0;
    await saveVideo(id, video);
    res.json({ ok: true, name });
  } catch (e) { next(e); }
});

// 3. Mark the upload finished, which turns the playlist into a complete (VOD) one.
app.post('/api/videos/:id/complete', async (req, res, next) => {
  try {
    const video = await getVideo(req.params.id);
    if (!video) return res.status(404).json({ error: 'unknown video' });
    video.complete = true;
    await saveVideo(req.params.id, video);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// 4. The playlist is generated on every request from what has been uploaded so far.
//    While uploading it is an EVENT playlist (players keep refreshing it);
//    after /complete it ends with #EXT-X-ENDLIST.
app.get('/videos/:id/playlist.m3u8', async (req, res, next) => {
  try {
    const video = await getVideo(req.params.id);
    if (!video || !('init.mp4' in video.files)) return res.status(404).send('Not ready yet');

    const segs = Object.keys(video.files)
      .filter(n => n !== 'init.mp4')
      .sort((a, b) => parseInt(a.slice(4), 10) - parseInt(b.slice(4), 10));
    const target = Math.max(1, Math.ceil(Math.max(0, ...segs.map(n => video.files[n]))));

    const lines = [
      '#EXTM3U',
      '#EXT-X-VERSION:7',
      `#EXT-X-TARGETDURATION:${target}`,
      '#EXT-X-MEDIA-SEQUENCE:0',
      `#EXT-X-PLAYLIST-TYPE:${video.complete ? 'VOD' : 'EVENT'}`,
      '#EXT-X-MAP:URI="init.mp4"',
    ];
    for (const n of segs) lines.push(`#EXTINF:${video.files[n].toFixed(6)},`, n);
    if (video.complete) lines.push('#EXT-X-ENDLIST');

    res.set({
      'Content-Type': 'application/vnd.apple.mpegurl',
      'Cache-Control': 'no-cache',
    }).send(lines.join('\n') + '\n');
  } catch (e) { next(e); }
});

// 5. Serve the init file and segments. Uploaded segments never change, so they cache well.
app.get('/videos/:id/:name', (req, res) => {
  const { id, name } = req.params;
  if (!ID_RE.test(id) || !FILE_RE.test(name)) return res.sendStatus(404);
  res.sendFile(path.join(UPLOAD_DIR, id, name), {
    headers: {
      'Content-Type': name.endsWith('.mp4') ? 'video/mp4' : 'video/iso.segment',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  }, err => { if (err && !res.headersSent) res.sendStatus(404); });
});

app.use((err, req, res, next) => {
  console.error(err);
  if (!res.headersSent) res.status(500).json({ error: 'server error' });
});

app.listen(PORT, () => console.log(`Open http://localhost:${PORT}`));
