/* ======================================================================
   环宇拾光 · Wanderlight  —  主程序
   依赖（全局）：d3, topojson, window.WORLD_TOPO, window.COUNTRY_META, window.ADMIN1_TOPO
   ====================================================================== */
(function () {
'use strict';

/* ----------------------------------------------------------------------
   通用工具
---------------------------------------------------------------------- */
const $ = (s, r) => (r || document).querySelector(s);
const SVGNS = 'http://www.w3.org/2000/svg';

function el(tag, cls, txt) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt != null) e.textContent = txt;
  return e;
}
function S(tag, attrs) {
  const e = document.createElementNS(SVGNS, tag);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
}
function normId(id) { return String(parseInt(id, 10)); }
function metaOf(feature) { return COUNTRY_META[normId(feature.id)] || null; }
function isoOf(feature) { const m = metaOf(feature); return m ? m.iso2 : null; }
function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtDate(iso) {
  if (!iso) return '';
  const p = String(iso).split('-').map(Number);
  if (!p[0]) return iso;
  return `${p[0]}年${p[1]}月${p[2]}日`;
}
function todayStr() {
  const d = new Date(), z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
function starsHTML(r) {
  r = r || 0; let s = '';
  for (let i = 1; i <= 5; i++) s += i <= r ? '★' : '<span class="off">★</span>';
  return s;
}
function ease(p) { return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2; }
function uuid() {
  // crypto.randomUUID 仅在安全上下文可用；手机经 http://局域网IP 访问时需兜底
  if (window.crypto && crypto.randomUUID) { try { return crypto.randomUUID(); } catch (_) {} }
  return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 11);
}

/* ----------------------------------------------------------------------
   数据索引与全局状态
---------------------------------------------------------------------- */
const COUNTRY_META = window.COUNTRY_META || {};

// 一级行政区（省/州）：分组到国家
const regionsByIso = new Map();
const regionByRid = new Map();
(function indexAdmin1() {
  if (!window.topojson) return;
  const TWO_PI = 2 * Math.PI;
  // d3-geo 采用“球面缠绕”约定：多边形外环须使其内部为较小一侧。
  // geoBoundaries / DataV 等数据源的缠绕方向相反，会被 d3 解释为“整个地球减去该区域”，
  // 从而板块铺满全屏、fitExtent 失真、geoContains 处处命中（点击空白也进入某区）。
  // 这里对面积 > 2π（即被判为反向）的环整体翻转，修正缠绕方向。
  function rewind(geom) {
    const fixRings = (rings) => {
      if (!rings || !rings.length) return;
      if (d3.geoArea({ type: 'Polygon', coordinates: [rings[0]] }) > TWO_PI) {
        for (const ring of rings) ring.reverse();
      }
    };
    if (geom.type === 'Polygon') fixRings(geom.coordinates);
    else if (geom.type === 'MultiPolygon') for (const poly of geom.coordinates) fixRings(poly);
  }
  // 旗帜 / 标签落在“最大的一块陆地”上，避免散落岛屿（海南诸岛、阿拉斯加阿留申群岛等）
  // 把标记拉到海里。
  function mainCentroid(geom) {
    if (geom.type !== 'MultiPolygon' || geom.coordinates.length < 2) return d3.geoCentroid(geom);
    let best = null, bestA = -1;
    for (const coords of geom.coordinates) {
      const poly = { type: 'Polygon', coordinates: coords };
      const a = d3.geoArea(poly);
      if (a > bestA) { bestA = a; best = poly; }
    }
    return best ? d3.geoCentroid(best) : d3.geoCentroid(geom);
  }
  const add = (topo) => {
    if (!topo || !topo.objects || !topo.objects.regions) return;
    const feats = topojson.feature(topo, topo.objects.regions).features;
    for (const r of feats) {
      rewind(r.geometry);                           // 修正缠绕方向（关键）
      r._c = mainCentroid(r.geometry);              // 标记落在主陆地上
      const iso = r.properties.iso2;
      if (!regionsByIso.has(iso)) regionsByIso.set(iso, []);
      regionsByIso.get(iso).push(r);
      regionByRid.set(r.properties.rid, r);
    }
  };
  add(window.ADMIN1_TOPO);   // 世界 ADM1（geoBoundaries）
  add(window.CHINA_TOPO);    // 中国（DataV，含台港澳）
})();

const state = { visitedRegions: new Set(), visitedCountries: new Set() };

/* ----------------------------------------------------------------------
   IndexedDB
---------------------------------------------------------------------- */
const DB = (function () {
  let db = null;
  function open() {
    return new Promise((res, rej) => {
      let r;
      try { r = indexedDB.open('wanderlight', 2); }
      catch (e) { return rej(e); }
      r.onupgradeneeded = e => {
        const d = e.target.result, tx = e.target.transaction;
        let st;
        if (!d.objectStoreNames.contains('entries')) st = d.createObjectStore('entries', { keyPath: 'id' });
        else st = tx.objectStore('entries');
        if (!st.indexNames.contains('regionId')) st.createIndex('regionId', 'regionId', { unique: false });
      };
      r.onsuccess = e => { db = e.target.result; res(db); };
      r.onerror = () => rej(r.error);
    });
  }
  function store(mode) { return db.transaction('entries', mode).objectStore('entries'); }
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const rawPut = (rec) => req(store('readwrite').put(rec));
  const rawDel = (id) => req(store('readwrite').delete(id));
  return {
    open,
    get: (id) => db ? req(store('readonly').get(id)) : Promise.resolve(undefined),
    getAll: () => db ? req(store('readonly').getAll()).then(x => x || []) : Promise.resolve([]),
    getByRegion: (rid) => db ? req(store('readonly').index('regionId').getAll(rid)).then(x => x || []) : Promise.resolve([]),
    // UI 写入：本地立即落库 + 触发同步推送（离线也先存本地）
    put: async (rec) => { await rawPut(rec); Sync.onLocalChange(rec.id); },
    del: async (id) => { await rawDel(id); Sync.onLocalDelete(id); },
    // 同步内部写入：不触发推送（用于把服务端数据写回本地）
    _putRaw: rawPut, _delRaw: rawDel,
  };
})();

async function refreshVisited() {
  const all = await DB.getAll();
  const vr = new Set(), vc = new Set();
  for (const e of all) { if (e.regionId) vr.add(e.regionId); if (e.iso2) vc.add(e.iso2); }
  state.visitedRegions = vr;
  state.visitedCountries = vc;
}

