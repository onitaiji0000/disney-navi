if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(console.warn);
}

// === 設定スイッチ（あとで1行で切り替えOK） ===
const DEFAULT_MAP_STYLE = 'bright';   // 'bright' | 'positron' | 'osmjp'
const SHOW_STYLE_SWITCHER = true;     // デザイン確定後に false にすると比較ボタンを非表示
const HIDE_BASE_ROADS = true;         // false にすると背景地図の道路・鉄道・航路を戻す
const HIDE_BASE_SYMBOLS = true;       // false にすると背景地図の英語ラベル・小アイコンを戻す

const MAP_STYLES = {
  bright: {
    label: 'Bright（明るめ）',
    url: 'https://tiles.openfreemap.org/styles/bright',
    attrHtml: '<a href="https://openfreemap.org/" target="_blank" rel="noopener">OpenFreeMap</a> · <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>'
  },
  positron: {
    label: 'Positron（淡め）',
    url: 'https://tiles.openfreemap.org/styles/positron',
    attrHtml: '<a href="https://openfreemap.org/" target="_blank" rel="noopener">OpenFreeMap</a> · <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>'
  },
  osmjp: {
    label: 'OSM JP（従来）',
    url: 'https://tile.openstreetmap.jp/styles/osm-bright-ja/style.json',
    attrHtml: '<a href="https://tile.openstreetmap.jp/" target="_blank" rel="noopener">OSM Japan</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>'
  }
};

// === 追加スポット（リゾラ4駅・エレベーターなど） ===
// ※座標の微調整やパーク内EVの追加はここを増やすだけでOK！
const EXTRA_POIS = [
  // リゾートライン 4駅
  {
    n: '東京ディズニーランド・ステーション',
    k: 'とうきょうでぃずにーらんどすてーしょん りぞら ものれーる えき らんどえき',
    t: 'station', tag: 'リゾラ',
    lon: 139.87863, lat: 35.63593
  },
  {
    n: 'ベイサイド・ステーション',
    k: 'べいさいどすてーしょん りぞら ものれーる えき ほてる',
    t: 'station', tag: 'リゾラ',
    lon: 139.87634, lat: 35.62792
  },
  {
    n: '東京ディズニーシー・ステーション',
    k: 'とうきょうでぃずにーしーすてーしょん りぞら ものれーる えき しーえき',
    t: 'station', tag: 'リゾラ',
    lon: 139.88949, lat: 35.62744
  },
  {
    n: 'リゾートゲートウェイ・ステーション',
    k: 'りぞーとげーとうぇいすてーしょん りぞら ものれーる えき まいはま いくすぴあり',
    t: 'station', tag: 'リゾラ',
    lon: 139.88507, lat: 35.63522 // 仮座標（あとで微調整OK）
  },

  // リゾラ エレベーター（6か所）
  {
    n: 'ランド駅EV①',
    k: 'えれべーたー ev らんどえき でぃずにーらんどすてーしょん りぞら',
    t: 'ev', tag: 'EV',
    lon: 139.87862, lat: 35.63584
  },
  {
    n: 'ランド駅EV②',
    k: 'えれべーたー ev らんどえき でぃずにーらんどすてーしょん りぞら',
    t: 'ev', tag: 'EV',
    lon: 139.87877, lat: 35.63591
  },
  {
    n: 'ベイサイド駅EV',
    k: 'えれべーたー ev べいさいどすてーしょん りぞら',
    t: 'ev', tag: 'EV',
    lon: 139.87655, lat: 35.62799
  },
  {
    n: 'シー駅EV①',
    k: 'えれべーたー ev しーえき でぃずにーしーすてーしょん りぞら',
    t: 'ev', tag: 'EV',
    lon: 139.88943, lat: 35.62731
  },
  {
    n: 'シー駅EV②',
    k: 'えれべーたー ev しーえき でぃずにーしーすてーしょん りぞら',
    t: 'ev', tag: 'EV',
    lon: 139.88961, lat: 35.62752
  },
  {
    n: 'シー駅EV③',
    k: 'えれべーたー ev しーえき でぃずにーしーすてーしょん りぞら みらこすた',
    t: 'ev', tag: 'EV',
    lon: 139.88918, lat: 35.62752
  }
];

// === 駅構内などの手動追加通路（グラフに後付け接続） ===
const DRAW_EXTRA_PATHS = false; // trueにすると駅の中にも白い歩道を描画

const EXTRA_PATHS = [
  // シー駅：ロータリー側 → EV① → コンコース → EV②
  {
    snapStart: true,
    coords: [
      [139.88943, 35.62731], // EV①
      [139.88948, 35.62744], // 駅コンコース中心
      [139.88961, 35.62752]  // EV②
    ]
  },
  // シー駅：コンコース → EV③（ミラコスタ連絡通路側）
  {
    snapStart: false,
    coords: [
      [139.88948, 35.62744], // 駅コンコース中心
      [139.88918, 35.62752]  // EV③
    ]
  }
];

