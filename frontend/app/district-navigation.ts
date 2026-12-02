import { rideRoutes, type RidePoint } from "./ride-routes";
import type { YakutskDistrict } from "./yakutsk-map";
import { createRoadRouter, roadDistance, roadPath } from "./road-network";
import districts from "./shift/data/yakutsk-districts.json";
import schedule from "./shift/data/events.json";

export type EventId = keyof typeof schedule.events;

export const travelDuration = 45_000;
export type DistrictDrive = {
  district: YakutskDistrict;
  exitName?: string;
  coordinates: RidePoint[];
  startedAt: number;
  orderId?: string;
  phase: "driving" | "offered" | "skipped";
};

export function isDistrict(value: string | null): value is YakutskDistrict {
  return value !== null && Object.hasOwn(districts, value);
}

export const routeFrom = createRoadRouter(Object.values(rideRoutes).flatMap(legs => [legs.pickup, legs.trip]));

export function driveTo(district: YakutskDistrict, position: RidePoint, now: number, orderId?: DistrictDrive["orderId"], eventId?: EventId): DistrictDrive {
  const event = eventId && schedule.events[eventId];
  const route = roadPath("start", eventId ?? district);
  return { district, exitName: event?.exitName, coordinates: routeFrom(position, route), startedAt: now, orderId, phase: "driving" };
}

export function drivePosition(drive: DistrictDrive, now: number): RidePoint {
  return positionAlong(drive.coordinates, (now - drive.startedAt) / travelDuration);
}

export function positionAlong(points: RidePoint[], progress: number): RidePoint {
  const fraction = Math.min(1, Math.max(0, progress));
  if (fraction === 1) return points[points.length - 1];
  const lengths = points.slice(1).map((p, i) => roadDistance(points[i], p));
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
