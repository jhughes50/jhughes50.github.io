// Build a scene from a raw scene graph, in the browser.
//
// A direct port of tools/build_scene.py and src/main.cpp, including the UTM
// conversion from geodetics.hpp, so a graph opened from the file picker goes
// through exactly the same maths as one loaded from the server.

const WGS84_A = 6378137.0;
const UTM_K0 = 0.9996;
const UTM_E = 0.0818191908;
const UTM_E2 = UTM_E * UTM_E;

const DEG = Math.PI / 180;

// The zone letter only picks a hemisphere: anything from 'N' onward is
// northern, matching the C++. Note that ODM writes 18N meaning the northern
// hemisphere while MGRS writes 18S for a northern latitude band; both land on
// the same side here.
export function utmToLL(northing, easting, zone) {
  const eccSq = UTM_E2;
  const e1 = (1 - Math.sqrt(1 - eccSq)) / (1 + Math.sqrt(1 - eccSq));

  const digits = (String(zone).match(/\d+/) || ['18'])[0];
  const letter = String(zone).slice(digits.length, digits.length + 1) || 'N';
  const zoneNumber = parseInt(digits, 10);

  const x = easting - 500000.0;
  let y = northing;
  if (letter.charCodeAt(0) - 'N'.charCodeAt(0) < 0) y -= 10000000.0;

  const longOrigin = (zoneNumber - 1) * 6 - 180 + 3;
  const eccPrimeSq = eccSq / (1 - eccSq);

  const m = y / UTM_K0;
  const mu = m / (WGS84_A * (1 - eccSq / 4 - 3 * eccSq ** 2 / 64 - 5 * eccSq ** 3 / 256));

  const phi1 = mu
    + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu)
    + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu);

  const n1 = WGS84_A / Math.sqrt(1 - eccSq * Math.sin(phi1) ** 2);
  const t1 = Math.tan(phi1) ** 2;
  const c1 = eccPrimeSq * Math.cos(phi1) ** 2;
  const r1 = WGS84_A * (1 - eccSq) / (1 - eccSq * Math.sin(phi1) ** 2) ** 1.5;
  const d = x / (n1 * UTM_K0);

  let lat = phi1 - (n1 * Math.tan(phi1) / r1) * (
    d ** 2 / 2
    - (5 + 3 * t1 + 10 * c1 - 4 * c1 ** 2 - 9 * eccPrimeSq) * d ** 4 / 24
    + (61 + 90 * t1 + 298 * c1 + 45 * t1 ** 2 - 252 * eccPrimeSq - 3 * c1 ** 2) * d ** 6 / 720);
  lat /= DEG;

  let lon = (d
    - (1 + 2 * t1 + c1) * d ** 3 / 6
    + (5 - 2 * c1 + 28 * t1 - 3 * c1 ** 2 + 8 * eccPrimeSq + 24 * t1 ** 2) * d ** 5 / 120)
    / Math.cos(phi1);
  lon = longOrigin + lon / DEG;

  return { lat, lon };
}

export const LEVELS = ['object', 'region', 'cluster', 'map'];

// The tfr layout: coordinates are offsets from `origin`, nodes are keyed by
// name, the class is the name's prefix, and no zone is recorded. Normalising
// to the canonical shape keeps one code path downstream.
export function looksLikeTfr(src) {
  return !!(src && typeof src === 'object' && !src.nodes
            && src.origin && src.objects && src.regions);
}