// 広場・鑑賞エリア・遊び場・エリア名を非表示（劇場・グリ・フォートレスは残す）
const KEEP_ATTRACTION_RX = /シアター|ショーベース|ブロードウェイ・ミュージックシアター|マジックランプ|フォレストシアター|グリーティング|サルードス|ヴィレッジ|ミッキーの家|ミニーのスタイルスタジオ|プラザパビリオン|フォートレス/i;
const HIDDEN_ATTRACTION_RX = /ビリーヴ|believe|リドアイル|lido\s*isle|ハーバーサイド・?テラス|ピアッツァ・?トポリーノ|ミッキー広場|フォアコート|広場|プレイグラウンド|playground|トゥーンパーク|遊び場|パークエントランス|プロムナード|アクアスフィア|パートナーズ像|ウォルト.*像|ミッキー.*像|噴水|フォトロケ|フォトスポット|鑑賞エリア|展望台|ビューポイント|viewpoint|パークウェイ|キャッスルガーデン|中央鑑賞|パレードルート/i;
const STANDALONE_LAND_RX = /^(メディテレーニアンハーバー|アメリカンウォーターフロント|ミステリアスアイランド|マーメイドラグーン|ロストリバーデルタ|ポートディスカバリー|アラビアンコースト|ファンタジースプリングス|ワールドバザール|アドベンチャーランド|ウエスタンランド|クリッターカントリー|ファンタジーランド|トゥーンタウン|トゥモローランド|エントランス|パークエントランス|プロメテウス火山|ケープコッド)$/;

const PARKS = {
  land: { center: [139.8804, 35.6329], zoom: 16.5, bearing: 155 },
  sea:  { center: [139.8889, 35.6271], zoom: 16.5, bearing: -108 }
};
const BLOCK_RADIUS_M = 35;
const POI_ICONS = {
  baby: '🍼', toilet: '🚻', attraction: '🎢', food: '🍴', shop: '🛍️',
  station: '🚝', ev: '🛗'
};

let currentStyleKey = DEFAULT_MAP_STYLE;
try {
  const saved = localStorage.getItem('mapStyleMode');
  if (SHOW_STYLE_SWITCHER && saved && MAP_STYLES[saved]) currentStyleKey = saved;
} catch (e) {}

let graph = null, strollerMode = true, blockMode = false, blockedZones = [];
let startCoord = null, goalCoord = null, goalName = '', lastRouteResult = null;
let startMarker = null, goalMarker = null, currentGPS = null;
let autoGpsChecked = false, gpsTracking = false, isRefreshing = false;
let debugLayerTap = false, layersInitialized = false, dataInitialized = false;

const statusEl = document.getElementById('status');
const strollerBtn = document.getElementById('strollerBtn');
const blockBtn = document.getElementById('blockBtn');
const searchInput = document.getElementById('searchInput');
const searchClear = document.getElementById('searchClear');
const searchResults = document.getElementById('searchResults');
const attrTextEl = document.getElementById('attrText');
const infoModal = document.getElementById('infoModal');
const styleSwitcherSection = document.getElementById('styleSwitcherSection');
const debugTapBtn = document.getElementById('debugTapBtn');

window.addEventListener('error', e => { statusEl.textContent = `❌ 実行エラー: ${e.message}`; });
const getParkBearing = lat => (lat > 35.6303 ? PARKS.land.bearing : PARKS.sea.bearing);

function isVisiblePoi(p) {
  if (p.t !== 'attraction') return true;
  const name = p.n || '';
  if (KEEP_ATTRACTION_RX.test(name)) return true;
  if (STANDALONE_LAND_RX.test(name.trim())) return false;
  if (HIDDEN_ATTRACTION_RX.test(name)) return false;
  return true;
}

// 施設の座標上書き＆EXTRA_POIS（駅・EV等）の合流
function applySpotOverrides(g) {
  if (!g?.pois) return;
  for (const p of g.pois) {
    if (/ハンガーステージ|hangar\s*stage/i.test(p.n || '')) {
      p.lon = 139.88212;
      p.lat = 35.62606;
    }
  }
  for (const ex of EXTRA_POIS) {
    const exists = g.pois.some(p => p.n === ex.n && p.t === ex.t);
    if (!exists) g.pois.push({ ...ex });
  }
}

// 手動追加通路（EXTRA_PATHS）を既存グラフに接続
function applyExtraPaths(g) {
  if (!g?.nodes || !g?.adj || !EXTRA_PATHS.length) return;

  // 既存エッジの距離キー（d / w / dist 等）を自動検出
  let distKey = 'd';
  outer: for (const edges of Object.values(g.adj)) {
    for (const e of edges) {
      for (const k of ['d', 'w', 'dist', 'len', 'cost']) {
        if (typeof e[k] === 'number') { distKey = k; break outer; }
      }
    }
  }

  const addEdge = (a, b, isVirtual) => {
    const ca = g.nodes[a], cb = g.nodes[b];
    if (!ca || !cb || a === b) return;
    const dist = calcDist(ca[0], ca[1], cb[0], cb[1]);
    g.adj[a] = g.adj[a] || [];
    g.adj[b] = g.adj[b] || [];
    if (!g.adj[a].some(e => e.to === b)) g.adj[a].push({ to: b, [distKey]: dist, s: false, v: isVirtual });
    if (!g.adj[b].some(e => e.to === a)) g.adj[b].push({ to: a, [distKey]: dist, s: false, v: isVirtual });
  };

  let seq = 0;
  const exIds = [];
  const getOrCreateNode = (coord) => {
    // 3m以内の追加ノードがあれば再利用（分岐点を共有）
    for (const id of exIds) {
      const c = g.nodes[id];
      if (calcDist(c[0], c[1], coord[0], coord[1]) <= 3) return id;
    }
    const id = `ex_${seq++}`;
    g.nodes[id] = coord;
    g.adj[id] = [];
    exIds.push(id);
    return id;
  };

  for (const path of EXTRA_PATHS) {
    const pts = path.coords || [];
    if (pts.length < 2) continue;
    const isVirtual = !DRAW_EXTRA_PATHS;
    const nodeIds = pts.map(getOrCreateNode);

    // 始点を一番近い既存の歩道ノードへ自動接続
    if (path.snapStart) {
      const nearId = findNearestNode(g, pts[0], true);
      if (nearId && !nearId.startsWith('ex_')) addEdge(nearId, nodeIds[0], isVirtual);
    }
    for (let i = 0; i < nodeIds.length - 1; i++) {
      addEdge(nodeIds[i], nodeIds[i + 1], isVirtual);
    }
  }
}

