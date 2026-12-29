if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(console.warn);
}

const PARKS = {
  land: { center: [139.8804, 35.6329], zoom: 16.5, bearing: 155 },
  sea:  { center: [139.8889, 35.6271], zoom: 16.5, bearing: -108 }
};
const BLOCK_RADIUS_M = 35;
const POI_ICONS = { baby: '🍼', toilet: '🚻', attraction: '🎢', food: '🍴', shop: '🛍️' };

let graph = null, strollerMode = true, blockMode = false, blockedZones = [];
let startCoord = null, goalCoord = null, goalName = '';
let startMarker = null, goalMarker = null, currentGPS = null;
let autoGpsChecked = false, gpsTracking = false, isRefreshing = false;

const statusEl = document.getElementById('status');
const strollerBtn = document.getElementById('strollerBtn');
const blockBtn = document.getElementById('blockBtn');
const searchInput = document.getElementById('searchInput');
const searchClear = document.getElementById('searchClear');
const searchResults = document.getElementById('searchResults');

window.addEventListener('error', e => { statusEl.textContent = `❌ 実行エラー: ${e.message}`; });
const getParkBearing = lat => (lat > 35.6303 ? PARKS.land.bearing : PARKS.sea.bearing);

const map = new maplibregl.Map({
  container: 'map',
  style: 'https://tile.openstreetmap.jp/styles/osm-bright-ja/style.json',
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
  onRemove() {
    this._container.parentNode?.removeChild(this._container);
  }
}
const refreshControl = new RefreshDataControl();
map.addControl(refreshControl, 'top-right');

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
  const bld = layers.find(l => l.id.toLowerCase().includes('building'));
  return bld ? bld.id : layers.find(l => l.type === 'symbol')?.id;
}

