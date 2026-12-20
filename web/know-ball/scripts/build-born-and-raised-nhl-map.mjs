// Builds the map for Born and Raised's NHL edition: Canada's provinces and territories beside the US states, on one
// North America map. The provinces come from Natural Earth's 1:50m admin-1 boundaries (public domain); the states from
// states.json, which build-born-and-raised-map.mjs makes from the Census Bureau's boundaries, so run that first if the
// states change. Run from web/know-ball when the outlines need rebuilding:
//
//   curl -LO https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_1_states_provinces.geojson
//   node scripts/build-born-and-raised-nhl-map.mjs ne_50m_admin_1_states_provinces.geojson
//
// It writes two files, both committed:
//   - src/KnowBall.Application/Games/BornAndRaised/Data/provinces.json: each province's outline in longitude and
//     latitude, its middle and its neighbours (provinces and states), in the same shape as states.json.
//   - web/know-ball/src/app/games/born-and-raised/na-map.ts: the provinces and states (Hawaii left off) as SVG paths on
//     one equal-area conic, with that projection's settings, for the page to draw, tap and pin.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const naturalEarth = process.argv[2] ?? 'ne_50m_admin_1_states_provinces.geojson';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const states = JSON.parse(readFileSync(resolve(root, 'src/KnowBall.Application/Games/BornAndRaised/Data/states.json'), 'utf8'));
const provincesIn = JSON.parse(readFileSync(naturalEarth, 'utf8')).features.filter((f) => f.properties.adm0_a3 === 'CAN');

const round = (n, places) => Math.round(n * 10 ** places) / 10 ** places;

/** Signed area and centroid of one ring, by the shoelace formula. */
function ringStats(ring) {
  let area = 0, cx = 0, cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x0, y0] = ring[j], [x1, y1] = ring[i];
    const cross = x0 * y1 - x1 * y0;
    area += cross; cx += (x0 + x1) * cross; cy += (y0 + y1) * cross;
  }
  area /= 2;
  return { area, x: cx / (6 * area), y: cy / (6 * area) };
}

/** The middle of a place's largest piece, so Nunavut's middle is on Baffin Island rather than out at sea. */
function middle(polygons) {
  const largest = polygons.map((rings) => ringStats(rings[0])).sort((a, b) => Math.abs(b.area) - Math.abs(a.area))[0];
  return [largest.x, largest.y];
}

const RAD = Math.PI / 180;
const miles = ([lon1, lat1], [lon2, lat2]) => {
  const a = Math.sin(((lat2 - lat1) * RAD) / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lon2 - lon1) * RAD) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.min(1, Math.sqrt(a)));
};

// The provinces, in longitude and latitude. Natural Earth names Quebec with its accent; the game spells it in English.
const NAMES = { QC: 'Quebec' };
const provinces = provincesIn
  .map((f) => {
    const g = f.geometry;
    const polygons = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates)
      .map((rings) => rings.map((ring) => ring.map(([lon, lat]) => [round(lon, 3), round(lat, 3)])));
    const [lon, lat] = middle(polygons);
    return { code: f.properties.postal, name: NAMES[f.properties.postal] ?? f.properties.name, middle: [round(lon, 3), round(lat, 3)], neighbours: [], polygons };
  })
  .sort((a, b) => a.code.localeCompare(b.code));

