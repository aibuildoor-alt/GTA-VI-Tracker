(() => {
  'use strict';

  const CFG = window.MAP_CONFIG;
  const SRC = CFG.source;
  const U = 1024; // source map units: 1024 square, x east, y south

  // ---------- coordinates ----------
  // The 1024-unit square is mapped onto the whole Web-Mercator square so the source's
  // tile grid (4x4 tiles at its zoom 0) lines up with MapLibre's grid at zoom 2.
  const toLL = (x, y) => [(x / U) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / U))) * 180) / Math.PI];
  const fromLL = ({ lng, lat }) => [
    ((lng + 180) / 360) * U,
    ((1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2) * U
  ];
  const gameXY = (x, y) => [Math.round(x * 32 - 16384), Math.round(16384 - y * 32)];

  // ---------- storage ----------
  const P = 'gta6map2.';
  const store = {
    get(k, d) { try { const v = localStorage.getItem(P + k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(P + k, JSON.stringify(v)); } catch { /* storage unavailable */ } }
  };

  const state = {
    collected: new Set(store.get('collected', [])),
    visible: new Set(store.get('visible', CFG.featured.filter(f => !f.off).map(f => f.id).concat('mine'))),
    hiddenTypes: new Set(store.get('hiddenTypes', [])), // "category|type" pairs switched off inside a category
    size: store.get('size', 1),
    spoilers: store.get('spoilers', false),
    custom: store.get('custom', []),
    // 'all' | 'todo' (not collected yet) | 'done' (collected only); migrates the old "Hide collected" switch
    show: store.get('show', store.get('hideCollected', false) ? 'todo' : 'all'),
    showLabels: store.get('showLabels', true),
    tiles: store.get('tileStyle', CFG.defaultTiles),
    openGroups: new Set(store.get('openGroups', [])),
    query: '',
    addMode: false
  };
  const saveVisible = () => store.set('visible', [...state.visible]);

  const $ = s => document.querySelector(s);
  $('#src-link').href = CFG.sourceRepo;

  // ---------- map ----------
  const STYLES = CFG.tileStyles;
  if (!STYLES[state.tiles]) state.tiles = CFG.defaultTiles;

  // MapLibre asks for "gta6tiles://<style>/{z}/{x}/{y}"; this loader maps that onto the real tile set
  // (MapLibre zoom z == tile-set zoom z-2, because the world is 4x4 tiles at the tile set's zoom 0)
  // and tries the primary URL, a retry, then the fallback URL.
  const fill = (tpl, z, x, y) => tpl.replace(/\{z\}/g, String(z)).replace('{x}', x).replace('{y}', y);
  maplibregl.addProtocol('gta6tiles', async (params, abort) => {
    const [key, z, x, y] = params.url.replace('gta6tiles://', '').split('/');
    const st = STYLES[key];
    if (!st) throw new Error('Unknown tile style ' + key);
    const urls = [fill(st.url, z - 2, x, y)];
    urls.push(st.fallback ? fill(st.fallback, z - 2, x, y) : urls[0]);
    let lastErr;
    for (const u of urls) {
      try {
        const r = await fetch(u, { signal: abort.signal });
        if (r.ok) return { data: await r.arrayBuffer() };
        lastErr = new Error(`HTTP ${r.status}`);
        if (r.status === 404) break; // tile doesn't exist (open sea)
      } catch (e) {
        if (abort.signal.aborted) throw e;
        lastErr = e;
      }
    }
    throw lastErr;
  });

  const tileSource = key => ({
    type: 'raster',
    tiles: [`gta6tiles://${key}/{z}/{x}/{y}`],
    tileSize: 256,
    minzoom: 2,
    maxzoom: STYLES[key].maxzoom + 2,
    attribution: `${STYLES[key].attribution} · Data: <a href="${CFG.sourceRepo}" target="_blank" rel="noopener">${CFG.sourceName}</a> (CC BY 4.0) · Game world © Rockstar Games`
  });
  const tileLayer = { id: 'tiles', type: 'raster', source: 'tiles', paint: { 'raster-fade-duration': 150 } };

  const map = new maplibregl.Map({
    container: 'map',
    style: {
      version: 8,
      sources: { tiles: tileSource(state.tiles) },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': STYLES[state.tiles].background } },
        tileLayer
      ]
    },
    bounds: [toLL(170, 790), toLL(640, 200)],
    maxBounds: [toLL(60, 900), toLL(760, 90)],
    minZoom: 2,
    maxZoom: 9.5,
    renderWorldCopies: false,
    dragRotate: false,
    pitchWithRotate: false,
    attributionControl: { compact: true }
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');

  // Blips are anchored at their pointer tip, so popups sit above the icon.
  const popup = new maplibregl.Popup({
    offset: { top: [0, 6], bottom: [0, -34], left: [16, -18], right: [-16, -18], 'top-left': [10, 6], 'top-right': [-10, 6], 'bottom-left': [10, -34], 'bottom-right': [-10, -34] },
    maxWidth: '320px', closeOnClick: false, focusAfterOpen: false
  });
  popup.on('close', () => { if (location.hash) history.replaceState(null, '', location.pathname + location.search); });

  // ---------- data model ----------
  const cats = new Map();   // id -> { id, name, colour, icon, group, featured, count }
  let pins = [];            // { idx, id, cat, x, y, name, type, desc, area, shot, conf, custom, s }
  let fc = null;            // GeoJSON FeatureCollection fed to MapLibre

  function addCat(c) { if (!cats.has(c.id)) cats.set(c.id, { count: 0, ...c }); return cats.get(c.id); }

  // ---------- icons (GTA-style map blips) ----------
  // Most blips are the source's CC BY 4.0 pin icons (56x64, speech-bubble shape).
  // Types without one get a blip drawn here in the same style.
  const PIN_W = 56, PIN_H = 64;
  let PIN_TYPES = new Set();
  const pinImgUrl = t => `${SRC}icons/pins/${t}.webp`;
  const slug = s => String(s || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  const TYPE_ALIAS = {
    'clothes-shop': 'clothing', 'shoe-shop': 'footwear', 'hair-salon': 'haircut', 'tattoo-parlour': 'tattoo',
    'mod-shop': 'garage', 'parking-garage': 'garage', 'phone-store': 'electronics',
    'cafe-and-takeout': 'street-food', 'cafe-takeout': 'street-food', 'food-and-drink': 'street-food',
    'station': 'public-transport', 'airport': 'public-transport', 'helipad': 'public-transport', 'ferry': 'marina',
    'car-meet': 'standout-vehicle', 'wyman-car': 'standout-vehicle',
    'easter-egg': 'landmark', 'city-town': 'landmark', 'shipwreck': 'treasure',
    'waink-noflusher': 'waink-curiosity', 'gang-compound': 'gang-operation', 'parachuting': 'base-jump',
    'doubloon': 'treasure', 'gold-doubloon': 'treasure', 'target-deck': 'shooting-range',
    'comics': 'magazine', 'comic': 'magazine', 'style-magazine': 'magazine',
    'clothing-pickups': 'clothing', 'armor-spawn': 'weapon-spawn', 'basketball-hoop': 'basketball', 'fishing-spot': 'fishing'
  };
  const KIND_PIN = {
    kittylab: 'kitty-litter-lab', watch: 'luxury-watch', loot: 'yellow-loot-box', doubloon: 'treasure',
    easteregg: 'easter-egg', scoop: 'scoop-container', bret: 'shooting-range', clothing: 'clothing', spawn: 'vehicle-spawn',
    weapon: 'weapon-spawn', card: 'collectible-card', hoop: 'basketball', fishing: 'fishing', basejump: 'base-jump',
    magazine: 'magazine', playlist: 'playlist', bottle: 'message-bottle', mural: 'mural', gang: 'gang-operation',
    food: 'street-food', transport: 'public-transport', package: 'hidden-package', bridge: 'under-the-bridge',
    knife: 'knife-flight', stunt: 'stunt-jump', race: 'race', drone: 'drone-race', range: 'shooting-range',
    towatm: 'towable-atm', payday: 'payday-loan', event: 'random-event', bookswap: 'book-swap',
    streetart: 'ahol-street-art', waink: 'waink-landmark', safehouse: 'safehouse', fence: 'fence',
    treasure: 'treasure', meteorite: 'meteorite', arcade: 'arcade', hunting: 'hunting', safe: 'safe',
    vehicle: 'standout-vehicle', store: 'convenience-store', smash: 'smash-n-grab', bank: 'bank',
    building: 'landmark', civic: 'landmark', leisure: 'landmark'
  };
  // Hand-drawn blips: [fill colour, glyph as an SVG path on a 24x24 grid]
  const CUSTOM = {
    'flamingo': ['#ff5fa2', 'M9 2.5a2.2 2.2 0 1 1 0 4.4c-.6 0-1 .3-1 1 0 1.6 2.6 2.4 2.6 5 0 .4 0 .7-.1 1 .8-.3 1.8-.5 2.8-.5 3.4 0 6.2 1.6 6.2 3.6 0 1.4-1.4 2.6-3.4 3.1L14 19v3h-1.3v-3.1l-1.4.1c-2.4 0-4.4-1-5.3-2.4 1.6.1 3-.5 3.6-1.6.3-.5.4-1 .4-1.6 0-1.9-2.6-2.8-2.6-5.2 0-1.1.6-2 1.5-2.5L7.2 5.6 4.5 7.3l1.7-3.6C6.7 3 7.8 2.5 9 2.5z'],
    'loot-box': ['#ffd23f', 'M3 8h18v4H3zM4 13h16v8H4zM11 8h2v13h-2zM12 8C10 4 6 4 7 6.5 7.6 8 12 8 12 8zm0 0c2-4 6-4 5-1.5C16.4 8 12 8 12 8z'],
    'scoop': ['#7dd3fc', 'M7 9.5a5 5 0 0 1 10 0zM7 11h10l-5 11z'],
    'watch': ['#e5c07b', 'M9 2h6l1 4H8zM8 18h8l-1 4H9zM12 6a6 6 0 1 1 0 12 6 6 0 0 1 0-12zm-.8 2.5v4.2l3 1.8.8-1.2-2.4-1.4V8.5z'],
    'lab': ['#a3e635', 'M9 2h6v2h-1v5l5.5 9.5A2.3 2.3 0 0 1 17.5 22h-11a2.3 2.3 0 0 1-2-3.5L10 9V4H9z'],
    'meditation': ['#4cc9f0', 'M12 2.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM8 9h8l2 6h3v2h-5l-1-3-1 4h-4l-1-4-1 3H3v-2h3z'],
    'underwater': ['#2a9df4', 'M12 3c5 0 9 4 9 9l-4 8H7l-4-8c0-5 4-9 9-9zm-1 4v11h2V7zM7.5 9l2 9 1.6-.4-2-9zm9 0-1.6-.4-2 9 1.6.4z'],
    'mine': ['#ffffff', 'M12 2a7 7 0 0 1 7 7c0 5-7 13-7 13S5 14 5 9a7 7 0 0 1 7-7zm0 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
    'paw': ['#b7e07a', 'M12 11c3 0 6 3.6 6 6.6 0 1.9-1.3 2.9-2.9 2.9-1.2 0-2-.6-3.1-.6s-1.9.6-3.1.6C7.3 20.500 6 19.500 6 17.600 6 14.600 9 11 12 11zM5 8.500a2 2.500 0 1 1 0 5 2 2.500 0 0 1 0-5zm14 0a2 2.500 0 1 1 0 5 2 2.500 0 0 1 0-5zM9 3.500a2 2.700 0 1 1 0 5.400 2 2.700 0 0 1 0-5.400zm6 0a2 2.700 0 1 1 0 5.400 2 2.700 0 0 1 0-5.400z'],
    'keypad': ['#8ab4ff', 'M5 3h14v18H5zM7 5v3h10V5zM7.500 10v2h2v-2zm3.500 0v2h2v-2zm3.500 0v2h2v-2zm-7 3.500v2h2v-2zm3.500 0v2h2v-2zm3.500 0v2h2v-2zm-7 3.500v2h2v-2zm3.500 0v2h2v-2zm3.500 0v2h2v-2z'],
    'default': ['#9aa4b2', 'M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8z']
  };
  const CUSTOM_BY_TYPE = { 'yellow-loot-box': 'loot-box', 'scoop-container': 'scoop', 'luxury-watch': 'watch', 'kitty-litter-lab': 'lab' };
  const CUSTOM_BY_KIND = { flamingo: 'flamingo', meditation: 'meditation', underwater: 'underwater', animal: 'paw', door: 'keypad' };

  function iconFor(l, catId) {
    if (catId === 'legendary-weapon') return 'legendary-weapon';
    const s = slug(l.type);
    if (PIN_TYPES.has(s)) return s;
    if (TYPE_ALIAS[s] && PIN_TYPES.has(TYPE_ALIAS[s])) return TYPE_ALIAS[s];
    if (CUSTOM_BY_TYPE[s]) return 'c-' + CUSTOM_BY_TYPE[s];
    if (CUSTOM_BY_KIND[l.kind]) return 'c-' + CUSTOM_BY_KIND[l.kind];
    if (KIND_PIN[l.kind] && PIN_TYPES.has(KIND_PIN[l.kind])) return KIND_PIN[l.kind];
    return 'c-default';
  }

  function blipCanvas() {
    const cv = document.createElement('canvas');
    cv.width = PIN_W; cv.height = PIN_H;
    return [cv, cv.getContext('2d')];
  }
  function drawBlipShape(g, fill) {
    g.beginPath();
    g.moveTo(14, 4); g.lineTo(42, 4); g.quadraticCurveTo(52, 4, 52, 14); g.lineTo(52, 40);
    g.quadraticCurveTo(52, 50, 42, 50); g.lineTo(34, 50); g.lineTo(28, 60); g.lineTo(22, 50); g.lineTo(14, 50);
    g.quadraticCurveTo(4, 50, 4, 40); g.lineTo(4, 14); g.quadraticCurveTo(4, 4, 14, 4); g.closePath();
    g.fillStyle = fill; g.fill();
    g.lineWidth = 3.5; g.strokeStyle = '#151922'; g.stroke();
  }
  function customBlip(key) {
    const [fill, glyph] = CUSTOM[key] || CUSTOM.default;
    const [cv, g] = blipCanvas();
    drawBlipShape(g, fill);
    g.save();
    g.translate(11, 10); g.scale(1.42, 1.42); // 24x24 glyph centred in the blip body
    g.fillStyle = '#151922';
    g.fill(new Path2D(glyph), 'evenodd');
    g.restore();
    return cv;
  }
  function legendaryBlip(weaponImg) {
    const [cv, g] = blipCanvas();
    if (weaponImg) g.drawImage(weaponImg, 0, 0, PIN_W, PIN_H); else drawBlipShape(g, '#ffb020');
    g.beginPath(); g.arc(46, 10, 9, 0, Math.PI * 2);
    g.fillStyle = '#ffc21a'; g.fill(); g.lineWidth = 2.5; g.strokeStyle = '#151922'; g.stroke();
    g.font = 'bold 13px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#151922'; g.fillText('★', 46, 11);
    return cv;
  }
  const loadImg = url => new Promise((res, rej) => {
    const i = new Image(); i.crossOrigin = 'anonymous';
    i.onload = () => res(i); i.onerror = () => rej(new Error('icon ' + url)); i.src = url;
  });

  const iconUrls = new Map(); // icon key -> URL usable in <img> (sidebar, popups, search results)
  async function registerIcons(keys) {
    const remote = [...keys].filter(k => !k.startsWith('c-') && k !== 'legendary-weapon');
    if (keys.has('legendary-weapon')) remote.push('weapon-spawn');
    const loaded = new Map();
    await Promise.all([...new Set(remote)].map(k => loadImg(pinImgUrl(k)).then(img => loaded.set(k, img)).catch(() => {})));
    for (const k of keys) {
      let src;
      if (k === 'legendary-weapon') src = legendaryBlip(loaded.get('weapon-spawn'));
      else if (k.startsWith('c-')) src = customBlip(k.slice(2));
      else src = loaded.get(k) || customBlip('default');
      if (map.hasImage(k)) map.removeImage(k);
      const data = src instanceof HTMLCanvasElement ? src.getContext('2d').getImageData(0, 0, src.width, src.height) : src;
      map.addImage(k, data, { pixelRatio: 2 });
      iconUrls.set(k, src instanceof HTMLCanvasElement ? src.toDataURL() : pinImgUrl(k));
    }
  }
  function iconImg(key, cls) {
    const img = document.createElement('img');
    img.className = cls;
    img.alt = '';
    img.src = iconUrls.get(key) || iconUrls.get('c-default') || '';
    return img;
  }

  function pinFromSource(l, idx) {
    const f = CFG.featured.find(ff => { try { return ff.match(l); } catch { return false; } });
    const catId = f ? f.id : (cats.has(l.kind) ? l.kind : 'other');
    return {
      idx, id: String(l.id ?? 'p' + idx), cat: catId, icon: iconFor(l, catId),
      x: +l.x, y: +l.y,
      name: String(l.name || l.type || 'Unnamed'),
      type: l.type ? String(l.type) : '',
      desc: l.description ? String(l.description) : '',
      area: [l.area, l.region].filter(Boolean).map(String).join(' · '),
      shot: typeof l.screenshot === 'string' ? l.screenshot : '',
      conf: l.confidence ? String(l.confidence) : ''
    };
  }

  function pinFromCustom(m, idx) {
    return { idx, id: m.id, cat: 'mine', icon: 'c-mine', x: m.x, y: m.y, name: m.name, type: 'My marker', desc: m.desc || '', area: '', shot: '', conf: '', custom: true };
  }

  // Extra lists (data/extra.js) use game coordinates; turn them into the main source's record shape.
  function extraLocations(ex) {
    if (!ex) return [];
    const out = [];
    const add = (kind, type, name, gx, gy, description) => out.push({
      id: `x-${kind}-${slug(name)}-${gx}_${gy}`, kind, type, name, description, x: (gx + 16384) / 32, y: (16384 - gy) / 32
    });
    const pairs = (flat, fn) => { for (let i = 0; i < flat.length; i += 2) fn(flat[i], flat[i + 1]); };
    for (const [name, flat] of Object.entries(ex.animals || {})) {
      pairs(flat, (x, y) => add('animal', name, name, x, y, 'This animal can appear around here.'));
    }
    for (const [cls, models] of Object.entries(ex.vehicles || {})) {
      for (const [name, flat] of Object.entries(models)) pairs(flat, (x, y) => add('spawn', cls, name, x, y, 'This vehicle can appear here. It is not always there.'));
    }
    for (const [name, code, x, y] of ex.doors || []) add('door', 'Keypad door', name || 'Keypad door', x, y, code ? `Door code: ${code}` : '');
    return out;
  }
  const loadExtra = () => new Promise(res => {
    const el = document.createElement('script');
    el.src = 'data/extra.js';
    el.onload = () => res(window.MAP_EXTRA);
    el.onerror = () => res(null); // the map still works without the extra lists
    document.head.appendChild(el);
  });

  const typeKey = p => p.cat + '|' + (p.type || 'Other');
  let stats = new Map(); // category id -> { n, c, types: Map(type -> [collected, total]) }
  function computeStats() {
    stats = new Map();
    for (const p of pins) {
      let st = stats.get(p.cat);
      if (!st) stats.set(p.cat, st = { n: 0, c: 0, types: new Map() });
      const got = state.collected.has(p.id) ? 1 : 0;
      st.n++; st.c += got;
      const t = st.types.get(p.type || 'Other') || [0, 0];
      t[0] += got; t[1]++;
      st.types.set(p.type || 'Other', t);
    }
  }

  function rebuildPins(sourceLocs) {
    if (sourceLocs) pins = sourceLocs.map(pinFromSource);
    else pins = pins.filter(p => !p.custom);
    const base = pins.length;
    state.custom.forEach((m, i) => pins.push(pinFromCustom(m, base + i)));
    pins.forEach((p, i) => { p.idx = i; p.s = `${p.name} ${p.type} ${p.desc} ${p.area}`.toLowerCase(); });
    cats.forEach(c => { c.count = 0; });
    pins.forEach(p => { cats.get(p.cat).count++; });
    // Each category shows its most common blip in the sidebar.
    const tally = new Map();
    pins.forEach(p => { const t = tally.get(p.cat) || new Map(); t.set(p.icon, (t.get(p.icon) || 0) + 1); tally.set(p.cat, t); });
    tally.forEach((t, id) => { cats.get(id).iconKey = [...t].sort((a, b) => b[1] - a[1])[0][0]; });
    buildFeatures();
  }

  function buildFeatures() {
    fc = {
      type: 'FeatureCollection',
      features: pins.map(p => ({
        type: 'Feature',
        id: p.idx,
        properties: { i: p.idx, cat: p.cat, t: typeKey(p), icon: p.icon, s: p.s, c: state.collected.has(p.id) ? 1 : 0, r: cats.get(p.cat).featured ? 1 : 0 },
        geometry: { type: 'Point', coordinates: toLL(p.x, p.y) }
      }))
    };
    const src = map.getSource('pins');
    if (src) src.setData(fc);
  }

  function setCollectedFlag(p) {
    fc.features[p.idx].properties.c = state.collected.has(p.id) ? 1 : 0;
    map.getSource('pins').updateData({ update: [{ id: p.idx, addOrUpdateProperties: [{ key: 'c', value: fc.features[p.idx].properties.c }] }] });
  }

  // ---------- filtering ----------
  function applyFilter() {
    if (!map.getLayer('pins')) return;
    const q = state.query.trim().toLowerCase();
    const f = ['all'];
    if (q) f.push(['in', q, ['get', 's']]);
    else f.push(['in', ['get', 'cat'], ['literal', [...state.visible]]]);
    if (!q && state.hiddenTypes.size) f.push(['!', ['in', ['get', 't'], ['literal', [...state.hiddenTypes]]]]);
    if (state.show === 'todo') f.push(['!=', ['get', 'c'], 1]);
    if (state.show === 'done') f.push(['==', ['get', 'c'], 1]);
    map.setFilter('pins', f);
  }
  // Same rules as applyFilter, for one pin (used by the route planner).
  function isShown(p) {
    const q = state.query.trim().toLowerCase();
    if (q ? !p.s.includes(q) : (!state.visible.has(p.cat) || state.hiddenTypes.has(typeKey(p)))) return false;
    const done = state.collected.has(p.id);
    return state.show === 'all' || (state.show === 'done') === done;
  }

  // ---------- sidebar ----------
  const catStats = id => { const st = stats.get(id); return st ? [st.c, st.n] : [0, 0]; };

  function catButton(cat, compact) {
    const [c, n] = catStats(cat.id);
    const btn = document.createElement('button');
    btn.className = 'cat' + (compact ? ' compact' : '') + (state.visible.has(cat.id) ? '' : ' off');
    btn.style.setProperty('--c', cat.colour);
    btn.innerHTML = `<span class="cat-icon"></span><span class="cat-name"></span><span class="cat-count">${c}/${n}</span><i class="cat-bar" style="width:${n ? (c / n) * 100 : 0}%"></i>`;
    btn.querySelector('.cat-icon').appendChild(iconImg(cat.iconKey || 'c-default', 'blip'));
    btn.querySelector('.cat-name').textContent = cat.name;
    btn.addEventListener('click', () => {
      if (state.visible.has(cat.id)) state.visible.delete(cat.id); else state.visible.add(cat.id);
      saveVisible(); applyFilter(); renderSidebar();
    });
    const types = stats.get(cat.id) ? stats.get(cat.id).types : new Map();
    if (types.size < 2) return btn;
    const row = document.createElement('div');
    row.className = 'cat-row';
    const open = openTypes.has(cat.id);
    const more = document.createElement('button');
    more.className = 'cat-more' + (open ? ' open' : '');
    more.textContent = '▾';
    more.setAttribute('aria-label', `${cat.name}: show the list`);
    more.setAttribute('aria-expanded', open);
    more.addEventListener('click', () => { if (open) openTypes.delete(cat.id); else openTypes.add(cat.id); renderSidebar(); });
    row.append(btn, more);
    if (open) row.appendChild(typeList(cat, types));
    return row;
  }

  // The list inside a category: card sets, vehicle classes, animals...
  const openTypes = new Set();
  function typeList(cat, types) {
    const box = document.createElement('div');
    box.className = 'types';
    box.dataset.cat = cat.id;
    const key = t => cat.id + '|' + t;
    const done = () => { store.set('hiddenTypes', [...state.hiddenTypes]); saveVisible(); applyFilter(); renderSidebar(); };
    const bar = document.createElement('div');
    bar.className = 'g-actions';
    for (const [label, on] of [['Show all', true], ['Hide all', false]]) {
      const b = document.createElement('button');
      b.className = 'link';
      b.textContent = label;
      b.addEventListener('click', () => {
        for (const t of types.keys()) { if (on) state.hiddenTypes.delete(key(t)); else state.hiddenTypes.add(key(t)); }
        if (on) state.visible.add(cat.id);
        done();
      });
      bar.appendChild(b);
    }
    box.appendChild(bar);
    const catOn = state.visible.has(cat.id);
    for (const [t, [c, n]] of [...types].sort((a, b) => a[0].localeCompare(b[0]))) {
      const on = catOn && !state.hiddenTypes.has(key(t));
      const b = document.createElement('button');
      b.className = 'type' + (on ? ' on' : '');
      b.setAttribute('aria-pressed', on);
      b.innerHTML = '<i></i><span></span><em></em>';
      b.querySelector('span').textContent = t;
      b.querySelector('em').textContent = `${c}/${n}`;
      b.addEventListener('click', () => {
        if (!catOn) { // the category is off: picking one item shows only that item
          for (const o of types.keys()) state.hiddenTypes.add(key(o));
          state.hiddenTypes.delete(key(t));
          state.visible.add(cat.id);
        } else if (on) state.hiddenTypes.add(key(t));
        else state.hiddenTypes.delete(key(t));
        done();
      });
      box.appendChild(b);
    }
    return box;
  }

  function renderSidebar() {
    computeStats();
    const scrolls = new Map([...document.querySelectorAll('.types')].map(e => [e.dataset.cat, e.scrollTop]));
    const sideTop = $('#sidebar').scrollTop;
    const featured = [...cats.values()].filter(c => c.featured && c.count);
    const ul = $('#featured');
    ul.innerHTML = '';
    let tot = 0, got = 0;
    for (const cat of featured) {
      const li = document.createElement('li');
      li.appendChild(catButton(cat, false));
      ul.appendChild(li);
      const [c, n] = catStats(cat.id); tot += n; got += c;
    }
    $('#overall-count').textContent = `${got.toLocaleString()} / ${tot.toLocaleString()}`;
    $('#overall-bar').style.width = tot ? `${(got / tot) * 100}%` : '0';

    const groupsEl = $('#groups');
    groupsEl.innerHTML = '';
    const groups = new Map();
    for (const cat of cats.values()) {
      if (cat.featured || !cat.count) continue;
      if (!groups.has(cat.group)) groups.set(cat.group, []);
      groups.get(cat.group).push(cat);
    }
    for (const [name, list] of groups) {
      list.sort((a, b) => a.name.localeCompare(b.name));
      const det = document.createElement('details');
      det.className = 'group';
      det.open = state.openGroups.has(name);
      const shown = list.filter(c => state.visible.has(c.id)).length;
      const total = list.reduce((s, c) => s + c.count, 0);
      det.innerHTML = `<summary><span class="g-name"></span><span class="g-meta">${shown}/${list.length} shown · ${total.toLocaleString()}</span></summary>
        <div class="g-actions"><button class="link" data-a="all">Show all</button><button class="link" data-a="none">Hide all</button></div>
        <ul class="cat-list"></ul>`;
      det.querySelector('.g-name').textContent = name;
      det.addEventListener('toggle', () => {
        if (det.open) state.openGroups.add(name); else state.openGroups.delete(name);
        store.set('openGroups', [...state.openGroups]);
      });
      det.querySelector('[data-a="all"]').addEventListener('click', () => { list.forEach(c => state.visible.add(c.id)); saveVisible(); applyFilter(); renderSidebar(); });
      det.querySelector('[data-a="none"]').addEventListener('click', () => { list.forEach(c => state.visible.delete(c.id)); saveVisible(); applyFilter(); renderSidebar(); });
      const gul = det.querySelector('ul');
      for (const cat of list) { const li = document.createElement('li'); li.appendChild(catButton(cat, true)); gul.appendChild(li); }
      groupsEl.appendChild(det);
    }
    document.querySelectorAll('.types').forEach(e => { e.scrollTop = scrolls.get(e.dataset.cat) || 0; });
    $('#sidebar').scrollTop = sideTop;
  }

  const resultsEl = $('#results');
  function renderResults() {
    resultsEl.innerHTML = '';
    const q = state.query.trim().toLowerCase();
    if (!q) return;
    const found = pins.filter(p => p.s.includes(q));
    if (!found.length) { resultsEl.innerHTML = '<div class="empty">No matches</div>'; return; }
    const head = document.createElement('div');
    head.className = 'empty';
    head.textContent = `${found.length.toLocaleString()} match${found.length === 1 ? '' : 'es'} (all shown on the map)`;
    resultsEl.appendChild(head);
    for (const p of found.slice(0, 60)) {
      const cat = cats.get(p.cat);
      const b = document.createElement('button');
      b.className = 'result' + (state.collected.has(p.id) ? ' done' : '');
      b.innerHTML = '<span class="r-icon"></span><span class="r-name"></span><span class="r-cat"></span>';
      b.querySelector('.r-icon').appendChild(iconImg(p.icon, 'blip'));
      b.querySelector('.r-name').textContent = p.name;
      b.querySelector('.r-cat').textContent = p.area || cat.name;
      b.addEventListener('click', () => {
        openPin(p, true);
        if (window.innerWidth < 760) document.body.classList.remove('sidebar-open');
      });
      resultsEl.appendChild(b);
    }
  }

  // ---------- popup ----------
  function screenshotUrl(path) {
    if (!path) return '';
    try {
      const u = new URL(path, SRC);
      return u.origin === new URL(SRC).origin ? u.href : '';
    } catch { return ''; }
  }

  function openPin(p, fly = false) {
    const cat = cats.get(p.cat);
    const root = document.createElement('div');
    root.className = 'pp';
    root.style.setProperty('--c', cat.colour);
    root.innerHTML = `
      <div class="pp-cat"><span class="pp-icon"></span><span class="pp-catname"></span></div>
      <h3></h3>
      <div class="pp-shot" hidden><img alt="" loading="lazy"></div>
      <p class="pp-desc" hidden></p>
      <div class="pp-meta"></div>
      <div class="pp-actions">
        <button class="btn primary" data-a="collect"></button>
        <button class="btn" data-a="link">Copy link</button>
      </div>`;
    root.querySelector('.pp-icon').appendChild(iconImg(p.icon, 'blip'));
    const redundant = !p.type || cat.name.toLowerCase().includes(p.type.toLowerCase().replace(/s$/, ''));
    root.querySelector('.pp-catname').textContent = redundant ? cat.name : `${cat.name} · ${p.type}`;
    root.querySelector('h3').textContent = p.name;
    if (p.desc) { const d = root.querySelector('.pp-desc'); d.textContent = p.desc; d.hidden = false; d.addEventListener('click', () => root.classList.add('reveal')); }
    const shot = screenshotUrl(p.shot);
    if (shot) {
      const box = root.querySelector('.pp-shot'), img = box.querySelector('img');
      img.src = shot; img.alt = p.name; box.hidden = false;
      img.addEventListener('error', () => { box.hidden = true; });
      img.addEventListener('click', () => {
        if (state.spoilers && !root.classList.contains('reveal')) { root.classList.add('reveal'); return; }
        $('#photo img').src = shot; $('#photo img').alt = p.name; $('#photo').showModal();
      });
    }
    const meta = root.querySelector('.pp-meta');
    const addMeta = (text, cls = '') => { const s = document.createElement('span'); s.className = cls; s.textContent = text; meta.appendChild(s); };
    if (p.area) addMeta(p.area, 'tag');
    const [gx, gy] = gameXY(p.x, p.y);
    addMeta(`X ${gx} · Y ${gy}`);
    if (p.conf === 'community') addMeta('Community find', 'tag warn');
    if (p.custom) addMeta('My marker', 'tag');

    const cb = root.querySelector('[data-a="collect"]');
    const paint = () => { const on = state.collected.has(p.id); cb.textContent = on ? '✓ Collected' : 'Mark collected'; cb.classList.toggle('on', on); };
    paint();
    cb.addEventListener('click', () => { toggleCollected(p); paint(); });

    const lb = root.querySelector('[data-a="link"]');
    lb.addEventListener('click', async () => {
      const url = location.href.split('#')[0] + '#' + encodeURIComponent(p.id);
      try { await navigator.clipboard.writeText(url); lb.textContent = 'Copied!'; } catch { lb.textContent = 'Copy failed'; }
      setTimeout(() => { lb.textContent = 'Copy link'; }, 1400);
    });

    if (p.custom) {
      const del = document.createElement('button');
      del.className = 'btn danger';
      del.textContent = 'Delete';
      del.addEventListener('click', () => {
        state.custom = state.custom.filter(m => m.id !== p.id);
        store.set('custom', state.custom);
        popup.remove();
        rebuildPins(); renderSidebar(); renderResults();
      });
      root.querySelector('.pp-actions').appendChild(del);
    }

    const at = toLL(p.x, p.y);
    popup.setLngLat(at).setDOMContent(root).addTo(map);
    if (fly) map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 6.5), speed: 1.6 });
    history.replaceState(null, '', '#' + encodeURIComponent(p.id));
  }

  function toggleCollected(p) {
    if (state.collected.has(p.id)) state.collected.delete(p.id); else state.collected.add(p.id);
    store.set('collected', [...state.collected]);
    setCollectedFlag(p);
    renderSidebar();
    paintRoute();
  }

  // ---------- controls ----------
  const search = $('#search');
  let searchTimer;
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.query = search.value; applyFilter(); renderResults(); }, 150);
  });

  $('#show-all').addEventListener('click', () => {
    cats.forEach(c => { if (c.featured) state.visible.add(c.id); });
    saveVisible(); applyFilter(); renderSidebar();
  });
  $('#hide-all').addEventListener('click', () => {
    cats.forEach(c => { if (c.featured) state.visible.delete(c.id); });
    saveVisible(); applyFilter(); renderSidebar();
  });

  const showBtns = document.querySelectorAll('#collected-filter button');
  const paintShow = () => showBtns.forEach(b => b.classList.toggle('on', b.dataset.show === state.show));
  showBtns.forEach(b => b.addEventListener('click', () => {
    state.show = b.dataset.show;
    store.set('show', state.show);
    paintShow();
    applyFilter();
  }));
  paintShow();

  // ---------- progress backup ----------
  function saveFile(name, obj) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
    a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  $('#backup-save').addEventListener('click', () => {
    const day = new Date().toISOString().slice(0, 10);
    saveFile(`leonida-progress-${day}.json`, {
      app: 'leonida-state-map', version: 1, exported: new Date().toISOString(),
      collected: [...state.collected], custom: state.custom
    });
  });

  $('#backup-load').addEventListener('change', async ev => {
    const file = ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); } catch { alert('That file isn’t a valid backup.'); return; }
    if (!data || data.app !== 'leonida-state-map' || !Array.isArray(data.collected)) { alert('That file isn’t a Leonida State backup.'); return; }

    const ids = data.collected.filter(id => typeof id === 'string' && id.length < 200);
    const known = new Set(state.custom.map(m => m.id));
    const markers = (Array.isArray(data.custom) ? data.custom : []).filter(m =>
      m && typeof m.id === 'string' && typeof m.name === 'string' && Number.isFinite(+m.x) && Number.isFinite(+m.y) && !known.has(m.id)
    ).map(m => ({ id: m.id.slice(0, 60), name: m.name.slice(0, 80), desc: String(m.desc || '').slice(0, 400), x: +m.x, y: +m.y }));
    const newIds = ids.filter(id => !state.collected.has(id));

    if (!confirm(`Load this backup?\n\n• ${newIds.length} collected item(s) will be added\n• ${markers.length} marker(s) will be added\n\nNothing you already have is removed.`)) return;
    newIds.forEach(id => state.collected.add(id));
    store.set('collected', [...state.collected]);
    if (markers.length) {
      state.custom.push(...markers);
      store.set('custom', state.custom);
      state.visible.add('mine'); saveVisible();
      rebuildPins();
    } else {
      buildFeatures();
    }
    applyFilter(); renderSidebar(); renderResults();
  });

  const showLabels = $('#show-labels');
  showLabels.checked = state.showLabels;
  const applyLabels = () => document.body.classList.toggle('no-labels', !state.showLabels);
  showLabels.addEventListener('change', () => { state.showLabels = showLabels.checked; store.set('showLabels', state.showLabels); applyLabels(); });
  applyLabels();

  const seg = $('#tile-styles');
  for (const [key, st] of Object.entries(STYLES)) {
    const b = document.createElement('button');
    b.dataset.tiles = key;
    b.textContent = st.label;
    b.addEventListener('click', () => setTileStyle(key));
    seg.appendChild(b);
  }
  const paintSeg = () => seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.tiles === state.tiles));
  function setTileStyle(key) {
    if (key === state.tiles) return;
    state.tiles = key;
    store.set('tileStyle', key);
    // Tile sets differ in max zoom, so the source is replaced rather than just re-pointed.
    map.removeLayer('tiles');
    map.removeSource('tiles');
    map.addSource('tiles', tileSource(key));
    map.addLayer(tileLayer, map.getLayer('route-case') ? 'route-case' : undefined);
    map.setPaintProperty('bg', 'background-color', STYLES[key].background);
    paintSeg();
  }
  paintSeg();

  $('#reset').addEventListener('click', () => {
    if (!confirm('Reset all collected progress?')) return;
    state.collected.clear();
    store.set('collected', []);
    buildFeatures(); renderSidebar(); renderResults();
    popup.remove();
  });

  $('#photo').addEventListener('click', () => $('#photo').close());

  const spoilers = $('#hide-spoilers');
  spoilers.checked = state.spoilers;
  const applySpoilers = () => document.body.classList.toggle('no-spoilers', state.spoilers);
  spoilers.addEventListener('change', () => { state.spoilers = spoilers.checked; store.set('spoilers', state.spoilers); applySpoilers(); });
  applySpoilers();

  const iconSize = () => ['interpolate', ['linear'], ['zoom'], 2, 0.6 * state.size, 4, 0.8 * state.size, 6, 0.95 * state.size, 8, 1.1 * state.size];
  const sizeBtns = document.querySelectorAll('#marker-size button');
  const paintSize = () => sizeBtns.forEach(b => b.classList.toggle('on', +b.dataset.size === state.size));
  sizeBtns.forEach(b => b.addEventListener('click', () => {
    state.size = +b.dataset.size;
    store.set('size', state.size);
    paintSize();
    if (map.getLayer('pins')) map.setLayoutProperty('pins', 'icon-size', iconSize());
  }));
  paintSize();

  // ---------- route planner ----------
  // Orders the shown, not-yet-found pins into a short path: nearest neighbour, then 2-opt clean-up.
  const route = { stops: [], at: 0, start: null };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  function orderStops(start, list, max) {
    const left = list.slice(), path = [start];
    while (left.length && path.length <= max) {
      const last = path[path.length - 1];
      let bi = 0, bd = Infinity;
      left.forEach((p, i) => { const d = dist(last, p); if (d < bd) { bd = d; bi = i; } });
      path.push(left.splice(bi, 1)[0]);
    }
    for (let pass = 0, better = true; better && pass < 30; pass++) {
      better = false;
      for (let i = 1; i < path.length - 1; i++) {
        for (let k = i + 1; k < path.length; k++) {
          const a = path[i - 1], b = path[i], c = path[k], d = path[k + 1];
          const gain = dist(a, b) + (d ? dist(c, d) : 0) - dist(a, c) - (d ? dist(b, d) : 0);
          if (gain > 1e-6) { path.splice(i, k - i + 1, ...path.slice(i, k + 1).reverse()); better = true; }
        }
      }
    }
    return path.slice(1);
  }
  function planRoute(from) {
    if (!map.getSource('route')) return;
    const b = map.getBounds();
    const list = pins.filter(p => isShown(p) && !state.collected.has(p.id) && b.contains(toLL(p.x, p.y)));
    if (!list.length) { note('Nothing left to find in this view. Zoom out or turn on a category.'); return; }
    const [x, y] = fromLL(from || map.getCenter());
    route.start = { x, y };
    route.stops = orderStops(route.start, list, +$('#route-max').value);
    route.at = 0;
    popup.remove();
    document.body.classList.remove('sidebar-open');
    paintRoute();
    note(`Route ready: ${route.stops.length} stop${route.stops.length === 1 ? '' : 's'}` + (list.length > route.stops.length ? ` (closest of ${list.length.toLocaleString()})` : ''));
  }
  function clearRoute() { route.stops = []; route.at = 0; route.start = null; paintRoute(); }
  function paintRoute() {
    const src = map.getSource('route');
    if (!src) return;
    const on = route.stops.length > 0;
    const pt = p => toLL(p.x, p.y);
    const line = (kind, pts) => ({ type: 'Feature', properties: { kind }, geometry: { type: 'LineString', coordinates: pts.map(pt) } });
    const all = on ? [route.start, ...route.stops] : [];
    const fs = [];
    if (on && route.at > 0) fs.push(line('done', all.slice(0, route.at + 1)));
    if (on) {
      fs.push(line('todo', all.slice(route.at)));
      fs.push({ type: 'Feature', properties: { kind: 'now' }, geometry: { type: 'Point', coordinates: pt(route.stops[route.at]) } });
    }
    src.setData({ type: 'FeatureCollection', features: fs });
    $('#route-bar').hidden = !on;
    if (!on) return;
    const p = route.stops[route.at];
    let len = 0;
    for (let i = route.at + 1; i < all.length; i++) len += dist(all[i - 1], all[i]) * 32;
    $('#route-count').textContent = `Stop ${route.at + 1} of ${route.stops.length} · ${(len / 1000).toFixed(1)} km left`;
    $('#route-name').textContent = p.name;
    $('#route-found').textContent = state.collected.has(p.id) ? '✓ Found' : 'Found it';
    $('#route-prev').disabled = route.at === 0;
    $('#route-next').disabled = route.at === route.stops.length - 1;
  }
  function goStop(i) {
    if (i < 0 || i >= route.stops.length) return;
    route.at = i;
    paintRoute();
    openPin(route.stops[i], true);
  }
  $('#route-plan').addEventListener('click', () => planRoute());
  $('#route-prev').addEventListener('click', () => goStop(route.at - 1));
  $('#route-next').addEventListener('click', () => goStop(route.at + 1));
  $('#route-name').addEventListener('click', () => goStop(route.at));
  $('#route-close').addEventListener('click', clearRoute);
  $('#route-found').addEventListener('click', () => {
    const p = route.stops[route.at];
    if (!state.collected.has(p.id)) toggleCollected(p);
    if (route.at < route.stops.length - 1) goStop(route.at + 1);
    else { popup.remove(); clearRoute(); note('Route finished. Nice work!'); }
  });

  let noteTimer;
  function note(text) {
    const el = $('#note');
    el.textContent = text; el.hidden = false;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  // ---------- right-click / long-press menu ----------
  const menu = $('#menu');
  const closeMenu = () => { menu.hidden = true; };
  function openMenu(point, lngLat) {
    if (!map.getLayer('pins')) return;
    const hit = pinsAt(point)[0];
    const [x, y] = fromLL(lngLat);
    const [gx, gy] = gameXY(x, y);
    const items = [];
    if (hit) items.push([state.collected.has(hit.id) ? 'Mark as not found' : 'Mark as found', () => { toggleCollected(hit); popup.remove(); }]);
    items.push(['Start a route here', () => planRoute(lngLat)]);
    items.push(['Add a marker here', () => openAddForm(lngLat)]);
    items.push([`Copy X ${gx} · Y ${gy}`, async () => {
      try { await navigator.clipboard.writeText(`${gx}, ${gy}`); note('Coordinates copied'); } catch { note('Could not copy'); }
    }]);
    menu.innerHTML = '';
    for (const [label, fn] of items) {
      const b = document.createElement('button');
      b.textContent = label;
      b.addEventListener('click', () => { closeMenu(); fn(); });
      menu.appendChild(b);
    }
    menu.hidden = false;
    const box = map.getContainer().getBoundingClientRect();
    menu.style.left = Math.min(box.left + point.x, window.innerWidth - menu.offsetWidth - 8) + 'px';
    menu.style.top = Math.min(box.top + point.y, window.innerHeight - menu.offsetHeight - 8) + 'px';
  }
  map.on('contextmenu', e => { e.preventDefault(); openMenu(e.point, e.lngLat); });
  let press, pressedAt = 0;
  const cancelPress = () => clearTimeout(press);
  map.on('touchstart', e => {
    cancelPress();
    if (e.points.length === 1) press = setTimeout(() => { pressedAt = Date.now(); openMenu(e.point, e.lngLat); }, 550);
  });
  for (const ev of ['touchend', 'touchcancel', 'touchmove', 'movestart']) map.on(ev, cancelPress);
  map.on('movestart', closeMenu);
  document.addEventListener('pointerdown', e => { if (!menu.contains(e.target)) closeMenu(); });

  $('#sidebar-toggle').addEventListener('click', () => document.body.classList.toggle('sidebar-open'));

  const coordsEl = $('#coords');
  map.on('mousemove', e => { const [x, y] = fromLL(e.lngLat); const [gx, gy] = gameXY(x, y); coordsEl.textContent = `X ${gx} · Y ${gy}`; });

  map.on('zoom', () => document.body.classList.toggle('far', map.getZoom() < 4.2));

  // ---------- my markers ----------
  const addBtn = $('#add-mode');
  const modePill = $('#mode-pill');
  const formPopup = new maplibregl.Popup({ offset: 6, maxWidth: '300px', closeOnClick: false, focusAfterOpen: false });
  function setAddMode(on) {
    state.addMode = on;
    addBtn.classList.toggle('on', on);
    addBtn.textContent = on ? 'Stop adding' : '+ Add marker';
    modePill.hidden = !on;
    map.getCanvas().style.cursor = on ? 'crosshair' : '';
    if (!on) formPopup.remove();
  }
  addBtn.addEventListener('click', () => setAddMode(!state.addMode));

  function openAddForm(lngLat) {
    popup.remove();
    const [x, y] = fromLL(lngLat);
    const form = document.createElement('form');
    form.className = 'pp pp-form';
    form.innerHTML = `
      <h3>New marker</h3>
      <label>Name<input name="title" required maxlength="80" placeholder="e.g. Cocaine Flamingo under pier"></label>
      <label>Notes<textarea name="desc" rows="3" maxlength="400" placeholder="Where exactly / how to get it"></textarea></label>
      <div class="pp-actions"><button class="btn primary" type="submit">Save marker</button></div>`;
    form.addEventListener('submit', ev => {
      ev.preventDefault();
      const name = form.elements.title.value.trim();
      if (!name) return;
      const m = { id: 'c-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, desc: form.elements.desc.value.trim(), x: +x.toFixed(2), y: +y.toFixed(2) };
      state.custom.push(m);
      store.set('custom', state.custom);
      state.visible.add('mine'); saveVisible();
      rebuildPins(); applyFilter(); renderSidebar();
      formPopup.remove();
      openPin(pins.find(p => p.id === m.id));
    });
    formPopup.setLngLat(lngLat).setDOMContent(form).addTo(map);
    setTimeout(() => form.elements.title.focus(), 0);
  }

  $('#export').addEventListener('click', () => {
    if (!state.custom.length) { alert('You have no custom markers yet.'); return; }
    const rows = state.custom.map(m => { const [gx, gy] = gameXY(m.x, m.y); return { ...m, gameX: gx, gameY: gy }; });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }));
    a.download = 'my-gta6-markers.json';
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  });

  // ---------- map clicks ----------
  map.on('click', e => {
    if (Date.now() - pressedAt < 900) return; // the tap that ends a long press
    if (state.addMode) { openAddForm(e.lngLat); return; }
    if (!map.getLayer('pins')) return;
    const hits = pinsAt(e.point);
    if (!hits.length) { popup.remove(); return; }
    // Pins sitting (almost) on the same spot as the one clicked: let the user pick.
    const a = map.project(toLL(hits[0].x, hits[0].y));
    const same = hits.filter(p => { const b = map.project(toLL(p.x, p.y)); return Math.hypot(a.x - b.x, a.y - b.y) < 9; });
    if (same.length > 1) openChooser(same); else openPin(hits[0]);
  });
  function pinsAt(pt) {
    const box = [[pt.x - 6, pt.y - 6], [pt.x + 6, pt.y + 6]];
    const seen = new Set(map.queryRenderedFeatures(box, { layers: ['pins'] }).map(f => f.properties.i));
    return [...seen].map(i => pins[i]);
  }
  function openChooser(list) {
    const root = document.createElement('div');
    root.className = 'pp pp-pick';
    root.innerHTML = '<h3></h3><div class="pick-list"></div>';
    root.querySelector('h3').textContent = `${list.length} things here`;
    for (const p of list) {
      const b = document.createElement('button');
      b.className = 'result' + (state.collected.has(p.id) ? ' done' : '');
      b.innerHTML = '<span class="r-icon"></span><span class="r-name"></span>';
      b.querySelector('.r-icon').appendChild(iconImg(p.icon, 'blip'));
      b.querySelector('.r-name').textContent = p.name;
      b.addEventListener('click', () => openPin(p));
      root.lastElementChild.appendChild(b);
    }
    popup.setLngLat(toLL(list[0].x, list[0].y)).setDOMContent(root).addTo(map);
  }
  // Hover tooltip with the location name, like the in-game map.
  const tip = document.createElement('div');
  tip.id = 'tip';
  tip.hidden = true;
  map.getContainer().appendChild(tip);
  map.on('mousemove', 'pins', e => {
    if (!state.addMode) map.getCanvas().style.cursor = 'pointer';
    const f = e.features && e.features[0];
    const p = f && pins[f.properties.i];
    if (!p) return;
    const done = state.collected.has(p.id);
    tip.textContent = (done ? '✓ ' : '') + p.name;
    tip.style.transform = `translate(${e.point.x + 14}px, ${e.point.y - 34}px)`;
    tip.hidden = false;
  });
  map.on('mouseleave', 'pins', () => { if (!state.addMode) map.getCanvas().style.cursor = ''; tip.hidden = true; });
  map.on('movestart', () => { tip.hidden = true; });

  document.addEventListener('keydown', e => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (e.key === '/' && !typing) { e.preventDefault(); search.focus(); }
    if (e.key === 'Escape') {
      closeMenu();
      if (state.addMode) setAddMode(false);
      if (typing) document.activeElement.blur();
    }
  });

  // ---------- banner ----------
  function showBanner(html, dismissKey) {
    if (dismissKey && store.get(dismissKey, false)) return;
    $('#banner-text').innerHTML = html;
    $('#banner').hidden = false;
    $('#banner-close').onclick = () => { $('#banner').hidden = true; if (dismissKey) store.set(dismissKey, true); };
  }

  // ---------- boot ----------
  const getJSON = url => fetch(url).then(r => { if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r.json(); });
  const loadJSON = path => getJSON(SRC + path).catch(() => getJSON(CFG.sourceFallback + path));
  // Only the style needs to be ready (not every tile), so pins appear as soon as the data arrives.
  const mapReady = new Promise(res => {
    if (map.style && map.style._loaded) res();
    else map.once('style.load', res);
  });

  Promise.all([loadJSON('data/categories.json'), loadJSON('data/locations.json'), loadJSON('data/labels.json').catch(() => []),
    loadJSON('assets.json').catch(() => ({})), loadExtra(), mapReady])
    .then(async ([catData, locs, labels, assets, extra]) => {
      PIN_TYPES = new Set((assets.pins && assets.pins.types) || []);
      CFG.featured.forEach(f => addCat({ id: f.id, name: f.name, colour: f.colour, icon: f.icon, group: 'Featured', featured: true }));
      for (const k of catData.kinds || []) {
        addCat({ id: k.key, name: k.name, colour: k.colour || '#999', icon: k.icon || '•', group: k.group || 'Other' });
      }
      addCat({ id: 'animal', name: 'Animals', colour: '#b7e07a', icon: '', group: 'Animals and vehicles' });
      addCat({ id: 'spawn', name: 'Everyday vehicles', colour: '#ff8fb5', icon: '', group: 'Animals and vehicles' });
      addCat({ id: 'door', name: 'Keypad doors and codes', colour: '#8ab4ff', icon: '', group: 'Places' });
      addCat({ id: 'other', name: 'Other', colour: '#888', icon: '•', group: 'Other' });
      addCat({ id: 'mine', name: 'My markers', colour: '#ffffff', icon: '📍', group: 'Featured', featured: true });

      const list = (Array.isArray(locs) ? locs : []).filter(l => Number.isFinite(+l.x) && Number.isFinite(+l.y)).concat(extraLocations(extra));
      rebuildPins(list);
      search.placeholder = `Search ${pins.length.toLocaleString()} locations…  ( / )`;

      await registerIcons(new Set(pins.map(p => p.icon).concat('c-mine', 'c-default')));
      cats.get('mine').iconKey = 'c-mine';

      map.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      const lineLook = { 'line-cap': 'round', 'line-join': 'round' };
      map.addLayer({ id: 'route-case', type: 'line', source: 'route', filter: ['==', ['get', 'kind'], 'todo'], layout: lineLook, paint: { 'line-color': '#0d1117', 'line-width': 7, 'line-opacity': 0.75 } });
      map.addLayer({ id: 'route-done', type: 'line', source: 'route', filter: ['==', ['get', 'kind'], 'done'], layout: lineLook, paint: { 'line-color': '#ffffff', 'line-width': 3, 'line-opacity': 0.5 } });
      map.addLayer({ id: 'route-line', type: 'line', source: 'route', filter: ['==', ['get', 'kind'], 'todo'], layout: lineLook, paint: { 'line-color': '#ff3d8b', 'line-width': 3.5 } });
      map.addLayer({ id: 'route-now', type: 'circle', source: 'route', filter: ['==', ['get', 'kind'], 'now'], paint: { 'circle-radius': 13, 'circle-color': '#ff3d8b', 'circle-opacity': 0.35, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });
      map.addSource('pins', { type: 'geojson', data: fc });
      map.addLayer({
        id: 'pins', type: 'symbol', source: 'pins',
        layout: {
          'icon-image': ['get', 'icon'],
          'icon-anchor': 'bottom',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'symbol-sort-key': ['get', 'r'],
          'icon-size': iconSize()
        },
        paint: { 'icon-opacity': ['case', ['==', ['get', 'c'], 1], 0.3, 1] }
      });
      applyFilter();

      for (const lb of Array.isArray(labels) ? labels : []) {
        if (!lb || !lb.name || !Number.isFinite(+lb.x)) continue;
        const el = document.createElement('div');
        el.className = 'region';
        el.textContent = lb.name;
        new maplibregl.Marker({ element: el }).setLngLat(toLL(+lb.x, +lb.y)).addTo(map);
      }
      document.body.classList.toggle('far', map.getZoom() < 4.2);

      renderSidebar();
      $('#loading').hidden = true;
      showBanner(`<strong>New:</strong> plan a route, pick single card sets, and find animals and everyday vehicles. ${list.length.toLocaleString()} locations, and new finds from <a href="${CFG.sourceRepo}" target="_blank" rel="noopener">${CFG.sourceName}</a> appear by themselves.`, 'bannerV3');

      const id = decodeURIComponent(location.hash.slice(1));
      const p = id && pins.find(pp => pp.id === id);
      if (p) openPin(p, true);
    })
    .catch(err => {
      console.error(err);
      $('#loading').innerHTML = '<span>Couldn’t load the location data. Check your internet connection and reload.</span>';
    });
})();