/* ----------------------------------------------------------------------
   后端 API + 数据同步（离线优先：先存本地 IndexedDB，再同步到服务器）
---------------------------------------------------------------------- */
function tsig(ms) { const c = new AbortController(); setTimeout(() => c.abort(), ms || 10000); return c.signal; }
const API = {
  base() { try { return localStorage.getItem('wl_api_base') || ''; } catch (_) { return ''; } },
  async getJSON(p) { const r = await fetch(this.base() + p, { signal: tsig(10000) }); if (!r.ok) throw new Error('GET ' + r.status); return r.json(); },
  async getBlob(p) { const r = await fetch(this.base() + p); if (!r.ok) throw new Error('GETB ' + r.status); return r.blob(); },
  async head(p) { try { const r = await fetch(this.base() + p, { method: 'HEAD', signal: tsig(8000) }); return r.ok; } catch (_) { return false; } },
  async putBlob(p, blob, mime, name) {
    const r = await fetch(this.base() + p, { method: 'PUT', headers: { 'Content-Type': mime || 'application/octet-stream', 'X-Filename': encodeURIComponent(name || '') }, body: blob });
    if (!r.ok) throw new Error('PUT ' + r.status); return r.json();
  },
  async postJSON(p, obj) { const r = await fetch(this.base() + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj), signal: tsig(15000) }); if (!r.ok) throw new Error('POST ' + r.status); return r.json(); },
  async del(p) { const r = await fetch(this.base() + p, { method: 'DELETE', signal: tsig(10000) }); if (!r.ok) throw new Error('DEL ' + r.status); return r.json(); },
};

const Sync = (function () {
  let syncing = false, timer = null, warned = false, cloud = false, periodic = null;
  let dirty = load('wl_dirty'), tombs = load('wl_tomb');
  function load(k) { try { return new Set(JSON.parse(localStorage.getItem(k) || '[]')); } catch (_) { return new Set(); } }
  function save() { try { localStorage.setItem('wl_dirty', JSON.stringify([...dirty])); localStorage.setItem('wl_tomb', JSON.stringify([...tombs])); } catch (_) {} }

  // 状态：已同步 / 同步中 / 本地保存（无可达后端时，数据仍安全存于本地）
  function setStatus(s) {
    const el = $('#sync-status'); if (!el) return;
    el.dataset.state = s;
    el.textContent = { syncing: '同步中…', synced: '已同步', local: '本地保存' }[s] || '本地保存';
  }

  function onLocalChange(id) { dirty.add(id); tombs.delete(id); save(); setStatus(cloud ? 'syncing' : 'local'); schedule(); }
  function onLocalDelete(id) { tombs.add(id); dirty.delete(id); save(); setStatus(cloud ? 'syncing' : 'local'); schedule(); }
  function schedule() { if (timer || !navigator.onLine) return; timer = setTimeout(() => { timer = null; run(); }, 500); }

  async function pushOne(id) {
    const rec = await DB.get(id);
    if (!rec) { dirty.delete(id); return; }
    let mutated = false;
    for (const m of (rec.media || [])) {
      if (!m.id) { m.id = uuid(); mutated = true; }
      if (!m.mime) { m.mime = (m.blob && m.blob.type) || 'application/octet-stream'; mutated = true; }
      if (m.blob && !(await API.head('/api/media/' + m.id))) await API.putBlob('/api/media/' + m.id, m.blob, m.mime, m.name);
    }
    if (mutated) await DB._putRaw(rec);   // 固化媒体 id，避免重复上传
    await API.postJSON('/api/entries', {
      id: rec.id, regionId: rec.regionId, regionName: rec.regionName, iso2: rec.iso2,
      date: rec.date, rating: rec.rating, text: rec.text,
      media: (rec.media || []).map(m => ({ id: m.id, type: m.type, name: m.name, mime: m.mime })),
      createdAt: rec.createdAt, updatedAt: rec.updatedAt,
    });
    dirty.delete(id);
  }

  async function push() {
    for (const id of [...tombs]) { await API.del('/api/entries/' + id); tombs.delete(id); }
    for (const id of [...dirty]) { await pushOne(id); }
    save();
  }

  async function pull() {
    const server = await API.getJSON('/api/entries');
    const local = new Map((await DB.getAll()).map(e => [e.id, e]));
    let changed = false;
    for (const s of server) {
      if (dirty.has(s.id) || tombs.has(s.id)) continue;       // 本地有未推送变更，优先推送
      const l = local.get(s.id);
      if (s.deleted) { if (l) { await DB._delRaw(s.id); changed = true; } continue; }
      if (!l || (s.updatedAt || 0) > (l.updatedAt || 0)) {
        const media = [];
        for (const m of (s.media || [])) {
          const lm = l && (l.media || []).find(x => x.id === m.id && x.blob);
          media.push({ id: m.id, type: m.type, name: m.name, mime: m.mime, blob: lm ? lm.blob : await API.getBlob('/api/media/' + m.id) });
        }
        await DB._putRaw({ id: s.id, regionId: s.regionId, regionName: s.regionName, iso2: s.iso2, date: s.date, rating: s.rating, text: s.text, media, createdAt: s.createdAt, updatedAt: s.updatedAt });
        changed = true;
      }
    }
    return changed;
  }

  function refreshUI() {
    const cur = Nav.current();
    if (cur.name === 'moments') { try { Moments.onEnter(cur.ctx); } catch (_) {} }
    if (cur.name === 'globe') { try { Globe.updateFoot(); } catch (_) {} }
  }

  async function run() {
    if (syncing || !navigator.onLine) { if (!navigator.onLine) setStatus('local'); return; }
    syncing = true; setStatus('syncing');
    try {
      await push();
      const changed = await pull();
      await refreshVisited();
      if (changed) refreshUI();
      cloud = true; warned = false;
      setStatus('synced');
      ensurePeriodic();
    } catch (e) {
      cloud = false;
      if (!warned) { console.warn('云端不可达，数据已安全保存在本地（可在设置中导出备份或填写服务器地址）：', e.message); warned = true; }
      setStatus('local');
    } finally { syncing = false; }
  }
  // 仅在“有可达后端”或“有待推送变更”时才周期重试，纯静态部署不会无谓轮询
  function ensurePeriodic() {
    if (periodic) return;
    periodic = setInterval(() => { if (navigator.onLine && !syncing && (cloud || dirty.size || tombs.size)) run(); }, 30000);
  }

  function setBackend(url) {
    const u = (url || '').trim().replace(/\/+$/, '');
    if (u) localStorage.setItem('wl_api_base', u); else localStorage.removeItem('wl_api_base');
    warned = false; cloud = false; run();
  }

  function init() {
    setStatus('local');
    window.addEventListener('online', () => run());
    window.addEventListener('offline', () => setStatus('local'));
    run();              // 探测后端：可达→已同步并开启定时同步；不可达→保持“本地保存”
    ensurePeriodic();
  }

  return { init, onLocalChange, onLocalDelete, run, setBackend, getBase: () => API.base() };
})();