function updateAttributionUI() {
  if (attrTextEl && MAP_STYLES[currentStyleKey]) attrTextEl.innerHTML = MAP_STYLES[currentStyleKey].attrHtml;
}

function updateStyleSwitcherUI() {
  if (styleSwitcherSection) styleSwitcherSection.style.display = SHOW_STYLE_SWITCHER ? 'block' : 'none';
  Object.keys(MAP_STYLES).forEach(k => {
    const el = document.getElementById(`styleBtn-${k}`);
    if (el) el.classList.toggle('active', k === currentStyleKey);
  });
  if (debugTapBtn) {
    debugTapBtn.textContent = debugLayerTap
      ? '🔎 座標・レイヤー調査：ON（地図をタップ）'
      : '🔎 座標・レイヤー調査：OFF（座標取得＆確認用）';
    debugTapBtn.classList.toggle('on', debugLayerTap);
  }
}

function openInfoModal() {
  updateStyleSwitcherUI();
  if (infoModal) infoModal.classList.add('open');
}
function closeInfoModal() {
  if (infoModal) infoModal.classList.remove('open');
}
function toggleDebugLayerTap() {
  debugLayerTap = !debugLayerTap;
  updateStyleSwitcherUI();
  if (debugLayerTap) {
    closeInfoModal();
    statusEl.textContent = '🔎 調査ON：地図をタップすると座標(lon, lat)を表示＆コピーします';
  } else {
    statusEl.textContent = '✅ 通常操作に戻りました';
  }
}

updateAttributionUI();
updateStyleSwitcherUI();

const map = new maplibregl.Map({
  container: 'map',
  style: MAP_STYLES[currentStyleKey].url,
  attributionControl: false,
  localIdeographFontFamily: 'sans-serif',
  center: PARKS.sea.center, zoom: PARKS.sea.zoom, bearing: PARKS.sea.bearing,
  pitch: 0, dragRotate: false, pitchWithRotate: false, touchPitch: false, maxZoom: 20, minZoom: 12
});

map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
const geolocate = new maplibregl.GeolocateControl({
  positionOptions: { enableHighAccuracy: true }, trackUserLocation: true, showUserHeading: true
});
map.addControl(geolocate, 'top-right');

class RefreshDataControl {
  onAdd() {
    this._container = document.createElement('div');
    this._container.className = 'maplibregl-ctrl maplibregl-ctrl-group';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.title = '最新データに更新';
    btn.setAttribute('aria-label', '最新データに更新');
    btn.style.cssText = 'font-size:16px;line-height:1;display:flex;align-items:center;justify-content:center;padding:0;';
    btn.textContent = '🔄';
    btn.addEventListener('click', refreshMapData);
    this._btn = btn;
    this._container.appendChild(btn);
    return this._container;
  }
  onRemove() { this._container.parentNode?.removeChild(this._container); }
}
const refreshControl = new RefreshDataControl();
map.addControl(refreshControl, 'top-right');

class InfoControl {
  onAdd() {
    this._container = document.createElement('div');
    this._container.className = 'maplibregl-ctrl maplibregl-ctrl-group';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.title = 'このマップについて・免責・出典';
    btn.setAttribute('aria-label', 'このマップについて・免責・出典');
    btn.style.cssText = 'display:flex;align-items:center;justify-content:center;padding:0;';
    btn.innerHTML = '<span class="info-ctrl-icon">i</span>';
    btn.addEventListener('click', openInfoModal);
    this._container.appendChild(btn);
    return this._container;
  }
  onRemove() { this._container.parentNode?.removeChild(this._container); }
}
map.addControl(new InfoControl(), 'top-right');

geolocate.on('trackuserlocationstart', () => { gpsTracking = true; });
geolocate.on('trackuserlocationend', () => { gpsTracking = false; });
geolocate.on('geolocate', e => {
  currentGPS = [e.coords.longitude, e.coords.latitude];
  if (isInsidePark(currentGPS)) {
    setStart(currentGPS);
    if (goalCoord && !blockMode) calculateAndDrawRoute(false);
  }
});

function checkParkAutoGps() {
  if (autoGpsChecked || !navigator.geolocation) return;
  autoGpsChecked = true;
  navigator.geolocation.getCurrentPosition(pos => {
    const coord = [pos.coords.longitude, pos.coords.latitude];
    currentGPS = coord;
    if (isInsidePark(coord)) {
      setStart(coord);
      if (!gpsTracking) { try { geolocate.trigger(); } catch (err) { console.warn(err); } }
      statusEl.textContent = '✅ パーク内を検知！GPS自動追尾ON';
    }
  }, () => {}, { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 });
}

function getStyleFont() {
  for (const l of map.getStyle()?.layers || []) {
    const f = l.layout?.['text-font'];
    if (Array.isArray(f) && typeof f[0] === 'string' && !['literal', 'case', 'match', 'step'].includes(f[0])) return f;
  }
  return ['Noto Sans Regular'];
}

