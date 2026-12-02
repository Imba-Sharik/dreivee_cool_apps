"use client";

import { Fragment, type MouseEvent, type ReactNode, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { homeDemoSessionKey, restartHomeDemo } from "./home-demo-reset";
import { withPreferenceProfile } from "./preference-profile";
import { drivePosition, driveTo, isDistrict, positionAlong, routeFrom, travelDuration, type DistrictDrive, type EventId } from "./district-navigation";
import { driverStart, findRouteDestination, isOrderOnTheWay, orderRoute, rideRouteColors, routeDestinations, type RidePoint, type RouteDestination } from "./ride-routes";
import type { YakutskDistrict } from "./yakutsk-map";
import { CityMapBackground } from "./city-map-background";
import { DemandView, ShiftPlanCard } from "./shift-maps";
import { MapSheet } from "./map-sheet";
import { useMobileAssistantIntro } from "./use-mobile-assistant-intro";
import shiftStyles from "./shift-insights.module.css";
import Image, { type StaticImageData } from "next/image";
import dynamic from "next/dynamic";
import { MapFallback } from "./map-fallback";
import { ArrowLeft, AudioLines, CarFront, ChevronRight, ClipboardList, MapPinned, MessageCircle, MessageSquareText, Mic, MicOff, Route, SendHorizontal, ShieldCheck, Star, X } from "lucide-react";
import { BanknoteArrowUp, EllipsisVertical, MapPin, Pencil } from "lucide-react";
import { Dialog } from "radix-ui";
import { Button } from "@/shared/ui/button";
import { applyDemoCommand } from "@/shared/api/generated/clients/applyDemoCommand";
import type { DemoCommandRequestRequest, DemoSnapshot } from "@/shared/api/generated/types";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/shared/ui/tooltip";
import { AssistantAvatar, type AvatarState } from "./assistant-avatar";
import driverPhoto from "./portraits/driver.jpg";
import marketPassengerPhoto from "./portraits/market-passenger.jpg";
import theatrePassengerPhoto from "./portraits/theatre-passenger.jpg";
import supportPhotoOne from "./portraits/support-1.jpg";
import supportPhotoTwo from "./portraits/support-2.jpg";

const teamPhotos = [marketPassengerPhoto, theatrePassengerPhoto, supportPhotoOne, supportPhotoTwo, driverPhoto];

const RideMap = dynamic(() => import("./ride-map").then(module => module.RideMap), { ssr: false });

function Portrait({ photo, alt = "" }: { photo: StaticImageData; alt?: string }) {
  return <Image className="team-portrait" src={photo} alt={alt} width={36} height={36} unoptimized />;
}

export const demoOrders = [
  { id: "market", photo: marketPassengerPhoto, fare: 500, suggestedFare: 550, minutes: 4, tripMinutes: 9, tripKm: 3.1, pickup: "ТЦ «Туймаада»", destination: "Площадь Ленина",
    passenger: "Анна", distance: "1,2 км", meeting: "У главного входа в ТЦ «Туймаада»", reason: "Короткая подача", x: 36, y: 56, dropoff: { x: 62, y: 40 } },
  { id: "theatre", photo: theatrePassengerPhoto, fare: 620, suggestedFare: 650, minutes: 6, tripMinutes: 14, tripKm: 5.4, pickup: "Театр оперы и балета", destination: "Автовокзал",
    passenger: "Иван", distance: "2,4 км", meeting: "У главного входа в театр", reason: "Высокий спрос у финиша", x: 73, y: 30, dropoff: { x: 23, y: 22 } },
] as const;
type Order = {
  id: string; pausedAt?: number; noticeDeadline?: number; feedDeadline?: number; feedStartedAt?: number; photo: StaticImageData; fare: number; suggestedFare: number; counterLimit?: number; minutes: number; tripMinutes: number; tripKm: number;
  pickup: string; destination: string; passenger: string; distance: string; meeting: string; reason: string;
  x: number; y: number; dropoff: { x: number; y: number };
};
type ReplayOrder = {
  counter_limit?: number;
  id: string; fare_paused_at_ms?: number; notification_expires_at_ms?: number; feed_expires_at_ms?: number; feed_started_at_ms?: number; fare: number; suggested_fare: number; pickup_m: number; pickup_minutes: number; trip_minutes: number;
  pickup: string; destination: string; passenger: string; meeting: string;
};
type ReplaySnapshot = DemoSnapshot & {
  orders?: Record<string, ReplayOrder>;
  notification_ids?: string[];
  replay_ended?: boolean;
};
export type ReplaySession = { session: string; state: ReplaySnapshot };
export const replaySessionKey = "drive-case-session";
export type OrderStage = "offer" | "bidding" | "pickup" | "waiting" | "trip" | "completed";
export const arrivalCommand = "Сообщить пассажиру, что я на месте";
export type Ride = ReturnType<typeof useDemoRide>;
type RideCommand = Pick<DemoCommandRequestRequest, "action" | "order" | "value" | "notification_expires_at_ms" | "expected_fare" | "text" | "district" | "period" | "weekday" | "hour">;

function matchesRouteFilter(filter: RouteDestination, origin: RidePoint, order: { id: string; destination: string }, homeDemo: boolean) {
  if ("zone" in filter) return findRouteDestination(order.destination, true)?.name === filter.name;
  return isOrderOnTheWay(origin, filter.point, orderRoute(order.id, homeDemo));
}

export function useDemoRide(apiOrigin: string, replaySession: ReplaySession | undefined, { smartEnabled, showFeed, enRouteDestination }: {
  smartEnabled: boolean; showFeed: boolean; enRouteDestination: RouteDestination | null;
}) {
  const [snapshot, setSnapshot] = useState<ReplaySnapshot & { legStartedAt: number }>(replaySession ? {
    ...replaySession.state, legStartedAt: Date.now(),
  } : {
    revision: 0, stage: "offer", order: null, legStartedAt: 0, visible: [],
    price: 0, ratings: {}, messages: [], draft: null,
    earnings: { enabled: false, configuring: false, min_fare: null, max_pickup: null, offer: null },
  });
  const [error, setError] = useState("");
  const revision = useRef(snapshot.revision);
  const session = useRef(replaySession?.session ?? "");
  const resume = useRef<Promise<void> | null>(null);
  const [drive, setDrive] = useState<DistrictDrive | null>(null);
  const currentDrive = useRef<DistrictDrive | null>(null);
  const [position, setPosition] = useState<RidePoint>(driverStart);
  const [pickupPath, setPickupPath] = useState<RidePoint[] | null>(null);
  const [driveNotice, setDriveNotice] = useState("");
  const [dismissedNotices, setDismissedNotices] = useState<Record<string, number>>({});
  const shownNotice = useRef<{ id: string; deadline: number } | null>(null);
  useEffect(() => {
    if (!driveNotice || snapshot.stage !== "offer") return;
    const timer = window.setTimeout(() => setDriveNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [driveNotice, snapshot.stage]);
  const [showDemand, setShowDemand] = useState(false);
  const [mapInstruction, setMapInstruction] = useState<DemoSnapshot["demand"]>();
  const mapSelection = useRef<Pick<DemoCommandRequestRequest, "map_district" | "map_period" | "map_event_id">>({});
  const serverState = useRef<ReplaySnapshot>(snapshot);

  function updateDrive(next: DistrictDrive | null) {
    currentDrive.current = next;
    setDrive(next);
  }

  function startDrive(district: YakutskDistrict, eventId?: EventId) {
    if (serverState.current.stage !== "offer") return;
    setShowDemand(false);
    setDriveNotice("");
    const now = Date.now();
    const origin = currentDrive.current ? drivePosition(currentDrive.current, now) : position;
    updateDrive(driveTo(district, origin, now, undefined, eventId));
  }

  function stopDrive(arrived = false) {
    const active = currentDrive.current;
    if (!active) return;
    setPosition(drivePosition(active, Date.now()));
    setDriveNotice(arrived ? `Вы на месте · ${active.exitName ?? active.district}` : "");
    updateDrive(null);
  }

  function sync(state: ReplaySnapshot) {
    if (state.revision >= revision.current) {
      revision.current = state.revision;
      const observedAt = Date.now();
      const active = currentDrive.current;
      const instruction = state.demand;
      if (state.stage === "offer" && instruction?.action === "demand_plan" && instruction.plan_text
          && !isDistrict(instruction.district) && instruction.sequence !== serverState.current.demand?.sequence) {
        mapSelection.current = {};
        setMapInstruction(instruction);
        setShowDemand(true);
      }
      if (state.stage === "offer" && instruction && instruction.sequence !== serverState.current.demand?.sequence && isDistrict(instruction.district)) {
        mapSelection.current = { map_district: instruction.district, map_period: instruction.period === 30 ? 30 : 0,
          map_event_id: instruction.action === "demand_events" ? instruction.event_id : null };
        if (instruction.action === "demand_depart") {
          startDrive(instruction.district, instruction.event_id);
        } else if (instruction.action === "demand_cancel_route") {
          stopDrive();
        } else {
          setMapInstruction(instruction);
          setShowDemand(true);
        }
      }
      if (state.stage !== "offer") {
        setShowDemand(false);
        mapSelection.current = {};
      }
      if (state.stage === "pickup" && state.order && (serverState.current.stage !== "pickup" || serverState.current.order !== state.order)) {
        const origin = active ? drivePosition(active, observedAt) : position;
        setPickupPath(routeFrom(origin, orderRoute(state.order, state.replay?.shift_id === 0).pickup));
        setDriveNotice(serverState.current.earnings?.offer?.order === state.order ? "Пассажир подтвердил поездку" : "");
        updateDrive(null);
      } else if (state.replay && active && currentDrive.current === active && state.stage === "offer") {
        const orderId = state.earnings?.offer?.order ?? state.notification_ids?.[0];
        if (orderId !== active.orderId) updateDrive({ ...active, orderId, phase: orderId ? "offered" : "driving" });
      } else if (active && currentDrive.current === active && active.orderId && !state.visible.includes(active.orderId) && active.phase !== "skipped") {
        updateDrive({ ...active, phase: "skipped" });
      }
      if (state.stage === "completed" && state.order) {
        const trip = orderRoute(state.order, state.replay?.shift_id === 0).trip;
        setPosition(trip[trip.length - 1]);
      }
      if (state.stage !== "pickup" && serverState.current.stage === "pickup") setDriveNotice("");
      serverState.current = state;
      setSnapshot(previous => ({ ...state, legStartedAt: previous.stage === state.stage && previous.order === state.order
        ? previous.legStartedAt : observedAt }));
    }
  }

  function context() {
    const route = currentDrive.current;
    const state = serverState.current;
    const enrouteOrder = route?.phase === "offered" ? route.orderId : undefined;
    const filter = !route && enRouteDestination && ("zone" in enRouteDestination) === Boolean(state.replay?.shift_id)
      ? enRouteDestination : null;
    function matches(item: ReplayOrder | undefined) {
      return Boolean(item && (!filter || item.fare_paused_at_ms !== undefined ||
        matchesRouteFilter(filter, position, item, state.replay?.shift_id === 0)));
    }
    const currentNotice = smartEnabled ? shownNotice.current : null;
    const notice = currentNotice && (!filter || matches(state.orders?.[currentNotice.id])) ? currentNotice : null;
    let feedOrderIds: string[] | undefined;
    if (state.replay && state.stage === "offer") {
      const notices = new Set(state.notification_ids);
      const now = Date.now();
      const active = state.visible.filter(id => {
        const item = state.orders?.[id];
        if (!item || !matches(item)) return false;
        if (!route && (state.replay?.shift_id === 0 || state.replay?.manual_feed_at !== undefined && state.feed_ids?.includes(id))) {
          return Boolean(item);
        }
        const deadline = state.replay?.shift_id || route
          ? notices.has(id) ? item?.notification_expires_at_ms : item?.feed_expires_at_ms
          : undefined;
        return item && (item.fare_paused_at_ms !== undefined || deadline === undefined || deadline > now);
      });
      const displayed = state.earnings?.offer ? [state.earnings.offer.order] :
        route ? active.filter(id => id === enrouteOrder) :
        [
          ...(showFeed && !showDemand ? (state.feed_ids ?? active.filter(id => !notices.has(id))).filter(id => active.includes(id)) : []),
          ...(notice && notice.deadline > now && active.includes(notice.id) ? [notice.id] : []),
        ];
      feedOrderIds = [...new Set(displayed)].slice(0, 2);
    }
    return { session: session.current, revision: revision.current, request_id: crypto.randomUUID(),
      ...mapSelection.current, district_drive: Boolean(route),
      driver_position: replaySession ? undefined : route ? drivePosition(route, Date.now()) : position,
      feed_order_ids: feedOrderIds, enroute_order: enrouteOrder, smart_enabled: smartEnabled,
      destination_zone: filter && "zone" in filter ? filter.zone : undefined,
      shown_notice: notice?.id, shown_notice_deadline: notice?.deadline };
  }

  useEffect(() => {
    if (session.current) return;
    let saved: string | null = null;
    try { saved = sessionStorage.getItem(homeDemoSessionKey); } catch { /* Storage may be disabled. */ }
    session.current = saved || crypto.randomUUID();
    const open = () => fetch(withPreferenceProfile(`${apiOrigin}/api/demo/feed/${session.current}/`),
      { method: "PUT", credentials: "include" });
    resume.current = (async () => {
      let response = await open();
      if (saved && response.status === 404) {
        session.current = crypto.randomUUID();
        response = await open();
      }
      if (!response.ok) throw new Error();
      try { sessionStorage.setItem(homeDemoSessionKey, session.current); } catch { /* Storage may be disabled. */ }
      sync(((await response.json()) as ReplaySession).state);
    })().catch(() => setError("Не удалось загрузить демо. Обновите страницу."));
  }, [apiOrigin]);

  async function readFeed(sessionId: string, signal?: AbortSignal, method: "GET" | "PUT" = "GET") {
    const response = await fetch(`${apiOrigin}/api/demo/replay/${sessionId}/`, { cache: "no-store", signal, method, credentials: "include" });
    if (!response.ok) throw new Error("Не удалось обновить заказы.");
    return (await response.json() as ReplaySession).state;
  }
  const pollFeed = useEffectEvent(readFeed);
  const syncReplay = useEffectEvent(sync);
  useEffect(() => {
    const replaySessionId = session.current;
    let alive = true;
    let timer: number | undefined;
    const controller = new AbortController();
    async function poll() {
      try {
        const state = await pollFeed(replaySessionId, controller.signal);
        if (!alive) return;
        syncReplay(state);
        if (state.replay_ended) return;
      } catch {
        if (!alive) return;
      }
      timer = window.setTimeout(poll, 1000);
    }
    timer = window.setTimeout(poll, 1000);
    return () => { alive = false; controller.abort(); window.clearTimeout(timer); };
  }, [apiOrigin, replaySession]);

  const openLinkedDrive = useEffectEvent((district: YakutskDistrict) => void command({ action: "demand_depart", district }));
  useEffect(() => {
    const url = new URL(window.location.href);
    const district = url.searchParams.get("district");
    if (!isDistrict(district)) return;
    let live = true;
    Promise.resolve(resume.current).then(() => {
      if (!live) return;
      url.searchParams.delete("district");
      window.history.replaceState(window.history.state, "", url);
      openLinkedDrive(district);
    });
    return () => { live = false; };
  }, []);

  function command(data: RideCommand) {
    // The next click needs the revision returned by the preceding action.
    const result = Promise.resolve(resume.current).then(() => applyCommand(data));
    resume.current = result.then(() => {}, () => {});
    return result;
  }

  async function applyCommand(data: RideCommand) {
    setError("");
    try {
      const requestConfig = { baseURL: apiOrigin, withCredentials: true };
      const result = await applyDemoCommand({ ...context(), ...data }, requestConfig);
      const resolvingOffer = data.action === "earnings_step" && serverState.current.earnings?.offer;
      const sendingOffer = data.action === "accept" || data.action === "bid";
      sync(result.state);
      if ((resolvingOffer || sendingOffer) && result.state.stage === "offer" && !result.state.earnings?.offer && result.answer) {
        setDriveNotice(result.answer);
      } else if (result.state.earnings?.offer) {
        setDriveNotice("");
      }
      return result;
    } catch {
      setError("Не удалось получить результат. Проверьте соединение и повторите действие.");
    }
  }

  const availableOrders: Order[] = Object.values(snapshot.orders ?? {}).map(item => {
    const demo = demoOrders.find(order => order.id === item.id);
    return {
      ...item, suggestedFare: item.suggested_fare, counterLimit: item.counter_limit, minutes: item.pickup_minutes, tripMinutes: item.trip_minutes,
      pausedAt: item.fare_paused_at_ms,
      photo: demo?.photo ?? teamPhotos[Number(BigInt(item.id) % BigInt(teamPhotos.length))],
      distance: `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(item.pickup_m / 1000)} км`,
      noticeDeadline: snapshot.notification_ids?.includes(item.id) ? item.notification_expires_at_ms : undefined,
      feedDeadline: item.feed_expires_at_ms, feedStartedAt: item.feed_started_at_ms,
      reason: demo?.reason ?? (snapshot.notification_ids?.includes(item.id) ? "Смарт-уведомление" : "Лента заказов"),
      tripKm: demo?.tripKm ?? 0, x: demo?.x ?? 0, y: demo?.y ?? 0, dropoff: demo?.dropoff ?? { x: 0, y: 0 },
    };
  });
  const order = availableOrders.find(item => item.id === snapshot.order) ?? availableOrders[0] ?? demoOrders[0];
  const { stage, messages, price } = snapshot;
  const arrival = `Здравствуйте! Я на месте. ${order.meeting}.`;
  const onRide = stage === "pickup" || stage === "waiting" || stage === "trip";
  const arriveInDistrict = useEffectEvent(() => stopDrive(true));
  useEffect(() => {
    if (!drive) return;
    const offerDue = drive.phase === "driving" && !!drive.orderId;
    const delay = drive.startedAt + (offerDue ? 4500 : travelDuration) - Date.now();
    const timer = window.setTimeout(() => {
      if (currentDrive.current !== drive) return;
      if (offerDue) updateDrive({ ...drive, phase: "offered" });
      else arriveInDistrict();
    }, Math.max(0, delay));
    return () => window.clearTimeout(timer);
  }, [drive]);
  return { stage, messages, price, order, arrival, onRide, error, draft: snapshot.draft, legStartedAt: snapshot.legStartedAt,
    showDemand, demand: snapshot.demand, mapInstruction,
    toggleDemand: () => { setMapInstruction(undefined); setShowDemand(current => !current); },
    rememberDistrict: (district: YakutskDistrict, period: 0 | 30, eventId: EventId | null) => {
      mapSelection.current = { map_district: district, map_period: period, map_event_id: eventId };
    },
    earnings: snapshot.earnings, completedFares: snapshot.completed_fares, completedTrips: snapshot.completed_trips,
    revision: snapshot.revision, sessionId: session.current, command, replay: snapshot.replay,
    replayEnded: snapshot.replay_ended, workState: snapshot.work_state,
    isRecommendationCurrent(id: string) {
      const state = serverState.current;
      if (state.stage !== "offer" || state.replay_ended || state.work_state || !state.visible.includes(id)) return false;
      const item = state.orders?.[id];
      if (!state.feed_ids?.includes(id) && item?.notification_expires_at_ms !== undefined) {
        return item.notification_expires_at_ms > Date.now();
      }
      return item?.feed_expires_at_ms === undefined || item.feed_expires_at_ms > Date.now();
    },
    feedIds: snapshot.feed_ids,
    dismissedNotices, shownNotice, smartOrderIds: snapshot.smart_order_ids ?? snapshot.notification_ids ?? [],
    dismissSmartOrder: (item: Order) => {
      if (item.noticeDeadline !== undefined) {
        const deadline = item.noticeDeadline;
        setDismissedNotices(previous => ({ ...previous, [item.id]: deadline }));
      }
    },
    submittedOrder: availableOrders.find(item => item.id === snapshot.earnings?.offer?.order),
    drive, driveNotice, position, pickupPath, cancelDrive: () => command({ action: "demand_cancel_route" }),
    context: async () => { await resume.current; return context(); }, sync,
    refreshFeed: async () => {
      await resume.current;
      const method = serverState.current.replay?.manual_feed_at === undefined ? "GET" : "PUT";
      sync(await readFeed(session.current, undefined, method));
    },
    setFarePaused: async (item: Order, paused: boolean) => {
      try {
        const response = await fetch(`${apiOrigin}/api/demo/replay/${session.current}/`, {
          method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ order: item.id, deadline: item.noticeDeadline ?? item.feedDeadline, paused, revision: revision.current }),
        });
        const data = await response.json();
        if (data.state) sync(data.state);
        setError(response.ok ? "" : data.answer ?? "Не удалось изменить таймер.");
        return response.ok;
      } catch {
        setError("Не удалось изменить таймер. Проверьте соединение.");
        return false;
      }
    },
    visibleOrders: snapshot.visible.flatMap(id => availableOrders.filter(item => item.id === id)),
    respond: (item: Order, amount?: number) => command({ action: amount === undefined ? "accept" : "bid",
      order: item.id, notification_expires_at_ms: item.noticeDeadline,
      ...(amount !== undefined ? { value: amount } : { expected_fare: item.fare }) }),
    dismiss: (id: Order["id"], deadline?: number) => command({ action: "decline", order: id, notification_expires_at_ms: deadline }),
    advance: () => command({ action: stage === "trip" ? "finish" : stage === "waiting" ? "start" : "arrive", order: order.id }),
    returnToOrders: (stars?: number) => command({ action: stars ? "rate" : "skip_rating", order: order.id, value: stars }),
    restartDemo: replaySession ? undefined : restartHomeDemo,
    messagePassenger: (text: string) => command({ action: "send_passenger", order: order.id, text }),
    notified: messages.some(message => message.text === arrival) };
}

function OrderMap({ ride, preview, embedded }: { ride: Ride; preview?: Order; embedded?: boolean }) {
  const order = preview ?? ride.order;
  const schematic = Boolean(ride.replay?.shift_id) || (ride.replay?.shift_id === 0 && /^\d+$/.test(order.id));
  return <><MapFallback fallback={<SchematicOrderMap ride={ride} preview={preview} />}><RideMap ride={ride} preview={preview} embedded={embedded} /></MapFallback>
    {schematic && (preview || ride.stage !== "offer") && <span className="replay-route-caption">Демонстрационный маршрут</span>}
  </>;
}

function NavigationSketch({ coordinates, startedAt, duration, label, fixedProgress, pickup, dropoff, pickupLeg, followingLeg = [] }: {
  coordinates: RidePoint[]; startedAt: number; duration: number; label: string;
  fixedProgress?: number; pickup?: RidePoint; dropoff?: RidePoint; pickupLeg?: boolean; followingLeg?: RidePoint[];
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (fixedProgress !== undefined || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setNow(Date.now()), 400);
    return () => window.clearInterval(timer);
  }, [fixedProgress]);
  const points = [...coordinates, ...followingLeg, ...(pickup ? [pickup] : []), ...(dropoff ? [dropoff] : [])];
  const lngs = points.map(p => p[0]), lats = points.map(p => p[1]);
  const west = Math.min(...lngs), north = Math.max(...lats);
  const width = Math.max(.0001, Math.max(...lngs) - west), height = Math.max(.0001, north - Math.min(...lats));
  const project = ([lng, lat]: RidePoint) => [12 + 58 * (lng - west) / width, 16 + 65 * (north - lat) / height];
  const car = project(positionAlong(coordinates, fixedProgress ?? (now - startedAt) / duration));
  const end = project(coordinates[coordinates.length - 1]);
  return <div className="order-map" data-ride-route role="group" aria-label={label}>
    <CityMapBackground />
    <svg className="map-streets" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={coordinates.map(point => project(point).join(",")).join(" ")} fill="none"
        stroke={pickupLeg ? rideRouteColors.pickup : rideRouteColors.trip} strokeWidth="4" vectorEffect="non-scaling-stroke" />
      {followingLeg.length > 0 && <polyline points={followingLeg.map(point => project(point).join(",")).join(" ")}
        fill="none" stroke={rideRouteColors.trip} strokeWidth="4" vectorEffect="non-scaling-stroke" />}
    </svg>
    {pickup && dropoff ? [pickup, dropoff].map((point, i) => {
      const [x, y] = project(point);
      return <span key={i} className="ride-place-icon scheme-place" data-destination={i === 1}
        style={{ left: x + "%", top: y + "%" }}>{i === 0 ? "А" : "Б"}</span>;
    }) : <span className="ride-place-icon scheme-place" style={{ left: end[0] + "%", top: end[1] + "%" }} aria-label={label}><MapPinned size={16} /></span>}
    <span className="map-driver" style={{ left: car[0] + "%", top: car[1] + "%" }} role="img" aria-label="Ваш автомобиль"><CarFront size={17} /></span>
  </div>;
}