/* ----------------------------------------------------------------------
   确认弹窗
---------------------------------------------------------------------- */
const Modal = (function () {
  const m = $('#modal'), title = $('#modal-title'), text = $('#modal-text'),
        ok = $('#modal-ok'), cancel = $('#modal-cancel');
  let resolver = null;
  function close(v) {
    m.classList.remove('show'); m.setAttribute('aria-hidden', 'true');
    const r = resolver; resolver = null; if (r) r(v);
  }
  ok.addEventListener('click', () => close(true));
  cancel.addEventListener('click', () => close(false));
  m.addEventListener('click', e => { if (e.target === m) close(false); });
  function confirm(o) {
    o = o || {};
    title.textContent = o.title || '确认';
    text.textContent = o.text || '';
    ok.textContent = o.ok || '确定';
    cancel.textContent = o.cancel || '取消';
    m.classList.add('show'); m.setAttribute('aria-hidden', 'false');
    return new Promise(res => { resolver = res; });
  }
  return { confirm };
})();

/* ----------------------------------------------------------------------
   星空背景
---------------------------------------------------------------------- */
const Stars = (function () {
  const canvas = $('#stars'); let ctx, w, h, dpr, stars = [];
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth; h = window.innerHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    make(); draw();
  }
  function make() {
    const n = Math.max(60, Math.round(w * h / 8000)); stars = [];
    for (let i = 0; i < n; i++)
      stars.push({ x: Math.random() * w, y: Math.random() * h, r: Math.random() * 1.3 + 0.2,
        a: Math.random() * 0.55 + 0.12, gold: Math.random() < 0.07 });
  }
  function draw() {
    ctx.clearRect(0, 0, w, h);
    for (const s of stars) {
      ctx.globalAlpha = s.a;
      ctx.fillStyle = s.gold ? '#f3d49a' : '#cdd6ef';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.2832); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  function init() { ctx = canvas.getContext('2d'); resize(); window.addEventListener('resize', resize);
    if (window.ResizeObserver) { try { new ResizeObserver(resize).observe(canvas); } catch (_) {} } }
  return { init };
})();

/* ----------------------------------------------------------------------
   导航 / 屏幕管理
---------------------------------------------------------------------- */
const screens = {};
const Nav = {
  stack: [{ name: 'globe', ctx: null }],
  current() { return this.stack[this.stack.length - 1]; },
  _activate(name) {
    document.querySelectorAll('.screen').forEach(s =>
      s.classList.toggle('is-active', s.dataset.screen === name));
  },
  _exit(entry) { const m = screens[entry.name]; if (m && m.onExit) m.onExit(); },
  _enter(entry) { const m = screens[entry.name]; if (m && m.onEnter) m.onEnter(entry.ctx); },
  go(name, ctx) {
    this._exit(this.current());
    const e = { name, ctx }; this.stack.push(e);
    this._activate(name); this._enter(e);
  },
  replace(name, ctx) {
    this._exit(this.current()); this.stack.pop();
    const e = { name, ctx }; this.stack.push(e);
    this._activate(name); this._enter(e);
  },
  back() {
    if (this.stack.length <= 1) return;
    this._exit(this.stack.pop());
    const e = this.current();
    this._activate(e.name); this._enter(e);
  },
};