function getRoadBeforeId() {
  const layers = map.getStyle()?.layers || [];
  const bld = layers.find(l => l.type !== 'symbol' && ((l.id || '').toLowerCase().includes('building') || l['source-layer'] === 'building'));
  return bld ? bld.id : layers.find(l => l.type === 'symbol')?.id;
}

function cleanBaseMap() {
  for (const l of map.getStyle()?.layers || []) {
    const id = (l.id || '').toLowerCase();
    const sl = l['source-layer'] || '';
    try {
      if (l.type === 'background') {
        map.setPaintProperty(l.id, 'background-color', '#dce2ea');
        continue;
      }
      if (l.type === 'symbol') {
        if (!HIDE_BASE_SYMBOLS) continue;
        if (sl === 'place') {
          try { map.setLayerZoomRange(l.id, 0, 13.5); } catch (e) {}
          continue;
        }
        const hideSymSl = ['poi', 'transportation_name', 'water_name', 'housenumber', 'aerodrome_label', 'mountain_peak', 'park'].includes(sl);
        const hideSymId = /poi|label|name|shield|oneway|arrow|transit|rail|ferry|step|stair|camera|anchor|parking|house|waterway|road|street|highway/.test(id);
        if (hideSymSl || hideSymId) map.setLayoutProperty(l.id, 'visibility', 'none');
        continue;
      }
      if (id.includes('building') || sl === 'building') {
        if (l.type === 'fill') { map.setPaintProperty(l.id, 'fill-color', '#9aa6b5'); map.setPaintProperty(l.id, 'fill-opacity', 0.6); }
        if (l.type === 'fill-extrusion') { map.setPaintProperty(l.id, 'fill-extrusion-color', '#9aa6b5'); map.setPaintProperty(l.id, 'fill-extrusion-opacity', 0.6); }
        if (l.type === 'line') { map.setPaintProperty(l.id, 'line-color', '#748294'); map.setPaintProperty(l.id, 'line-opacity', 0.8); }
        continue;
      }
      if (sl === 'water' && l.type === 'fill') continue;
      if (l.type === 'line' && HIDE_BASE_ROADS) {
        const isTransport = sl === 'transportation' || sl === 'waterway';
        const isRoadId = /road|highway|street|path|foot|step|pedestrian|track|sidewalk|service|minor|bridge|tunnel|rail|transit|ferry|pier|casing|link|motorway|trunk|primary|secondary|tertiary|waterway/.test(id);
        if (isTransport || isRoadId) {
          if (/motorway|trunk|primary/.test(id) && !/tunnel|bridge|rail|ferry|service|minor|path|foot|step|link/.test(id)) {
            try { map.setLayerZoomRange(l.id, 0, 14.0); } catch (e) {}
          } else {
            map.setLayoutProperty(l.id, 'visibility', 'none');
          }
          continue;
        }
      }
      if (l.type === 'fill') {
        if (sl === 'transportation' || /pedestrian|plaza|footway|path|road_area|railway/.test(id)) {
          map.setLayoutProperty(l.id, 'visibility', 'none');
        } else if (/grass|wood|forest|park|garden|green|meadow/.test(id)) {
          map.setPaintProperty(l.id, 'fill-opacity', 0.65);
        } else if (/landuse|landcover|residential|commercial|retail|industrial|leisure|tourism|theme/.test(id)) {
          map.setPaintProperty(l.id, 'fill-opacity', 0.25);
        }
      }
    } catch (e) { console.warn('Skip:', l.id); }
  }
}

function createEmojiBadge(emoji, bgColor) {
  const size = 64, canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.beginPath(); ctx.arc(32, 32, 28, 0, Math.PI * 2);
  ctx.fillStyle = bgColor; ctx.fill();
  ctx.lineWidth = 4; ctx.strokeStyle = '#ffffff'; ctx.stroke();
  ctx.font = '32px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(emoji, 32, 34);
  return ctx.getImageData(0, 0, size, size);
}

