const BBOX = { south: 35.6200, west: 139.8730, north: 35.6390, east: 139.8930 };
const CACHE_KEY = 'tdr_walk_graph_v13';

const toHiragana = str => str.replace(/[\u30a1-\u30f6]/g, m => String.fromCharCode(m.charCodeAt(0) - 0x60)).toLowerCase();

function calcDist(lon1, lat1, lon2, lat2) {
  const dy = (lat2 - lat1) * 111320;
  const dx = (lon2 - lon1) * 111320 * Math.cos(((lat1 + lat2) * Math.PI) / 360);
  return Math.hypot(dx, dy);
}

const isInsidePark = ([lon, lat]) => lat >= BBOX.south && lat <= BBOX.north && lon >= BBOX.west && lon <= BBOX.east;

function pointInPoly(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (((yi > pt[1]) !== (yj > pt[1])) && (pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi + 1e-12) + xi)) inside = !inside;
  }
  return inside;
}

const ccw = (a, b, c) => (c[1] - a[1]) * (b[0] - a[0]) > (b[1] - a[1]) * (c[0] - a[0]);
const segmentsIntersect = (a, b, c, d) => ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);

function makeCirclePolygon(lon, lat, radiusM) {
  const coords = [], dLat = radiusM / 111320, dLon = radiusM / (111320 * Math.cos(lat * Math.PI / 180));
  for (let i = 0; i <= 24; i++) {
    const ang = (i / 24) * Math.PI * 2;
    coords.push([lon + Math.cos(ang) * dLon, lat + Math.sin(ang) * dLat]);
  }
  return coords;
}

function isEdgeBlocked(ca, cb, blockedZones) {
  if (!blockedZones || blockedZones.length === 0) return false;
  const midLon = (ca[0] + cb[0]) / 2, midLat = (ca[1] + cb[1]) / 2;
  return blockedZones.some(z =>
    calcDist(midLon, midLat, z.lon, z.lat) <= z.radius ||
    calcDist(ca[0], ca[1], z.lon, z.lat) <= z.radius ||
    calcDist(cb[0], cb[1], z.lon, z.lat) <= z.radius
  );
}

async function fetchAndBuildGraph(onStatus) {
  ['v1','v2','v3','v4','v5','v6','v7','v8','v9','v10','v11','v12'].forEach(v => localStorage.removeItem('tdr_walk_graph_' + v));
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) return JSON.parse(cached);
  } catch (e) { localStorage.removeItem(CACHE_KEY); }

  const b = `${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east}`;
  const query = `[out:json][timeout:30];
    (way["highway"~"^(footway|pedestrian|path|steps|living_street|corridor|track|elevator)$"]["access"!="private"]["access"!="no"]["foot"!="no"](${b});
     way["highway"="service"]["foot"~"^(yes|designated)$"]["access"!="private"]["access"!="no"](${b});)  way["area:highway"~"^(footway|pedestrian|path)$"]["access"!="private"]["access"!="no"](${b};
)->.roads;
    .roads out body; .roads >; out skel qt;
    (nwr["attraction"](${b});
     nwr["tourism"~"^(attraction|viewpoint|museum|information)$"]["name"](${b});
     nwr["amenity"~"^(toilets|restaurant|fast_food|cafe|ice_cream|theatre|childcare|nursing_room|first_aid)$"](${b});
     nwr["shop"]["name"](${b}); nwr["building"]["name"](${b});
     nwr["name"~"ベビー|授乳|おむつ|baby|nursing",i](${b});
     nwr["changing_table"="yes"](${b}); nwr["diaper"="yes"](${b}););
    out center tags;`;

  let osmData = null;
  for (const url of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']) {
    try {
      onStatus('⏳ 最新ルートデータを取得中...（初回のみ10〜20秒）');
      const res = await fetch(url, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(query),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
      });
      if (res.ok) { osmData = await res.json(); break; }
    } catch (err) { console.warn('Retry:', err); }
  }
  if (!osmData) return null;
  const graph = buildGraph(osmData);
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(graph)); } catch (e) { console.warn(e); }
  return graph;
}