/* ----------------------------------------------------------------------
   地球仪
---------------------------------------------------------------------- */
const Globe = (function () {
  const canvas = $('#globe');
  let ctx, w = 0, h = 0, dpr = 1, scale = 0, baseScale = 0;
  let rotation = [-105, -34];            // 默认：中国及周边
  let projection, path, graticule, sphere, features, borders;
  let hovered = null;
  let running = false, rafId = null, lastTs = 0, lastInteract = 0;
  let pendingMouse = null, anim = null;
  const ptr = { down: false, dragging: false, sx: 0, sy: 0, lx: 0, ly: 0, t: 0, id: null };

  // 真实地球的配色：海洋、陆地（按是否留有回忆变暖金）
  const COL = { land: '#3f5f43', landHi: '#557a57', vis: '#9a7330', visHi: '#b78b3d' };

  function init() {
    ctx = canvas.getContext('2d');
    const topo = window.WORLD_TOPO;
    features = topojson.feature(topo, topo.objects.countries).features;
    borders = topojson.mesh(topo, topo.objects.countries, (a, b) => a !== b);
    sphere = { type: 'Sphere' };
    graticule = d3.geoGraticule10();
    projection = d3.geoOrthographic().clipAngle(90).precision(0.4);
    path = d3.geoPath(projection, ctx);
    resize();
    bindPointer();
    window.addEventListener('resize', resize);
    if (window.ResizeObserver) {
      try { new ResizeObserver(() => { resize(); render(); }).observe(canvas); } catch (_) {}
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop();
      else if (Nav.current().name === 'globe') start();
    });
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    w = r.width || window.innerWidth; h = r.height || window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    baseScale = Math.min(w, h) * 0.46;
    if (!scale) scale = baseScale;
    projection.translate([w / 2, h / 2]).scale(scale).rotate(rotation);
  }

  function visible(coord) {
    return d3.geoDistance(coord, [-rotation[0], -rotation[1]]) < Math.PI / 2;
  }
  function colorFor(f) {
    const v = state.visitedCountries.has(isoOf(f));
    if (f === hovered) return v ? COL.visHi : COL.landHi;
    return v ? COL.vis : COL.land;
  }

  function render() {
    const cx = w / 2, cy = h / 2;
    ctx.clearRect(0, 0, w, h);

    // 大气光晕
    const atmo = ctx.createRadialGradient(cx, cy, scale * 0.96, cx, cy, scale * 1.22);
    atmo.addColorStop(0, 'rgba(120,170,240,0.22)');
    atmo.addColorStop(1, 'rgba(120,170,240,0)');
    ctx.fillStyle = atmo;
    ctx.beginPath(); ctx.arc(cx, cy, scale * 1.22, 0, 6.2832); ctx.fill();

    // 海洋（球面渐变，光源偏左上）
    ctx.beginPath(); path(sphere);
    const sea = ctx.createRadialGradient(cx - scale * 0.34, cy - scale * 0.38, scale * 0.08, cx, cy, scale * 1.06);
    sea.addColorStop(0, '#3b76b8');
    sea.addColorStop(0.5, '#1f4f86');
    sea.addColorStop(1, '#0c2c54');
    ctx.fillStyle = sea; ctx.fill();

    // 经纬网
    ctx.beginPath(); path(graticule);
    ctx.strokeStyle = 'rgba(200,222,255,0.07)'; ctx.lineWidth = 0.6; ctx.stroke();

    // 国家陆地
    for (const f of features) { ctx.beginPath(); path(f); ctx.fillStyle = colorFor(f); ctx.fill(); }

    // 国界
    ctx.beginPath(); path(borders);
    ctx.strokeStyle = 'rgba(14,28,20,0.45)'; ctx.lineWidth = 0.5; ctx.stroke();

    // 悬停高亮
    if (hovered) {
      ctx.beginPath(); path(hovered);
      ctx.strokeStyle = 'rgba(243,212,138,0.95)'; ctx.lineWidth = 1.5; ctx.stroke();
    }

    // 已点亮国家的微光
    for (const f of features) {
      if (!state.visitedCountries.has(isoOf(f))) continue;
      const c = d3.geoCentroid(f); if (!visible(c)) continue;
      const p = projection(c); if (!p) continue;
      const g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], 9);
      g.addColorStop(0, 'rgba(243,212,138,0.95)'); g.addColorStop(1, 'rgba(243,212,138,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p[0], p[1], 9, 0, 6.2832); ctx.fill();
    }

    // 球面高光（左上方）
    const spec = ctx.createRadialGradient(cx - scale * 0.42, cy - scale * 0.46, 0, cx - scale * 0.42, cy - scale * 0.46, scale * 0.9);
    spec.addColorStop(0, 'rgba(255,255,255,0.16)');
    spec.addColorStop(0.5, 'rgba(255,255,255,0)');
    ctx.fillStyle = spec; ctx.beginPath(); ctx.arc(cx, cy, scale, 0, 6.2832); ctx.fill();

    // 边缘暗角（球体感）
    const vig = ctx.createRadialGradient(cx, cy, scale * 0.55, cx, cy, scale * 1.02);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = vig; ctx.beginPath(); ctx.arc(cx, cy, scale, 0, 6.2832); ctx.fill();

    // 球缘 + 装饰金环（天象仪）
    ctx.beginPath(); path(sphere);
    ctx.strokeStyle = 'rgba(231,177,90,0.4)'; ctx.lineWidth = 1.1; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, scale * 1.12, 0, 6.2832);
    ctx.strokeStyle = 'rgba(231,177,90,0.16)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.save(); ctx.translate(cx, cy);
    ctx.strokeStyle = 'rgba(231,177,90,0.3)'; ctx.lineWidth = 1;
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * 6.2832, r0 = scale * 1.12, r1 = scale * (i % 6 === 0 ? 1.16 : 1.14);
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.stroke();
    }
    ctx.restore();
  }

  function loop(ts) {
    if (!running) return;
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0;
    lastTs = ts;
    if (anim) {
      const p = Math.min(1, (ts - anim.start) / anim.dur), e = ease(p);
      rotation[0] = anim.f0 + (anim.t0 - anim.f0) * e;
      rotation[1] = anim.f1 + (anim.t1 - anim.f1) * e;
      scale = anim.fs + (anim.ts - anim.fs) * e;
      projection.rotate(rotation).scale(scale);
      if (p >= 1) { const done = anim.done; anim = null; render(); done(); return; }
    } else {
      if (pendingMouse && !ptr.dragging) { hoverAt(pendingMouse.x, pendingMouse.y); pendingMouse = null; }
      if (!ptr.dragging && (ts - lastInteract > 2500)) {
        rotation[0] = (rotation[0] + dt * 4) % 360;
        projection.rotate(rotation);
      }
    }
    render();
    rafId = requestAnimationFrame(loop);
  }
  function start() { if (running) return; running = true; lastTs = 0; rafId = requestAnimationFrame(loop); }
  function stop() { running = false; if (rafId) cancelAnimationFrame(rafId); rafId = null; }

  function hoverAt(x, y) {
    const cx = w / 2, cy = h / 2;
    let found = null;
    if (Math.hypot(x - cx, y - cy) <= scale) {
      const inv = projection.invert([x, y]);
      if (inv) for (const f of features) if (d3.geoContains(f, inv)) { found = f; break; }
    }
    setHover(found);
  }
  function setHover(f) {
    if (f === hovered) return;
    hovered = f;
    canvas.style.cursor = f ? 'pointer' : 'grab';
    updateLabel();
  }
  function updateLabel() {
    const label = $('#globe-label');
    if (!hovered) { label.classList.remove('show'); return; }
    const m = metaOf(hovered);
    const zh = (m && m.zh) || (hovered.properties && hovered.properties.name) || '未知之地';
    const en = (m && m.en) || (hovered.properties && hovered.properties.name) || '';
    const iso = m && m.iso2;
    let cnt = 0;
    if (iso) for (const r of (regionsByIso.get(iso) || [])) if (state.visitedRegions.has(r.properties.rid)) cnt++;
    label.innerHTML = `<div class="gl-zh">${escapeHtml(zh)}</div>` +
      `<div class="gl-en">${escapeHtml(en)}</div>` +
      (cnt ? `<div class="gl-cnt">已点亮 ${cnt} 处足迹</div>` : '');
    label.classList.add('show');
  }

  function pickAt(x, y) {
    const cx = w / 2, cy = h / 2;
    if (Math.hypot(x - cx, y - cy) > scale) return null;
    const inv = projection.invert([x, y]); if (!inv) return null;
    for (const f of features) if (d3.geoContains(f, inv)) return f;
    return null;
  }

  function fly(f) {
    const c = d3.geoCentroid(f);
    let t0 = -c[0];
    while (t0 - rotation[0] > 180) t0 -= 360;
    while (t0 - rotation[0] < -180) t0 += 360;
    const a = {
      f0: rotation[0], f1: rotation[1], fs: scale,
      t0, t1: -c[1], ts: baseScale * 2.15,
      start: performance.now(), dur: 820,
      done: () => Nav.go('country', { feature: f }),
    };
    anim = a;
    setTimeout(() => { if (anim === a) { anim = null; Nav.go('country', { feature: f }); } }, a.dur + 300);
  }

  function bindPointer() {
    canvas.addEventListener('pointerdown', e => {
      ptr.down = true; ptr.dragging = false;
      ptr.sx = e.offsetX; ptr.sy = e.offsetY; ptr.lx = e.offsetX; ptr.ly = e.offsetY;
      ptr.t = performance.now(); ptr.id = e.pointerId;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      lastInteract = performance.now();
      const hint = $('#globe-hint'); if (hint) hint.classList.add('hidden');
    });
    canvas.addEventListener('pointermove', e => {
      if (ptr.down) {
        if (!ptr.dragging && Math.hypot(e.offsetX - ptr.sx, e.offsetY - ptr.sy) > 5) {
          ptr.dragging = true; canvas.style.cursor = 'grabbing'; setHover(null);
        }
        if (ptr.dragging) {
          const k = 0.32 * (baseScale / scale);
          rotation[0] += (e.offsetX - ptr.lx) * k;
          rotation[1] = Math.max(-89, Math.min(89, rotation[1] - (e.offsetY - ptr.ly) * k));
          projection.rotate(rotation);
          ptr.lx = e.offsetX; ptr.ly = e.offsetY; lastInteract = performance.now();
        }
      } else {
        pendingMouse = { x: e.offsetX, y: e.offsetY };
      }
    });
    function end() {
      if (!ptr.down) return;
      ptr.down = false;
      try { canvas.releasePointerCapture(ptr.id); } catch (_) {}
      if (!ptr.dragging && performance.now() - ptr.t < 500) {
        const f = pickAt(ptr.sx, ptr.sy);
        if (f) { setHover(null); fly(f); }
      }
      ptr.dragging = false; canvas.style.cursor = 'grab';
      lastInteract = performance.now();
    }
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', () => { if (!ptr.down) { pendingMouse = null; setHover(null); } });
  }

  function updateFoot() {
    const foot = $('#globe-foot');
    const k = state.visitedCountries.size, c = state.visitedRegions.size;
    foot.innerHTML = c
      ? `已点亮 <b>${k}</b> 国 <span class="dot"></span> <b>${c}</b> 处`
      : `点亮你走过的每一寸土地`;
  }

  return {
    init,
    updateFoot,
    featureByIso(iso) { return features.find(f => isoOf(f) === iso); },
    featuresByIso(iso) { return features.filter(f => isoOf(f) === iso); },
    onEnter() {
      resize();
      scale = baseScale; projection.scale(scale).rotate(rotation);
      canvas.style.cursor = 'grab';
      lastInteract = performance.now();
      updateFoot(); render(); start();
    },
    onExit() { stop(); setHover(null); },
  };
})();