function setupCustomLayers() {
  cleanBaseMap();
  const badges = [
    ['icon-baby', '🍼', '#ec4899', 1.9],
    ['icon-toilet', '🚻', '#06b6d4', 2.05],
    ['icon-attraction', '🎢', '#2563eb', 2.4],
    ['icon-food', '🍴', '#f59e0b', 2.5],
    ['icon-shop', '🛍️', '#10b981', 2.55],
    ['icon-station', '🚝', '#1e293b', 2.0],
    ['icon-ev', '🛗', '#7c3aed', 2.25]
  ];
  for (const [id, emoji, color, ratio] of badges) {
    if (!map.hasImage(id)) map.addImage(id, createEmojiBadge(emoji, color), { pixelRatio: ratio });
  }

  const beforeId = getRoadBeforeId(), font = getStyleFont();
  const empty = { type: 'FeatureCollection', features: [] };
  ['roads', 'areas', 'parkMask', 'blocks', 'stairs', 'route', 'pois'].forEach(id => {
    if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: empty });
  });

  const addSafe = (layer, before) => { if (!map.getLayer(layer.id)) map.addLayer(layer, before); };
  addSafe({ id: 'roads-casing', type: 'line', source: 'roads', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#8b9bb0', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 5.4, 17, 13, 19, 26] } }, beforeId);
  addSafe({ id: 'areas-outline', type: 'line', source: 'areas', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#8b9bb0', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 2.0, 17, 3.2, 19, 4.5] } }, beforeId);
  addSafe({ id: 'areas-fill', type: 'fill', source: 'areas', paint: { 'fill-color': '#ffffff' } }, beforeId);
  addSafe({ id: 'roads-line', type: 'line', source: 'roads', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 3.6, 17, 10, 19, 22] } }, beforeId);

  addSafe({ id: 'park-mask', type: 'fill', source: 'parkMask', paint: { 'fill-color': '#eef2f6', 'fill-opacity': 0.72 } });
  addSafe({ id: 'park-mask-line', type: 'line', source: 'parkMask', paint: { 'line-color': '#94a3b8', 'line-width': 1.2, 'line-opacity': 0.55 } });

  addSafe({ id: 'blocks-fill', type: 'fill', source: 'blocks', paint: { 'fill-color': '#ef4444', 'fill-opacity': 0.28 } });
  addSafe({ id: 'blocks-outline', type: 'line', source: 'blocks', paint: { 'line-color': '#dc2626', 'line-width': 2, 'line-dasharray': [2, 1] } });
  addSafe({ id: 'stairs-line', type: 'line', source: 'stairs', paint: { 'line-color': '#ef4444', 'line-width': 3.5, 'line-dasharray': [2, 1.5], 'line-opacity': 0.9 } });

  addSafe({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 9 } });
  addSafe({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#2563eb', 'line-width': 5.5 } });

  addSafe({
    id: 'poi-other', type: 'symbol', source: 'pois', minzoom: 15.0,
    filter: ['!', ['in', ['get', 'type'], ['literal', ['baby', 'toilet', 'station', 'ev']]]],
    layout: {
      'icon-image': ['match', ['get', 'type'], 'food', 'icon-food', 'shop', 'icon-shop', 'icon-attraction'],
      'icon-allow-overlap': false, 'icon-padding': 1, 'text-optional': true,
      'text-field': ['step', ['zoom'], '', 15.8, ['get', 'name']], 'text-font': font, 'text-size': 10.5,
      'text-anchor': 'top', 'text-offset': [0, 1.35], 'text-max-width': 8, 'text-padding': 1,
      'symbol-sort-key': ['get', 'sort']
    },
    paint: { 'text-color': ['match', ['get', 'type'], 'food', '#b45309', 'shop', '#047857', '#1e3a8a'], 'text-halo-color': '#ffffff', 'text-halo-width': 2.2 }
  });
  addSafe({
    id: 'poi-station', type: 'symbol', source: 'pois', minzoom: 13.5,
    filter: ['==', ['get', 'type'], 'station'],
    layout: {
      'icon-image': 'icon-station',
      'icon-allow-overlap': true, 'text-optional': true,
      'text-field': ['step', ['zoom'], '', 14.5, ['get', 'name']], 'text-font': font, 'text-size': 11,
      'text-anchor': 'top', 'text-offset': [0, 1.6], 'text-max-width': 10, 'text-padding': 2,
      'symbol-sort-key': 1
    },
    paint: { 'text-color': '#1e293b', 'text-halo-color': '#ffffff', 'text-halo-width': 2.4 }
  });
  addSafe({
    id: 'poi-ev', type: 'symbol', source: 'pois', minzoom: 15.5,
    filter: ['==', ['get', 'type'], 'ev'],
    layout: {
      'icon-image': 'icon-ev',
      'icon-allow-overlap': true, 'text-optional': true,
      'text-field': ['step', ['zoom'], '', 17.2, ['get', 'name']], 'text-font': font, 'text-size': 10,
      'text-anchor': 'top', 'text-offset': [0, 1.45], 'text-max-width': 8, 'text-padding': 1,
      'symbol-sort-key': 2
    },
    paint: { 'text-color': '#6d28d9', 'text-halo-color': '#ffffff', 'text-halo-width': 2.2 }
  });
  addSafe({
    id: 'poi-priority', type: 'symbol', source: 'pois', minzoom: 14.8,
    filter: ['in', ['get', 'type'], ['literal', ['baby', 'toilet']]],
    layout: {
      'icon-image': ['match', ['get', 'type'], 'baby', 'icon-baby', 'icon-toilet'],
      'icon-allow-overlap': true, 'text-optional': true,
      'text-field': ['step', ['zoom'], '', 16.0, ['get', 'name']], 'text-font': font, 'text-size': 11,
      'text-anchor': 'top', 'text-offset': [0, 1.65], 'text-max-width': 8, 'text-padding': 2,
      'symbol-sort-key': ['get', 'sort']
    },
    paint: { 'text-color': ['match', ['get', 'type'], 'baby', '#be185d', '#0e7490'], 'text-halo-color': '#ffffff', 'text-halo-width': 2.2 }
  });
}

function redrawAllGraphData() {
  if (!graph) return;
  renderAreas(); renderRoads(); renderParkMask(); renderStairs(); renderPois();
  if (blockedZones.length) renderBlocks();
  if (lastRouteResult) drawRouteResult(lastRouteResult);
}

function switchMapStyle(key) {
  if (!MAP_STYLES[key] || key === currentStyleKey) return;
  try {
    localStorage.setItem('mapStyleMode', key);
  } catch (e) {
    statusEl.textContent = '⚠️ ブラウザ設定で切替状態を保存できませんでした';
    return;
  }
  closeInfoModal();
  statusEl.textContent = `🗺️ 「${MAP_STYLES[key].label}」を読み込み中...`;
  location.reload();
}

function ensureCustomLayers() {
  if (layersInitialized) return true;
  const styleLayers = map.getStyle()?.layers;
  if (!styleLayers || styleLayers.length === 0) return false;
  try {
    setupCustomLayers();
    layersInitialized = true;
    return true;
  } catch (err) {
    statusEl.textContent = `❌ レイヤー初期化エラー: ${err?.message || err}`;
    console.error(err);
    return false;
  }
}

async function initGraphOnce() {
  if (dataInitialized) return;
  dataInitialized = true;
  try {
    if (typeof fetchAndBuildGraph !== 'function') {
      statusEl.textContent = '❌ routing.jsが未読み込み';
      return;
    }
    graph = await fetchAndBuildGraph(msg => { statusEl.textContent = msg; });
    if (!graph) {
      dataInitialized = false;
      statusEl.textContent = '⚠️ データ取得に失敗しました。右上の🔄か再読み込みで試してね';
      return;
    }
    applySpotOverrides(graph);
    applyExtraPaths(graph);
    ensureCustomLayers();
    redrawAllGraphData();
    const visibleCount = graph.pois.filter(isVisiblePoi).length;
    statusEl.textContent = `✅ 準備完了［${MAP_STYLES[currentStyleKey].label}］（施設${visibleCount}件）`;
    checkParkAutoGps();
  } catch (err) {
    dataInitialized = false;
    statusEl.textContent = `❌ 初期化エラー: ${err?.message || err}`;
  }
}

map.on('style.load', () => {
  ensureCustomLayers();
  initGraphOnce();
});
map.on('load', () => {
  ensureCustomLayers();
  initGraphOnce();
});

map.on('click', e => {
  searchResults.style.display = 'none';
  if (debugLayerTap) {
    const lon = e.lngLat.lng.toFixed(5);
    const lat = e.lngLat.lat.toFixed(5);
    const coordText = `${lon}, ${lat}`;
    const hits = map.queryRenderedFeatures(e.point);
    const seen = [];
    for (const h of hits) {
      const src = h.layer?.['source-layer'] || h.layer?.source || '';
      const tag = `${h.layer?.id}(${src})`;
      if (!seen.includes(tag)) seen.push(tag);
      if (seen.length >= 3) break;
    }
    let copied = '';
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(coordText).catch(() => {});
      copied = '（コピー済）';
    }
    statusEl.textContent = `📍 ${coordText}${copied} ｜ ${seen.join(' / ') || 'レイヤーなし'}`;
    console.log('Coord tap:', { lon: Number(lon), lat: Number(lat), hits });
    return;
  }
  if (!graph) return;
  const coord = [e.lngLat.lng, e.lngLat.lat];

  if (blockMode) {
    const hitIdx = blockedZones.findIndex(z => calcDist(coord[0], coord[1], z.lon, z.lat) <= z.radius);
    if (hitIdx >= 0) { blockedZones.splice(hitIdx, 1); statusEl.textContent = `🚧 規制エリアを解除（残り${blockedZones.length}か所）`; }
    else { blockedZones.push({ lon: coord[0], lat: coord[1], radius: BLOCK_RADIUS_M }); statusEl.textContent = `🚧 規制エリアを追加（合計${blockedZones.length}か所）`; }
    renderBlocks();
    if (startCoord && goalCoord) calculateAndDrawRoute(false);
    return;
  }

  const tapLayers = ['poi-priority', 'poi-ev', 'poi-station', 'poi-other'].filter(id => map.getLayer(id));
  if (tapLayers.length > 0) {
    const bbox = [[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]];
    const hits = map.queryRenderedFeatures(bbox, { layers: tapLayers });
    if (hits.length > 0) {
      const p = hits[0].properties, c = hits[0].geometry.coordinates;
      selectPoi({ n: p.name, lon: c[0], lat: c[1] }, false);
      return;
    }
  }

  if (!isInsidePark(coord)) { statusEl.textContent = '⚠️ ランド・シーの園内をタップしてね'; return; }
  if (currentGPS && isInsidePark(currentGPS)) { setStart(currentGPS); goalName = ''; setGoal(coord); calculateAndDrawRoute(true); }
  else if (!startCoord) { setStart(coord); if (goalCoord) calculateAndDrawRoute(true); else statusEl.textContent = '🟢 出発地セット！目的地をタップor上で検索してね'; }
  else { goalName = ''; setGoal(coord); calculateAndDrawRoute(true); }
});

searchInput.addEventListener('input', () => {
  const q = toHiragana(searchInput.value.trim());
  searchClear.style.display = q ? 'block' : 'none';
  if (!graph || !q) { searchResults.style.display = 'none'; return; }
  const matched = graph.pois.filter(p => isVisiblePoi(p) && p.k.includes(q)).slice(0, 12);
  if (matched.length === 0) searchResults.innerHTML = '<div class="result-item">該当する施設が見つかりません</div>';
  else {
    searchResults.innerHTML = matched.map((p, i) => {
      const icon = POI_ICONS[p.t] || '🎢';
      const tag = p.tag || (p.lat > 35.6303 ? 'ランド' : 'シー');
      return `<div class="result-item" data-idx="${i}"><span>${icon} ${escapeHtml(p.n)}</span><span class="result-tag">${tag}</span></div>`;
    }).join('');
    searchResults.querySelectorAll('.result-item').forEach((el, i) => el.addEventListener('click', () => selectPoi(matched[i], true)));
  }
  searchResults.style.display = 'block';
});

const escapeHtml = str => str.replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

function selectPoi(poi, shouldFly = true) {
  searchInput.value = poi.n; searchClear.style.display = 'block'; searchResults.style.display = 'none';
  if (currentGPS && isInsidePark(currentGPS)) setStart(currentGPS);
  goalName = poi.n; setGoal([poi.lon, poi.lat]);
  if (startCoord) calculateAndDrawRoute(true);
  else {
    if (shouldFly) map.flyTo({ center: [poi.lon, poi.lat], zoom: 17, bearing: getParkBearing(poi.lat), pitch: 0, speed: 1.5 });
    statusEl.textContent = `🔴「${poi.n}」セット！出発地をタップor「📍現在地」を押してね`;
  }
}

function clearSearch() { searchInput.value = ''; searchClear.style.display = 'none'; searchResults.style.display = 'none'; }

function routeToNearest(type) {
  if (!graph) return;
  searchResults.style.display = 'none';
  let origin = (currentGPS && isInsidePark(currentGPS)) ? currentGPS : startCoord;
  if (origin) setStart(origin);
  if (!origin) {
    const c = map.getCenter(); origin = [c.lng, c.lat];
    if (!isInsidePark(origin)) { statusEl.textContent = '⚠️ 先にランドかシーの地図を表示してね'; return; }
    setStart(origin);
  }
  const nearList = graph.pois.filter(p => p.t === type).map(p => ({ p, d: calcDist(origin[0], origin[1], p.lon, p.lat) })).sort((a, b) => a.d - b.d).slice(0, 6);
  const startId = findNearestNode(graph, origin, strollerMode);
  let best = null;
  for (const item of nearList) {
    const gId = findNearestNode(graph, [item.p.lon, item.p.lat], strollerMode);
    if (!gId) continue;
    const res = findPath(graph, startId, gId, { strollerMode, blockedZones, allowBlockedPenalty: false });
    if (res && (!best || res.meters < best.res.meters)) best = { poi: item.p, res };
  }
  if (!best) { statusEl.textContent = '⚠️ 近くに行けるルートが見つかりませんでした'; return; }
  goalName = best.poi.n; setGoal([best.poi.lon, best.poi.lat]);
  drawRouteResult(best.res); fitRouteBounds(best.res.coords);
}

function toggleBlockMode() {
  blockMode = !blockMode;
  if (blockMode) { blockBtn.textContent = '🚧 設置中（タップで追加）'; blockBtn.className = 'btn btn-block-on'; statusEl.textContent = '🚧 通行止めしたい場所をタップ！'; }
  else { blockBtn.textContent = `🚧 規制エリア${blockedZones.length ? `(${blockedZones.length})` : '追加'}`; blockBtn.className = 'btn btn-block-off'; statusEl.textContent = '✅ 通常操作に戻りました'; }
}

function toggleStroller() {
  strollerMode = !strollerMode;
  strollerBtn.textContent = strollerMode ? '👶♿ 階段回避ON' : '🚶 通常（階段OK）';
  strollerBtn.className = strollerMode ? 'btn btn-stroller-on' : 'btn btn-stroller-off';
  if (startCoord && goalCoord) calculateAndDrawRoute(false);
}

function applyParkGPS(coord) {
  currentGPS = coord;
  if (!isInsidePark(coord)) { statusEl.textContent = '📍 現在地はパーク外だよ（地図タップで出発地を選んでね）'; return; }
  setStart(coord);
  if (!gpsTracking) { try { geolocate.trigger(); } catch (err) { console.warn(err); } }
  if (goalCoord) calculateAndDrawRoute(true);
  else { map.flyTo({ center: coord, zoom: 17, bearing: getParkBearing(coord[1]), pitch: 0 }); statusEl.textContent = '🟢 現在地を出発に設定！'; }
}

function setStartFromGPS() {
  if (currentGPS) { applyParkGPS(currentGPS); return; }
  if (!navigator.geolocation) { statusEl.textContent = '⚠️ このブラウザではGPSが使えません'; return; }
  statusEl.textContent = '📍 GPS取得中...';
  navigator.geolocation.getCurrentPosition(
    pos => applyParkGPS([pos.coords.longitude, pos.coords.latitude]),
    () => { statusEl.textContent = '⚠️ 位置情報を取得できませんでした（権限を確認してね）'; },
    { enableHighAccuracy: true, timeout: 8000 }
  );
}

function resetAll() {
  startCoord = null; goalCoord = null; goalName = ''; lastRouteResult = null; blockedZones = [];
  if (blockMode) toggleBlockMode();
  blockBtn.textContent = '🚧 規制エリア追加';
  if (startMarker) { startMarker.remove(); startMarker = null; }
  if (goalMarker) { goalMarker.remove(); goalMarker = null; }
  clearSearch(); renderBlocks();
  map.getSource('route')?.setData({ type: 'FeatureCollection', features: [] });
  statusEl.textContent = '👆 出発地をタップ、または上で施設を検索してね';
}

async function refreshMapData() {
  searchResults.style.display = 'none';
  if (isRefreshing || typeof fetchAndBuildGraph !== 'function') return;
  if (!confirm('最新の配布データ（地図・施設）を読み込み直しますか？')) return;
  isRefreshing = true;
  const btn = refreshControl._btn;
  if (btn) { btn.disabled = true; btn.style.opacity = '0.45'; btn.textContent = '⏳'; }
  try {
    statusEl.textContent = '⏳ 配布データを再取得中...';
    const newGraph = await fetchAndBuildGraph(msg => { statusEl.textContent = msg; }, true);
    if (!newGraph) {
      statusEl.textContent = '⚠️ 更新に失敗しました（今のデータを保持しています）';
      return;
    }
    graph = newGraph;
    applySpotOverrides(graph);
    applyExtraPaths(graph);
    ensureCustomLayers();
    redrawAllGraphData();
    if (startCoord && goalCoord) calculateAndDrawRoute(false);
    const visibleCount = graph.pois.filter(isVisiblePoi).length;
    statusEl.textContent = `✅ 更新完了［${MAP_STYLES[currentStyleKey].label}］（施設${visibleCount}件）`;
  } catch (err) {
    statusEl.textContent = `⚠️ 更新エラー: ${err?.message || err}（今のデータを保持）`;
  } finally {
    isRefreshing = false;
    if (btn) { btn.disabled = false; btn.style.opacity = '1'; btn.textContent = '🔄'; }
  }
}

function flyToPark(key) { const p = PARKS[key]; map.flyTo({ center: p.center, zoom: p.zoom, bearing: p.bearing, pitch: 0, speed: 1.5 }); }
function setStart(coord) { startCoord = coord; if (startMarker) startMarker.remove(); startMarker = new maplibregl.Marker({ color: '#10b981' }).setLngLat(coord).addTo(map); }
function setGoal(coord) { goalCoord = coord; if (goalMarker) goalMarker.remove(); goalMarker = new maplibregl.Marker({ color: '#ef4444' }).setLngLat(coord).addTo(map); }

function renderAreas() {
  map.getSource('areas')?.setData({ type: 'FeatureCollection', features: (graph.areas || []).map(poly => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [poly] } })) });
}