function buildGraph(osmData) {
  const rawNodes = {}, ways = [], rawPois = [];
  const rules = typeof ALIAS_RULES !== 'undefined' ? ALIAS_RULES : [];
  const custom = typeof CUSTOM_SPOTS !== 'undefined' ? CUSTOM_SPOTS : [];
  const anchorBabies = typeof ANCHOR_BABY_SPOTS !== 'undefined' ? ANCHOR_BABY_SPOTS : [];
  const customSlopes = typeof CUSTOM_SLOPES !== 'undefined' ? CUSTOM_SLOPES : [];

  for (const c of custom) rawPois.push({ ...c, k: toHiragana(c.n + ' ' + (c.k || '')), _raw: c.n, pri: 1 });

  for (const el of osmData.elements) {
    if (el.type === 'node' && el.lat && el.lon) rawNodes[el.id] = [Number(el.lon.toFixed(6)), Number(el.lat.toFixed(6))];
    if (el.type === 'way' && el.nodes?.length >= 2 && (el.tags?.highway || el.tags?.['area:highway'])) { ways.push(el); continue; }
    const tags = el.tags;
    if (!tags || tags.highway) continue;
    const lon = el.lon ?? el.center?.lon, lat = el.lat ?? el.center?.lat;
    if (!lon || !lat) continue;

    const rawName = tags['name:ja'] || tags.name || '';
    const matchText = `${rawName} ${tags.name || ''} ${tags['name:en'] || ''}`;
    const rule = rules.find(r => r.match.test(matchText));
    let type = null, label = rule ? rule.name : rawName, pri = 5;

    const isBabySpot = rule?.forceType === 'baby' ||
      /ベビーセンター|ベビーケア|授乳|おむつ|baby\s*center|baby\s*care|nursing/i.test(matchText) ||
      tags.changing_table === 'yes' || tags.diaper === 'yes' ||
      tags.amenity === 'nursing_room' || tags.amenity === 'childcare';

    if (isBabySpot) { type = 'baby'; label = label || 'おむつ替え対応トイレ'; pri = rule ? 2 : 3; }
    else if (tags.amenity === 'toilets') { type = 'toilet'; label = label || 'トイレ'; pri = 6; }
    else if (['restaurant', 'fast_food', 'cafe', 'ice_cream'].includes(tags.amenity) && label) { type = 'food'; pri = rule ? 2 : 4; }
    else if ((tags.shop || (!rule && !tags.attraction && tags.tourism !== 'attraction' && /ショップ|ストア|ギフト|マーケット|エンポーリオ|トレジャー|バザール|ブティック|百貨店|ステーショナリー/i.test(matchText))) && label) { type = 'shop'; pri = rule ? 2 : 5; }
    else if (label) { type = 'attraction'; pri = rule ? 2 : (tags.attraction || tags.tourism === 'attraction' ? 3 : 5); }

    if (type) {
      const extra = (rule ? ' ' + rule.kw : '') + (type === 'toilet' ? ' おむつ おむつがえ こうかん' : '');
      rawPois.push({
        n: label, k: toHiragana(label + ' ' + matchText + extra), t: type,
        lon: Number(lon.toFixed(6)), lat: Number(lat.toFixed(6)), _raw: matchText, pri
      });
    }
  }

  for (const ab of anchorBabies) {
    let base = null;
    for (const rx of ab.anchors || []) {
      const hit = rawPois.find(p => p.lat <= 35.6303 && rx.test(p._raw || p.n));
      if (hit) { base = [hit.lon, hit.lat]; break; }
    }
    if (!base && ab.fallback) base = ab.fallback;
    if (!base) continue;
    let pos = [...base];
    if (ab.snapToNearestToilet) {
      let bestT = null, bestD = 120;
      for (const p of rawPois) {
        if (p.t !== 'toilet') continue;
        const d = calcDist(base[0], base[1], p.lon, p.lat);
        if (d < bestD) { bestD = d; bestT = p; }
      }
      if (bestT) pos = [Number((bestT.lon + 0.00004).toFixed(6)), bestT.lat];
    }
    if (!rawPois.some(p => p.t === 'baby' && calcDist(p.lon, p.lat, pos[0], pos[1]) < 60)) {
      rawPois.push({ n: ab.n, k: toHiragana(ab.n + ' ' + ab.k), t: 'baby', lon: pos[0], lat: pos[1], _raw: ab.n, pri: 1 });
    }
  }

  rawPois.sort((a, b) => a.pri - b.pri);
  const pois = [], genericNames = /^(トイレ|おむつ替え対応トイレ|ポップコーンワゴン|ドリンクワゴン|喫煙所)$/;
  for (const p of rawPois) {
    const limit = genericNames.test(p.n) ? 25 : 180;
    if (!pois.some(e => e.t === p.t && e.n === p.n && calcDist(e.lon, e.lat, p.lon, p.lat) < limit)) {
      const { pri, _raw, ...rest } = p;
      pois.push(rest);
    }
  }

  const adjAll = {}, stairs = [], nodeLayer = {}, plazas = [], areas = [];
  function addEdge(a, b, d, s, e, v, areaEdge) {
    if (!adjAll[a]) adjAll[a] = [];
    if (!adjAll[b]) adjAll[b] = [];
    const ea = { to: b, d, s, e }, eb = { to: a, d, s, e };
    if (v) { ea.v = 1; eb.v = 1; }
    if (areaEdge) { ea.a = 1; eb.a = 1; }
    adjAll[a].push(ea); adjAll[b].push(eb);
  }

  for (const w of ways) {
    const hw = w.tags.highway;
     if (!hw && w.tags['area:highway']) {
   const poly = w.nodes.map(id => rawNodes[String(id)]).filter(Boolean);
   if (poly.length >= 4) {
     if (poly[0][0] !== poly[poly.length - 1][0] || poly[0][1] !== poly[poly.length - 1][1]) poly.push(poly[0]);
     areas.push(poly);
   }
   continue;
 }

    const hasRamp = w.tags.ramp === 'yes' || w.tags['ramp:stroller'] === 'yes' || w.tags['ramp:wheelchair'] === 'yes';
    const isSteps = (hw === 'steps' && !hasRamp) ? 1 : 0;
    const isElevator = hw === 'elevator' ? 1 : 0;
    const layer = w.tags.layer || '0';
    const isArea = !isSteps && (w.tags.area === 'yes' || (hw === 'pedestrian' && w.nodes.length >= 4 && w.nodes[0] === w.nodes[w.nodes.length - 1]));

    for (let i = 0; i < w.nodes.length - 1; i++) {
      const a = String(w.nodes[i]), b = String(w.nodes[i + 1]);
      const ca = rawNodes[a], cb = rawNodes[b];
      if (!ca || !cb) continue;
      const d = Math.round(calcDist(ca[0], ca[1], cb[0], cb[1]) * 10) / 10;
      addEdge(a, b, d, isSteps, isElevator, 0, isArea ? 1 : 0);
      if (isSteps) stairs.push([ca, cb]);
      else { if (!nodeLayer[a]) nodeLayer[a] = layer; if (!nodeLayer[b]) nodeLayer[b] = layer; }
    }

    if (isArea) {
      const ids = [...new Set(w.nodes.map(String))].filter(id => rawNodes[id]);
      const poly = w.nodes.map(id => rawNodes[String(id)]).filter(Boolean);
      if (ids.length >= 4 && poly.length >= 4) {
        if (poly[0][0] !== poly[poly.length - 1][0] || poly[0][1] !== poly[poly.length - 1][1]) poly.push(poly[0]);
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const [x, y] of poly) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
        plazas.push({ ids, poly, layer, minX, maxX, minY, maxY });
        areas.push(poly);
      }
    }
  }

  const allWalkIds = Object.keys(nodeLayer);
  for (const pl of plazas) {
    const step = Math.max(1, Math.ceil(pl.ids.length / 22));
    const sample = pl.ids.filter((_, idx) => idx % step === 0);
    for (let i = 0; i < sample.length; i++) {
      for (let j = i + 2; j < sample.length; j++) {
        const a = sample[i], b = sample[j], ca = rawNodes[a], cb = rawNodes[b];
        const d = Math.round(calcDist(ca[0], ca[1], cb[0], cb[1]) * 10) / 10;
        if (d < 3 || d > 110) continue;
        const p1 = [ca[0] * 0.75 + cb[0] * 0.25, ca[1] * 0.75 + cb[1] * 0.25];
        const p2 = [(ca[0] + cb[0]) * 0.5, (ca[1] + cb[1]) * 0.5];
        const p3 = [ca[0] * 0.25 + cb[0] * 0.75, ca[1] * 0.25 + cb[1] * 0.75];
        if (pointInPoly(p1, pl.poly) && pointInPoly(p2, pl.poly) && pointInPoly(p3, pl.poly)) addEdge(a, b, d, 0, 0, 1, 0);
      }
    }
    const idSet = new Set(pl.ids);
    for (const id of allWalkIds) {
      if (idSet.has(id) || nodeLayer[id] !== pl.layer) continue;
      const c = rawNodes[id];
      if (c[0] < pl.minX || c[0] > pl.maxX || c[1] < pl.minY || c[1] > pl.maxY || !pointInPoly(c, pl.poly)) continue;
      const near = sample.map(pid => ({ pid, d: calcDist(c[0], c[1], rawNodes[pid][0], rawNodes[pid][1]) }))
        .filter(x => x.d <= 60).sort((a, b) => a.d - b.d).slice(0, 3);
      for (const item of near) {
        const pc = rawNodes[item.pid];
        if (pointInPoly([(c[0] + pc[0]) * 0.5, (c[1] + pc[1]) * 0.5], pl.poly)) addEdge(id, item.pid, Math.round(item.d * 10) / 10, 0, 0, 1, 0);
      }
    }
  }

  const visited = new Set(), validIds = new Set();
  for (const startId of Object.keys(adjAll)) {
    if (visited.has(startId)) continue;
    const comp = [], q = [startId]; visited.add(startId);
    while (q.length > 0) {
      const cur = q.shift(); comp.push(cur);
      for (const e of adjAll[cur]) if (!visited.has(e.to)) { visited.add(e.to); q.push(e.to); }
    }
    if (comp.length >= 50) for (const id of comp) validIds.add(id);
  }

  const nodes = {}, adj = {};
  for (const id of validIds) { nodes[id] = rawNodes[id]; adj[id] = adjAll[id].filter(e => validIds.has(e.to)); }

  const sVisited = new Set();
  let bestLand = [], bestLandCnt = 0, bestSea = [], bestSeaCnt = 0;
  for (const startId of Object.keys(nodes)) {
    if (sVisited.has(startId)) continue;
    const comp = [], q = [startId]; sVisited.add(startId);
    let landCnt = 0, seaCnt = 0;
    while (q.length > 0) {
      const cur = q.shift(); comp.push(cur);
      if (nodes[cur][1] > 35.6303) landCnt++; else seaCnt++;
      for (const e of adj[cur]) if (!e.s && !sVisited.has(e.to)) { sVisited.add(e.to); q.push(e.to); }
    }
    if (landCnt > bestLandCnt) { bestLandCnt = landCnt; bestLand = comp; }
    if (seaCnt > bestSeaCnt) { bestSeaCnt = seaCnt; bestSea = comp; }
  }
  const strollerMain = {};
  for (const id of bestLand) strollerMain[id] = 1;
  for (const id of bestSea) strollerMain[id] = 1;

  function connectSlope(a, b, isSlope = 1) {
    const ca = nodes[a], cb = nodes[b];
    if (!ca || !cb) return;
    const d = Math.round(calcDist(ca[0], ca[1], cb[0], cb[1]) * 10) / 10;
    const ea = { to: b, d, s: 0, e: 0 }, eb = { to: a, d, s: 0, e: 0 };
    if (isSlope) { ea.sl = 1; eb.sl = 1; }
    adj[a].push(ea); adj[b].push(eb);
  }
  function promoteMain(startId) {
    const q = [startId]; strollerMain[startId] = 1;
    while (q.length > 0) {
      const cur = q.shift();
      for (const e of adj[cur] || []) if (!e.s && !strollerMain[e.to]) { strollerMain[e.to] = 1; q.push(e.to); }
    }
  }

  for (const sl of customSlopes) {
    // パターン①：座標ピンポイント接続（ハドソンリバーブリッジ両端などの途切れ補修）
    if (sl.point) {
      const [px, py] = sl.point, r = sl.radius || 16;
      const local = Object.keys(nodes).filter(id => adj[id].some(e => !e.s) && calcDist(px, py, nodes[id][0], nodes[id][1]) <= r);
      const localSet = new Set(local), seen = new Set(), comps = [];
      for (const id of local) {
        if (seen.has(id)) continue;
        const c = [], q = [id]; seen.add(id);
        while (q.length > 0) {
          const cur = q.shift(); c.push(cur);
          for (const e of adj[cur] || []) if (!e.s && localSet.has(e.to) && !seen.has(e.to)) { seen.add(e.to); q.push(e.to); }
        }
        comps.push(c);
      }
      for (let i = 0; i < comps.length; i++) {
        for (let j = i + 1; j < comps.length; j++) {
          let bestA = null, bestB = null, bestD = 15;
          for (const a of comps[i]) {
            for (const b of comps[j]) {
              const d = calcDist(nodes[a][0], nodes[a][1], nodes[b][0], nodes[b][1]);
              if (d < bestD && !stairs.some(st => segmentsIntersect(nodes[a], nodes[b], st[0], st[1]))) {
                bestD = d; bestA = a; bestB = b;
              }
            }
          }
          if (bestA && bestB) {
            connectSlope(bestA, bestB, 0);
            if (strollerMain[bestA] || strollerMain[bestB]) promoteMain(bestA);
          }
        }
      }
      continue;
    }

    // パターン②：孤立エリアのスロープ接続（マーメイドラグーン等）
    if (!sl.fromAnchor) continue;
    const anchorHits = pois.filter(p => (sl.park !== 'sea' || p.lat <= 35.6303) && (sl.park !== 'land' || p.lat > 35.6303) && sl.fromAnchor.test(p.n));
    for (const ap of anchorHits) {
      let seedId = null, seedD = 50;
      for (const [id, c] of Object.entries(nodes)) {
        if (strollerMain[id] || !adj[id].some(e => !e.s)) continue;
        const d = calcDist(ap.lon, ap.lat, c[0], c[1]);
        if (d < seedD) { seedD = d; seedId = id; }
      }
      if (!seedId) continue;
      const island = [], seen = new Set([seedId]), q = [seedId];
      while (q.length > 0) {
        const cur = q.shift(); island.push(cur);
        for (const e of adj[cur] || []) if (!e.s && !strollerMain[e.to] && !seen.has(e.to)) { seen.add(e.to); q.push(e.to); }
      }
      if (island.length < 2) continue;
      const mainIds = Object.keys(strollerMain), pairs = [], maxD = sl.maxDist || 75;
      for (const iid of island) {
        const ic = nodes[iid]; let bestM = null, bestD = maxD;
        for (const mid of mainIds) {
          const mc = nodes[mid];
          if (Math.abs(ic[0] - mc[0]) > 0.001 || Math.abs(ic[1] - mc[1]) > 0.001) continue;
          const d = calcDist(ic[0], ic[1], mc[0], mc[1]);
          if (d < bestD) { bestD = d; bestM = mid; }
        }
        if (bestM) pairs.push({ iid, mid: bestM, d: bestD });
      }
      pairs.sort((a, b) => a.d - b.d);
      const used = [];
      for (const pair of pairs) {
        if (used.length >= (sl.links || 2)) break;
        const ic = nodes[pair.iid];
        if (used.some(u => calcDist(ic[0], ic[1], u[0], u[1]) < 35)) continue;
        connectSlope(pair.iid, pair.mid, 1); used.push(ic);
      }
      if (used.length > 0) promoteMain(seedId);
    }
  }
  return { nodes, adj, stairs, pois, areas, strollerMain };
}

