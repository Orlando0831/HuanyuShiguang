// 构建一级行政区（ADM1）TopoJSON：
//   世界 -> geoBoundaries CGAZ ADM1（层级一致：英国=4、法国=régions、意大利=20…）
//   中国 -> DataV（含 台湾省 / 香港 / 澳门，中文名）
// 两份拓扑分别量化：世界做较强简化，中国做轻简化以保留澳门等微区。
// 运行： node --max-old-space-size=8192 build/build-admin1-cgaz.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { topology } from 'topojson-server';
import { quantize, feature } from 'topojson-client';
import { presimplify, simplify } from 'topojson-simplify';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RAW = path.join(__dirname, 'raw');
const OUT = path.join(__dirname, '..', 'data');

const iso = JSON.parse(fs.readFileSync(path.join(RAW, 'iso3166.json'), 'utf8'));
const a3to2 = {};
for (const c of iso) a3to2[c['alpha-3']] = c['alpha-2'];
const EXCLUDE = new Set(['CHN', 'TWN', 'HKG', 'MAC']);   // 中国相关 -> 用 DataV

// —— 世界 ADM1 ——
const cgaz = JSON.parse(fs.readFileSync(path.join(RAW, 'cgaz_adm1.geojson'), 'utf8'));
const foreign = [];
for (const f of cgaz.features) {
  const p = f.properties || {};
  if (!f.geometry) continue;
  if (EXCLUDE.has(p.shapeGroup)) continue;
  const a2 = a3to2[p.shapeGroup];
  if (!a2) continue;
  foreign.push({
    type: 'Feature',
    properties: { iso2: a2, zh: p.shapeName, en: p.shapeName, rid: p.shapeID || (a2 + '-' + foreign.length) },
    geometry: f.geometry,
  });
}
console.log('世界 ADM1 区域：', foreign.length);
let ft = topology({ regions: { type: 'FeatureCollection', features: foreign } });
ft = presimplify(ft);
ft = simplify(ft, 2e-4);          // 较强简化（geoBoundaries 精度极高）
ft = quantize(ft, 1e5);

// —— 中国（DataV）——
const cf = JSON.parse(fs.readFileSync(path.join(RAW, 'china_full.json'), 'utf8'));
const china = [];
for (const f of cf.features) {
  const name = f.properties && f.properties.name;
  if (!name || !f.geometry) continue;
  china.push({
    type: 'Feature',
    properties: { iso2: 'CN', zh: name, en: name, rid: 'CN-' + (f.properties.adcode || china.length) },
    geometry: f.geometry,
  });
}
let ct = topology({ regions: { type: 'FeatureCollection', features: china } });
ct = presimplify(ct);
ct = simplify(ct, 1e-9);          // 轻简化，保留澳门
ct = quantize(ct, 1e5);

fs.writeFileSync(path.join(OUT, 'admin1.js'),
  '/* 自动生成，请勿手改 */\n' +
  'window.ADMIN1_TOPO = ' + JSON.stringify(ft) + ';\n' +
  'window.CHINA_TOPO = ' + JSON.stringify(ct) + ';\n');

// —— 校验 ——
const ff = feature(ft, ft.objects.regions).features;
const cc = feature(ct, ct.objects.regions).features;
const by = {};
for (const r of ff) { const k = r.properties.iso2; (by[k] = by[k] || []).push(r.properties.zh); }
function ringPts(g) { let n = 0; const w = c => c.forEach(r => (n += r.length)); if (g.type === 'Polygon') w(g.coordinates); else if (g.type === 'MultiPolygon') g.coordinates.forEach(w); return n; }
let degen = 0; for (const r of ff) { if (ringPts(r.geometry) < 4) degen++; }
const cnNames = cc.map(r => r.properties.zh);
const macau = cc.find(r => /澳门/.test(r.properties.zh));
console.log('admin1.js 大小：', (fs.statSync(path.join(OUT, 'admin1.js')).size / 1024 / 1024).toFixed(2), 'MB');
console.log('世界覆盖国家：', Object.keys(by).length, '| 区域总数：', ff.length, '| 退化(<4点)：', degen);
console.log('英国:', (by['GB'] || []).length, '法国:', (by['FR'] || []).length, '意大利:', (by['IT'] || []).length,
  '日本:', (by['JP'] || []).length, '美国:', (by['US'] || []).length, '德国:', (by['DE'] || []).length, '西班牙:', (by['ES'] || []).length);
console.log('英国分区:', (by['GB'] || []).join('、'));
console.log('中国区域:', cnNames.length, '| 含台港澳:', ['台湾省', '香港特别行政区', '澳门特别行政区'].every(n => cnNames.includes(n)), '| 澳门点数:', macau ? ringPts(macau.geometry) : '缺');