function renderRoads() {
  const features = [];
  for (const [id, edges] of Object.entries(graph.adj)) {
    const ca = graph.nodes[id];
    for (const e of edges) {
      if (e.s || e.v || e.a || id >= e.to) continue;
      if (graph.nodes[e.to]) features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [ca, graph.nodes[e.to]] } });
    }
  }
  map.getSource('roads')?.setData({ type: 'FeatureCollection', features });
}

function renderParkMask() {
  const pm = graph.parkMask;
  if (!pm || (!pm.holes?.length && !pm.extras?.length)) return;
  const features = [];
  if (pm.holes?.length) {
    const world = [[139.84, 35.60], [139.92, 35.60], [139.92, 35.66], [139.84, 35.66], [139.84, 35.60]];
    features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [world, ...pm.holes] } });
  }
  for (const poly of pm.extras || []) features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [poly] } });
  map.getSource('parkMask')?.setData({ type: 'FeatureCollection', features });
}

function renderStairs() {
  map.getSource('stairs')?.setData({ type: 'FeatureCollection', features: graph.stairs.map(pair => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: pair } })) });
}

function renderPois() {
  const sortMap = { baby: 1, station: 1, toilet: 2, ev: 2, attraction: 2, food: 3, shop: 4 };
  const majorRx = /ソアリン|フローズン|ラプンツェル|ピーターパン|ビジーバギー|タワー・オブ・テラー|トイ・ストーリー|センター・オブ・ジ・アース|インディ|レイジング|海底2万マイル|シーライダー|タートル・トーク|マジックランプ|シンドバッド|グリーティング|サルードス|美女と野獣|ベイマックス|ハニーハント|ビッグサンダー|スプラッシュ|ホーンテッド|モンスターズ/;
  map.getSource('pois')?.setData({
    type: 'FeatureCollection',
    features: graph.pois.filter(isVisiblePoi).map(p => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
      properties: { name: p.n, type: p.t, sort: (p.t === 'attraction' && majorRx.test(p.n)) ? 1 : (sortMap[p.t] || 5) }
    }))
  });
}