export function normalizeTfr(src) {
  const origin = src.origin;
  if (!Array.isArray(origin) || origin.length < 2) {
    throw new Error("a tfr graph needs an 'origin' of [easting, northing]");
  }
  const oe = Number(origin[0]), on = Number(origin[1]);

  const nodes = [];
  const byName = new Map();
  for (const [level, key] of [['object', 'objects'], ['region', 'regions']]) {
    for (const item of src[key] || []) {
      const c = item && item.coords;
      if (!item || !item.name || !Array.isArray(c) || c.length < 2) continue;
      if (byName.has(item.name)) throw new Error(`two entries share the name ${item.name}`);
      const cut = item.name.lastIndexOf('_');
      byName.set(item.name, nodes.length);
      nodes.push({
        id: nodes.length,
        name: item.name,
        level,
        class: cut < 0 ? item.name : item.name.slice(0, cut),
        cluster: -1,
        coords: [oe + Number(c[0]), on + Number(c[1]), c.length > 2 ? Number(c[2]) : 0],
      });
    }
  }

  const edges = [];
  const seen = new Set();
  let selfLoops = 0, unknown = 0;
  for (const key of ['object_connections', 'region_connections']) {
    for (const pair of src[key] || []) {
      if (!Array.isArray(pair) || pair.length < 2) { unknown++; continue; }
      const [a, b] = pair;
      if (a === b) { selfLoops++; continue; }
      if (!byName.has(a) || !byName.has(b)) { unknown++; continue; }
      const ia = byName.get(a), ib = byName.get(b);
      const k = ia < ib ? `${ia}:${ib}` : `${ib}:${ia}`;
      if (seen.has(k)) continue;
      seen.add(k);
      edges.push({ ids: [ia, ib] });
    }
  }

  // `heirarchy` holds clusters; empty in everything seen so far.
  const clusters = [];
  (src.heirarchy || []).forEach((h, i) => {
    if (!h || typeof h !== 'object') return;
    const members = (h.members || []).filter((m) => byName.has(m)).map((m) => byName.get(m));
    let coords = null;
    if (Array.isArray(h.coords) && h.coords.length >= 2) {
      coords = [oe + Number(h.coords[0]), on + Number(h.coords[1]),
                h.coords.length > 2 ? Number(h.coords[2]) : 0];
    } else if (members.length) {
      coords = [0, 1, 2].map((j) =>
        members.reduce((t, m) => t + nodes[m].coords[j], 0) / members.length);
    } else return;
    const cid = h.id ?? i;
    for (const m of members) nodes[m].cluster = cid;
    clusters.push({ id: cid, class: h.class || 'cluster', coords,
                    members: members.map((m) => nodes[m].id) });
  });

  const out = { nodes, edges, clusters, cluster_connections: [],
                _tfr: { selfLoops, unknown, origin: [oe, on] } };
  if (src.utm_zone) out.utm_zone = src.utm_zone;
  return out;
}

/** True when the parsed JSON is already a built scene rather than a raw graph. */
export function isBuiltScene(j) {
  return !!(j && j.meta && Array.isArray(j.nodes) && j.nodes.length
            && Object.prototype.hasOwnProperty.call(j.nodes[0], 'li'));
}

