import concertPhoto from "./concert.jpg";
import basketballPhoto from "./basketball.jpg";

// The simulated shift starts at 18:00 local time. Each forecast window is 30 minutes.
const shiftStart = 18 * 60;
const windowMinutes = 30;

export const demoEvents = [
  {
    id: "concert", title: "Вечерний концерт", coordinates: [129.7257, 62.0305],
    endsAt: shiftStart + 35, photo: concertPhoto,
    exit: "у главного входа", baselineOrders: [8, 8], extraPickups: 9,
  },
  {
    id: "basketball", title: "Баскетбольный матч", coordinates: [129.7434, 62.029],
    endsAt: shiftStart + 105, photo: basketballPhoto,
    exit: "у выхода из спорткомплекса", baselineOrders: [14, 11], extraPickups: 7,
  },
] as const;

export type DemoEvent = (typeof demoEvents)[number];

export function endsInForecast(event: DemoEvent) {
  return event.endsAt >= shiftStart + windowMinutes && event.endsAt < shiftStart + 2 * windowMinutes;
}
