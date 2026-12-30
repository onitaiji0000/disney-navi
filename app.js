if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(console.warn);
}

// === 設定スイッチ（あとで1行で切り替えOK） ===
const DEFAULT_MAP_STYLE = 'positron'; // 'positron' | 'bright' | 'osmjp'
const SHOW_STYLE_SWITCHER = true;     // デザイン確定後に false にすると比較ボタンを非表示
const HIDE_BASE_ROADS = true;         // false にすると背景地図の道路・鉄道・航路を戻す
const HIDE_BASE_SYMBOLS = true;       // false にすると背景地図の英語ラベル・小アイコンを戻す

const MAP_STYLES = {
  positron: {
    label: 'Positron（淡め）',
    url: 'https://tiles.openfreemap.org/styles/positron',
    attrHtml: '<a href="https://openfreemap.org/" target="_blank" rel="noopener">OpenFreeMap</a> · <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>'
  },
  bright: {
    label: 'Bright（明るめ）',
    url: 'https://tiles.openfreemap.org/styles/bright',
    attrHtml: '<a href="https://openfreemap.org/" target="_blank" rel="noopener">OpenFreeMap</a> · <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>'
  },
  osmjp: {
    label: 'OSM JP（従来）',
    url: 'https://tile.openstreetmap.jp/styles/osm-bright-ja/style.json',
    attrHtml: '<a href="https://tile.openstreetmap.jp/" target="_blank" rel="noopener">OSM Japan</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>'
  }
};

// 広場・鑑賞エリア・遊び場を非表示（劇場・グリ・フォートレスは残す）
// ※フォートレスも消したい場合は下の「|フォートレス」を削除すればOK
const KEEP_ATTRACTION_RX = /シアター|ショーベース|ブロードウェイ・ミュージックシアター|マジックランプ|フォレストシアター|グリーティング|サルードス|ヴィレッジ|ミッキーの家|ミニーのスタイルスタジオ|プラザパビリオン|フォートレス/i;
const HIDDEN_ATTRACTION_RX = /ビリーヴ|believe|リドアイル|lido\s*isle|ハーバーサイド・?テラス|ピアッツァ・?トポリーノ|ミッキー広場|フォアコート|広場|プレイグラウンド|playground|トゥーンパーク|遊び場|パークエントランス|プロムナード|アクアスフィア|パートナーズ像|ウォルト.*像|ミッキー.*像|噴水|フォトロケ|フォトスポット|鑑賞エリア|展望台|ビューポイント|viewpoint|パークウェイ|キャッスルガーデン|中央鑑賞|パレードルート/i;
const STANDALONE_LAND_RX = /^(メディテレーニアンハーバー|アメリカンウォーターフロント|ミステリアスアイランド|マーメイドラグーン|ロストリバーデルタ|ポートディスカバリー|アラビアンコースト|ファンタジースプリングス|ワールドバザール|アドベンチャーランド|ウエスタンランド|クリッターカントリー|ファンタジーランド|トゥーンタウン|トゥモローランド|エントランス|パークエントランス)$/;

const PARKS = {
  land: { center: [139.8804, 35.6329], zoom: 16.5, bearing: 155 },
  sea:  { center: [139.8889, 35.6271], zoom: 16.5, bearing: -108 }
};
const BLOCK_RADIUS_M = 35;
const POI_ICONS = { baby: '🍼', toilet: '🚻', attraction: '🎢', food: '🍴', shop: '🛍️' };

let currentStyleKey = DEFAULT_MAP_STYLE;
try {
  const saved = localStorage.getItem('mapStyleMode');
  if (SHOW_STYLE_SWITCHER && saved && MAP_STYLES[saved]) currentStyleKey = saved;
} catch (e) {}