function SchematicOrderMap({ ride, preview }: { ride: Ride; preview?: Order }) {
  const { stage } = ride;
  if (ride.drive) return <NavigationSketch {...ride.drive} duration={travelDuration} label={ride.drive.exitName ?? `Маршрут в район «${ride.drive.district}»`} />;
  if (ride.replay && (preview || stage !== "offer")) {
    const legs = orderRoute((preview ?? ride.order).id, ride.replay.shift_id === 0);
    const approach = stage === "pickup" && ride.pickupPath ? ride.pickupPath : routeFrom(ride.position, legs.pickup);
    const pickupLeg = Boolean(preview) || stage === "pickup";
    const path = pickupLeg ? approach : legs.trip;
    return <NavigationSketch coordinates={path} pickup={legs.trip[0]} dropoff={legs.trip[legs.trip.length - 1]}
      pickupLeg={pickupLeg} followingLeg={pickupLeg ? legs.trip : undefined}
      label="Карта маршрута" startedAt={ride.legStartedAt} duration={stage === "pickup" ? 16000 : 26000}
      fixedProgress={preview || stage === "waiting" ? 0 : stage === "completed" ? 1 : undefined} />;
  }
  if (stage === "pickup" && ride.pickupPath) {
    const { trip } = orderRoute(ride.order.id, ride.replay?.shift_id === 0);
    return <NavigationSketch coordinates={ride.pickupPath} pickup={trip[0]} dropoff={trip[trip.length - 1]} followingLeg={trip}
      startedAt={ride.legStartedAt} duration={16000} label={`Подача: ${ride.order.pickup}`} pickupLeg />;
  }
  const order = preview ?? ride.order;
  const completed = stage === "completed";
  const showJourney = stage === "trip" || completed;
  const car = ride.replay ? { x: 50, y: 60 } : completed ? order.dropoff : stage === "waiting" || stage === "trip" ? order : { x: 54.4, y: 75.8 };
  if (!ride.replay && (ride.onRide || completed || preview)) {
    // Street intersections on the local demo map, in viewBox units.
    const approach = order.id === "market" ? "196,197 190,180 138,188 130,146" : "196,197 190,180 225,175 213,86 263,78";
    const journey = order.id === "market" ? "130,146 125,120 219,105 223,104" : "263,78 213,86 208,48 83,57";
    return <div className="order-map pickup-map" data-ride-route role="group" aria-label="Карта маршрута">
      <svg className="map-streets" viewBox="0 0 360 260" preserveAspectRatio="none" aria-hidden="true">
        <defs><pattern id="pickup-blocks" width="35" height="28" patternUnits="userSpaceOnUse" patternTransform="rotate(-9)">
          <rect width="35" height="28" fill="#e0e4e7" /><rect x="1.5" y="1.5" width="32" height="25" rx="2" fill="#faf9f5" />
          <path d="M5 6h11v6H5z M21 4h8v15h-8z M7 16h10v6H7z" fill="#eeede8" />
        </pattern></defs>
        <rect width="360" height="260" fill="url(#pickup-blocks)" />
        <path d="M0 15 54 6 64 61 0 73Z M275 170 360 157 360 210 286 221Z" fill="#cfe6d1" />
        <g fill="none" strokeLinejoin="round" strokeLinecap="round">
          <defs><path id="pickup-roads" d="M-8 66 83 57 208 48 370 21 M-8 143 125 120 219 105 370 86 M-8 209 138 188 190 180 225 175 370 151 M103 -8 125 120 130 146 138 188 157 272 M198 -8 208 48 213 86 225 175 239 270 M-6 119 213 86 263 78 370 61 M143 270 196 197 190 180" /></defs>
          <use href="#pickup-roads" stroke="#d4d9de" strokeWidth="7" />
          <use href="#pickup-roads" stroke="#fff" strokeWidth="4.5" />
          <polyline points={journey} stroke={rideRouteColors.trip} strokeWidth="3" vectorEffect="non-scaling-stroke" />
          {!showJourney && stage !== "waiting" && <polyline points={approach} stroke={rideRouteColors.pickup} strokeWidth="3" vectorEffect="non-scaling-stroke" />}
        </g>
      </svg>
      <>
        <span className="pickup-landmark pickup-market" aria-hidden="true">Туймаада</span>
        <span className="pickup-landmark pickup-theatre" aria-hidden="true">Театр оперы</span>
        <span className="map-city">Якутск</span>
        <span className="ride-place-icon scheme-place" style={{ left: `${order.x}%`, top: `${order.y}%` }} role="img" aria-label={`Подача: ${order.pickup}`}>А</span>
        <span className="ride-place-icon scheme-place" data-destination="true" style={{ left: `${order.dropoff.x}%`, top: `${order.dropoff.y}%` }} role="img" aria-label={`Назначение: ${order.destination}`}>Б</span>
        <span className="map-driver" style={{ left: `${car.x}%`, top: `${car.y}%` }} role="img" aria-label="Ваш автомобиль"><CarFront size={18} /></span>
      </>
    </div>;
  }
  return <div className="order-map" role="group" aria-label="Схема районов и заказов">
    <CityMapBackground />
    <span className="map-city">Якутск</span>
    <span className="map-driver" style={{ left: `${car.x}%`, top: `${car.y}%` }} role="img" aria-label="Ваш автомобиль"><CarFront size={17}/></span>
  </div>;
}

