const BBOX = { south: 35.6200, west: 139.8730, north: 35.6390, east: 139.8930 };
const CACHE_KEY = 'tdr_walk_graph_v4';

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
  ['tdr_walk_graph_v1', 'tdr_walk_graph_v2', 'tdr_walk_graph_v3'].forEach(k => localStorage.removeItem(k));
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) return JSON.parse(cached);
  } catch (e) {
    localStorage.removeItem(CACHE_KEY);
  }

  const b = `${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east}`;
  const query = `[out:json][timeout:30];
    (way["highway"~"^(footway|pedestrian|path|steps|living_street|corridor|track|elevator)$"]["access"!="private"]["access"!="no"]["foot"!="no"](${b});)->.roads;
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
      onStatus('⏳ 最新データを取得中...（初回のみ10〜20秒）');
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

  for (const c of custom) {
    rawPois.push({ ...c, k: toHiragana(c.n + ' ' + (c.k || '')), pri: 1 });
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
      const extra = rule ? ' ' + rule.kw : '';
      rawPois.push({
        n: label,
        k: toHiragana(label + ' ' + matchText + extra),
        t: type,
        lon: Number(lon.toFixed(6)),
        lat: Number(lat.toFixed(6)),
        pri
      });
    }
  }

  // 優先度順に並べて、同名の重複スポットを距離判定でカット
  rawPois.sort((a, b) => a.pri - b.pri);
  const pois = [];
  const genericNames = /^(トイレ|おむつ替え対応トイレ|ポップコーンワゴン|ドリンクワゴン|喫煙所)$/;
  for (const p of rawPois) {
    const limit = genericNames.test(p.n) ? 25 : 180;
    const isDup = pois.some(e => e.t === p.t && e.n === p.n && calcDist(e.lon, e.lat, p.lon, p.lat) < limit);
    if (!isDup) {
      const { pri, ...rest } = p;
      pois.push(rest);
    }
  }

  const adjAll = {};
  const stairs = [];
  for (const w of ways) {
    const hw = w.tags.highway;
    const isSteps = hw === 'steps' ? 1 : 0;
    const isElevator = hw === 'elevator' ? 1 : 0;
    for (let i = 0; i < w.nodes.length - 1; i++) {
      const a = String(w.nodes[i]);
      const b = String(w.nodes[i + 1]);
      const ca = rawNodes[a];
      const cb = rawNodes[b];
      if (!ca || !cb) continue;
      const d = Math.round(calcDist(ca[0], ca[1], cb[0], cb[1]) * 10) / 10;
      if (!adjAll[a]) adjAll[a] = [];
      if (!adjAll[b]) adjAll[b] = [];
      adjAll[a].push({ to: b, d, s: isSteps, e: isElevator });
      adjAll[b].push({ to: a, d, s: isSteps, e: isElevator });
      if (isSteps) stairs.push([ca, cb]);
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
  return { nodes, adj, stairs, pois };
}

function findNearestNode(graph, [lon, lat], strollerMode) {
  let bestId = null;
  let minDist = Infinity;
  for (const [id, coord] of Object.entries(graph.nodes)) {
    if (strollerMode && !graph.adj[id].some(e => !e.s)) continue;
    const d = calcDist(lon, lat, coord[0], coord[1]);
    if (d < minDist) { minDist = d; bestId = id; }
  }
  return bestId;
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
  const realDist = new Map([[startId, 0]]);
  heap.push({ id: startId, f: 0 });

  while (heap.size > 0) {
    const { id: current } = heap.pop();
    if (current === goalId) {
      const coords = [];
      let cur = current;
      while (cur) {
        coords.push(graph.nodes[cur]);
        cur = cameFrom.get(cur);
      }
      coords.reverse();
      return { coords, meters: Math.round(realDist.get(goalId)), usedBlocked: allowBlockedPenalty };
    }
    const curG = gScore.get(current);
    const curCoord = graph.nodes[current];
    for (const edge of graph.adj[current] || []) {
      if (strollerMode && edge.s) continue;
      const nextCoord = graph.nodes[edge.to];
      const blocked = isEdgeBlocked(curCoord, nextCoord, blockedZones);
      if (blocked && !allowBlockedPenalty) continue;

      let weight = edge.d;
      if (edge.e) weight += 60;
      if (blocked) weight += 3000;

      const nextG = curG + weight;
      if (nextG < (gScore.get(edge.to) ?? Infinity)) {
        cameFrom.set(edge.to, current);
        gScore.set(edge.to, nextG);
        realDist.set(edge.to, realDist.get(current) + edge.d);
        const h = calcDist(nextCoord[0], nextCoord[1], goalCoord[0], goalCoord[1]);
        heap.push({ id: edge.to, f: nextG + h });
      }
    }
  }
  return null;
}