function findNearestNode(graph, [lon, lat], strollerMode) {
  const main = graph.strollerMain;
  let bestId = null, minDist = Infinity;
  for (const [id, coord] of Object.entries(graph.nodes)) {
    if (strollerMode && (main ? !main[id] : !graph.adj[id].some(e => !e.s))) continue;
    const d = calcDist(lon, lat, coord[0], coord[1]);
    if (d < minDist) { minDist = d; bestId = id; }
  }
  return bestId;
}

function smoothRoute(coords, graph, opts) {
  const areas = graph.areas || [];
  if (coords.length < 3 || areas.length === 0) return coords;
  const { strollerMode, blockedZones } = opts;
  const bboxes = areas.map(poly => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of poly) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    return { poly, minX, maxX, minY, maxY };
  });
  const inAnyArea = pt => bboxes.some(b => pt[0] >= b.minX && pt[0] <= b.maxX && pt[1] >= b.minY && pt[1] <= b.maxY && pointInPoly(pt, b.poly));
  function canShortcut(a, c) {
    const dist = calcDist(a[0], a[1], c[0], c[1]);
    if (dist > 90 || isEdgeBlocked(a, c, blockedZones)) return false;
    const steps = Math.max(5, Math.min(18, Math.ceil(dist / 4)));
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      if (!inAnyArea([a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t])) return false;
    }
    if (strollerMode) {
      const aIn = [a[0] + (c[0] - a[0]) * 0.02, a[1] + (c[1] - a[1]) * 0.02];
      const cIn = [a[0] + (c[0] - a[0]) * 0.98, a[1] + (c[1] - a[1]) * 0.98];
      if (graph.stairs.some(st => segmentsIntersect(aIn, cIn, st[0], st[1]))) return false;
    }
    return true;
  }
  const out = [coords[0]];
  for (let i = 0; i < coords.length - 1; ) {
    let nextIdx = i + 1;
    for (let j = Math.min(coords.length - 1, i + 10); j > i + 1; j--) if (canShortcut(coords[i], coords[j])) { nextIdx = j; break; }
    out.push(coords[nextIdx]); i = nextIdx;
  }
  return out;
}

