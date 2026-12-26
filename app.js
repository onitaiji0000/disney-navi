if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(console.warn);
}

const PARKS = {
  land: { center: [139.8804, 35.6329], zoom: 16.5, bearing: 155 },
  sea:  { center: [139.8851, 35.6267], zoom: 16.5, bearing: -108 }
};
const BLOCK_RADIUS_M = 35;

let graph = null, strollerMode = true, blockMode = false, blockedZones = [];
let startCoord = null, goalCoord = null, goalName = '';
let startMarker = null, goalMarker = null, currentGPS = null;
let autoGpsStarted = false;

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

geolocate.on('geolocate', e => {
  currentGPS = [e.coords.longitude, e.coords.latitude];
  if (isInsidePark(currentGPS)) {
    setStart(currentGPS);
    if (goalCoord && !blockMode) calculateAndDrawRoute(false);
  }
});

function startAutoGps() {
  if (autoGpsStarted) return;
  autoGpsStarted = true;
  setTimeout(() => { try { geolocate.trigger(); } catch (err) { console.warn(err); } }, 600);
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
      if (id.includes('building')) {
        if (l.type === 'fill') map.setPaintProperty(l.id, 'fill-opacity', 0.42);
        if (l.type === 'fill-extrusion') map.setPaintProperty(l.id, 'fill-extrusion-opacity', 0.42);
        if (l.type === 'line') map.setPaintProperty(l.id, 'line-opacity', 0.55);
        continue;
      }
      if (/rail|transit|ferry|boundary|border|water|aero/.test(id)) continue;
      if (l.type === 'line') {
        const hasDash = Boolean(l.paint?.['line-dasharray']);
        const isPath = /path|foot|step|pedestrian|track|sidewalk/.test(id);
        const isMajor = /motorway|trunk|primary|secondary|tertiary|minor|service/.test(id);
        if (isPath || (l['source-layer'] === 'transportation' && hasDash && !isMajor)) map.setLayoutProperty(l.id, 'visibility', 'none');
      }
      if (l.type === 'fill' && (l['source-layer'] === 'transportation' || /pedestrian|plaza|footway|path|road_area/.test(id))) {
        map.setLayoutProperty(l.id, 'visibility', 'none');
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
    map.addImage('icon-baby', createEmojiBadge('🍼', '#ec4899'), { pixelRatio: 2.3 });
    map.addImage('icon-toilet', createEmojiBadge('🚻', '#06b6d4'), { pixelRatio: 2.5 });

    const beforeId = getRoadBeforeId();
    const empty = { type: 'FeatureCollection', features: [] };
    ['roads', 'areas', 'blocks', 'stairs', 'route', 'pois', 'traps'].forEach(id => map.addSource(id, { type: 'geojson', data: empty }));

    map.addLayer({ id: 'roads-casing', type: 'line', source: 'roads', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#94a3b8', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 2.6, 17, 5.2, 19, 8.2] } }, beforeId);
    map.addLayer({ id: 'areas-outline', type: 'line', source: 'areas', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#94a3b8', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 1.4, 17, 2.2, 19, 3.0] } }, beforeId);
    map.addLayer({ id: 'areas-fill', type: 'fill', source: 'areas', paint: { 'fill-color': '#ffffff' } }, beforeId);
    map.addLayer({ id: 'roads-line', type: 'line', source: 'roads', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 1.4, 17, 3.2, 19, 5.2] } }, beforeId);

    map.addLayer({ id: 'blocks-fill', type: 'fill', source: 'blocks', paint: { 'fill-color': '#ef4444', 'fill-opacity': 0.28 } });
    map.addLayer({ id: 'blocks-outline', type: 'line', source: 'blocks', paint: { 'line-color': '#dc2626', 'line-width': 2, 'line-dasharray': [2, 1] } });
    map.addLayer({ id: 'stairs-line', type: 'line', source: 'stairs', paint: { 'line-color': '#ef4444', 'line-width': 3.5, 'line-dasharray': [2, 1.5], 'line-opacity': 0.85 } });

    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 9 } });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#2563eb', 'line-width': 5.5 } });

    map.addLayer({
      id: 'poi-dots', type: 'circle', source: 'pois', minzoom: 15.8,
      filter: ['!', ['in', ['get', 'type'], ['literal', ['baby', 'toilet']]]],
      paint: { 'circle-radius': ['match', ['get', 'type'], 'attraction', 5.5, 4.8], 'circle-color': ['match', ['get', 'type'], 'food', '#f59e0b', '#2563eb'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 }
    });
    map.addLayer({
      id: 'poi-icons', type: 'symbol', source: 'pois', minzoom: 15.0,
      filter: ['in', ['get', 'type'], ['literal', ['baby', 'toilet']]],
      layout: { 'icon-image': ['match', ['get', 'type'], 'baby', 'icon-baby', 'icon-toilet'], 'icon-allow-overlap': true, 'symbol-sort-key': ['get', 'sort'] }
    });
    map.addLayer({
      id: 'poi-labels', type: 'symbol', source: 'pois', minzoom: 16.0,
      layout: {
        'text-field': ['get', 'name'], 'text-font': getStyleFont(), 'text-size': 11, 'text-anchor': 'top',
        'text-offset': ['case', ['in', ['get', 'type'], ['literal', ['baby', 'toilet']]], ['literal', [0, 1.35]], ['literal', [0, 0.75]]],
        'text-max-width': 9, 'text-padding': 4, 'symbol-sort-key': ['get', 'sort']
      },
      paint: { 'text-color': ['match', ['get', 'type'], 'baby', '#be185d', 'toilet', '#0e7490', 'food', '#b45309', '#1e3a8a'], 'text-halo-color': '#ffffff', 'text-halo-width': 2.2 }
    });

    // 【一時的な診断モード】隠れ大回りトラップ（🟡階段 / 🟣道の途切れ）
    map.addLayer({
      id: 'trap-dots', type: 'circle', source: 'traps',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 6.5, 17, 9],
        'circle-color': ['match', ['get', 'kind'], 'stair', '#eab308', '#9333ea'],
        'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5
      }
    });

    if (typeof fetchAndBuildGraph !== 'function') { statusEl.textContent = '❌ routing.jsが未読み込み'; return; }
    graph = await fetchAndBuildGraph(msg => { statusEl.textContent = msg; });
    if (!graph) { statusEl.textContent = '⚠️ データ取得に失敗しました。再読み込みしてね'; return; }
    renderAreas(); renderRoads(); renderStairs(); renderPois();
    const t = renderDetourTraps();
    statusEl.textContent = `🔍 大回り診断｜🟡階段:${t.stair}件 🟣途切れ:${t.gap}件（ピンタップで詳細）`;
    startAutoGps();
  } catch (err) {
    statusEl.textContent = `❌ 初期化エラー: ${err?.message || err}`;
  }
});