type MapVoiceControls = {
  expanded: boolean;
  expand: () => void;
  avatarState: AvatarState;
  voiceStatus: string;
  status: string;
  muted: boolean;
  toggleMic: () => void;
  manual: boolean;
  finishPhrase: (event: MouseEvent<HTMLButtonElement>) => void;
  earningsControl: ReactNode;
  modeChoice?: ReactNode;
};

type MapAssistantProps = {
  mapVoice: MapVoiceControls | null;
  startVoice: (expanded?: boolean) => void;
  endVoice: (source?: "assistant-button") => void;
  openChat: () => void;
  wakePhrase: { available: boolean; enabled: boolean; status: "off" | "starting" | "listening" | "error"; toggle: () => void };
};

const wakeHintStorageKey = "drivee-wake-hint-shown";
let wakeHintShown = false;

function MapControlTooltip({ label, autoLabel, children }: {
  label: string;
  autoLabel?: string;
  children: ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [phone, setPhone] = useState<HTMLElement | null>(null);
  const [hoverOpen, setHoverOpen] = useState(false);
  const [automaticOpen, setAutomaticOpen] = useState(false);
  const showAutomatic = Boolean(autoLabel && automaticOpen);

  useEffect(() => {
    if (!autoLabel) {
      setAutomaticOpen(false);
      return;
    }
    let hideTimeout: number | undefined;
    const showTimeout = window.setTimeout(() => {
      const container = trigger.current?.closest<HTMLElement>(".driver-phone");
      if (!container || wakeHintShown) return;
      try {
        if (sessionStorage.getItem(wakeHintStorageKey)) return;
        sessionStorage.setItem(wakeHintStorageKey, "1");
      } catch {
        // Remember the hint in memory if storage is unavailable.
      }
      wakeHintShown = true;
      setPhone(container);
      setAutomaticOpen(true);
      hideTimeout = window.setTimeout(() => setAutomaticOpen(false), 3000);
    }, 0);
    return () => {
      window.clearTimeout(showTimeout);
      window.clearTimeout(hideTimeout);
    };
  }, [autoLabel]);

  return <Tooltip open={hoverOpen || showAutomatic} onOpenChange={open => {
    if (open) setPhone(trigger.current?.closest<HTMLElement>(".driver-phone") ?? null);
    else setAutomaticOpen(false);
    setHoverOpen(open);
  }}>
    <TooltipTrigger ref={trigger} asChild>{children}</TooltipTrigger>
    {phone && <TooltipContent container={phone} collisionBoundary={phone} side="left" sideOffset={6} collisionPadding={12}>
      {showAutomatic ? <span role="status">{autoLabel}</span> : label}
    </TooltipContent>}
  </Tooltip>;
}

function MapAssistant({ mapVoice, startVoice, endVoice, openChat, wakePhrase, children }: MapAssistantProps & { children?: ReactNode }) {
  const assistantExpanded = mapVoice?.expanded ?? false;
  const compact = Boolean(mapVoice && !assistantExpanded);
  const lastTap = useRef<number | null>(null);
  const pendingStop = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(pendingStop.current), [compact]);
  const assistantToggle = useRef<HTMLButtonElement>(null);
  const wakeOn = wakePhrase.enabled && wakePhrase.status !== "error";
  const micOn = mapVoice ? !mapVoice.muted : wakeOn;
  useMobileAssistantIntro(assistantToggle, Boolean(mapVoice));
  return <div className="map-controls" data-expanded={assistantExpanded} data-voice={Boolean(mapVoice)} onKeyDown={event => {
    if (event.key === "Escape" && mapVoice) {
      window.clearTimeout(pendingStop.current);
      endVoice();
      assistantToggle.current?.focus();
    }
  }}>
    {assistantExpanded && mapVoice && <span className="map-assistant-orb"><AssistantAvatar state={mapVoice.avatarState} /></span>}
    {compact && mapVoice && mapVoice.avatarState !== "idle" &&
      <span className="map-compact-voice-status" role="status">{mapVoice.voiceStatus}</span>}
    <TooltipProvider delayDuration={250}>
      {(mapVoice || wakePhrase.available) &&
        <MapControlTooltip label={!mapVoice && wakePhrase.status === "error" ? "Разрешите доступ к микрофону" :
          micOn ? "Выключить микрофон" : "Включить микрофон"}
          autoLabel={!mapVoice && wakePhrase.status === "listening" ? "Скажите «Привет, Драйви»" : undefined}>
          <button type="button" className="map-wake-toggle" aria-label="Микрофон"
            aria-pressed={micOn} onClick={mapVoice ? mapVoice.toggleMic : wakePhrase.toggle}>
            {micOn ? <Mic size={19} aria-hidden="true" /> : <MicOff size={19} aria-hidden="true" />}
          </button>
        </MapControlTooltip>
      }
      <MapControlTooltip label={compact ? "Нажмите, чтобы завершить. Дважды — для управления" : assistantExpanded ? "Завершить разговор" : "Говорить с помощником"}>
        <button ref={assistantToggle} type="button" className="assistant-entry" aria-expanded={assistantExpanded}
          aria-label={mapVoice ? "Завершить голосовой разговор" : "Начать голосовой разговор на карте"}
          aria-keyshortcuts={compact ? "ArrowDown" : undefined}
          onKeyDown={event => {
            if (event.key === "ArrowDown" && compact) {
              event.preventDefault();
              window.clearTimeout(pendingStop.current);
              mapVoice?.expand();
            }
          }}
          aria-controls="map-assistant-actions" onClick={event => {
            window.clearTimeout(pendingStop.current);
            if (assistantExpanded) {
              lastTap.current = null;
              if (event.detail <= 1) endVoice("assistant-button");
              return;
            }
            const now = event.timeStamp;
            const doubleTap = lastTap.current !== null && now - lastTap.current <= 400;
            if (!mapVoice) startVoice(doubleTap || event.detail > 1);
            else if (event.detail === 0) {
              lastTap.current = null;
              endVoice("assistant-button");
              return;
            } else if (doubleTap || event.detail > 1) {
              mapVoice.expand();
              lastTap.current = null;
              return;
            } else pendingStop.current = window.setTimeout(() => endVoice("assistant-button"), 400);
            lastTap.current = now;
          }}>
          {assistantExpanded ? <X size={18} aria-hidden="true" /> : <AssistantAvatar state={mapVoice?.avatarState} />}
        </button>
      </MapControlTooltip>
      {children}
    </TooltipProvider>
    {assistantExpanded && mapVoice?.modeChoice}
    <div id="map-assistant-actions" className="map-assistant-actions" hidden={!assistantExpanded}>
      {assistantExpanded && mapVoice && <span className="map-voice-status" role="status">{mapVoice.status}</span>}
      <button type="button" aria-label="Открыть чат" onClick={openChat}>
        <MessageCircle size={16} />
      </button>
      {mapVoice?.earningsControl}
      {mapVoice?.manual && <button className="manual-phrase" type="button" aria-label="Отправить запись" onClick={mapVoice.finishPhrase}><SendHorizontal size={16} /></button>}
    </div>
  </div>;
}

