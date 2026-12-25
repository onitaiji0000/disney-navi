const BBOX = { south: 35.6200, west: 139.8730, north: 35.6390, east: 139.8930 };
const CACHE_KEY = 'tdr_walk_graph_v9';

function toHiragana(str) {
  return str.replace(/[\u30a1-\u30f6]/g, m => String.fromCharCode(m.charCodeAt(0) - 0x60)).toLowerCase();
}

function calcDist(lon1, lat1, lon2, lat2) {
  const dy = (lat2 - lat1) * 111320;
  const dx = (lon2 - lon1) * 111320 * Math.cos(((lat1 + lat2) * Math.PI) / 360);
  return Math.hypot(dx, dy);
}

function isInsidePark([lon, lat]) {
  return lat >= BBOX.south && lat <= BBOX.north && lon >= BBOX.west && lon <= BBOX.east;
}

function pointInPoly(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const hit = ((yi > pt[1]) !== (yj > pt[1])) && (pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi + 1e-12) + xi);
    if (hit) inside = !inside;
  }
  return inside;
}

function ccw(a, b, c) {
  return (c[1] - a[1]) * (b[0] - a[0]) > (b[1] - a[1]) * (c[0] - a[0]);
}

function segmentsIntersect(a, b, c, d) {
  return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
}

function makeCirclePolygon(lon, lat, radiusM) {
  const coords = [];
  const steps = 24;
  const dLat = radiusM / 111320;
  const dLon = radiusM / (111320 * Math.cos(lat * Math.PI / 180));
  for (let i = 0; i <= steps; i++) {
    const ang = (i / steps) * Math.PI * 2;
    coords.push([lon + Math.cos(ang) * dLon, lat + Math.sin(ang) * dLat]);
  }
  return coords;
}

function isEdgeBlocked(ca, cb, blockedZones) {
  if (!blockedZones || blockedZones.length === 0) return false;
  const midLon = (ca[0] + cb[0]) / 2;
  const midLat = (ca[1] + cb[1]) / 2;
  for (const z of blockedZones) {
    if (
      calcDist(midLon, midLat, z.lon, z.lat) <= z.radius ||
      calcDist(ca[0], ca[1], z.lon, z.lat) <= z.radius ||
      calcDist(cb[0], cb[1], z.lon, z.lat) <= z.radius
    ) return true;
  }
  return false;
}

async function fetchAndBuildGraph(onStatus) {
  ['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8'].forEach(v => localStorage.removeItem('tdr_walk_graph_' + v));
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) return JSON.parse(cached);
  } catch (e) {
    localStorage.removeItem(CACHE_KEY);
  }

  const b = `${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east}`;
  const query = `[out:json][timeout:30];
    (
      way["highway"~"^(footway|pedestrian|path|steps|living_street|corridor|track|elevator)$"]["access"!="private"]["access"!="no"]["foot"!="no"](${b});
      way["highway"="service"]["foot"~"^(yes|designated)$"]["access"!="private"]["access"!="no"](${b});
    )->.roads;
    .roads out body;
    .roads >;
    out skel qt;
    (
      nwr["attraction"](${b});
      nwr["tourism"~"^(attraction|viewpoint|museum|information)$"]["name"](${b});
      nwr["amenity"~"^(toilets|restaurant|fast_food|cafe|ice_cream|theatre|childcare|nursing_room|first_aid)$"](${b});
      nwr["shop"]["name"](${b});
      nwr["building"]["name"](${b});
      nwr["name"~"ベビー|授乳|おむつ|baby|nursing",i](${b});
      nwr["changing_table"="yes"](${b});
      nwr["diaper"="yes"](${b});
    );
    out center tags;`;

  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter'
  ];

  let osmData = null;
  for (const url of endpoints) {
    try {
      onStatus('⏳ ベビーカー専用ルート網を最適化中...（初回のみ10〜20秒）');
      const res = await fetch(url, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(query),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
      });
      if (res.ok) {
        osmData = await res.json();
        break;
      }
    } catch (err) {
      console.warn('Retry next endpoint:', err);
    }
  }

  if (!osmData) return null;
  const graph = buildGraph(osmData);
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(graph));
  } catch (e) {
    console.warn('キャッシュ保存スキップ:', e);
  }
  return graph;
}

