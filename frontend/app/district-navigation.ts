import { rideRoutes, type RidePoint } from "./ride-routes";
import type { YakutskDistrict } from "./yakutsk-map";
import { createRoadRouter, roadDistance, roadPath } from "./road-network";
import districts from "./shift/data/yakutsk-districts.json";
import schedule from "./shift/data/events.json";
import history from "./shift/data/earnings-history.json";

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

export const districtWaitMinutes = [[10, 15], [5, 9], [2, 4]] as const;
export type RelocationAdvice = { district?: YakutskDistrict; zone?: number; title: string; detail: string; speech: string };

export function afterDropoff(position: RidePoint, current: YakutskDistrict, pickups: readonly unknown[], allowedDistrict?: string | null): RelocationAdvice {
  // Within the map's wait band, use the upper end with no visible pickups,
  // the middle with one pickup, and the lower end with two or more.
  const wait = (district: YakutskDistrict) => {
    const [low, high] = districtWaitMinutes[history.districts[district].demand[0]];
    const count = pickups.filter(area => area === district).length;
    return count === 0 ? high : count === 1 ? Math.round((low + high) / 2) : low;
  };
  const local = wait(current);
  let bestTime = local;
  let advice: RelocationAdvice = { title: "Лучше остаться здесь",
    detail: `Район «${current}». До следующего заказа примерно ${local} мин. Переезд займёт сэкономленное время.`,
    speech: "Лучше остаться здесь. С учётом дороги заказ ожидается быстрее на месте." };
  for (const name of Object.keys(history.districts)) {
    if (!isDistrict(name) || name === current || (allowedDistrict && name !== allowedDistrict)) continue;
    const nearby = wait(name);
    if (nearby >= bestTime) continue;
    const path = routeFrom(position, roadPath("start", name));
    // roadDistance returns degrees scaled to local latitude. Demo speed is 30 km/h.
    const km = path.slice(1).reduce((sum, point, index) => sum + roadDistance(path[index], point) * 111.2, 0);
    const minutes = Math.max(1, Math.ceil(km * 60 / 30));
    const total = minutes + nearby;
    if (total >= bestTime) continue;
    bestTime = total;
    const unit = new Intl.PluralRules("ru").select(minutes);
    const duration = `${minutes} ${unit === "one" ? "минута" : unit === "few" ? "минуты" : "минут"}`;
    advice = { district: name, title: `Лучше в район «${name}»`,
      detail: `Дорога — ${minutes} мин, ожидание — около ${nearby} мин. Если остаться, ждать примерно ${local} мин.`,
      speech: `Выше спрос в районе «${name}». Дорога — ${duration}. Скажи «Поехали туда».` };
  }
  return advice;
}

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
