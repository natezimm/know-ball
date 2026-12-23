// Puts a longitude and latitude on Born and Raised's 975 x 610 map. us-atlas drew that map with the standard
// Albers USA projection at scale 1300, centred on the map: the lower 48 on one equal-area conic, and Alaska and Hawaii
// on their own conics, shrunk or moved into boxes at the bottom left. This is the same arithmetic, so a birthplace lands
// where its town is on the drawn outlines. The NHL edition's map of Canada and the US is one conic, set in na-map.ts.
import { NA_PROJECTION } from './na-map';

const SCALE = 1300;
const X = 487.5;
const Y = 305;
const RAD = Math.PI / 180;

/** An equal-area conic for one part of a map, set up the way the published projection sets it up, both ways. */
export function conic(rotate: number, center: [number, number], parallels: [number, number], scale: number, translate: [number, number]) {
  const sin0 = Math.sin(parallels[0] * RAD);
  const n = (sin0 + Math.sin(parallels[1] * RAD)) / 2;
  const c = 1 + sin0 * (2 * n - sin0);
  const r0 = Math.sqrt(c) / n;
  const raw = (lambda: number, phi: number): [number, number] => {
    const r = Math.sqrt(c - 2 * n * Math.sin(phi)) / n;
    const a = lambda * n;
    return [r * Math.sin(a), r0 - r * Math.cos(a)];
  };
  // The centre is given in the rotated frame, so it is not rotated again.
  const [cx, cy] = raw(center[0] * RAD, center[1] * RAD);
  const dx = translate[0] - scale * cx;
  const dy = translate[1] + scale * cy;
  const forward = (lon: number, lat: number): [number, number] => {
    let lambda = (lon + rotate) * RAD;
    if (lambda > Math.PI) lambda -= 2 * Math.PI;
    if (lambda < -Math.PI) lambda += 2 * Math.PI;
    const [x, y] = raw(lambda, lat * RAD);
    return [dx + scale * x, dy - scale * y];
  };
  /** The longitude and latitude at a point on the map: the same arithmetic run backwards. */
  const inverse = (x: number, y: number): [number, number] => {
    const px = (x - dx) / scale;
    const py = r0 - (dy - y) / scale;
    const r = Math.hypot(px, py);
    const lambda = Math.atan2(px, py) / n;
    const phi = Math.asin(Math.max(-1, Math.min(1, (c - r * r * n * n) / (2 * n))));
    return [lambda / RAD - rotate, phi / RAD];
  };
  return { forward, inverse };
}

const lower48 = conic(96, [-0.6, 38.7], [29.5, 45.5], SCALE, [X, Y]);
const alaska = conic(154, [-2, 58.5], [55, 65], SCALE * 0.35, [X - 0.307 * SCALE, Y + 0.201 * SCALE]);
const hawaii = conic(157, [-3, 19.9], [8, 18], SCALE, [X - 0.205 * SCALE, Y + 0.212 * SCALE]);

/** A point's place on the map, in its units; Alaska and Hawaii go to their boxes. */
export function mapPoint(latitude: number, longitude: number): { x: number; y: number } {
  const project = latitude > 50 && longitude < -129 ? alaska : latitude < 24 && longitude < -150 ? hawaii : lower48;
  const [x, y] = project.forward(longitude, latitude);
  return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
}

/**
 * The longitude and latitude under a point on the map, for Home Field's pins. Only the lower 48 are read this way: the
 * Alaska and Hawaii boxes are drawn away from where they are, and no venue in the game is there.
 */
export function mapLatLon(x: number, y: number): { latitude: number; longitude: number } {
  const [longitude, latitude] = lower48.inverse(x, y);
  return { latitude, longitude };
}

/** Map units in one mile, near enough across the lower 48 for drawing how far off a guess was. */
export const UNITS_PER_MILE = SCALE / 3958.8;

const northAmerica = conic(NA_PROJECTION.rotate, NA_PROJECTION.center, NA_PROJECTION.parallels, NA_PROJECTION.scale, NA_PROJECTION.translate);

/** A point's place on the NHL edition's map of Canada and the US, which is one conic with nothing moved. */
export function naMapPoint(latitude: number, longitude: number): { x: number; y: number } {
  const [x, y] = northAmerica.forward(longitude, latitude);
  return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
}

/** Map units in one mile on the map of Canada and the US, near enough in the south of Canada and across the states. */
export const NA_UNITS_PER_MILE = NA_PROJECTION.scale / 3958.8;

const COMPASS: Record<string, [number, number]> = {
  north: [0, -1], northeast: [Math.SQRT1_2, -Math.SQRT1_2], east: [1, 0], southeast: [Math.SQRT1_2, Math.SQRT1_2],
  south: [0, 1], southwest: [-Math.SQRT1_2, Math.SQRT1_2], west: [-1, 0], northwest: [-Math.SQRT1_2, -Math.SQRT1_2],
};

/** The way to go on the map for one of the eight compass points the server names, as a unit step; null for any other word. */
export function compassStep(direction: string | undefined): [number, number] | null {
  return (direction && COMPASS[direction]) || null;
}