function findLimitedDist(startId, goalId, maxDist) {
  const goalCoord = graph.nodes[goalId];
  const heap = new MinHeap(), dist = new Map([[startId, 0]]);
  heap.push({ id: startId, f: 0 });
  while (heap.size > 0) {
    const { id: cur, f } = heap.pop();
    if (f > maxDist) return Infinity;
    const curD = dist.get(cur);
    if (cur === goalId) return Math.round(curD);
    for (const e of graph.adj[cur] || []) {
      if (e.s) continue;
      const nd = curD + e.d;
      if (nd <= maxDist && nd < (dist.get(e.to) ?? Infinity)) {
        dist.set(e.to, nd);
        const nc = graph.nodes[e.to];
        heap.push({ id: e.to, f: nd + calcDist(nc[0], nc[1], goalCoord[0], goalCoord[1]) });
      }
    }
  }
  return Infinity;
}

function renderDetourTraps() {
  const main = graph.strollerMain || {}, traps = [];
  const addTrap = (lon, lat, kind, detour) => {
    if (traps.some(t => t.kind === kind && calcDist(lon, lat, t.lon, t.lat) < 22)) return;
    traps.push({ lon, lat, kind, detour });
  };

  // ① 階段の塊の両端（メイン歩道同士）で100m以上の大回りになる箇所を検出
  const stairAdj = {};
  for (const [id, edges] of Object.entries(graph.adj)) {
    for (const e of edges) {
      if (!e.s) continue;
      if (!stairAdj[id]) stairAdj[id] = [];
      stairAdj[id].push(e.to);
    }
  }
  const sSeen = new Set();
  for (const sid of Object.keys(stairAdj)) {
    if (sSeen.has(sid)) continue;
    const comp = [], q = [sid];
    sSeen.add(sid);
    while (q.length > 0) {
      const cur = q.shift();
      comp.push(cur);
      for (const nxt of stairAdj[cur] || []) if (!sSeen.has(nxt)) { sSeen.add(nxt); q.push(nxt); }
    }
    const ends = comp.filter(id => main[id]);
    for (let i = 0; i < ends.length; i++) {
      for (let j = i + 1; j < ends.length; j++) {
        const ca = graph.nodes[ends[i]], cb = graph.nodes[ends[j]];
        const direct = calcDist(ca[0], ca[1], cb[0], cb[1]);
        if (direct < 2 || direct > 55) continue;
        const detour = findLimitedDist(ends[i], ends[j], 260);
        if (detour >= 100) addTrap((ca[0] + cb[0]) / 2, (ca[1] + cb[1]) / 2, 'stair', detour);
      }
    }
  }

  // ② 道の行き止まり（端点）から12m以内に別ルートがあるのに100m以上大回りになる箇所を検出
  const mainIds = Object.keys(main);
  for (const u of mainIds) {
    const walkEdges = (graph.adj[u] || []).filter(e => !e.s);
    if (walkEdges.length !== 1) continue;
    const cu = graph.nodes[u];
    let bestV = null, bestD = 12;
    for (const v of mainIds) {
      if (v === u || v === walkEdges[0].to) continue;
      const cv = graph.nodes[v];
      if (Math.abs(cu[0] - cv[0]) > 0.00016 || Math.abs(cu[1] - cv[1]) > 0.00016) continue;
      const d = calcDist(cu[0], cu[1], cv[0], cv[1]);
      if (d < bestD) { bestD = d; bestV = v; }
    }
    if (bestV) {
      const detour = findLimitedDist(u, bestV, 260);
      if (detour >= 100) {
        const cv = graph.nodes[bestV];
        addTrap((cu[0] + cv[0]) / 2, (cu[1] + cv[1]) / 2, 'gap', detour);
      }
    }
  }

  map.getSource('traps')?.setData({
    type: 'FeatureCollection',
    features: traps.map(t => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [t.lon, t.lat] },
      properties: { kind: t.kind, detour: t.detour === Infinity ? 260 : t.detour, over: t.detour === Infinity ? 1 : 0 }
    }))
  });
  return { stair: traps.filter(t => t.kind === 'stair').length, gap: traps.filter(t => t.kind === 'gap').length };
}