/* ----------------------------------------------------------------------
   国家 · 行政区地图（省 / 州），支持以光标为中心缩放
---------------------------------------------------------------------- */
const Country = (function () {
  const stage = $('#country-stage'), tip = $('#city-tip');
  let feature = null, iso = null, svg = null, zoomRoot = null, marks = [], regions = [], zoom = null;
  // 低饱和的“大地色”调色板（避免浮夸）
  const PALETTE = ['#4f6b86', '#6a6a86', '#7c7560', '#577a6b', '#86705f', '#5f7c86',
                   '#7a6076', '#6f8466', '#8a6a64', '#647686', '#7d7a52', '#566f7a'];

  function onEnter(ctx) {
    feature = ctx.feature;
    const m = metaOf(feature);
    iso = m ? m.iso2 : null;
    $('#country-title').textContent = (m && m.zh) || (feature.properties && feature.properties.name) || '未知之地';
    build();
    updateNote();
  }
  function onExit() { stage.innerHTML = ''; svg = null; zoomRoot = null; marks = []; hideTip(); }

  function getRegions() {
    let rs = (iso && regionsByIso.get(iso)) ? regionsByIso.get(iso).slice() : [];
    if (!rs.length) {
      const m = metaOf(feature);
      rs = [{
        type: 'Feature',
        properties: { iso2: iso || '', zh: (m && m.zh) || (feature.properties && feature.properties.name) || '此地', en: '', rid: 'C' + feature.id },
        geometry: feature.geometry, _c: d3.geoCentroid(feature),
      }];
    }
    return rs;
  }

  function updateNote() {
    const v = regions.filter(r => state.visitedRegions.has(r.properties.rid)).length;
    $('#country-note').textContent = regions.length ? `${regions.length} 处 · 已点亮 ${v}` : '';
  }

  function colorAssign() {
    // 按质心排序后循环取色，使相邻板块尽量不同色
    const order = regions.map((r, i) => i).sort((a, b) => {
      const ca = regions[a]._c || [0, 0], cb = regions[b]._c || [0, 0];
      return ca[0] - cb[0] || ca[1] - cb[1];
    });
    const colorOf = new Array(regions.length);
    order.forEach((idx, k) => { colorOf[idx] = PALETTE[k % PALETTE.length]; });
    return colorOf;
  }

  function build() {
    stage.innerHTML = '';
    const w = stage.clientWidth || window.innerWidth;
    const h = stage.clientHeight || (window.innerHeight - 60);
    regions = getRegions();
    // 取景以“国家真实轮廓”为准（与地球上的国形一致），避免被海外领地 / 南海诸岛等
    // 远点拉得过小；中国额外纳入台湾，确保台湾省始终可见。
    const outline = Globe.featuresByIso(iso);
    const fitFC = (outline && outline.length)
      ? { type: 'FeatureCollection', features: outline }
      : { type: 'FeatureCollection', features: regions };
    const c = d3.geoCentroid(fitFC);
    const proj = d3.geoMercator().rotate([-c[0], 0]);
    const pad = Math.max(36, Math.min(w, h) * 0.09);
    try { proj.fitExtent([[pad, pad], [w - pad, h - pad]], fitFC); }
    catch (e) { proj.scale(160).center(c).translate([w / 2, h / 2]); }
    const pathGen = d3.geoPath(proj);
    const colorOf = colorAssign();

    svg = S('svg', { viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'xMidYMid meet' });

    const defs = S('defs');
    const grad = S('linearGradient', { id: 'flagGold', x1: '0', y1: '0', x2: '1', y2: '0.4' });
    grad.appendChild(S('stop', { offset: '0', 'stop-color': '#f7e0ad' }));
    grad.appendChild(S('stop', { offset: '1', 'stop-color': '#e09a3d' }));
    defs.appendChild(grad);
    const rg = S('radialGradient', { id: 'cityGlow' });
    rg.appendChild(S('stop', { offset: '0', 'stop-color': 'rgba(231,177,90,0.85)' }));
    rg.appendChild(S('stop', { offset: '1', 'stop-color': 'rgba(231,177,90,0)' }));
    defs.appendChild(rg);
    svg.appendChild(defs);

    // 缩放层（板块随缩放变大）
    zoomRoot = S('g', { class: 'zoom-root' });
    const regionsG = S('g', { class: 'regions' });
    regions.forEach((r, i) => {
      const d = pathGen(r) || '';
      const p = S('path', { d, class: 'region' + (state.visitedRegions.has(r.properties.rid) ? ' on' : '') });
      p.style.fill = colorOf[i];
      p.dataset.rid = r.properties.rid;
      regionsG.appendChild(p);
    });
    zoomRoot.appendChild(regionsG);
    svg.appendChild(zoomRoot);

    // 标记层（旗帜 + 区域名，缩放时保持原始大小、随位置散开）
    const marksRoot = S('g', { class: 'marks' });
    marks = [];
    regions.forEach((r, i) => {
      const cen = r._c || d3.geoCentroid(r);
      const pt = proj(cen);
      if (!pt || !isFinite(pt[0]) || !isFinite(pt[1])) return;
      const g = makeMark(r, i);
      g._base = [pt[0], pt[1]];
      g.setAttribute('transform', `translate(${pt[0].toFixed(1)},${pt[1].toFixed(1)})`);
      marksRoot.appendChild(g);
      marks.push(g);
    });
    svg.appendChild(marksRoot);

    stage.appendChild(svg);

    // 以光标为中心缩放 / 平移
    zoom = d3.zoom().scaleExtent([1, 16]).translateExtent([[0, 0], [w, h]])
      .filter(ev => (!ev.ctrlKey || ev.type === 'wheel') && !ev.button)
      .on('zoom', ev => {
        const t = ev.transform;
        zoomRoot.setAttribute('transform', t.toString());
        for (const g of marks) {
          const b = g._base;
          g.setAttribute('transform', `translate(${(t.x + b[0] * t.k).toFixed(1)},${(t.y + b[1] * t.k).toFixed(1)})`);
        }
      });
    d3.select(svg).call(zoom).on('dblclick.zoom', null);

    bindEvents();
  }

  function makeMark(r, i) {
    const rid = r.properties.rid;
    const on = state.visitedRegions.has(rid);
    const g = S('g', { class: 'mark' + (on ? ' on' : '') });
    g.dataset.rid = rid;
    g.appendChild(S('circle', { class: 'hit', cx: 0, cy: -8, r: 15 }));
    g.appendChild(S('circle', { class: 'glow', cx: 0, cy: 0, r: 9, fill: 'url(#cityGlow)' }));
    g.appendChild(S('line', { class: 'pole', x1: 0, y1: 2, x2: 0, y2: -22 }));
    g.appendChild(S('circle', { class: 'knob', cx: 0, cy: -22, r: 1.8 }));
    const cloth = S('g', { class: 'cloth' });
    cloth.style.animationDelay = (-(i % 9) * 0.37) + 's';
    cloth.appendChild(S('path', { class: 'cloth-fill', d: 'M0,-21.5 L14,-20.8 Q17,-17 14,-13.5 L0,-14 Z' }));
    g.appendChild(cloth);
    const t = S('text', { class: 'r-name', x: 0, y: 15 });
    t.textContent = r.properties.zh;
    g.appendChild(t);
    return g;
  }

  function regionFromEvent(e) {
    const mark = e.target.closest('.mark');
    if (mark) return regionByRid.get(mark.dataset.rid);
    const reg = e.target.closest('.region');
    if (reg) return regionByRid.get(reg.dataset.rid);
    return null;
  }
  function descriptor(r) {
    return { rid: r.properties.rid, name: r.properties.zh, iso2: r.properties.iso2 };
  }
  function bindEvents() {
    let downX = 0, downY = 0;
    svg.addEventListener('pointerdown', e => { downX = e.clientX; downY = e.clientY; });
    svg.addEventListener('click', e => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return; // 拖动平移，不算点击
      const r = regionFromEvent(e);
      if (r) Nav.go('moments', { region: descriptor(r) });
    });
    svg.addEventListener('pointermove', e => {
      const r = regionFromEvent(e);
      if (r) showTip(r, e); else hideTip();
    });
    svg.addEventListener('pointerleave', hideTip);
  }
  function showTip(r, e) {
    const on = state.visitedRegions.has(r.properties.rid);
    tip.innerHTML = `<b>${escapeHtml(r.properties.zh)}</b><small>${on ? '已点亮' : '未记录'}</small>`;
    tip.style.left = e.clientX + 'px';
    tip.style.top = e.clientY + 'px';
    tip.classList.add('show');
  }
  function hideTip() { tip.classList.remove('show'); }

  return { onEnter, onExit };
})();

