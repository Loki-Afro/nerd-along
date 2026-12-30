import stateData from './data/german-states.json';
import { Point } from './model';

export const germanStates = stateData;
export function isStateCode(code: string) { return germanStates.some(state => state.code === code); }

function insideRing(ring: number[][], point: Point) {
  let inside = false;
  const { longitude: x, latitude: y } = point;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function stateFor(point: Point) {
  return germanStates.find(({ bounds: [west, south, east, north], polygons }) =>
    point.longitude >= west && point.longitude <= east && point.latitude >= south && point.latitude <= north
    && polygons.some(([outer, ...holes]) => insideRing(outer, point) && !holes.some(ring => insideRing(ring, point))));
}
