// Splits villages into daily routes and puts each route in a short driving order.
// Straight-line distances only (no paid maps API); a road factor turns them into
// an estimate of road km.

export type Place = { id: string; name: string; lat: number; lng: number };
export type PlannedRoute = { stops: Place[]; km: number };

const ROAD_FACTOR = 1.3; // village roads are rarely straight

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function centroid(ps: Place[]) {
  return {
    lat: ps.reduce((s, p) => s + p.lat, 0) / ps.length,
    lng: ps.reduce((s, p) => s + p.lng, 0) / ps.length,
  };
}

export function pathKm(stops: { lat: number; lng: number }[]) {
  let d = 0;
  for (let i = 1; i < stops.length; i++) d += distanceKm(stops[i - 1], stops[i]);
  return d * ROAD_FACTOR;
}

/**
 * Groups villages into routes of at most `perDay` stops. Each group starts from
 * the outermost village still free and takes the nearest free villages, so a
 * route stays in one area and the leftovers in the middle end up together.
 */
export function clusterPlaces(places: Place[], perDay: number): Place[][] {
  const free = [...places];
  const groups: Place[][] = [];
  const routes = Math.ceil(free.length / perDay);
  // spread villages evenly: 55 villages at 25 a day -> 19, 18, 18 rather than 25, 25, 5
  const size = routes ? Math.ceil(free.length / routes) : 0;
  while (free.length) {
    const c = centroid(free);
    let seed = 0;
    for (let i = 1; i < free.length; i++) if (distanceKm(free[i], c) > distanceKm(free[seed], c)) seed = i;
    const group = [free.splice(seed, 1)[0]];
    while (group.length < size && free.length) {
      const gc = centroid(group);
      let best = 0;
      for (let i = 1; i < free.length; i++) if (distanceKm(free[i], gc) < distanceKm(free[best], gc)) best = i;
      group.push(free.splice(best, 1)[0]);
    }
    groups.push(group);
  }
  return groups;
}

/** Shortest open path through the stops: nearest-neighbour from every start, then 2-opt. */
export function orderStops(stops: Place[], start?: { lat: number; lng: number }): Place[] {
  if (stops.length < 3 && !start) return [...stops];
  let best: Place[] = [];
  let bestKm = Infinity;
  const starts = start ? [-1] : stops.map((_, i) => i);
  for (const s of starts) {
    const left = [...stops];
    const path: Place[] = [];
    let here: { lat: number; lng: number } = start ?? left.splice(s, 1)[0];
    if (!start) path.push(here as Place);
    while (left.length) {
      let n = 0;
      for (let i = 1; i < left.length; i++) if (distanceKm(here, left[i]) < distanceKm(here, left[n])) n = i;
      here = left.splice(n, 1)[0];
      path.push(here as Place);
    }
    const improved = twoOpt(path, start);
    const km = pathKm(start ? [start, ...improved] : improved);
    if (km < bestKm) {
      bestKm = km;
      best = improved;
    }
  }
  return best;
}

function twoOpt(path: Place[], start?: { lat: number; lng: number }) {
  const p = [...path];
  // edge into stop i (none for the first stop of an open path with no start point)
  const into = (i: number, to: Place) => (i > 0 ? distanceKm(p[i - 1], to) : start ? distanceKm(start, to) : 0);
  const out = (j: number, from: Place) => (j + 1 < p.length ? distanceKm(from, p[j + 1]) : 0);
  let better = true;
  while (better) {
    better = false;
    for (let i = 0; i < p.length - 1; i++) {
      for (let j = i + 1; j < p.length; j++) {
        // reversing p[i..j] only changes the edge into i and the edge out of j
        if (into(i, p[j]) + out(j, p[i]) < into(i, p[i]) + out(j, p[j]) - 1e-9) {
          p.splice(i, j - i + 1, ...p.slice(i, j + 1).reverse());
          better = true;
        }
      }
    }
  }
  return p;
}

export function planRoutes(places: Place[], perDay: number): PlannedRoute[] {
  return clusterPlaces(places, Math.max(1, perDay))
    .map((g) => {
      const stops = orderStops(g);
      return { stops, km: Math.round(pathKm(stops) * 10) / 10 };
    })
    // west to east, so neighbouring routes fall on neighbouring days
    .sort((a, b) => centroid(a.stops).lng - centroid(b.stops).lng);
}