/* ----------------------------------------------------------------------
   旅行点滴（卡片列表）
---------------------------------------------------------------------- */
const Moments = (function () {
  const list = $('#moments-list');
  let region = null, entries = [], editing = false, urls = [];

  function revoke() { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; }
  function firstImage(en) { return (en.media || []).find(m => m.type === 'image'); }
  function hasVideo(en) { return (en.media || []).some(m => m.type === 'video'); }

  function onEnter(ctx) {
    region = ctx.region; editing = false;
    const b = $('#btn-edit'); b.classList.remove('active'); b.textContent = '编辑';
    render();
  }
  function onExit() { revoke(); }

  async function render() {
    revoke();
    $('#moments-title').textContent = region.name;
    list.classList.toggle('editing', editing);
    let data = [];
    try { data = await DB.getByRegion(region.rid); } catch (e) { console.error(e); }
    data.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
    entries = data;

    if (!entries.length) {
      list.classList.add('is-empty');
      list.innerHTML =
        `<div class="empty"><div class="empty-art">🧭</div>` +
        `<h3>这里还没有故事</h3>` +
        `<p>点击右上角 <span class="hl">＋ 新建</span>，<br>写下你在「${escapeHtml(region.name)}」的第一段回忆。</p></div>`;
      return;
    }
    list.classList.remove('is-empty');
    list.innerHTML = '';
    entries.forEach((en, i) => list.appendChild(makeCard(en, i)));
  }

  function makeCard(en, idx) {
    const card = el('article', 'card'); card.dataset.id = en.id;
    card.style.animationDelay = (idx * 0.05) + 's';

    const media = el('div', 'card-media');
    const img = firstImage(en);
    if (img) {
      const im = document.createElement('img');
      const u = URL.createObjectURL(img.blob); urls.push(u);
      im.src = u; im.alt = ''; im.loading = 'lazy';
      media.appendChild(im);
    } else {
      media.appendChild(el('div', 'ph', hasVideo(en) ? '🎞' : '✎'));
    }
    const imgCount = (en.media || []).filter(m => m.type === 'image').length;
    if (imgCount > 1) media.appendChild(el('div', 'badge', `${imgCount} 张`));
    else if (hasVideo(en)) media.appendChild(el('div', 'badge', '影像'));
    card.appendChild(media);

    const body = el('div', 'card-body');
    body.appendChild(el('div', 'card-date', fmtDate(en.date)));
    const st = el('div', 'card-stars'); st.innerHTML = starsHTML(en.rating); body.appendChild(st);
    if (en.text && en.text.trim()) body.appendChild(el('p', 'card-snippet', en.text.trim()));
    card.appendChild(body);

    const act = el('div', 'card-actions');
    const be = el('button', 'c-edit', '✎'); be.title = '编辑';
    const bd = el('button', 'c-del', '🗑'); bd.title = '删除';
    act.appendChild(be); act.appendChild(bd);
    card.appendChild(act);

    card.addEventListener('click', () => { if (!editing) Nav.go('viewer', { entry: en, region }); });
    be.addEventListener('click', ev => { ev.stopPropagation(); Nav.go('editor', { region, entry: en }); });
    bd.addEventListener('click', async ev => {
      ev.stopPropagation();
      const ok = await Modal.confirm({ title: '删除这篇回忆？', text: '删除后将无法恢复。', ok: '删除', cancel: '保留' });
      if (!ok) return;
      try { await DB.del(en.id); } catch (e) { console.error(e); }
      await refreshVisited(); render();
    });
    return card;
  }

  function toggleEdit() {
    if (!region || !entries.length) return;
    editing = !editing;
    const b = $('#btn-edit');
    b.classList.toggle('active', editing);
    b.textContent = editing ? '完成' : '编辑';
    list.classList.toggle('editing', editing);
  }

  return { onEnter, onExit, getRegion: () => region, toggleEdit };
})();

