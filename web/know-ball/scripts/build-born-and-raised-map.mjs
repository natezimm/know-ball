// Builds Born and Raised's map data from the Census Bureau's cartographic state boundaries (public domain), as the
// us-atlas package redistributes them (ISC). Run from web/know-ball when the outlines need rebuilding:
//
//   npm pack us-atlas@3 && tar xzf us-atlas-3.*.tgz && node scripts/build-born-and-raised-map.mjs package
//
// The argument is the unpacked us-atlas folder. Only its two JSON files are read; the TopoJSON is decoded here.
//
// It writes two files, both committed:
//   - src/KnowBall.Application/Games/BornAndRaised/Data/states.json: each state's outline in longitude and latitude, its
//     middle and its neighbours, so the server can tell which state a birthplace is in and how far off a guess was.
//   - web/know-ball/src/app/games/born-and-raised/us-map.ts: each state as an SVG path on a 975 x 610 map (Alaska and Hawaii
//     drawn in boxes at the bottom left), for the page to draw and tap.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const atlas = process.argv[2] ?? 'package';
const geographic = JSON.parse(readFileSync(resolve(atlas, 'states-10m.json'), 'utf8'));
const projected = JSON.parse(readFileSync(resolve(atlas, 'states-albers-10m.json'), 'utf8'));

/** A topology's arcs as absolute points: the stored points are quantized deltas. */
function decodeArcs(topology) {
  const [sx, sy] = topology.transform?.scale ?? [1, 1];
  const [tx, ty] = topology.transform?.translate ?? [0, 0];
  return topology.arcs.map((arc) => {
    let x = 0, y = 0;
    return arc.map(([dx, dy]) => {
      x += dx; y += dy;
      return [x * sx + tx, y * sy + ty];
    });
  });
}

/** One ring from its arc indexes; a negative index ~i means arc i reversed. Shared end points are kept once. */
function ring(arcs, indexes) {
  const points = [];
  for (const index of indexes) {
    const arc = index < 0 ? [...arcs[~index]].reverse() : arcs[index];
    points.push(...(points.length ? arc.slice(1) : arc));
  }
  return points;
}

/** A geometry's polygons, each a list of rings (outer first), as [x, y] points. */
function polygonsOf(arcs, geometry) {
  const polygons = geometry.type === 'Polygon' ? [geometry.arcs] : geometry.arcs;
  return polygons.map((rings) => rings.map((indexes) => ring(arcs, indexes)));
}

/** For each geometry, the indexes of the others that share an arc with it: the states it borders. */
function neighbors(geometries) {
  const owners = new Map();
  geometries.forEach((g, i) => {
    const polygons = g.type === 'Polygon' ? [g.arcs] : g.arcs;
    for (const index of polygons.flat(2)) {
      const arc = index < 0 ? ~index : index;
      if (!owners.has(arc)) owners.set(arc, new Set());
      owners.get(arc).add(i);
    }
  });
  const result = geometries.map(() => new Set());
  for (const set of owners.values())
    for (const a of set) for (const b of set) if (a !== b) result[a].add(b);
  return result.map((s) => [...s]);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

// Postal codes by FIPS code: the fifty states and DC. Territories are left off the map.
const CODES = {
  '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', '10': 'DE', '11': 'DC', '12': 'FL',
  '13': 'GA', '15': 'HI', '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA', '20': 'KS', '21': 'KY', '22': 'LA', '23': 'ME',
  '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN', '28': 'MS', '29': 'MO', '30': 'MT', '31': 'NE', '32': 'NV', '33': 'NH',
  '34': 'NJ', '35': 'NM', '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH', '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI',
  '45': 'SC', '46': 'SD', '47': 'TN', '48': 'TX', '49': 'UT', '50': 'VT', '51': 'VA', '53': 'WA', '54': 'WV', '55': 'WI',
  '56': 'WY',
};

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

/** The middle of a state's largest piece, so Michigan's middle is in the lower peninsula and Hawaii's on the Big Island. */
function middle(polygons) {
  const largest = polygons
    .map((rings) => ringStats(rings[0]))
    .sort((a, b) => Math.abs(b.area) - Math.abs(a.area))[0];
  return [largest.x, largest.y];
}

const round = (n, places) => Math.round(n * 10 ** places) / 10 ** places;

// The server's copy: outlines in longitude and latitude, and which states share a border.
const geoStates = geographic.objects.states.geometries;
const neighbours = neighbors(geoStates);
const geoArcs = decodeArcs(geographic);
const server = [];
geoStates.forEach((g, i) => {
  const code = CODES[g.id];
  if (!code) return;
  const polygons = polygonsOf(geoArcs, g)
    .map((rings) => rings.map((ring) => ring.map(([lon, lat]) => [round(lon, 3), round(lat, 3)])));
  const [lon, lat] = middle(polygons);
  server.push({
    code,
    name: g.properties.name,
    middle: [round(lon, 3), round(lat, 3)],
    neighbours: neighbours[i].map((n) => CODES[geoStates[n].id]).filter(Boolean).sort(),
    polygons,
  });
});
server.sort((a, b) => a.code.localeCompare(b.code));
writeFileSync(resolve(root, 'src/KnowBall.Application/Games/BornAndRaised/Data/states.json'), JSON.stringify(server) + '\n');

// The page's copy: SVG paths on the 975 x 610 map, rounded to a tenth of a unit.
const pageArcs = decodeArcs(projected);
const page = projected.objects.states.geometries
  .filter((g) => CODES[g.id])
  .map((g) => {
    const polygons = polygonsOf(pageArcs, g);
    const d = polygons
      .flatMap((rings) => rings.map((ring) => 'M' + ring.map(([x, y]) => `${round(x, 1)} ${round(y, 1)}`).join('L') + 'Z'))
      .join('');
    const [x, y] = middle(polygons);
    return { code: CODES[g.id], name: g.properties.name, x: round(x, 1), y: round(y, 1), d };
  })
  .sort((a, b) => a.code.localeCompare(b.code));

const lines = page.map((s) => `  { code: '${s.code}', name: '${s.name}', x: ${s.x}, y: ${s.y}, d: '${s.d}' },`);
writeFileSync(
  resolve(root, 'web/know-ball/src/app/games/born-and-raised/us-map.ts'),
  `// Made by scripts/build-born-and-raised-map.mjs from the Census Bureau's cartographic state boundaries (public domain, via
// us-atlas). Do not edit by hand.

/** One state on the 975 x 610 map: its postal code, name, label point and outline. */
export interface MapState {
  code: string;
  name: string;
  x: number;
  y: number;
  d: string;
}

export const MAP_WIDTH = 975;
export const MAP_HEIGHT = 610;

export const US_STATES: readonly MapState[] = [
${lines.join('\n')}
];
`,
);
console.log(`Wrote ${server.length} states for the server and ${page.length} for the page.`);
