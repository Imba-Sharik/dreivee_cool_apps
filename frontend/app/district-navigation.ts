import { driverStart, rideRoutes, type RidePoint } from "./ride-routes";
import type { YakutskDistrict } from "./yakutsk-map";
import schedule from "./shift/data/events.json";

export type EventId = keyof typeof schedule.events;

// Locally stored demo routes. The centre route follows the approach to Lenin Square.
const routes: Record<YakutskDistrict, RidePoint[]> = {
  Центр: [...rideRoutes.market.pickup, ...rideRoutes.market.trip.slice(1)],
  Губинский: [driverStart, [129.7430, 62.0332], [129.7533, 62.0377], [129.7564, 62.0337]],
  Аэропорт: [driverStart, [129.7491, 62.0417], [129.7368, 62.0579], [129.7451, 62.077], [129.7539, 62.0891]],
  Строительный: [driverStart, [129.724, 62.043], [129.713, 62.051], [129.7097, 62.0637]],
  Сайсары: [driverStart, [129.722, 62.024], [129.703, 62.021], [129.6805, 62.0239]],
  Автодорожный: [driverStart, [129.727, 62.024], [129.711, 62.014], [129.6997, 62.0038]],
  Октябрьский: [driverStart, [129.722, 62.038], [129.6976, 62.0446]],
  Промышленный: [driverStart, [129.752, 62.042], [129.770, 62.056], [129.7909, 62.0731]],
};

export const travelDuration = 45_000;
export type DistrictDrive = {
  district: YakutskDistrict;
  exitName?: string;
  coordinates: RidePoint[];
  startedAt: number;
  orderId?: keyof typeof rideRoutes;
  phase: "driving" | "offered" | "skipped";
};

export function isDistrict(value: string | null): value is YakutskDistrict {
  return value !== null && Object.hasOwn(routes, value);
}

// Scale longitude for the latitude of Yakutsk.
const distance = (a: RidePoint, b: RidePoint) => Math.hypot((a[0] - b[0]) * 0.469, a[1] - b[1]);

export function routeFrom(position: RidePoint, route: RidePoint[]): RidePoint[] {
  if (position[0] === route[0][0] && position[1] === route[0][1]) return route;
  const nearest = route.reduce((best, p, i) => distance(p, position) < distance(route[best], position) ? i : best, 0);
  return [position, ...route.slice(nearest)];
}

export function driveTo(district: YakutskDistrict, position: RidePoint, now: number, orderId?: DistrictDrive["orderId"], eventId?: EventId): DistrictDrive {
  const event = eventId && schedule.events[eventId];
  let route = routes[district];
  if (event) {
    const approach = [...event.approach, event.exitCoordinates].map(([lng, lat]): RidePoint => [lng, lat]);
    route = [driverStart, ...approach];
  }
  return { district, exitName: event?.exitName, coordinates: routeFrom(position, route), startedAt: now, orderId, phase: "driving" };
}

export function drivePosition(drive: DistrictDrive, now: number): RidePoint {
  return positionAlong(drive.coordinates, (now - drive.startedAt) / travelDuration);
}

export function positionAlong(points: RidePoint[], progress: number): RidePoint {
  const fraction = Math.min(1, Math.max(0, progress));
  if (fraction === 1) return points[points.length - 1];
  const lengths = points.slice(1).map((p, i) => distance(points[i], p));
  let remaining = lengths.reduce((sum, length) => sum + length, 0) * fraction;
  for (const [i, length] of lengths.entries()) {
    if (length > 0 && remaining <= length) {
      const t = remaining / length;
      return [points[i][0] + t * (points[i + 1][0] - points[i][0]), points[i][1] + t * (points[i + 1][1] - points[i][1])];
    }
    remaining -= length;
  }
  return points[points.length - 1];
}