class MinHeap {
  constructor() { this.data = []; }
  push(item) {
    this.data.push(item);
    let i = this.data.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.data[p].f <= this.data[i].f) break;
      [this.data[p], this.data[i]] = [this.data[i], this.data[p]]; i = p;
    }
  }
  pop() {
    const top = this.data[0], last = this.data.pop();
    if (this.data.length > 0) {
      this.data[0] = last; let i = 0;
      while (true) {
        let l = i * 2 + 1, r = i * 2 + 2, s = i;
        if (l < this.data.length && this.data[l].f < this.data[s].f) s = l;
        if (r < this.data.length && this.data[r].f < this.data[s].f) s = r;
        if (s === i) break;
        [this.data[i], this.data[s]] = [this.data[s], this.data[i]]; i = s;
      }
    }
    return top;
  }
  get size() { return this.data.length; }
}

function findPath(graph, startId, goalId, opts) {
  const { strollerMode, blockedZones, allowBlockedPenalty } = opts;
  const goalCoord = graph.nodes[goalId];
  const heap = new MinHeap(), cameFrom = new Map(), gScore = new Map([[startId, 0]]);
  heap.push({ id: startId, f: 0 });

  while (heap.size > 0) {
    const { id: current } = heap.pop();
    if (current === goalId) {
      const rawCoords = [];
      for (let cur = current; cur; cur = cameFrom.get(cur)) rawCoords.push(graph.nodes[cur]);
      rawCoords.reverse();
      const coords = smoothRoute(rawCoords, graph, opts);
      let totalM = 0;
      for (let i = 0; i < coords.length - 1; i++) totalM += calcDist(coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1]);
      return { coords, meters: Math.round(totalM), usedBlocked: allowBlockedPenalty };
    }
    const curG = gScore.get(current), curCoord = graph.nodes[current];
    const prevId = cameFrom.get(current), prevCoord = prevId ? graph.nodes[prevId] : null;

    for (const edge of graph.adj[current] || []) {
          if (strollerMode && edge.s) continue;
      const nextCoord = graph.nodes[edge.to];
      const blocked = isEdgeBlocked(curCoord, nextCoord, blockedZones);
      if (blocked && !allowBlockedPenalty) continue;

      let weight = edge.d;
      if (edge.v || edge.a) weight *= 1.06;
      if (edge.sl) weight += 15;
      if (edge.e) weight += 60;
      if (blocked) weight += 3000;

      if (prevCoord) {
        const v1x = (curCoord[0] - prevCoord[0]) * 0.813, v1y = curCoord[1] - prevCoord[1];
        const v2x = (nextCoord[0] - curCoord[0]) * 0.813, v2y = nextCoord[1] - curCoord[1];
        const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
        if (l1 > 1e-7 && l2 > 1e-7) {
          const cos = (v1x * v2x + v1y * v2y) / (l1 * l2);
          if (cos < 0.4) weight += 4;
          else if (cos < 0.75) weight += 1.5;
        }
      }

      const nextG = curG + weight;
      if (nextG < (gScore.get(edge.to) ?? Infinity)) {
        cameFrom.set(edge.to, current); gScore.set(edge.to, nextG);
        heap.push({ id: edge.to, f: nextG + calcDist(nextCoord[0], nextCoord[1], goalCoord[0], goalCoord[1]) });
      }
    }
  }
  return null;
}