function buildGraph(osmData) {
  const rawNodes = {};
  const ways = [];
  const rawPois = [];
  const rules = typeof ALIAS_RULES !== 'undefined' ? ALIAS_RULES : [];
  const custom = typeof CUSTOM_SPOTS !== 'undefined' ? CUSTOM_SPOTS : [];
  const anchorBabies = typeof ANCHOR_BABY_SPOTS !== 'undefined' ? ANCHOR_BABY_SPOTS : [];

  for (const c of custom) {
    rawPois.push({ ...c, k: toHiragana(c.n + ' ' + (c.k || '')), _raw: c.n, pri: 1 });
  }

  for (const el of osmData.elements) {
    if (el.type === 'node' && el.lat && el.lon) {
      rawNodes[el.id] = [Number(el.lon.toFixed(6)), Number(el.lat.toFixed(6))];
    }
    if (el.type === 'way' && el.nodes && el.nodes.length >= 2 && el.tags?.highway) {
      ways.push(el);
      continue;
    }
    const tags = el.tags;
    if (!tags || tags.highway) continue;
    const lon = el.lon ?? el.center?.lon;
    const lat = el.lat ?? el.center?.lat;
    if (!lon || !lat) continue;

    const rawName = tags['name:ja'] || tags.name || '';
    const matchText = `${rawName} ${tags.name || ''} ${tags['name:en'] || ''}`;
    const rule = rules.find(r => r.match.test(matchText));

    let type = null;
    let label = rule ? rule.name : rawName;
    let pri = 5;

    const isBabySpot =
      rule?.forceType === 'baby' ||
      /ベビーセンター|ベビーケア|授乳|おむつ|baby\s*center|baby\s*care|nursing/i.test(matchText) ||
      tags.changing_table === 'yes' ||
      tags.diaper === 'yes' ||
      tags.amenity === 'nursing_room' ||
      tags.amenity === 'childcare';

    if (isBabySpot) {
      type = 'baby';
      label = label || 'おむつ替え対応トイレ';
      pri = rule ? 2 : 3;
    } else if (tags.amenity === 'toilets') {
      type = 'toilet';
      label = label || 'トイレ';
      pri = 6;
    } else if (['restaurant', 'fast_food', 'cafe', 'ice_cream'].includes(tags.amenity) && label) {
      type = 'food';
      pri = rule ? 2 : 4;
    } else if (label) {
      type = 'attraction';
      pri = rule ? 2 : (tags.attraction || tags.tourism === 'attraction' ? 3 : 5);
    }

    if (type) {
      const toiletKw = type === 'toilet' ? ' おむつ おむつがえ こうかん' : '';
      const extra = (rule ? ' ' + rule.kw : '') + toiletKw;
      rawPois.push({
        n: label,
        k: toHiragana(label + ' ' + matchText + extra),
        t: type,
        lon: Number(lon.toFixed(6)),
        lat: Number(lat.toFixed(6)),
        _raw: matchText,
        pri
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

    const exists = rawPois.some(p => p.t === 'baby' && calcDist(p.lon, p.lat, pos[0], pos[1]) < 60);
    if (!exists) {
      rawPois.push({
        n: ab.n,
        k: toHiragana(ab.n + ' ' + ab.k),
        t: 'baby',
        lon: pos[0],
        lat: pos[1],
        _raw: ab.n,
        pri: 1
      });
    }
  }

  rawPois.sort((a, b) => a.pri - b.pri);
  const pois = [];
  const genericNames = /^(トイレ|おむつ替え対応トイレ|ポップコーンワゴン|ドリンクワゴン|喫煙所)$/;
  for (const p of rawPois) {
    const limit = genericNames.test(p.n) ? 25 : 180;
    const isDup = pois.some(e => e.t === p.t && e.n === p.n && calcDist(e.lon, e.lat, p.lon, p.lat) < limit);
    if (!isDup) {
      const { pri, _raw, ...rest } = p;
      pois.push(rest);
    }
  }

  const adjAll = {};
  const stairs = [];
  const nodeLayer = {};
  const plazas = [];
  const areas = [];

  function addEdge(a, b, d, s, e, v, areaEdge) {
    if (!adjAll[a]) adjAll[a] = [];
    if (!adjAll[b]) adjAll[b] = [];
    const edgeA = { to: b, d, s, e };
    const edgeB = { to: a, d, s, e };
    if (v) { edgeA.v = 1; edgeB.v = 1; }
    if (areaEdge) { edgeA.a = 1; edgeB.a = 1; }
    adjAll[a].push(edgeA);
    adjAll[b].push(edgeB);
  }

  for (const w of ways) {
    const hw = w.tags.highway;
    const hasRamp = w.tags.ramp === 'yes' || w.tags['ramp:stroller'] === 'yes' || w.tags['ramp:wheelchair'] === 'yes';
    const isSteps = (hw === 'steps' && !hasRamp) ? 1 : 0;
    const isElevator = hw === 'elevator' ? 1 : 0;
    const layer = w.tags.layer || '0';
    const isArea = !isSteps && (w.tags.area === 'yes' || (hw === 'pedestrian' && w.nodes.length >= 4 && w.nodes[0] === w.nodes[w.nodes.length - 1]));

    for (let i = 0; i < w.nodes.length - 1; i++) {
      const a = String(w.nodes[i]);
      const b = String(w.nodes[i + 1]);
      const ca = rawNodes[a];
      const cb = rawNodes[b];
      if (!ca || !cb) continue;
      const d = Math.round(calcDist(ca[0], ca[1], cb[0], cb[1]) * 10) / 10;
      addEdge(a, b, d, isSteps, isElevator, 0, isArea ? 1 : 0);
      if (isSteps) stairs.push([ca, cb]);
      else {
        if (!nodeLayer[a]) nodeLayer[a] = layer;
        if (!nodeLayer[b]) nodeLayer[b] = layer;
      }
    }

    if (isArea) {
      const ids = [...new Set(w.nodes.map(String))].filter(id => rawNodes[id]);
      const poly = w.nodes.map(id => rawNodes[String(id)]).filter(Boolean);
      if (ids.length >= 4 && poly.length >= 4) {
        if (poly[0][0] !== poly[poly.length - 1][0] || poly[0][1] !== poly[poly.length - 1][1]) {
          poly.push(poly[0]);
        }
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
        const a = sample[i], b = sample[j];
        const ca = rawNodes[a], cb = rawNodes[b];
        const d = Math.round(calcDist(ca[0], ca[1], cb[0], cb[1]) * 10) / 10;
        if (d < 3 || d > 110) continue;
        const p1 = [ca[0] * 0.75 + cb[0] * 0.25, ca[1] * 0.75 + cb[1] * 0.25];
        const p2 = [(ca[0] + cb[0]) * 0.5, (ca[1] + cb[1]) * 0.5];
        const p3 = [ca[0] * 0.25 + cb[0] * 0.75, ca[1] * 0.25 + cb[1] * 0.75];
        if (pointInPoly(p1, pl.poly) && pointInPoly(p2, pl.poly) && pointInPoly(p3, pl.poly)) {
          addEdge(a, b, d, 0, 0, 1, 0);
        }
      }
    }
    const idSet = new Set(pl.ids);
    for (const id of allWalkIds) {
      if (idSet.has(id) || nodeLayer[id] !== pl.layer) continue;
      const c = rawNodes[id];
      if (c[0] < pl.minX || c[0] > pl.maxX || c[1] < pl.minY || c[1] > pl.maxY) continue;
      if (!pointInPoly(c, pl.poly)) continue;
      const near = sample
        .map(pid => ({ pid, d: calcDist(c[0], c[1], rawNodes[pid][0], rawNodes[pid][1]) }))
        .filter(x => x.d <= 60)
        .sort((a, b) => a.d - b.d)
        .slice(0, 3);
      for (const item of near) {
        const pc = rawNodes[item.pid];
        const mid = [(c[0] + pc[0]) * 0.5, (c[1] + pc[1]) * 0.5];
        if (pointInPoly(mid, pl.poly)) {
          addEdge(id, item.pid, Math.round(item.d * 10) / 10, 0, 0, 1, 0);
        }
      }
    }
  }

  const visited = new Set();
  const validIds = new Set();
  for (const startId of Object.keys(adjAll)) {
    if (visited.has(startId)) continue;
    const comp = [];
    const queue = [startId];
    visited.add(startId);
    while (queue.length > 0) {
      const cur = queue.shift();
      comp.push(cur);
      for (const edge of adjAll[cur]) {
        if (!visited.has(edge.to)) {
          visited.add(edge.to);
          queue.push(edge.to);
        }
      }
    }
    if (comp.length >= 50) {
      for (const id of comp) validIds.add(id);
    }
  }

  const nodes = {};
  const adj = {};
  for (const id of validIds) {
    nodes[id] = rawNodes[id];
    adj[id] = adjAll[id].filter(e => validIds.has(e.to));
  }

  // 階段なしで繋がる各パークのメイン歩道網を自動抽出（階段に囲まれた孤島への誤誘導を防止）
  const sVisited = new Set();
  let bestLand = [], bestLandCnt = 0;
  let bestSea = [], bestSeaCnt = 0;
  for (const startId of Object.keys(nodes)) {
    if (sVisited.has(startId)) continue;
    const comp = [];
    const queue = [startId];
    sVisited.add(startId);
    let landCnt = 0, seaCnt = 0;
    while (queue.length > 0) {
      const cur = queue.shift();
      comp.push(cur);
      if (nodes[cur][1] > 35.6303) landCnt++;
      else seaCnt++;
      for (const edge of adj[cur]) {
        if (!edge.s && !sVisited.has(edge.to)) {
          sVisited.add(edge.to);
          queue.push(edge.to);
        }
      }
    }
    if (landCnt > bestLandCnt) { bestLandCnt = landCnt; bestLand = comp; }
    if (seaCnt > bestSeaCnt) { bestSeaCnt = seaCnt; bestSea = comp; }
  }
  const strollerMain = {};
  for (const id of bestLand) strollerMain[id] = 1;
  for (const id of bestSea) strollerMain[id] = 1;

  return { nodes, adj, stairs, pois, areas, strollerMain };
}

function findNearestNode(graph, [lon, lat], strollerMode) {
  const main = graph.strollerMain;
  let bestId = null;
  let minDist = Infinity;
  for (const [id, coord] of Object.entries(graph.nodes)) {
    if (strollerMode) {
      if (main ? !main[id] : !graph.adj[id].some(e => !e.s)) continue;
    }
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

  function inAnyArea(pt) {
    for (const b of bboxes) {
      if (pt[0] < b.minX || pt[0] > b.maxX || pt[1] < b.minY || pt[1] > b.maxY) continue;
      if (pointInPoly(pt, b.poly)) return true;
    }
    return false;
  }

  function canShortcut(a, c) {
    const dist = calcDist(a[0], a[1], c[0], c[1]);
    if (dist > 90) return false;
    if (isEdgeBlocked(a, c, blockedZones)) return false;

    const steps = Math.max(5, Math.min(18, Math.ceil(dist / 4)));
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      const pt = [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t];
      if (!inAnyArea(pt)) return false;
    }
    if (strollerMode) {
      const aIn = [a[0] + (c[0] - a[0]) * 0.02, a[1] + (c[1] - a[1]) * 0.02];
      const cIn = [a[0] + (c[0] - a[0]) * 0.98, a[1] + (c[1] - a[1]) * 0.98];
      for (const st of graph.stairs) {
        if (segmentsIntersect(aIn, cIn, st[0], st[1])) return false;
      }
    }
    return true;
  }

  const out = [coords[0]];
  let i = 0;
  while (i < coords.length - 1) {
    let nextIdx = i + 1;
    const maxJ = Math.min(coords.length - 1, i + 10);
    for (let j = maxJ; j > i + 1; j--) {
      if (canShortcut(coords[i], coords[j])) {
        nextIdx = j;
        break;
      }
    }
    out.push(coords[nextIdx]);
    i = nextIdx;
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
      [this.data[p], this.data[i]] = [this.data[i], this.data[p]];
      i = p;
    }
  }
  pop() {
    const top = this.data[0];
    const last = this.data.pop();
    if (this.data.length > 0) {
      this.data[0] = last;
      let i = 0;
      while (true) {
        let l = i * 2 + 1, r = i * 2 + 2, s = i;
        if (l < this.data.length && this.data[l].f < this.data[s].f) s = l;
        if (r < this.data.length && this.data[r].f < this.data[s].f) s = r;
        if (s === i) break;
        [this.data[i], this.data[s]] = [this.data[s], this.data[i]];
        i = s;
      }
    }
    return top;
  }
  get size() { return this.data.length; }
}

function findPath(graph, startId, goalId, opts) {
  const { strollerMode, blockedZones, allowBlockedPenalty } = opts;
  const goalCoord = graph.nodes[goalId];
  const heap = new MinHeap();
  const cameFrom = new Map();
  const gScore = new Map([[startId, 0]]);
  heap.push({ id: startId, f: 0 });

  while (heap.size > 0) {
    const { id: current } = heap.pop();
    if (current === goalId) {
      const rawCoords = [];
      let cur = current;
      while (cur) {
        rawCoords.push(graph.nodes[cur]);
        cur = cameFrom.get(cur);
      }
      rawCoords.reverse();
      const coords = smoothRoute(rawCoords, graph, opts);
      let totalM = 0;
      for (let i = 0; i < coords.length - 1; i++) {
        totalM += calcDist(coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1]);
      }
      return { coords, meters: Math.round(totalM), usedBlocked: allowBlockedPenalty };
    }
    const curG = gScore.get(current);
    const curCoord = graph.nodes[current];
    const prevId = cameFrom.get(current);
    const prevCoord = prevId ? graph.nodes[prevId] : null;

    for (const edge of graph.adj[current] || []) {
      if (strollerMode && edge.s) continue;
      const nextCoord = graph.nodes[edge.to];
      const blocked = isEdgeBlocked(curCoord, nextCoord, blockedZones);
      if (blocked && !allowBlockedPenalty) continue;

      let weight = edge.d;
      if (edge.v || edge.a) weight *= 1.06;
      if (edge.e) weight += 60;
      if (blocked) weight += 3000;

      if (prevCoord) {
        const v1x = (curCoord[0] - prevCoord[0]) * 0.813;
        const v1y = curCoord[1] - prevCoord[1];
        const v2x = (nextCoord[0] - curCoord[0]) * 0.813;
        const v2y = nextCoord[1] - curCoord[1];
        const l1 = Math.hypot(v1x, v1y);
        const l2 = Math.hypot(v2x, v2y);
        if (l1 > 1e-7 && l2 > 1e-7) {
          const cos = (v1x * v2x + v1y * v2y) / (l1 * l2);
          if (cos < 0.4) weight += 4;
          else if (cos < 0.75) weight += 1.5;
        }
      }

      const nextG = curG + weight;
      if (nextG < (gScore.get(edge.to) ?? Infinity)) {
        cameFrom.set(edge.to, current);
        gScore.set(edge.to, nextG);
        const h = calcDist(nextCoord[0], nextCoord[1], goalCoord[0], goalCoord[1]);
        heap.push({ id: edge.to, f: nextG + h });
      }
    }
  }
  return null;
}
