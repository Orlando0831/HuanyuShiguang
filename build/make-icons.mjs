// 生成 PWA 图标（零依赖 PNG 编码）：午夜底色上的拟真小地球 + 金环。
// 运行： node build/make-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'icons');
fs.mkdirSync(OUT, { recursive: true });

// ---- CRC32 ----
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const tb = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([tb, data])), 0);
  return Buffer.concat([len, tb, data, crc]);
}
function encodePNG(w, h, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc(h * (1 + w * 4));
  let p = 0;
  for (let y = 0; y < h; y++) { raw[p++] = 0; for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; raw[p++] = rgba[i]; raw[p++] = rgba[i + 1]; raw[p++] = rgba[i + 2]; raw[p++] = rgba[i + 3]; } }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const LAND = [[-0.16, -0.26, 0.30], [0.22, -0.04, 0.27], [-0.32, 0.30, 0.17], [0.10, 0.36, 0.21], [0.42, 0.20, 0.11], [-0.05, 0.05, 0.22]];

function draw(size) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const cx = size / 2, cy = size / 2, R = size * 0.34, ring = Math.max(2, size * 0.022);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy);
      let r, g, b;
      if (d <= R) {
        const lift = clamp(1 - Math.hypot(x - (cx - R * 0.45), y - (cy - R * 0.5)) / (R * 1.6), 0, 1); // 左上高光
        let land = false;
        for (const L of LAND) if (Math.hypot(x - (cx + L[0] * R), y - (cy + L[1] * R)) < L[2] * R) { land = true; break; }
        if (land) { r = 60 + lift * 40; g = 110 + lift * 38; b = 72 + lift * 26; }
        else { r = 28 + lift * 70; g = 84 + lift * 78; b = 140 + lift * 70; }
        const dk = 1 - Math.max(0, (d / R) - 0.62) * 0.95;                                            // 边缘暗角
        r *= dk; g *= dk; b *= dk;
      } else if (d <= R + ring) {
        r = 231; g = 177; b = 90;                                                                      // 金环
      } else {
        const t = clamp(d / (size * 0.72), 0, 1);
        r = 14 - t * 7; g = 23 - t * 12; b = 48 - t * 32;                                               // 午夜底色
      }
      const i = (y * size + x) * 4;
      rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
    }
  }
  return Buffer.from(rgba.buffer);
}

for (const size of [192, 512]) {
  const png = encodePNG(size, size, draw(size));
  const file = path.join(OUT, `icon-${size}.png`);
  fs.writeFileSync(file, png);
  const ok = png[0] === 137 && png[1] === 80 && png[2] === 78 && png[3] === 71;
  console.log(`icon-${size}.png  ${(png.length / 1024).toFixed(1)} KB  signatureOK=${ok}`);
}