/* ----------------------------------------------------------------------
   编辑器（新建 / 编辑）
---------------------------------------------------------------------- */
const Editor = (function () {
  const elDate = $('#ed-date'), elText = $('#ed-text'), elStars = $('#ed-stars'),
        elThumbs = $('#ed-thumbs'), elFiles = $('#ed-files'), elMsg = $('#ed-msg'), elTitle = $('#editor-title');
  let region = null, entry = null, rating = 0, dirty = false, media = [];

  function onEnter(ctx) {
    region = ctx.region; entry = ctx.entry || null; dirty = false; media = []; elMsg.textContent = '';
    elTitle.textContent = entry ? '编辑 · 旅行点滴' : `新建 · ${region.name}`;
    if (entry) {
      elDate.value = entry.date || todayStr();
      rating = entry.rating || 0;
      elText.value = entry.text || '';
      media = (entry.media || []).map(m => ({ id: m.id || uuid(), type: m.type, name: m.name, mime: m.mime || (m.blob && m.blob.type) || 'application/octet-stream', blob: m.blob }));
    } else {
      elDate.value = todayStr(); rating = 0; elText.value = '';
    }
    renderStars(); renderThumbs();
  }
  function onExit() { media.forEach(m => { if (m._url) URL.revokeObjectURL(m._url); }); }

  function renderStars() {
    elStars.innerHTML = '';
    for (let i = 1; i <= 5; i++) {
      const s = el('span', 'star' + (i <= rating ? ' on' : ''), '★');
      s.dataset.v = i; s.setAttribute('role', 'radio'); s.setAttribute('aria-checked', i <= rating);
      s.addEventListener('mouseenter', () => preview(i));
      s.addEventListener('mouseleave', restoreStars);
      s.addEventListener('click', () => { rating = (rating === i) ? 0 : i; dirty = true; renderStars(); });
      elStars.appendChild(s);
    }
  }
  function preview(v) {
    Array.from(elStars.children).forEach((s, i) => {
      s.classList.toggle('preview', i + 1 <= v);
      s.classList.toggle('on', false);
    });
  }
  function restoreStars() {
    Array.from(elStars.children).forEach((s, i) => {
      s.classList.remove('preview');
      s.classList.toggle('on', i + 1 <= rating);
    });
  }

  function renderThumbs() {
    elThumbs.innerHTML = '';
    media.forEach((m, idx) => {
      if (!m._url) m._url = URL.createObjectURL(m.blob);
      const t = el('div', 'thumb');
      if (m.type === 'video') {
        const v = document.createElement('video');
        v.src = m._url; v.muted = true; v.playsInline = true; v.preload = 'metadata';
        t.appendChild(v); t.appendChild(el('div', 'v-badge', '影像'));
      } else {
        const im = document.createElement('img'); im.src = m._url; t.appendChild(im);
      }
      const rm = el('button', 'rm', '✕');
      rm.addEventListener('click', () => {
        if (m._url) URL.revokeObjectURL(m._url);
        media.splice(idx, 1); dirty = true; renderThumbs();
      });
      t.appendChild(rm);
      elThumbs.appendChild(t);
    });
  }

  async function save() {
    const date = elDate.value;
    const text = elText.value.trim();
    if (!date) { elMsg.textContent = '请先选择日期。'; return; }
    if (!rating && !text && media.length === 0) {
      elMsg.textContent = '请至少填写评分、文字，或添加一张照片 / 视频。'; return;
    }
    const now = Date.now();
    const rec = {
      id: entry ? entry.id : ('e' + now + Math.random().toString(36).slice(2, 7)),
      regionId: region.rid, regionName: region.name, iso2: region.iso2,
      date, rating, text,
      media: media.map(m => ({ id: m.id || uuid(), type: m.type, name: m.name, mime: m.mime || (m.blob && m.blob.type) || 'application/octet-stream', blob: m.blob })),
      createdAt: entry ? entry.createdAt : now, updatedAt: now,
    };
    try { await DB.put(rec); }
    catch (err) { elMsg.textContent = '保存失败：' + ((err && err.message) || err); return; }
    await refreshVisited();
    Nav.back();
  }
  async function cancel() {
    if (dirty) {
      const ok = await Modal.confirm({ title: '确定要取消吗？', text: '所填写的内容将不会被保存。', ok: '确认取消', cancel: '继续编辑' });
      if (!ok) return;
    }
    Nav.back();
  }

  function bind() {
    elFiles.addEventListener('change', e => {
      const files = Array.from(e.target.files || []);
      for (const f of files) media.push({ id: uuid(), type: f.type.indexOf('video') === 0 ? 'video' : 'image', name: f.name, mime: f.type || 'application/octet-stream', blob: f });
      if (files.length) dirty = true;
      elFiles.value = '';
      renderThumbs();
    });
    elText.addEventListener('input', () => { dirty = true; });
    elDate.addEventListener('input', () => { dirty = true; });
    $('#ed-save').addEventListener('click', save);
    $('#ed-cancel').addEventListener('click', cancel);
  }

  return { onEnter, onExit, bind, cancel };
})();