let graph = null, strollerMode = true, blockMode = false, blockedZones = [];
let startCoord = null, goalCoord = null, goalName = '', lastRouteResult = null;
let startMarker = null, goalMarker = null, currentGPS = null;
let autoGpsChecked = false, gpsTracking = false, isRefreshing = false;
let styleApplying = false, styleTimer = null, debugLayerTap = false;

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
      ? '🔎 レイヤー調査モード：ON（地図をタップ）'
      : '🔎 レイヤー調査モード：OFF（不要線チェック用）';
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
    statusEl.textContent = '🔎 調査ON：消したい線をタップするとレイヤー名を表示します';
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
  const bld = layers.find(l => (l.id || '').toLowerCase().includes('building') || l['source-layer'] === 'building');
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
      if (id.includes('building') || sl === 'building') {
        if (l.type === 'fill') { map.setPaintProperty(l.id, 'fill-color', '#9aa6b5'); map.setPaintProperty(l.id, 'fill-opacity', 0.6); }
        if (l.type === 'fill-extrusion') { map.setPaintProperty(l.id, 'fill-extrusion-color', '#9aa6b5'); map.setPaintProperty(l.id, 'fill-extrusion-opacity', 0.6); }
        if (l.type === 'line') { map.setPaintProperty(l.id, 'line-color', '#748294'); map.setPaintProperty(l.id, 'line-opacity', 0.8); }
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
    ['icon-shop', '🛍️', '#10b981', 2.55]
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
    filter: ['!', ['in', ['get', 'type'], ['literal', ['baby', 'toilet']]]],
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
  if (!MAP_STYLES[key] || key === currentStyleKey || styleApplying) return;
  styleApplying = true;
  currentStyleKey = key;
  try { localStorage.setItem('mapStyleMode', key); } catch (e) {}
  updateAttributionUI();
  updateStyleSwitcherUI();
  closeInfoModal();
  statusEl.textContent = `🗺️ 「${MAP_STYLES[key].label}」に切替中...`;
  clearTimeout(styleTimer);
  styleTimer = setTimeout(() => {
    styleApplying = false;
    statusEl.textContent = '⚠️ 地図スタイルの切替に時間がかかっています（通信状況を確認してね）';
  }, 8000);
  map.once('style.load', () => {
    clearTimeout(styleTimer);
    try {
      setupCustomLayers();
      redrawAllGraphData();
      statusEl.textContent = `✅ 「${MAP_STYLES[key].label}」に切替完了`;
    } catch (err) {
      statusEl.textContent = `❌ 切替エラー: ${err?.message || err}`;
    } finally {
      styleApplying = false;
    }
  });
  map.setStyle(MAP_STYLES[key].url);
}

map.on('load', async () => {
  try {
    setupCustomLayers();
    if (typeof fetchAndBuildGraph !== 'function') { statusEl.textContent = '❌ routing.jsが未読み込み'; return; }
    graph = await fetchAndBuildGraph(msg => { statusEl.textContent = msg; });
    if (!graph) { statusEl.textContent = '⚠️ データ取得に失敗しました。右上の🔄か再読み込みで試してね'; return; }
    redrawAllGraphData();
    const visibleCount = graph.pois.filter(isVisiblePoi).length;
    statusEl.textContent = `✅ 準備完了（施設${visibleCount}件）検索か地図タップしてね`;
    checkParkAutoGps();
  } catch (err) {
    statusEl.textContent = `❌ 初期化エラー: ${err?.message || err}`;
  }
});

map.on('click', e => {
  searchResults.style.display = 'none';
  if (debugLayerTap) {
    const hits = map.queryRenderedFeatures(e.point);
    const seen = [];
    for (const h of hits) {
      const src = h.layer?.['source-layer'] || h.layer?.source || '';
      const tag = `${h.layer?.id}(${src})`;
      if (!seen.includes(tag)) seen.push(tag);
      if (seen.length >= 6) break;
    }
    statusEl.textContent = seen.length ? `🔎 ${seen.join(' / ')}` : '🔎 該当レイヤーなし';
    console.log('Layer tap hits:', hits);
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

  if (map.getLayer('poi-priority')) {
    const bbox = [[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]];
    const hits = map.queryRenderedFeatures(bbox, { layers: ['poi-priority', 'poi-other'] });
    if (hits.length > 0) {
      const p = hits[0].properties, c = hits[0].geometry.coordinates;
      selectPoi({ n: p.name, lon: c[0], lat: c[1] }, false);
      return;
    }
  }

  if (!isInsidePark(coord)) { statusEl.textContent = '⚠️ ランド・シーの園内をタップしてね'; return; }
  if (currentGPS && isInsidePark(currentGPS)) { setStart(currentGPS); goalName = ''; setGoal(coord); calculateAndDrawRoute(true); }
  else if (!startCoord) { setStart(coord); if (goalCoord) calculateAndDrawRoute(tru