map.on('click', e => {
  searchResults.style.display = 'none';
  if (!graph) return;
  const coord = [e.lngLat.lng, e.lngLat.lat];

  if (map.getLayer('trap-dots')) {
    const tb = [[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]];
    const th = map.queryRenderedFeatures(tb, { layers: ['trap-dots'] });
    if (th.length > 0) {
      const p = th[0].properties, c = th[0].geometry.coordinates;
      const label = p.kind === 'stair' ? '🟡 階段で大回り' : '🟣 道の途切れで大回り';
      const distTxt = p.over ? '260m以上' : `約${p.detour}m`;
      statusEl.textContent = `${label}（${distTxt}）｜${c[0].toFixed(5)}, ${c[1].toFixed(5)}`;
      return;
    }
  }

  if (blockMode) {
    const hitIdx = blockedZones.findIndex(z => calcDist(coord[0], coord[1], z.lon, z.lat) <= z.radius);
    if (hitIdx >= 0) { blockedZones.splice(hitIdx, 1); statusEl.textContent = `🚧 規制エリアを解除（残り${blockedZones.length}か所）`; }
    else { blockedZones.push({ lon: coord[0], lat: coord[1], radius: BLOCK_RADIUS_M }); statusEl.textContent = `🚧 規制エリアを追加（合計${blockedZones.length}か所）`; }
    renderBlocks();
    if (startCoord && goalCoord) calculateAndDrawRoute(false);
    return;
  }

  if (map.getLayer('poi-icons')) {
    const bbox = [[e.point.x - 12, e.point.y - 12], [e.point.x + 12, e.point.y + 12]];
    const hits = map.queryRenderedFeatures(bbox, { layers: ['poi-icons', 'poi-dots', 'poi-labels'] });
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
      const icon = p.t === 'baby' ? '🍼' : p.t === 'toilet' ? '🚻' : p.t === 'food' ? '🍴' : '🎢';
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

function setStartFromGPS() {
  if (!currentGPS) { geolocate.trigger(); statusEl.textContent = '📍 GPS取得中... 少し待ってからもう一度押してね'; return; }
  if (!isInsidePark(currentGPS)) { statusEl.textContent = '📍 現在地はパーク外だよ（地図タップで出発地を選んでね）'; return; }
  setStart(currentGPS);
  if (goalCoord) calculateAndDrawRoute(true);
  else { map.flyTo({ center: currentGPS, zoom: 17, bearing: getParkBearing(currentGPS[1]), pitch: 0 }); statusEl.textContent = '🟢 現在地を出発に設定！'; }
}

function resetAll() {
  startCoord = null; goalCoord = null; goalName = ''; blockedZones = [];
  if (blockMode) toggleBlockMode();
  blockBtn.textContent = '🚧 規制エリア追加';
  if (startMarker) { startMarker.remove(); startMarker = null; }
  if (goalMarker) { goalMarker.remove(); goalMarker = null; }
  clearSearch(); renderBlocks();
  map.getSource('route')?.setData({ type: 'FeatureCollection', features: [] });
  statusEl.textContent = '👆 目的地をタップ・検索してね';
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

function renderStairs() {
  map.getSource('stairs')?.setData({ type: 'FeatureCollection', features: graph.stairs.map(pair => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: pair } })) });
}

function renderPois() {
  const sortMap = { baby: 1, attraction: 2, toilet: 3, food: 4 };
  map.getSource('pois')?.setData({
    type: 'FeatureCollection',
    features: graph.pois.map(p => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: { name: p.n, type: p.t, sort: sortMap[p.t] || 5 } }))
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