function cleanBaseMap() {
  for (const l of map.getStyle()?.layers || []) {
    const id = l.id.toLowerCase();
    try {
      if (l.type === 'background') { map.setPaintProperty(l.id, 'background-color', '#dce2ea'); continue; }
      if (id.includes('building')) {
        if (l.type === 'fill') { map.setPaintProperty(l.id, 'fill-color', '#9aa6b5'); map.setPaintProperty(l.id, 'fill-opacity', 0.62); }
        if (l.type === 'fill-extrusion') { map.setPaintProperty(l.id, 'fill-extrusion-color', '#9aa6b5'); map.setPaintProperty(l.id, 'fill-extrusion-opacity', 0.62); }
        if (l.type === 'line') { map.setPaintProperty(l.id, 'line-color', '#748294'); map.setPaintProperty(l.id, 'line-opacity', 0.85); }
        continue;
      }
      if (/rail|transit|ferry|boundary|border|water|aero/.test(id)) continue;
      if (l.type === 'line') {
        const hasDash = Boolean(l.paint?.['line-dasharray']);
        const isPath = /path|foot|step|pedestrian|track|sidewalk/.test(id);
        const isMajor = /motorway|trunk|primary|secondary|tertiary|minor|service/.test(id);
        if (isPath || (l['source-layer'] === 'transportation' && hasDash && !isMajor)) map.setLayoutProperty(l.id, 'visibility', 'none');
      }
      if (l.type === 'fill') {
        if (l['source-layer'] === 'transportation' || /pedestrian|plaza|footway|path|road_area/.test(id)) map.setLayoutProperty(l.id, 'visibility', 'none');
        else if (/grass|wood|forest|park|garden|green|meadow/.test(id)) map.setPaintProperty(l.id, 'fill-opacity', 0.68);
        else if (/landuse|landcover|residential|commercial|retail|industrial|leisure|tourism|theme/.test(id)) map.setPaintProperty(l.id, 'fill-opacity', 0.25);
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

map.on('load', async () => {
  try {
    cleanBaseMap();
    map.addImage('icon-baby', createEmojiBadge('🍼', '#ec4899'), { pixelRatio: 1.9 });
    map.addImage('icon-toilet', createEmojiBadge('🚻', '#06b6d4'), { pixelRatio: 2.05 });
    map.addImage('icon-attraction', createEmojiBadge('🎢', '#2563eb'), { pixelRatio: 2.4 });
    map.addImage('icon-food', createEmojiBadge('🍴', '#f59e0b'), { pixelRatio: 2.5 });
    map.addImage('icon-shop', createEmojiBadge('🛍️', '#10b981'), { pixelRatio: 2.55 });

    const beforeId = getRoadBeforeId(), font = getStyleFont();
    const empty = { type: 'FeatureCollection', features: [] };
    ['roads', 'areas', 'parkMask', 'blocks', 'stairs', 'route', 'pois'].forEach(id => map.addSource(id, { type: 'geojson', data: empty }));

    map.addLayer({ id: 'roads-casing', type: 'line', source: 'roads', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#8b9bb0', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 5.4, 17, 13, 19, 26] } }, beforeId);
    map.addLayer({ id: 'areas-outline', type: 'line', source: 'areas', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#8b9bb0', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 2.0, 17, 3.2, 19, 4.5] } }, beforeId);
    map.addLayer({ id: 'areas-fill', type: 'fill', source: 'areas', paint: { 'fill-color': '#ffffff' } }, beforeId);
    map.addLayer({ id: 'roads-line', type: 'line', source: 'roads', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 3.6, 17, 10, 19, 22] } }, beforeId);

    map.addLayer({ id: 'park-mask', type: 'fill', source: 'parkMask', paint: { 'fill-color': '#eef2f6', 'fill-opacity': 0.72 } });
    map.addLayer({ id: 'park-mask-line', type: 'line', source: 'parkMask', paint: { 'line-color': '#94a3b8', 'line-width': 1.2, 'line-opacity': 0.55 } });

    map.addLayer({ id: 'blocks-fill', type: 'fill', source: 'blocks', paint: { 'fill-color': '#ef4444', 'fill-opacity': 0.28 } });
    map.addLayer({ id: 'blocks-outline', type: 'line', source: 'blocks', paint: { 'line-color': '#dc2626', 'line-width': 2, 'line-dasharray': [2, 1] } });
    map.addLayer({ id: 'stairs-line', type: 'line', source: 'stairs', paint: { 'line-color': '#ef4444', 'line-width': 3.5, 'line-dasharray': [2, 1.5], 'line-opacity': 0.9 } });

    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 9 } });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#2563eb', 'line-width': 5.5 } });

    map.addLayer({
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
    map.addLayer({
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

    if (typeof fetchAndBuildGraph !== 'function') { statusEl.textContent = '❌ routing.jsが未読み込み'; return; }
    graph = await fetchAndBuildGraph(msg => { statusEl.textContent = msg; });
    if (!graph) { statusEl.textContent = '⚠️ データ取得に失敗しました。右上の🔄か再読み込みで試してね'; return; }
    renderAreas(); renderRoads(); renderParkMask(); renderStairs(); renderPois();
    statusEl.textContent = `✅ 準備完了（施設${graph.pois.length}件）検索か地図タップしてね`;
    checkParkAutoGps();
  } catch (err) {
    statusEl.textContent = `❌ 初期化エラー: ${err?.message || err}`;
  }
});

map.on('click', e => {
  searchResults.style.display = 'none';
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
  else if (!startCoord) { setStart(coord); if (goalCoord) calculateAndDrawRoute(true); else statusEl.textContent = '🟢 出発地セット！目的地をタップor上で検索してね'; }
  else { goalName = ''; setGoal(coord); calculateAndDrawRoute(true); }
});

searchInput.addEventListener('input', () => {
  const q = toHiragana(searchInput.value.trim());
  searchClear.style.display = q ? 'block' : 'none';
  if (!graph || !q) { searchResults.style.display = 'none'; return; }
  const matched = graph.pois.filter(p => p.k.includes(q)).slice(0, 12);
  if (matched.length === 0) searchResults.innerHTML = '<div class="result-item">該当する施設が見つかりません</div>';
  else {
    searchResults.innerHTML = matched.map((p, i) => {
      const icon = POI_ICONS[p.t] || '🎢';
      return `<div class="result-item" data-idx="${i}"><span>${icon} ${escapeHtml(p.n)}</span><span class="result-tag">${p.lat > 35.6303 ? 'ランド' : 'シー'}</span></div>`;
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
  strollerBtn.textContent = strollerMode ? '👶 階段回避ON' : '🚶 通常（階段OK）';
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
  startCoord = null; goalCoord = null; goalName = ''; blockedZones = [];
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
  if (!confirm('最新の地図・施設データに更新しますか？\n（Wi-Fi環境がおすすめ・約10〜20秒）')) return;
  isRefreshing = true;
  const btn = refreshControl._btn;
  if (btn) { btn.disabled = true; btn.style.opacity = '0.45'; btn.textContent = '⏳'; }
  try {
    statusEl.textContent = '⏳ 最新ルートデータを取得中...（約10〜20秒）';
    const newGraph = await fetchAndBuildGraph(msg => { statusEl.textContent = msg; }, true);
    if (!newGraph) {
      statusEl.textContent = '⚠️ 更新に失敗しました（今のデータを保持しています）';
      return;
    }
    graph = newGraph;
    renderAreas(); renderRoads(); renderParkMask(); renderStairs(); renderPois();
    if (startCoord && goalCoord) calculateAndDrawRoute(false);
    statusEl.textContent = `✅ 最新データに更新完了（施設${graph.pois.length}件）`;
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
  const sortMap = { baby: 1, toilet: 2, attraction: 2, food: 3, shop: 4 };
  const majorRx = /ソアリン|フローズン|ラプンツェル|ピーターパン|ビジーバギー|タワー・オブ・テラー|トイ・ストーリー|センター・オブ・ジ・アース|インディ|レイジング|海底2万マイル|シーライダー|タートル・トーク|マジックランプ|シンドバッド|グリーティング|サルードス|美女と野獣|ベイマックス|ハニーハント|ビッグサンダー|スプラッシュ|ホーンテッド|モンスターズ/;
  map.getSource('pois')?.setData({
    type: 'FeatureCollection',
    features: graph.pois.map(p => ({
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
  if (!result) { map.getSource('route')?.setData({ type: 'FeatureCollection', features: [] }); statusEl.textContent = '⚠️ 階段なしでは行けないエリアのようです'; return; }
  drawRouteResult(result);
  if (shouldFit) fitRouteBounds(result.coords);
}

function drawRouteResult(result) {
  map.getSource('route')?.setData({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: result.coords } }] });
  const mins = Math.max(1, Math.round(result.meters / (strollerMode ? 60 : 80)));
  statusEl.textContent = `${strollerMode ? '👶階段回避' : '🚶通常'}｜${goalName ? `「${goalName}」まで ` : ''}約${result.meters}m（約${mins}分）${result.usedBlocked ? ' ⚠️一部規制内通過' : ''}`;
}

function fitRouteBounds(coords) {
  const bounds = coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
  map.fitBounds(bounds, { padding: { top: 145, bottom: 205, left: 45, right: 45 }, bearing: getParkBearing(coords[0][1]), pitch: 0, maxZoom: 18 });
}