function CompletedTrip({ ride, children, onFinish }: { ride: Ride; children: ReactNode; onFinish: (stars?: number) => void }) {
  const [stars, setStars] = useState(0);
  return <section className="driver-phone feedback-screen" aria-labelledby="completed-trip-title">
    <div className="feedback-map"><OrderMap ride={ride} /></div>
    {children}
    <form className="feedback-sheet" onSubmit={event => {
      event.preventDefault();
      if (stars) onFinish(stars);
    }}>
      <div className="sheet-grip" aria-hidden="true"><span /></div>
      <h2 id="completed-trip-title">Поездка завершена</h2>
      <dl className="feedback-fare"><dt>Стоимость поездки</dt><dd>{ride.price} ₽</dd></dl>
      <fieldset className="passenger-stars">
        <legend>Оцените пассажира · {ride.order.passenger}</legend>
        <div>{[1, 2, 3, 4, 5].map(value => <label key={value} data-selected={value <= stars}>
          <input type="radio" className="sr-only" name="passenger-rating" aria-label={`${value} из 5`}
            checked={stars === value} onChange={() => setStars(value)} />
          <Star size={32} fill="currentColor" strokeWidth={1.4} aria-hidden="true" />
        </label>)}</div>
      </fieldset>
      <div className="feedback-actions">
        <Button type="submit" disabled={!stars}>Отправить</Button>
        <Button type="button" variant="secondary" onClick={() => onFinish()}>Пропустить</Button>
      </div>
    </form>
  </section>;
}