export function buildScene(src, opts = {}) {
  let tfrInfo = null;
  if (looksLikeTfr(src)) {
    src = normalizeTfr(src);
    tfrInfo = src._tfr;
  }
  if (!src || !Array.isArray(src.nodes) || !src.nodes.length) {
    throw new Error("no 'nodes' array");
  }
  const zone = opts.zone || src.utm_zone || '18T';
  const spacing = opts.spacing ?? 10;
  const baseAltitude = opts.baseAltitude ?? 0;
  const inClusters = Array.isArray(src.clusters) ? src.clusters : [];

  for (const n of src.nodes) {
    if (!Array.isArray(n.coords) || n.coords.length < 2) {
      throw new Error(`node ${n.id} has no usable coords`);
    }
  }

  let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
  for (const p of [...src.nodes, ...inClusters].map((o) => o.coords)) {
    minE = Math.min(minE, p[0]); maxE = Math.max(maxE, p[0]);
    minN = Math.min(minN, p[1]); maxN = Math.max(maxN, p[1]);
  }
  const originE = 0.5 * (minE + maxE);
  const originN = 0.5 * (minN + maxN);
  const origin = utmToLL(originN, originE, zone);

  const nodes = [];
  const idToIndex = new Map();
  const levelCounts = {}, classCounts = {};

  for (const n of src.nodes) {
    const [e, nn, z = 0] = n.coords;
    const ll = utmToLL(nn, e, zone);
    const level = n.level || 'region';
    const klass = n.class || 'unknown';
    idToIndex.set(n.id, nodes.length);
    nodes.push({
      id: n.id, name: n.name || '', level,
      li: LEVELS.indexOf(level), class: klass,
      cluster: n.cluster ?? -1,
      e: e - originE, n: nn - originN, z,
      lon: ll.lon, lat: ll.lat,
      score: n.score ?? 0, spread: n.spread ?? 0,
      obs: n.total_observations ?? 0, mask_obs: n.mask_observations ?? 0,
      provisional: !!n.provisional, active: !!n.active,
    });
    levelCounts[level] = (levelCounts[level] || 0) + 1;
    classCounts[klass] = (classCounts[klass] || 0) + 1;
  }

  const clusters = [];
  const clusterIdToIndex = new Map();
  for (const c of inClusters) {
    const [e, nn, z = 0] = c.coords;
    const ll = utmToLL(nn, e, zone);
    const members = (c.members || [])
      .filter((m) => idToIndex.has(m)).map((m) => idToIndex.get(m));
    clusterIdToIndex.set(c.id, clusters.length);
    clusters.push({
      id: c.id, class: c.class || 'cluster', name: `cluster_${c.id}`,
      e: e - originE, n: nn - originN, z,
      lon: ll.lon, lat: ll.lat,
      member_count: members.length, members,
    });
  }

  const edges = [];
  let dropped = 0;
  for (const ed of src.edges || []) {
    const ids = ed.ids || [];
    if (ids.length < 2 || !idToIndex.has(ids[0]) || !idToIndex.has(ids[1])) { dropped++; continue; }
    const a = idToIndex.get(ids[0]), b = idToIndex.get(ids[1]);
    edges.push([a, b, nodes[a].level === nodes[b].level ? 0 : 1, ed.revisit ? 1 : 0]);
  }

  const clusterMemberEdges = [];
  clusters.forEach((c, ci) => c.members.forEach((mi) => clusterMemberEdges.push([ci, mi])));

  const clusterEdges = [];
  for (const cc of src.cluster_connections || []) {
    if (cc.length >= 2 && clusterIdToIndex.has(cc[0]) && clusterIdToIndex.has(cc[1])) {
      clusterEdges.push([clusterIdToIndex.get(cc[0]), clusterIdToIndex.get(cc[1])]);
    }
  }

  const mx = clusters.length ? clusters.reduce((s, c) => s + c.e, 0) / clusters.length : 0;
  const my = clusters.length ? clusters.reduce((s, c) => s + c.n, 0) / clusters.length : 0;
  const mll = utmToLL(my + originN, mx + originE, zone);

  return {
    meta: {
      utm_zone: zone,
      origin: { lon: origin.lon, lat: origin.lat },
      origin_utm: { easting: originE, northing: originN },
      extent: { east_m: maxE - minE, north_m: maxN - minN },
      levels: LEVELS,
      spacing, base_altitude: baseAltitude, use_true_z: false,
      counts: {
        nodes: nodes.length, edges: edges.length, clusters: clusters.length,
        cluster_member_edges: clusterMemberEdges.length,
        cluster_edges: clusterEdges.length, dropped_edges: dropped,
      },
      level_counts: levelCounts,
      class_counts: classCounts,
      source: opts.source || 'graph.json',
      pid: src.pid ?? 0,
    },
    nodes,
    clusters,
    edges,
    cluster_member_edges: clusterMemberEdges,
    cluster_edges: clusterEdges,
    map_node: { e: mx, n: my, name: 'map', lon: mll.lon, lat: mll.lat },
    orphan_edges: clusters.length ? [] : nodes
      .map((n, i) => (n.level === 'region' ? i : -1)).filter((i) => i >= 0),
    tfr: tfrInfo,
  };
}
