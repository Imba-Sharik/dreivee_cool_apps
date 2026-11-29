import concertPhoto from "./concert.jpg";
import basketballPhoto from "./basketball.jpg";
import schedule from "./data/events.json";

const photos = { concert: concertPhoto, basketball: basketballPhoto };
export const demoEvents = (Object.keys(schedule.events) as (keyof typeof schedule.events)[]).map(id => ({
  ...schedule.events[id], id, photo: photos[id],
}));

export type DemoEvent = (typeof demoEvents)[number];

export function endsInWindow(event: DemoEvent, period: 0 | 1) {
  const start = schedule.shiftStart + period * schedule.windowMinutes;
  return event.endsAt >= start && event.endsAt < start + schedule.windowMinutes;
}