function FeedCountdown({ deadline, startedAt }: { deadline: number; startedAt: number }) {
  const [elapsed] = useState(() => Math.max(0, Date.now() - startedAt));
  return <span aria-hidden="true" className="feed-countdown" style={{
    animationDuration: `${Math.max(0, deadline - startedAt)}ms`, animationDelay: `-${elapsed}ms`,
  }} />;
}

function OfferCard({ item, ride, previewId, onPreview, sheetContainer, smart = false, smartVoice, openLocalDetails, closeLocalDetails, localDetailsOpen }: {
  item: Order; ride: Ride; previewId: string | null; onPreview: () => void; sheetContainer?: HTMLElement | null; smart?: boolean;
  smartVoice?: { active: boolean; toggle: () => void };
  openLocalDetails?: () => void; closeLocalDetails?: () => void; localDetailsOpen?: boolean;
}) {
  const waitingForPassenger = Boolean(ride.earnings?.offer);
  const deadline = item.noticeDeadline ?? item.feedDeadline;
  const canRespond = () => item.pausedAt !== undefined || deadline === undefined || Date.now() < deadline;
  const [fareInput, setFareInput] = useState<string | null>(null);
  const choosingFare = item.pausedAt !== undefined || smart || Boolean(localDetailsOpen);
  const fareTrigger = useRef<HTMLButtonElement>(null);
  const workspace = sheetContainer ?? fareTrigger.current?.closest<HTMLElement>(".ride-workspace");
  const [sendingFare, setSendingFare] = useState(false);
  const compact = !ride.drive;
  const csvOrder = Boolean(ride.replay?.shift_id);
  const fullscreen = compact && fareInput === null;
  const dialogContainer = compact ? workspace?.closest<HTMLElement>(".demo-device-screen") ?? workspace : workspace;
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (!choosingFare) setClosing(false);
    if (!smart || deadline === undefined) return;
    const timer = window.setTimeout(() => setClosing(true), Math.max(0, deadline - Date.now()));
    return () => window.clearTimeout(timer);
  }, [choosingFare, deadline, smart]);
  const amount = Number(fareInput);
  const limit = item.counterLimit ?? 100000;
  const validFare = Number.isSafeInteger(amount) && amount > 0 && amount <= limit;
  function openFare() {
    if (!canRespond()) return;
    setFareInput(null);
    if (openLocalDetails) openLocalDetails();
    else void ride.setFarePaused(item, true);
  }
  async function sendOffer(price?: number) {
    if (sendingFare || !canRespond()) return;
    setSendingFare(true);
    try {
      await ride.respond(item, price);
    } finally {
      setSendingFare(false);
    }
  }
  let sheet: ReactNode = null;
  if (dialogContainer && choosingFare && !waitingForPassenger) {
    const first = item.suggestedFare > item.fare ? item.suggestedFare : Math.ceil(item.fare * 1.1 / 10) * 10;
    const step = Math.max(10, Math.round(item.fare / 100) * 10);
    const closeSheet = () => {
      if (sendingFare || closing) return;
      if (!closeLocalDetails && !compact) { void ride.setFarePaused(item, false); return; }
      setClosing(true);
      window.setTimeout(async () => {
        if (closeLocalDetails) closeLocalDetails();
        else if (!await ride.setFarePaused(item, false)) setClosing(false);
      }, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 200);
    };
    sheet = <Dialog.Root open={!closing} onOpenChange={open => { if (!open) closeSheet(); }}><Dialog.Portal container={dialogContainer}>
      <Dialog.Overlay className="fare-sheet-scrim" />
      <Dialog.Content asChild aria-describedby={undefined} onCloseAutoFocus={event => {
        if (fareTrigger.current) {
          event.preventDefault();
          fareTrigger.current.focus({ preventScroll: true });
        }
      }}><MapSheet className={`fare-picker ${compact ? "demo-order-sheet" : ""} ${fullscreen ? "demo-order-fullscreen" : ""} ${fareInput === null ? "" : "fare-manual"}`}>
      <Dialog.Title>{fareInput === null ? (smart ? "Новый заказ" : compact ? "Заказ" : "Предложить цену") : "Своя цена"}</Dialog.Title>
      {smartVoice && fullscreen && <button type="button" className="smart-order-voice" aria-label="Голосовой помощник"
        aria-pressed={smartVoice.active} onClick={smartVoice.toggle}><Mic size={17} aria-hidden="true" /></button>}
      {fullscreen ? <>
        <div className="demo-order-sheet-map"><OrderMap ride={ride} preview={item} embedded /></div>
        <div className="demo-order-sheet-summary">
          <div className="demo-order-passenger"><Portrait photo={item.photo} />{!csvOrder && item.passenger}</div>
          <div className="demo-order-sheet-addresses">
            <p><span className="demo-order-address-marker" aria-label="Подача">А</span><strong>{item.pickup}</strong></p>
            <p><span className="demo-order-address-marker" data-destination aria-label="Назначение">Б</span>{item.destination}</p>
            <p className="demo-order-sheet-fare">{item.fare} ₽</p>
          </div>
        </div>
      </> : <strong>{item.pickup} → {item.destination}</strong>}
      {smart && deadline && <div className="demo-order-countdown"><FeedCountdown deadline={deadline} startedAt={deadline - offerLifetimeMs} /></div>}
      {fareInput === null ? <>
        <Button className={fullscreen ? "demo-order-accept" : undefined} disabled={sendingFare} onClick={() => void sendOffer()}>Принять за {item.fare} ₽</Button>
        <p className="fare-options-label">Предложите свою цену{fullscreen ? ":" : ""}</p>
        <div className="fare-options" role="group" aria-label="Предложить свою цену">
          {[...new Set([first, first + step, first + 2 * step].map(price => Math.min(price, limit)))].filter(price => price > item.fare).map(price =>
            <button key={price} type="button" disabled={sendingFare} onClick={() => void sendOffer(price)}>{price} ₽</button>)}
          <button type="button" disabled={sendingFare} aria-label="Ввести свою сумму" onClick={() => setFareInput("")}><Pencil size={16} /></button>
        </div>
        {compact ? <Button type="button" variant="secondary" disabled={sendingFare} onClick={closeSheet}>{smart ? "Пропустить" : "Закрыть"}</Button> :
        <Button type="button" variant="secondary" disabled={sendingFare} onClick={async () => {
          if (sendingFare) return;
          setSendingFare(true);
          try { await ride.dismiss(item.id, item.noticeDeadline); closeLocalDetails?.(); }
          finally { setSendingFare(false); }
        }}>Пропустить</Button>}
      </> : <form className="counter-fare-form" onSubmit={event => {
        event.preventDefault();
        if (validFare) void sendOffer(amount);
      }}>
        <label className="fare-amount"><span className="sr-only">Ваша цена в рублях</span>
          <input type="text" inputMode="numeric" autoFocus maxLength={6} pattern="[0-9]+" required
            style={{ width: `${Math.max(1, fareInput.length)}ch` }} value={fareInput} disabled={sendingFare}
            onChange={event => setFareInput(event.target.value.replace(/\D/g, ""))} />
          <span aria-hidden="true">₽</span>
        </label>
        <small>До {limit} ₽</small>
        {fareInput === "" ? (
          <Button type="button" variant="secondary" disabled={sendingFare} onClick={closeSheet}>Закрыть</Button>
        ) : (
          <Button type="submit" disabled={!validFare || sendingFare}>Предложить</Button>
        )}
      </form>}
    </MapSheet></Dialog.Content></Dialog.Portal></Dialog.Root>;
  }
  if (smart) return sheet;
  if (compact) return <article className="offer-card demo-order-row" data-csv-order={csvOrder || undefined} data-order-id={item.id}
    aria-label={`Заказ · ${item.passenger}`}>
    {sheet}
    <button ref={fareTrigger} type="button" className="demo-order-row-trigger"
      aria-haspopup="dialog" aria-expanded={choosingFare} disabled={waitingForPassenger || sendingFare} onClick={openFare}>
      <span className="demo-order-passenger"><Portrait photo={item.photo} />{!csvOrder && item.passenger}</span>
      <span className="demo-order-route">
        <strong>{item.pickup}</strong>
        <span>{item.destination}</span>
        <span className="demo-order-price"><strong>{item.fare} ₽</strong><small>≈ {item.distance}</small></span>
      </span>
      <span className="demo-order-more"><EllipsisVertical size={17} aria-hidden="true" /></span>
    </button>
    {ride.earnings?.offer?.order === item.id && (
      <p className="demo-order-response" role="status">Отклик {ride.earnings.offer.price} ₽ · ждём пассажира</p>
    )}
  </article>;
  return <article className="offer-card" data-order-id={item.id} aria-label={`Заказ · ${item.passenger}`}>
    {sheet}
    <div className="offer-map-row"><p className="offer-tip"><AudioLines size={13} aria-hidden="true" /><span className="sr-only">Подсказка помощника. </span>{item.reason}</p>
      {ride.drive ? <strong className="enroute-label">Заявка по пути</strong> : <button type="button" className="offer-preview" aria-label={`Маршрут: ${item.pickup} — ${item.destination}`}
        aria-pressed={previewId === item.id} onClick={onPreview}><Route size={13} aria-hidden="true" />Маршрут</button>}
    </div>
    <div className="offer-person">
      <Portrait photo={item.photo} />
      <div>
        {!csvOrder && <strong>{item.passenger}</strong>}
        <small><span className="sr-only">Откуда: </span>{item.pickup}</small>
        <small><span aria-hidden="true"> → </span><span className="sr-only">Куда: </span>{item.destination}</small>
      </div>
      <div className="offer-distance"><span className="sr-only">До подачи: </span>{ride.replay?.shift_id ? "≈ " : ""}{item.minutes} мин<small>{item.distance}</small></div>
    </div>
    <div className="offer-fare">
      <strong>{item.fare} ₽</strong>
    </div>
    <div className="order-actions">
      {ride.earnings?.offer?.order === item.id ? (
        <p className="offer-response" role="status">Отклик {ride.earnings.offer.price} ₽ · ждём пассажира</p>
      ) : <>
        <Button variant="secondary" disabled={waitingForPassenger} onClick={() => { if (canRespond()) void ride.dismiss(item.id, item.noticeDeadline); }}>{ride.drive ? "Пропустить" : "Отклонить"}</Button>
        <Button className={deadline ? "feed-accept" : undefined} disabled={waitingForPassenger}
          onClick={() => { if (canRespond()) void ride.respond(item); }}>
          <span>{ride.drive && !item.noticeDeadline ? "Откликнуться" : "Принять"}</span>
          {deadline && <FeedCountdown key={deadline} deadline={deadline} startedAt={item.feedStartedAt ?? deadline - offerLifetimeMs} />}
        </Button>
        <Button ref={fareTrigger} type="button" className="p-0"
          aria-label="Предложить свою цену" title="Предложить свою цену" aria-haspopup="dialog" aria-expanded={choosingFare}
          disabled={waitingForPassenger || sendingFare} onClick={openFare}><BanknoteArrowUp size={20} aria-hidden="true" /></Button>
      </>}
    </div>
  </article>;
}

