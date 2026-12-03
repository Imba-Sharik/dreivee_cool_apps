import data from "./yakutsk-road-paths.json" with { type: "json" };
import type { RidePoint } from "./ride-routes";

const coordinates = data.coordinates as RidePoint[];
const paths: Record<string, Record<string, number[]>> = data.paths;

export function roadPath(from: string, to: string): RidePoint[] {
  return paths[from][to].map(index => coordinates[index]);
}

// Local planar distances at the latitude of Yakutsk.
const longitudeScale = 0.469;
export function roadDistance(a: RidePoint, b: RidePoint) {
  return Math.hypot((a[0] - b[0]) * longitudeScale, a[1] - b[1]);
}

// Reuse directed street segments when a new pickup begins away from the demo start.
export function createRoadRouter(extraPaths: RidePoint[][]) {
  const points = [...coordinates];
  const index = new Map(points.map((point, i) => [point.join(","), i]));
  const incoming = points.map(() => new Map<number, number>());
  function addPath(ids: number[]) {
    for (let i = 1; i < ids.length; i++) {
      const a = ids[i - 1], b = ids[i];
      if (a !== b) incoming[b].set(a, roadDistance(points[a], points[b]));
    }
  }
  for (const destinations of Object.values(paths)) Object.values(destinations).forEach(addPath);
  for (const path of extraPaths) {
    addPath(path.map(point => {
      const key = point.join(",");
      const known = index.get(key);
      if (known !== undefined) return known;
      const id = points.push(point) - 1;
      index.set(key, id);
      incoming.push(new Map());
      return id;
    }));
  }

  // The destinations are fixed, so each shortest-path tree is calculated only once.
  const trees = new Map<number, { next: Int32Array; cost: Float64Array }>();
  function pathsTo(target: number) {
    const saved = trees.get(target);
    if (saved) return saved;
    const cost = new Float64Array(points.length).fill(Infinity);
    const next = new Int32Array(points.length).fill(-1);
    const open = new Set([target]);
    cost[target] = 0;
    while (open.size) {
      let best = -1;
      for (const id of open) if (best === -1 || cost[id] < cost[best]) best = id;
      open.delete(best);
      for (const [from, length] of incoming[best]) {
        const total = cost[best] + length;
        if (total >= cost[from]) continue;
        cost[from] = total;
        next[from] = best;
        open.add(from);
      }
    }
    const tree = { next, cost };
    trees.set(target, tree);
    return tree;
  }

  return function routeFrom(position: RidePoint, route: RidePoint[]): RidePoint[] {
    if (roadDistance(position, route[0]) < 1e-9) return route;
    const target = index.get(route[route.length - 1].join(","));
    if (target === undefined) return route;
    const { next, cost } = pathsTo(target);
    let start = index.get(position.join(","));
    let snapped = position;
    if (start === undefined || !Number.isFinite(cost[start])) {
      // A moving car can be between junctions. Pick the nearest road and its legal direction.
      let nearest = Infinity, shortest = Infinity;
      for (const [end, edges] of incoming.entries()) {
        if (!Number.isFinite(cost[end])) continue;
        for (const [begin, length] of edges) {
          const a = points[begin], b = points[end];
          const dx = (b[0] - a[0]) * longitudeScale, dy = b[1] - a[1];
          const t = Math.max(0, Math.min(1, ((position[0] - a[0]) * longitudeScale * dx + (position[1] - a[1]) * dy) / (length * length)));
          const foot: RidePoint = [a[0] + t * (b[0] - a[0]), a[1] + t * dy];
          const offset = roadDistance(position, foot), remaining = (1 - t) * length + cost[end];
          if (offset > nearest + 1e-9 || (Math.abs(offset - nearest) <= 1e-9 && remaining >= shortest)) continue;
          nearest = offset;
          shortest = remaining;
          start = end;
          snapped = foot;
        }
      }
    }
    if (start === undefined) return route;
    const result: RidePoint[] = [];
    if (roadDistance(snapped, points[start]) > 1e-9) result.push(snapped);
    for (let i = start; i >= 0; i = next[i]) result.push(points[i]);
    return result.length === 1 ? [result[0], result[0]] : result;
  };
}