/* ----------------------------------------------------------------------
   查看单篇
---------------------------------------------------------------------- */
const Viewer = (function () {
  let entry = null, region = null, urls = [];
  function onEnter(ctx) {
    entry = ctx.entry; region = ctx.region;
    $('#vw-date').textContent = fmtDate(entry.date);
    $('#vw-stars').innerHTML = starsHTML(entry.rating);
    $('#vw-text').textContent = entry.text || '';
    const md = $('#vw-media'); md.innerHTML = ''; revoke();
    (entry.media || []).forEach(m => {
      const u = URL.createObjectURL(m.blob); urls.push(u);
      if (m.type === 'video') {
        const v = document.createElement('video'); v.src = u; v.controls = true; v.playsInline = true; v.preload = 'metadata';
        md.appendChild(v);
      } else {
        const im = document.createElement('img'); im.src = u; im.alt = '';
        im.addEventListener('click', () => window.open(u, '_blank'));
        md.appendChild(im);
      }
    });
  }
  function revoke() { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; }
  function onExit() { revoke(); }
  function edit() { Nav.replace('editor', { region, entry }); }
  return { onEnter, onExit, edit };
})();

/* ----------------------------------------------------------------------
   设置 · 备份（导出 / 导入）· 云同步地址
---------------------------------------------------------------------- */
const Settings = (function () {
  const modal = $('#settings'), apiInput = $('#set-api'), fileInput = $('#set-file'), msg = $('#set-msg');

  function open() { apiInput.value = Sync.getBase(); msg.textContent = ''; modal.classList.add('show'); modal.setAttribute('aria-hidden', 'false'); }
  function close() { modal.classList.remove('show'); modal.setAttribute('aria-hidden', 'true'); }

  function blobToDataURL(blob) {
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('read')); r.readAsDataURL(blob); });
  }
  function download(blob, name) {
    const u = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 4000);
  }

  async function exportAll() {
    msg.textContent = '正在导出…';
    const entries = [];
    for (const e of await DB.getAll()) {
      if (e.deleted) continue;
      const media = [];
      for (const m of (e.media || [])) if (m.blob) media.push({ id: m.id, type: m.type, name: m.name, mime: m.mime, data: await blobToDataURL(m.blob) });
      entries.push({ id: e.id, regionId: e.regionId, regionName: e.regionName, iso2: e.iso2, date: e.date, rating: e.rating, text: e.text, media, createdAt: e.createdAt, updatedAt: e.updatedAt });
    }
    download(new Blob([JSON.stringify({ app: 'wanderlight', version: 1, exportedAt: Date.now(), entries })], { type: 'application/json' }), `环宇拾光-备份-${todayStr()}.json`);
    msg.textContent = `已导出 ${entries.length} 条回忆到下载文件。`;
  }

  async function importFile(file) {
    msg.textContent = '正在导入…';
    let data;
    try { data = JSON.parse(await file.text()); } catch (_) { msg.textContent = '文件无法解析。'; return; }
    let n = 0;
    for (const e of ((data && data.entries) || [])) {
      if (!e || !e.id) continue;
      const media = [];
      for (const m of (e.media || [])) {
        try { media.push({ id: m.id || uuid(), type: m.type, name: m.name, mime: m.mime, blob: await (await fetch(m.data)).blob() }); } catch (_) {}
      }
      await DB.put({ id: e.id, regionId: e.regionId, regionName: e.regionName, iso2: e.iso2, date: e.date, rating: e.rating, text: e.text, media, createdAt: e.createdAt || Date.now(), updatedAt: e.updatedAt || Date.now() });
      n++;
    }
    await refreshVisited();
    const cur = Nav.current();
    if (cur.name === 'moments') { try { Moments.onEnter(cur.ctx); } catch (_) {} }
    if (cur.name === 'globe') { try { Globe.updateFoot(); } catch (_) {} }
    msg.textContent = `已导入 ${n} 条回忆。`;
  }

  function bind() {
    const pill = $('#sync-status');
    if (pill) { pill.style.pointerEvents = 'auto'; pill.style.cursor = 'pointer'; pill.title = '设置 · 备份 · 云同步'; pill.addEventListener('click', open); }
    $('#set-close').addEventListener('click', close);
    modal.addEventListener('click', e => { if (e.target === modal) close(); });
    $('#set-save').addEventListener('click', () => { Sync.setBackend(apiInput.value); msg.textContent = '已保存，正在连接…'; });
    $('#set-export').addEventListener('click', () => exportAll().catch(err => { msg.textContent = '导出失败：' + err.message; }));
    $('#set-import').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', e => { const f = e.target.files && e.target.files[0]; if (f) importFile(f).catch(err => { msg.textContent = '导入失败：' + err.message; }); fileInput.value = ''; });
  }

  return { bind };
})();

/* ----------------------------------------------------------------------
   启动
---------------------------------------------------------------------- */
async function boot() {
  if (!window.d3 || !window.topojson || !window.WORLD_TOPO || !window.ADMIN1_TOPO) {
    document.body.innerHTML = '<div style="color:#eef1f8;font-family:sans-serif;padding:40px;line-height:1.8">' +
      '数据未能加载。请通过随附的本地服务器运行本应用（见 README）。</div>';
    return;
  }
  Stars.init();
  Globe.init();

  // 台湾省 / 香港 / 澳门 属于中国：地球上点击台湾岛即进入中国地图
  const tw = Globe.featureByIso('TW');
  if (tw) COUNTRY_META[normId(tw.id)] = { iso2: 'CN', en: 'China', zh: '中国' };

  screens.globe = Globe;
  screens.country = Country;
  screens.moments = Moments;
  screens.editor = Editor;
  screens.viewer = Viewer;

  document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', () => Nav.back()));
  $('#btn-new').addEventListener('click', () => { const r = Moments.getRegion(); if (r) Nav.go('editor', { region: r, entry: null }); });
  $('#btn-edit').addEventListener('click', () => Moments.toggleEdit());
  $('#vw-edit').addEventListener('click', () => Viewer.edit());
  Editor.bind();
  Settings.bind();

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const n = Nav.current().name;
    if (n === 'editor') Editor.cancel();
    else if (n !== 'globe') Nav.back();
  });

  try { await DB.open(); await refreshVisited(); }
  catch (err) { console.warn('IndexedDB 不可用，回忆将无法持久化：', err); }

  // 调试句柄（便于自动化检查；对正常使用无副作用）
  window.WL = { Nav, Globe, DB, state, refreshVisited, regionsByIso, regionByRid, COUNTRY_META, Sync, API };

  Globe.onEnter();
  Sync.init();   // 启动数据同步（离线优先，失败不影响本地使用）
  setTimeout(() => {
    const b = $('#boot'); if (!b) return;
    b.classList.add('gone');
    setTimeout(() => { if (b.parentNode) b.parentNode.removeChild(b); }, 1000);
  }, 950);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

})();