const noticeFadeMs = 220;
const offerLifetimeMs = 15_000;

function SmartNotifications({ items, renderCard }: {
  items: Order[]; renderCard: (item: Order) => ReactNode;
}) {
  const [cards, setCards] = useState(items);
  useEffect(() => {
    const now = Date.now();
    setCards(previous => [...items, ...previous.filter(old => old.noticeDeadline && old.noticeDeadline <= now &&
      now < old.noticeDeadline + noticeFadeMs && !items.some(item => item.id === old.id))]);
  }, [items]);
  return cards.map(item => <Fragment key={item.id + ":" + item.noticeDeadline}>{renderCard(item)}</Fragment>);
}

export function DriverOrders({ ride, mapVoice, startVoice, startSmartVoice, endVoice, openChat, wakePhrase, smartEnabled, courierOnly, panel, statusToast, showEnRoute, onMapViewChange, enRouteDestination, setEnRouteDestination }: MapAssistantProps & {
  enRouteDestination: RouteDestination | null;
  setEnRouteDestination: (destination: RouteDestination | null) => void;
  ride: Ride; smartEnabled?: boolean; courierOnly?: boolean; panel?: ReactNode; statusToast?: string; showEnRoute?: boolean; onMapViewChange?: () => void;
  startSmartVoice: () => void;
}) {
  const [chat, setChat] = useState(false);
  const [draft, setDraft] = useState("");
  const { order, stage, price, messages } = ride;
  const [expanded, setExpanded] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const { showDemand } = ride;
  const [previewId, setPreviewId] = useState<Order["id"] | null>(null);
  const [sheetContainer, setSheetContainer] = useState<HTMLDivElement | null>(null);
  const [localDetailsId, setLocalDetailsId] = useState<Order["id"] | null>(null);
  const [enRouteOpen, setEnRouteOpen] = useState(false);
  const [enRouteDraft, setEnRouteDraft] = useState("");
  const byZone = Boolean(ride.replay?.shift_id);
  const selectedDestination = findRouteDestination(enRouteDraft, byZone);
  const enRouteTrigger = useRef<HTMLButtonElement>(null);
  const enRouteCancel = useRef<HTMLButtonElement>(null);
  const [refreshMessage, setRefreshMessage] = useState("");
  const pullStart = useRef<number | null>(null);
  const refreshing = useRef(false);
  const drive = ride.drive;
  const waitingForPassenger = Boolean(ride.earnings?.offer);
  const routeFilter = !drive && enRouteDestination && ("zone" in enRouteDestination) === byZone ? enRouteDestination : null;
  const offers = drive ? ride.visibleOrders.filter(item => item.id === drive.orderId && (drive.phase === "offered" || waitingForPassenger)) :
    routeFilter ? ride.visibleOrders.filter(item => item.pausedAt !== undefined ||
      matchesRouteFilter(routeFilter, ride.position, item, ride.replay?.shift_id === 0)) : ride.visibleOrders;
  const displayed = ride.replay && ride.submittedOrder ? [ride.submittedOrder] : offers;
  const replaying = Boolean(ride.replay?.shift_id);
  const smartOrders = ride.smartOrderIds.flatMap(id => {
    const item = offers.find(offer => offer.id === id);
    return item?.noticeDeadline && ride.dismissedNotices[id] !== item.noticeDeadline ? [item] : [];
  });
  const feedRank = new Map((ride.feedIds ?? []).map((id, index) => [id, index]));
  const feed = courierOnly ? [] : replaying && !waitingForPassenger && !drive ? displayed
    .filter(item => item.pausedAt !== undefined || (ride.feedIds ? feedRank.has(item.id) : !item.noticeDeadline))
    .sort((first, second) => (feedRank.get(first.id) ?? -1) - (feedRank.get(second.id) ?? -1)) : displayed;
  const toast = statusToast || (stage === "offer" ? ride.driveNotice : "");
  const detailsOpen = offers.some(item => item.id === localDetailsId || item.pausedAt !== undefined);
  const smartOrder = smartEnabled && !drive && stage === "offer" && !waitingForPassenger && !detailsOpen && !enRouteOpen ? smartOrders[0] : undefined;
  const smartId = smartOrder?.id;
  const smartDeadline = smartOrder?.noticeDeadline;
  const shownNotice = ride.shownNotice;
  useLayoutEffect(() => {
    shownNotice.current = smartId && smartDeadline ? { id: smartId, deadline: smartDeadline } : null;
    return () => { shownNotice.current = null; };
  }, [shownNotice, smartId, smartDeadline]);
  useEffect(() => {
    if (!refreshMessage || refreshMessage === "Обновляем заказы…") return;
    const timer = window.setTimeout(() => setRefreshMessage(""), 1800);
    return () => window.clearTimeout(timer);
  }, [refreshMessage]);
  async function refreshOrders() {
    if (refreshing.current) return;
    refreshing.current = true;
    setRefreshMessage("Обновляем заказы…");
    try {
      await ride.refreshFeed();
      setRefreshMessage("Заказы обновлены");
    } catch {
      setRefreshMessage("Не удалось обновить заказы");
    } finally {
      refreshing.current = false;
    }
  }
  function refreshAfterPull(scrollTop: number, y: number | undefined) {
    if (pullStart.current === null || y === undefined || scrollTop > 0 || y - pullStart.current < 64) return;
    pullStart.current = null;
    void refreshOrders();
  }
  const renderCard = (item: Order) => <OfferCard key={item.id} item={item} ride={ride} previewId={previewId}
    sheetContainer={sheetContainer}
    openLocalDetails={item.feedDeadline ? undefined : () => setLocalDetailsId(item.id)}
    closeLocalDetails={item.feedDeadline ? undefined : () => setLocalDetailsId(null)}
    localDetailsOpen={!item.feedDeadline && localDetailsId === item.id}
    onPreview={() => setPreviewId(current => current === item.id ? null : item.id)} />;
  const preview = stage === "offer" && !drive ? displayed.find(item => item.id === previewId) : undefined;
  useEffect(() => {
    if (ride.onRide || drive) { setPreviewId(null); }
  }, [ride.onRide, drive?.startedAt]);
  const switchLabel = showDemand ? "Вернуться в ленту" : "Открыть карту спроса";
  const SwitchIcon = showDemand ? ClipboardList : MapPinned;
  const assistant = <MapAssistant mapVoice={mapVoice} startVoice={startVoice} endVoice={endVoice} openChat={openChat} wakePhrase={wakePhrase}>
    {!ride.onRide && !drive && stage !== "completed" && <MapControlTooltip label={switchLabel}>
      <button type="button" className="map-view-switch" aria-label={switchLabel} onClick={() => { onMapViewChange?.(); ride.toggleDemand(); }}>
        <SwitchIcon size={21} aria-hidden="true" />
      </button>
    </MapControlTooltip>}
  </MapAssistant>;
  function openPassengerChat() {
    if (mapVoice && !ride.earnings?.enabled) endVoice();
    setChat(true);
  }
  const history = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (chat && history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [chat, messages.length]);
  const trip = stage === "trip";
  const quickReplies = trip ? ["Скоро будем на месте", "Хорошо"] : ["Я на месте", "У какого входа вы ждёте?"];
  if (stage === "completed") return <CompletedTrip ride={ride} onFinish={stars => {
    if (mapVoice && !ride.earnings?.enabled) endVoice();
    ride.returnToOrders(stars);
  }}>{assistant}</CompletedTrip>;
  if (chat && ride.onRide) return <section className="driver-phone" aria-label="Чат с пассажиром">
    <header className="phone-header">
      <button className="ride-back" aria-label="Вернуться к заказу" onClick={() => setChat(false)}><ArrowLeft size={20} /></button>
      <Portrait photo={order.photo} />
      <div><h2>{order.passenger}</h2><p>Пассажир · демозаказ</p></div>
    </header>
    <div ref={history} className="passenger-history" role="log" aria-label="Сообщения пассажиру">
      {messages.length === 0 && <p className="passenger-empty">Начните переписку с пассажиром.</p>}
      {messages.map((message, index) => <p key={index} className="phone-message from-driver">{message.text}
        <time dateTime={new Date(message.time).toISOString()}>{new Date(message.time).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}</time></p>)}
    </div>
    <div className="phone-suggestions">{quickReplies.map(reply => <button key={reply} onClick={() => setDraft(reply === "Я на месте" ? ride.arrival : reply)}>{reply}</button>)}</div>
    <form className="phone-compose" onSubmit={event => {
      event.preventDefault(); ride.messagePassenger(draft); setDraft("");
    }}>
      <input aria-label="Сообщение пассажиру" placeholder="Сообщение пассажиру" value={draft} onChange={event => setDraft(event.target.value)} />
      <button type="submit" aria-label="Отправить пассажиру" disabled={!draft.trim()}><SendHorizontal size={18} /></button>
    </form>
  </section>;

  const title = trip ? "Активная поездка" : ride.onRide ? "Принятый заказ" : "Новые заказы";
  const enRouteVisible = showEnRoute && stage === "offer" && !drive && !showDemand && !ride.replayEnded;
  return <section className="driver-phone" aria-label={ride.onRide ? title : "Карта заказов"}>
    <h2 className="sr-only">{title}</h2>
    <div className="ride-workspace" data-stage={stage} data-feed-view={stage === "offer" && !drive && !showDemand || undefined} ref={setSheetContainer}>
      <div className="ride-map-area">
        {showDemand && !drive && !ride.onRide ? <section className={shiftStyles.workingDemand} aria-label="Карта спроса и заработка">
          {ride.mapInstruction?.action === "demand_plan" && !isDistrict(ride.mapInstruction.district)
            ? <ShiftPlanCard instruction={ride.mapInstruction} controls={assistant}
                onPlan={(weekday, hour) => void ride.command({ action: "demand_plan", weekday, hour })} />
            : <DemandView mapControls={assistant} instruction={ride.mapInstruction} onTarget={ride.rememberDistrict}
                onPlan={(weekday, hour) => void ride.command({ action: "demand_plan", weekday, hour })}
                onDepart={district => { void ride.command({ action: "demand_depart", district }); }} />}
        </section> : <>{(stage !== "offer" || drive) && <OrderMap ride={ride} preview={preview} />}{assistant}</>}
      </div>
      {smartEnabled && !drive && stage === "offer" && !waitingForPassenger && !detailsOpen && !enRouteOpen && (
        <SmartNotifications items={smartOrder ? [smartOrder] : []} renderCard={item => (
          <OfferCard smart item={item} ride={ride} previewId={null} onPreview={() => {}} sheetContainer={sheetContainer}
            smartVoice={{ active: Boolean(mapVoice), toggle: mapVoice ? endVoice : startSmartVoice }}
            closeLocalDetails={() => ride.dismissSmartOrder(item)} />
        )} />
      )}
      {drive && <MapSheet className="district-drive-sheet" aria-label="Маршрут в район"><div className="district-drive-bar">
        <div role="status"><strong>{drive.exitName ?? `В район «${drive.district}»`}</strong><small>{waitingForPassenger ? "Ждём подтверждения пассажира…" : "Поиск заказов включён"}</small></div>
        <Button variant="secondary" onClick={ride.cancelDrive}>Отменить маршрут</Button>
      </div></MapSheet>}
      {ride.onRide ? <MapSheet className="ride-sheet" aria-label="Демозаказ" toggle={{ expanded, onClick: () => setExpanded(!expanded) }}>
        {ride.driveNotice && <p role="status" className="enroute-label">{ride.driveNotice}</p>}
        <div className="ride-heading">
          <div><h3>{trip ? "Едем к месту назначения" : stage === "waiting" ? "Ожидаем пассажира" : <>До подачи <span>≈ {order.minutes} мин</span></>}</h3><p>{trip ? order.destination : order.pickup}</p></div>
          <div className="ride-fare"><CarFront size={21} aria-hidden="true" /><strong>{price} ₽</strong></div>
        </div>
        <div className="ride-contact">
          <div><Portrait photo={order.photo} /><span>{order.passenger}</span></div>
          <button aria-label="Чат с пассажиром" onClick={openPassengerChat}><span className="ride-contact-icon"><MessageCircle size={18} /></span>Связаться</button>
          <button aria-expanded={supportOpen} onClick={() => setSupportOpen(!supportOpen)}><span className="ride-contact-icon"><ShieldCheck size={18} /></span>Поддержка</button>
        </div>
        {supportOpen && <div className="ride-help"><span className="support-portraits"><Portrait photo={supportPhotoOne} /><Portrait photo={supportPhotoTwo} /></span><p>{trip ? "Место высадки можно уточнить в чате с пассажиром." : "Если пассажира не видно, уточните место встречи в чате."}</p></div>}
        <button className="ride-note" onClick={() => { setDraft(trip ? "Где вам удобнее выйти?" : "У какого входа вы ждёте?"); openPassengerChat(); }}>
          <MessageSquareText size={16} />{trip ? "Уточнить место высадки" : "Уточнить место встречи"}<ChevronRight size={16} />
        </button>
        {expanded && <div className="ride-details"><small>Место встречи</small><p>{order.meeting}</p><small>Куда</small><p>{order.destination}</p></div>}

        <Button className="ride-next" onClick={() => {
          if (trip && mapVoice && !ride.earnings?.enabled) endVoice();
          ride.advance();
          setExpanded(false);
          setSupportOpen(false);
          setDraft("");
        }}>{trip ? "Завершить поездку" : stage === "waiting" ? "Начать поездку" : "Я на месте"}</Button>
      </MapSheet> : (!showDemand || drive) && (!drive || displayed.length > 0) && <div className="order-feed"
        role="region" aria-label="Предложения пассажиров" tabIndex={feed.length > 2 ? 0 : undefined}
        onTouchStart={!drive ? event => {
          pullStart.current = event.currentTarget.scrollTop <= 0 && event.touches.length === 1 ? event.touches[0].clientY : null;
        } : undefined}
        onTouchMove={!drive ? event => {
          refreshAfterPull(event.currentTarget.scrollTop, event.touches[0]?.clientY);
        } : undefined}
        onTouchCancel={() => { pullStart.current = null; }}
        onTouchEnd={!drive ? event => {
          refreshAfterPull(event.currentTarget.scrollTop, event.changedTouches[0]?.clientY);
          pullStart.current = null;
        } : undefined}>
        {feed.map(item => renderCard(item.feedDeadline || drive ? item : { ...item, noticeDeadline: undefined }))}
        {!feed.length && !ride.error && <div className="demo-order-search" role="status">
          {!courierOnly && !ride.replayEnded && <span className="demo-search-spinner" aria-hidden="true" />}
          {ride.replayEnded ? "Смена завершена" : courierOnly ? "Курьерских заказов пока нет" :
            routeFilter ? "Ищем заказы по пути" : "Поиск заказов"}
        </div>}
        {!feed.length && ride.error && <div className="offer-card empty-offers">
          {ride.restartDemo && <Button variant="secondary" onClick={ride.restartDemo}>Повторить демо</Button>}
        </div>}
      </div>}
      {enRouteVisible && sheetContainer && <Dialog.Root open={enRouteOpen} onOpenChange={setEnRouteOpen}>
        <div className="enroute-control" data-active={Boolean(enRouteDestination)}>
          {enRouteDestination ? <>
            <div role="status"><strong>Заказы по пути</strong><small>{enRouteDestination.name}</small></div>
            <button type="button" ref={enRouteCancel} aria-label="Выключить заказы по пути" onClick={() => {
              setEnRouteDestination(null);
              requestAnimationFrame(() => enRouteTrigger.current?.focus({ preventScroll: true }));
            }}>
              <X size={12} aria-hidden="true" />
            </button>
          </> : <Dialog.Trigger ref={enRouteTrigger} type="button">
            <Route size={19} aria-hidden="true" /> Заказы по пути
          </Dialog.Trigger>}
        </div>
        <Dialog.Portal container={sheetContainer}>
          <Dialog.Overlay className="fare-sheet-scrim" />
          <Dialog.Content asChild aria-describedby={undefined} onCloseAutoFocus={event => {
            const target = enRouteCancel.current ?? enRouteTrigger.current;
            if (target) {
              event.preventDefault();
              target.focus({ preventScroll: true });
            }
          }}>
            <MapSheet className="fare-picker demo-order-sheet enroute-sheet">
              <Dialog.Title>Заказы по пути</Dialog.Title>
              <form onSubmit={event => {
                event.preventDefault();
                if (!selectedDestination) return;
                setEnRouteDestination(selectedDestination);
                setEnRouteOpen(false);
              }}>
                <label className="enroute-address">
                  <span className="sr-only">{byZone ? "Зона назначения" : "Адрес назначения"}</span>
                  <MapPin size={18} aria-hidden="true" />
                  <input type="text" value={enRouteDraft} onChange={event => setEnRouteDraft(event.target.value)}
                    placeholder={byZone ? "Введите номер зоны" : "Выберите район или место"}
                    list={byZone ? undefined : "enroute-destinations"} inputMode={byZone ? "numeric" : "text"}
                    autoComplete="off" enterKeyHint="go" required />
                  <datalist id="enroute-destinations">
                    {routeDestinations.map(place => <option key={place.name} value={place.name} />)}
                  </datalist>
                </label>
                <Button type="submit" disabled={!selectedDestination}>Поехать</Button>
              </form>
            </MapSheet>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>}
      {panel}
      {refreshMessage && <p className="demo-feed-refresh" role="status">{refreshMessage}</p>}
      {toast && <p key={toast} className="demo-driver-toast" data-driver-update={Boolean(statusToast)} role="status">{toast}</p>}
    </div>
  </section>;
}