function renderBlocks() {
  map.getSource('blocks')?.setData({ type: 'FeatureCollection', features: blockedZones.map(z => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [makeCirclePolygon(z.lon, z.lat, z.radius)] } })) });
}

function calculateAndDrawRoute(shouldFit = true) {
  const startId = findNearestNode(graph, startCoord, strollerMode);
  const goalId = findNearestNode(graph, goalCoord, strollerMode);
  if (!startId || !goalId) { statusEl.textContent = '⚠️ 近くに歩道が見つかりませんでした'; return; }
  let result = findPath(graph, startId, goalId, { strollerMode, blockedZones, allowBlockedPenalty: false });
  if (!result && blockedZones.length > 0) result = findPath(graph, startId, goalId, { strollerMode, blockedZones, allowBlockedPenalty: true });
  if (!result) { lastRouteResult = null; map.getSource('route')?.setData({ type: 'FeatureCollection', features: [] }); statusEl.textContent = '⚠️ 階段なしでは行けないエリアのようです'; return; }
  drawRouteResult(result);
  if (shouldFit) fitRouteBounds(result.coords);
}

function drawRouteResult(result) {
  lastRouteResult = result;
  map.getSource('route')?.setData({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: result.coords } }] });
  const mins = Math.max(1, Math.round(result.meters / (strollerMode ? 60 : 80)));
  statusEl.textContent = `${strollerMode ? '👶♿階段回避' : '🚶通常'}｜${goalName ? `「${goalName}」まで ` : ''}約${result.meters}m（約${mins}分）${result.usedBlocked ? ' ⚠️一部規制内通過' : ''}`;
}

function fitRouteBounds(coords) {
  const bounds = coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
  map.fitBounds(bounds, { padding: { top: 145, bottom: 230, left: 45, right: 45 }, bearing: getParkBearing(coords[0][1]), pitch: 0, maxZoom: 18 });
}