// Neighbours: the two sources share no borders, so two places are next door when their outlines come within
// a few miles of each other somewhere. Points are bucketed by degree so the comparison stays quick.
const TOUCH_MILES = 12;
function buckets(place) {
  const map = new Map();
  for (const ring of place.polygons.map((rings) => rings[0]))
    for (const p of ring) {
      const key = `${Math.floor(p[0])},${Math.floor(p[1])}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(p);
    }
  return map;
}
function touches(a, b) {
  for (const [key, points] of a) {
    const [x, y] = key.split(',').map(Number);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const others = b.get(`${x + dx},${y + dy}`);
        if (!others) continue;
        for (const p of points) for (const q of others) if (miles(p, q) < TOUCH_MILES) return true;
      }
  }
  return false;
}
const byCode = new Map([...provinces, ...states].map((p) => [p.code, buckets(p)]));
for (const province of provinces)
  for (const other of [...provinces, ...states])
    if (other.code !== province.code && touches(byCode.get(province.code), byCode.get(other.code))) province.neighbours.push(other.code);
for (const p of provinces) p.neighbours.sort();
writeFileSync(resolve(root, 'src/KnowBall.Application/Games/BornAndRaised/Data/provinces.json'), JSON.stringify(provinces) + '\n');

// The page's map: one Albers equal-area conic over the continent, the same arithmetic as projection.ts.
const PROJECTION = { rotate: 100, center: [0, 50], parallels: [40, 65] };
function conic({ rotate, center, parallels }, scale, translate) {
  const sin0 = Math.sin(parallels[0] * RAD);
  const n = (sin0 + Math.sin(parallels[1] * RAD)) / 2;
  const c = 1 + sin0 * (2 * n - sin0);
  const r0 = Math.sqrt(c) / n;
  const raw = (lambda, phi) => {
    const r = Math.sqrt(c - 2 * n * Math.sin(phi)) / n;
    const a = lambda * n;
    return [r * Math.sin(a), r0 - r * Math.cos(a)];
  };
  const [cx, cy] = raw(center[0] * RAD, center[1] * RAD);
  const dx = translate[0] - scale * cx;
  const dy = translate[1] + scale * cy;
  return ([lon, lat]) => {
    let lambda = (lon + rotate) * RAD;
    if (lambda > Math.PI) lambda -= 2 * Math.PI;
    if (lambda < -Math.PI) lambda += 2 * Math.PI;
    const [x, y] = raw(lambda, lat * RAD);
    return [dx + scale * x, dy - scale * y];
  };
}

// Hawaii is left off, and so are the high Arctic islands, which would take a third of the map for no birthplaces.
const drawn = [...provinces, ...states.filter((s) => s.code !== 'HI')].map((p) => ({
  ...p,
  polygons: p.polygons.filter((rings) => ringStats(rings[0]).y <= 72),
}));

// Fit the drawn outlines to a 975-unit-wide map with a small margin.
const WIDTH = 975;
const MARGIN = 8;
const unit = conic(PROJECTION, 1, [0, 0]);
let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
for (const p of drawn)
  for (const rings of p.polygons)
    for (const pt of rings[0]) {
      const [x, y] = unit(pt);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
const scale = round((WIDTH - 2 * MARGIN) / (maxX - minX), 2);
const HEIGHT = Math.ceil((maxY - minY) * scale + 2 * MARGIN);
const translate = [round(MARGIN - minX * scale, 2), round(MARGIN - minY * scale, 2)];
const project = conic(PROJECTION, scale, translate);

/** Douglas-Peucker on a projected ring: points closer than the tolerance to the simplified line are dropped. */
function simplify(points, tolerance) {
  if (points.length < 4) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = points[a], [bx, by] = points[b];
    const dx = bx - ax, dy = by - ay, length = Math.hypot(dx, dy);
    let worst = -1, far = 0;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = points[i];
      const d = length === 0 ? Math.hypot(px - ax, py - ay) : Math.abs(dy * px - dx * py + bx * ay - by * ax) / length;
      if (d > far) { far = d; worst = i; }
    }
    if (far > tolerance) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
  }
  return points.filter((_, i) => keep[i]);
}

const page = drawn
  .map((p) => {
    const rings = p.polygons
      .flatMap((polygon) => polygon.map((ring) => simplify(ring.map(project), 0.5)))
      // Specks smaller than a unit or so cannot be seen or tapped.
      .filter((ring) => ring.length >= 4 && Math.abs(ringStats(ring).area) >= 1.5);
    const d = rings.map((ring) => 'M' + ring.map(([x, y]) => `${round(x, 1)} ${round(y, 1)}`).join('L') + 'Z').join('');
    const [x, y] = project(p.middle);
    return { code: p.code, name: p.name, x: round(x, 1), y: round(y, 1), d };
  })
  .sort((a, b) => a.code.localeCompare(b.code));

const lines = page.map((s) => `  { code: '${s.code}', name: '${s.name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}', x: ${s.x}, y: ${s.y}, d: '${s.d}' },`);
writeFileSync(
  resolve(root, 'web/know-ball/src/app/games/born-and-raised/na-map.ts'),
  `// Made by scripts/build-born-and-raised-nhl-map.mjs from Natural Earth's province boundaries (public domain) and the Census
// Bureau's cartographic state boundaries (public domain, via us-atlas). Do not edit by hand.
import { MapState } from './us-map';

export const NA_MAP_WIDTH = ${WIDTH};
export const NA_MAP_HEIGHT = ${HEIGHT};

/** The equal-area conic the outlines were drawn with, for projection.ts to put birthplaces on the same map. */
export const NA_PROJECTION = {
  rotate: ${PROJECTION.rotate},
  center: [${PROJECTION.center.join(', ')}] as [number, number],
  parallels: [${PROJECTION.parallels.join(', ')}] as [number, number],
  scale: ${scale},
  translate: [${translate.join(', ')}] as [number, number],
};

/** Canada's provinces and territories and the US states (Hawaii left off), by postal code. */
export const NA_PLACES: readonly MapState[] = [
${lines.join('\n')}
];
`,
);
console.log(`Wrote ${provinces.length} provinces for the server and ${page.length} places on a ${WIDTH} x ${HEIGHT} page map.`);
for (const p of provinces) console.log(p.code, p.name, p.middle.join(','), p.neighbours.join(' '));
