// 构建脚本：把原始地理数据加工为应用可直接加载的本地 JS 数据文件。
// 运行： node build/build-data.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RAW = path.join(__dirname, 'raw');
const OUT = path.join(__dirname, '..', 'data');
fs.mkdirSync(OUT, { recursive: true });

const CITIES_PER_COUNTRY = 30; // 每个国家保留的城市上限（按人口）

// ---------- 1. 世界地形：原样包裹成全局变量 ----------
const topo = fs.readFileSync(path.join(RAW, 'countries-110m.json'), 'utf8');
fs.writeFileSync(
  path.join(OUT, 'world-110m.js'),
  '/* 自动生成，请勿手改 */\nwindow.WORLD_TOPO = ' + topo + ';\n'
);

// ---------- 2. ISO 映射：numeric -> {iso2, en} ----------
const iso = JSON.parse(fs.readFileSync(path.join(RAW, 'iso3166.json'), 'utf8'));
const numToIso2 = {};
const iso2ToEn = {};
for (const c of iso) {
  const num = String(parseInt(c['country-code'], 10));
  const a2 = c['alpha-2'];
  if (a2) {
    numToIso2[num] = a2;
    iso2ToEn[a2] = c.name;
  }
}

// ---------- 3. 中文国名： iso2 -> zh ----------
const zhRaw = JSON.parse(fs.readFileSync(path.join(RAW, 'zh.json'), 'utf8'));
const zhCountries = zhRaw.countries || zhRaw;
const iso2ToZh = {};
for (const [a2, val] of Object.entries(zhCountries)) {
  iso2ToZh[a2] = Array.isArray(val) ? val[0] : val;
}

// ---------- 4. COUNTRY_META： numeric -> {iso2, en, zh} ----------
const COUNTRY_META = {};
for (const [num, a2] of Object.entries(numToIso2)) {
  COUNTRY_META[num] = { iso2: a2, en: iso2ToEn[a2] || a2, zh: iso2ToZh[a2] || iso2ToEn[a2] || a2 };
}

// ---------- 5. 城市：解析 GeoNames，按国家取人口前 N + 首都 ----------
const txt = fs.readFileSync(path.join(RAW, 'geonames', 'cities15000.txt'), 'utf8');
const byIso = new Map();
for (const line of txt.split('\n')) {
  if (!line) continue;
  const f = line.split('\t');
  const name = f[1] || f[2];
  const lat = parseFloat(f[4]);
  const lng = parseFloat(f[5]);
  const fcode = f[7];
  const iso2 = f[8];
  const pop = parseInt(f[14], 10) || 0;
  const id = parseInt(f[0], 10);
  if (!iso2 || !name || Number.isNaN(lat) || Number.isNaN(lng)) continue;
  if (!byIso.has(iso2)) byIso.set(iso2, []);
  byIso.get(iso2).push({
    i: id,
    n: name,
    y: Number(lat.toFixed(4)),
    x: Number(lng.toFixed(4)),
    c: iso2,
    p: pop,
    k: fcode === 'PPLC' ? 1 : 0,
  });
}

const CITIES = [];
for (const [iso2, arr] of byIso) {
  arr.sort((a, b) => b.p - a.p);
  const caps = arr.filter((c) => c.k);
  const chosen = [];
  const seen = new Set();
  for (const c of caps) { if (!seen.has(c.i)) { chosen.push(c); seen.add(c.i); } }
  for (const c of arr) {
    if (chosen.length >= CITIES_PER_COUNTRY) break;
    if (!seen.has(c.i)) { chosen.push(c); seen.add(c.i); }
  }
  for (const c of chosen) CITIES.push(c);
}

// ---------- 6. 输出 cities.js ----------
fs.writeFileSync(
  path.join(OUT, 'cities.js'),
  '/* 自动生成，请勿手改 */\n' +
    'window.COUNTRY_META = ' + JSON.stringify(COUNTRY_META) + ';\n' +
    'window.CITIES = ' + JSON.stringify(CITIES) + ';\n'
);

// ---------- 统计 ----------
const cn = CITIES.filter((c) => c.c === 'CN');
console.log('世界地形      ->', (topo.length / 1024).toFixed(1), 'KB');
console.log('国家元数量    ->', Object.keys(COUNTRY_META).length);
console.log('城市总数      ->', CITIES.length, '| 覆盖国家', byIso.size);
console.log('cities.js     ->', (fs.statSync(path.join(OUT, 'cities.js')).size / 1024).toFixed(1), 'KB');
console.log('中国(156)     ->', JSON.stringify(COUNTRY_META['156']));
console.log('中国城市样例  ->', cn.slice(0, 6).map((c) => c.n + (c.k ? '(都)' : '')).join('、'));
console.log('美国(840)     ->', JSON.stringify(COUNTRY_META['840']));
