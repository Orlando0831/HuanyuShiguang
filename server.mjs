// 环宇拾光 · 本地服务器 + 后端 API（零依赖）
//   · 提供前端静态文件
//   · /api/* 提供旅行记录与媒体的持久化存储（store/entries.json + store/media/）
// 运行： node server.mjs   然后浏览器打开 http://localhost:5173
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 5173;
// 云端部署可用 STORE_DIR 指向持久化卷，保证数据永久保存
const STORE = process.env.STORE_DIR ? path.resolve(process.env.STORE_DIR) : path.join(ROOT, 'store');
const MEDIA = path.join(STORE, 'media');
const ENTRIES_FILE = path.join(STORE, 'entries.json');
const MAX_MEDIA = 2 * 1024 * 1024 * 1024;          // 单文件上限 2GB

fs.mkdirSync(MEDIA, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

/* ---------------- 数据存储（内存 + 原子落盘） ---------------- */
const entries = new Map();   // id -> entry（含软删除 tombstone）
(function loadEntries() {
  try {
    const raw = fs.readFileSync(ENTRIES_FILE, 'utf8');
    for (const e of JSON.parse(raw)) if (e && e.id) entries.set(e.id, e);
    console.log('  已载入记录：', entries.size);
  } catch (_) { /* 首次运行无文件 */ }
})();

let writeChain = Promise.resolve();
function persist() {
  // 串行化写入，写临时文件后原子改名，避免损坏
  writeChain = writeChain.then(async () => {
    const tmp = ENTRIES_FILE + '.tmp';
    const data = JSON.stringify([...entries.values()]);
    await fsp.writeFile(tmp, data, 'utf8');
    await fsp.rename(tmp, ENTRIES_FILE);
  }).catch(err => console.error('  落盘失败：', err));
  return writeChain;
}

/* ---------------- 辅助 ---------------- */
const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;
function safeId(id) { return typeof id === 'string' && SAFE_ID.test(id) && !id.includes('..'); }
function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,HEAD,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Filename');
}
function sendJSON(res, code, obj) {
  cors(res);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function readBody(req, limit = 16 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('payload too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/* ---------------- API 处理 ---------------- */
async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const sub = parts[1];

  // GET /api/health
  if (sub === 'health' && req.method === 'GET') return sendJSON(res, 200, { ok: true, count: entries.size });

  // /api/entries
  if (sub === 'entries') {
    if (req.method === 'GET') return sendJSON(res, 200, [...entries.values()]);
    if (req.method === 'POST') {
      let rec;
      try { rec = JSON.parse((await readBody(req)).toString('utf8')); }
      catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }
      if (!rec || !safeId(rec.id)) return sendJSON(res, 400, { error: 'invalid id' });
      rec.media = Array.isArray(rec.media) ? rec.media.map(m => ({ id: m.id, type: m.type, name: m.name, mime: m.mime })) : [];
      entries.set(rec.id, rec);
      await persist();
      return sendJSON(res, 200, { ok: true, id: rec.id });
    }
    if (req.method === 'DELETE') {
      const id = parts[2];
      if (!safeId(id)) return sendJSON(res, 400, { error: 'invalid id' });
      const ex = entries.get(id);
      if (ex && Array.isArray(ex.media)) for (const m of ex.media) await removeMedia(m.id);
      entries.set(id, { id, deleted: true, updatedAt: Date.now() });   // 墓碑，便于其它设备同步删除
      await persist();
      return sendJSON(res, 200, { ok: true });
    }
  }

  // /api/media/:id
  if (sub === 'media') {
    const id = parts[2];
    if (!safeId(id)) return sendJSON(res, 400, { error: 'invalid id' });
    const file = path.join(MEDIA, id);
    const metaFile = file + '.json';

    if (req.method === 'PUT') {
      const mime = req.headers['content-type'] || 'application/octet-stream';
      const name = req.headers['x-filename'] ? decodeURIComponent(req.headers['x-filename']) : id;
      await new Promise((resolve, reject) => {
        let size = 0; const ws = fs.createWriteStream(file + '.tmp');
        req.on('data', c => { size += c.length; if (size > MAX_MEDIA) { req.destroy(); ws.destroy(); reject(new Error('too large')); } });
        req.pipe(ws);
        ws.on('finish', resolve); ws.on('error', reject); req.on('error', reject);
      }).catch(err => { return sendJSON(res, 413, { error: String(err.message || err) }); });
      if (res.writableEnded) return;
      await fsp.rename(file + '.tmp', file);
      await fsp.writeFile(metaFile, JSON.stringify({ mime, name }), 'utf8');
      return sendJSON(res, 200, { ok: true, id });
    }

    if (req.method === 'HEAD') {
      cors(res);
      try { await fsp.access(file); res.writeHead(200); } catch { res.writeHead(404); }
      return res.end();
    }

    if (req.method === 'GET') {
      let stat;
      try { stat = await fsp.stat(file); } catch { return sendJSON(res, 404, { error: 'not found' }); }
      let mime = 'application/octet-stream';
      try { mime = JSON.parse(await fsp.readFile(metaFile, 'utf8')).mime || mime; } catch (_) {}
      cors(res);
      const range = req.headers.range;
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        let start = m && m[1] ? parseInt(m[1], 10) : 0;
        let end = m && m[2] ? parseInt(m[2], 10) : stat.size - 1;
        if (isNaN(start) || isNaN(end) || start > end || end >= stat.size) { start = 0; end = stat.size - 1; }
        res.writeHead(206, {
          'Content-Type': mime, 'Content-Length': end - start + 1,
          'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Accept-Ranges': 'bytes',
        });
        return fs.createReadStream(file, { start, end }).pipe(res);
      }
      res.writeHead(200, { 'Content-Type': mime, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
      return fs.createReadStream(file).pipe(res);
    }
  }

  return sendJSON(res, 404, { error: 'unknown api' });
}

async function removeMedia(id) {
  if (!safeId(id)) return;
  const f = path.join(MEDIA, id);
  await fsp.rm(f, { force: true }).catch(() => {});
  await fsp.rm(f + '.json', { force: true }).catch(() => {});
}

/* ---------------- 静态文件 ---------------- */
function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const filePath = path.join(ROOT, path.normalize(p));
  if (!filePath.startsWith(ROOT)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404 Not Found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
}

/* ---------------- 服务器 ---------------- */
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); return res.end(); }
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    return serveStatic(req, res, url);
  } catch (e) {
    try { sendJSON(res, 500, { error: String(e && e.message || e) }); } catch (_) { res.end(); }
  }
});

server.listen(PORT, () => {
  console.log('\n  环宇拾光 · Wanderlight 已启动');
  console.log('  本机访问：  http://localhost:' + PORT);
  console.log('  手机访问：  http://<本机局域网IP>:' + PORT + '  （同一 WiFi）');
  console.log('  数据目录：  ' + STORE + '\n');
});
