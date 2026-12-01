"use client";

import { type CSSProperties, type ReactNode, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { drivePosition, driveTo, isDistrict, positionAlong, routeFrom, travelDuration, type DistrictDrive, type EventId } from "./district-navigation";
import { driverStart, orderRoute, type RidePoint } from "./ride-routes";
import type { YakutskDistrict } from "./yakutsk-map";
import { CityMapBackground } from "./city-map-background";
import { DemandView } from "./shift-maps";
import { MapSheet } from "./map-sheet";
import { useMobileAssistantIntro } from "./use-mobile-assistant-intro";
import shiftStyles from "./shift-insights.module.css";
import Image, { type StaticImageData } from "next/image";
import dynamic from "next/dynamic";
import { MapFallback } from "./map-fallback";
import { ArrowLeft, AudioLines, CarFront, ChevronRight, ClipboardList, MapPinned, MessageCircle, MessageSquareText, Mic, MicOff, Route, SendHorizontal, ShieldCheck, Star, X } from "lucide-react";
import { BanknoteArrowUp, Pencil } from "lucide-react";
import { Dialog } from "radix-ui";
import { Button } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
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
  id: string; pausedAt?: number; noticeDeadline?: number; feedDeadline?: number; feedStartedAt?: number; photo: StaticImageData; fare: number; suggestedFare: number; minutes: number; tripMinutes: number; tripKm: number;
  pickup: string; destination: string; passenger: string; distance: string; meeting: string; reason: string;
  x: number; y: number; dropoff: { x: number; y: number };
};
type ReplayOrder = {
  id: string; fare_paused_at_ms?: number; notification_expires_at_ms?: number; feed_expires_at_ms?: number; feed_started_at_ms?: number; fare: number; suggested_fare: number; pickup_m: number; pickup_minutes: number; trip_minutes: number;
  pickup: string; destination: string; passenger: string; meeting: string;
};
type ReplaySnapshot = DemoSnapshot & {
  orders?: Record<string, ReplayOrder>;
  notification_ids?: string[];
  replay?: { shift_id: number; start: string; end: string; started_at: number };
  replay_ended?: boolean;
};
export type ReplaySession = { session: string; state: ReplaySnapshot };
export const replaySessionKey = "drive-case-session";
export type OrderStage = "offer" | "bidding" | "pickup" | "waiting" | "trip" | "completed";
export const arrivalCommand = "Сообщить пассажиру, что я на месте";
export type Ride = ReturnType<typeof useDemoRide>;
type RideCommand = Pick<DemoCommandRequestRequest, "action" | "order" | "value" | "notification_expires_at_ms" | "expected_fare" | "text" | "district" | "period">;

export function useDemoRide(apiOrigin: string, replaySession?: ReplaySession) {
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
        setPickupPath(routeFrom(origin, orderRoute(state.order).pickup));
        setDriveNotice(serverState.current.earnings?.offer?.order === state.order ? "Пассажир подтвердил поездку" : "");
        updateDrive(null);
      } else if (state.replay && active && currentDrive.current === active && state.stage === "offer") {
        const orderId = state.earnings?.offer?.order ?? state.notification_ids?.[0];
        if (orderId !== active.orderId) updateDrive({ ...active, orderId, phase: orderId ? "offered" : "driving" });
      } else if (active && currentDrive.current === active && active.orderId && !state.visible.includes(active.orderId) && active.phase !== "skipped") {
        updateDrive({ ...active, phase: "skipped" });
      }
      if (state.stage === "completed" && state.order) {
        const trip = orderRoute(state.order).trip;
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
    let feedOrderIds: string[] | undefined;
    if (state.replay && state.stage === "offer") {
      const notices = new Set(state.notification_ids);
      const now = Date.now();
      const active = state.visible.filter(id => {
        const item = state.orders?.[id];
        const deadline = notices.has(id) ? item?.notification_expires_at_ms : item?.feed_expires_at_ms;
        return item && (item.fare_paused_at_ms !== undefined || deadline === undefined || deadline > now);
      });
      const displayed = state.earnings?.offer ? [state.earnings.offer.order] :
        route ? active.filter(id => id === enrouteOrder) : showDemand ? [] :
        [...active.filter(id => notices.has(id)), ...active.filter(id => !notices.has(id))];
      feedOrderIds = displayed.slice(0, 2);
    }
    return { session: session.current, revision: revision.current, request_id: crypto.randomUUID(),
      ...mapSelection.current, district_drive: Boolean(route),
      driver_position: replaySession ? undefined : route ? drivePosition(route, Date.now()) : position,
      feed_order_ids: feedOrderIds, enroute_order: enrouteOrder };
  }

  useEffect(() => {
    if (session.current) return;
    const saved = sessionStorage.getItem("drive-demo-ride");
    session.current = saved || crypto.randomUUID();
    sessionStorage.setItem("drive-demo-ride", session.current);
    resume.current = fetch(`${apiOrigin}/api/demo/feed/${session.current}/`, { method: "PUT" })
      .then(async response => {
        if (!response.ok) throw new Error();
        sync(((await response.json()) as ReplaySession).state);
      }).catch(() => setError("Не удалось загрузить демо. Обновите страницу."));
  }, [apiOrigin]);

  const syncReplay = useEffectEvent(sync);
  useEffect(() => {
    const replaySessionId = session.current;
    let alive = true;
    let timer: number | undefined;
    const controller = new AbortController();
    async function poll() {
      try {
        const response = await fetch(`${apiOrigin}/api/demo/replay/${replaySessionId}/`, {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const result: ReplaySession = await response.json();
        if (!alive) return;
        syncReplay(result.state);
        if (result.state.replay_ended) return;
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
      const result = await applyDemoCommand({ ...context(), ...data }, { baseURL: apiOrigin });
      const resolvingOffer = data.action === "earnings_step" && serverState.current.earnings?.offer;
      sync(result.state);
      if (resolvingOffer && result.state.stage === "offer" && !result.state.earnings?.offer && result.answer) {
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
      ...item, suggestedFare: item.suggested_fare, minutes: item.pickup_minutes, tripMinutes: item.trip_minutes,
      pausedAt: item.fare_paused_at_ms,
      photo: demo?.photo ?? teamPhotos[Number(BigInt(item.id) % BigInt(teamPhotos.length))],
      distance: demo?.distance ?? `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(item.pickup_m / 1000)} км`,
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
    earnings: snapshot.earnings, revision: snapshot.revision, command, replay: snapshot.replay, replayEnded: snapshot.replay_ended,
    submittedOrder: availableOrders.find(item => item.id === snapshot.earnings?.offer?.order),
    drive, driveNotice, position, pickupPath, cancelDrive: () => command({ action: "demand_cancel_route" }),
    context: async () => { await resume.current; return context(); }, sync,
    setFarePaused: async (item: Order, paused: boolean) => {
      try {
        const response = await fetch(`${apiOrigin}/api/demo/replay/${session.current}/`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ order: item.id, deadline: item.noticeDeadline ?? item.feedDeadline, paused, revision: revision.current }),
        });
        const data = await response.json();
        if (data.state) sync(data.state);
        setError(response.ok ? "" : data.answer ?? "Не удалось изменить таймер.");
      } catch { setError("Не удалось изменить таймер. Проверьте соединение."); }
    },
    visibleOrders: snapshot.visible.flatMap(id => availableOrders.filter(item => item.id === id)),
    respond: (item: Order, amount?: number) => command({ action: amount === undefined ? "accept" : "bid",
      order: item.id, notification_expires_at_ms: item.noticeDeadline,
      ...(amount !== undefined ? { value: amount } : { expected_fare: item.fare }) }),
    dismiss: (id: Order["id"], deadline?: number) => command({ action: "decline", order: id, notification_expires_at_ms: deadline }),
    advance: () => command({ action: stage === "trip" ? "finish" : stage === "waiting" ? "start" : "arrive", order: order.id }),
    returnToOrders: (stars?: number) => command({ action: stars ? "rate" : "skip_rating", order: order.id, value: stars }),
    restartDemo: replaySession ? undefined : () => {
      sessionStorage.removeItem("drive-demo-ride");
      window.location.reload();
    },
    messagePassenger: (text: string) => command({ action: "send_passenger", order: order.id, text }),
    notified: messages.some(message => message.text === arrival) };
}

function OrderMap({ ride, preview }: { ride: Ride; preview?: Order }) {
  return <><MapFallback fallback={<SchematicOrderMap ride={ride} preview={preview} />}><RideMap ride={ride} preview={preview} /></MapFallback>
    {Boolean(ride.replay?.shift_id) && (preview || ride.stage !== "offer") && <span className="replay-route-caption">Демонстрационный маршрут</span>}
  </>;
}

function NavigationSketch({ coordinates, startedAt, duration, label, fixedProgress, pickup, dropoff }: {
  coordinates: RidePoint[]; startedAt: number; duration: number; label: string;
  fixedProgress?: number; pickup?: RidePoint; dropoff?: RidePoint;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (fixedProgress !== undefined || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setNow(Date.now()), 400);
    return () => window.clearInterval(timer);
  }, [fixedProgress]);
  const points = [...coordinates, ...(pickup ? [pickup] : []), ...(dropoff ? [dropoff] : [])];
  const lngs = points.map(p => p[0]), lats = points.map(p => p[1]);
  const west = Math.min(...lngs), north = Math.max(...lats);
  const width = Math.max(.0001, Math.max(...lngs) - west), height = Math.max(.0001, north - Math.min(...lats));
  const project = ([lng, lat]: RidePoint) => [12 + 58 * (lng - west) / width, 16 + 65 * (north - lat) / height];
  const car = project(positionAlong(coordinates, fixedProgress ?? (now - startedAt) / duration));
  const end = project(coordinates[coordinates.length - 1]);
  return <div className="order-map" role="group" aria-label={label}>
    <CityMapBackground />
    <svg className="map-streets" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={coordinates.map(point => project(point).join(",")).join(" ")} fill="none" stroke="#197233" strokeWidth="4" vectorEffect="non-scaling-stroke" />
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
    const legs = orderRoute((preview ?? ride.order).id);
    const approach = stage === "pickup" && ride.pickupPath ? ride.pickupPath : routeFrom(ride.position, legs.pickup);
    const path = preview ? [...approach, ...legs.trip.slice(1)] : stage === "pickup" ? approach : legs.trip;
    return <NavigationSketch coordinates={path} pickup={legs.trip[0]} dropoff={legs.trip[legs.trip.length - 1]}
      label="Карта маршрута" startedAt={ride.legStartedAt} duration={stage === "pickup" ? 16000 : 26000}
      fixedProgress={preview || stage === "waiting" ? 0 : stage === "completed" ? 1 : undefined} />;
  }
  if (stage === "pickup" && ride.pickupPath) return <NavigationSketch coordinates={ride.pickupPath}
    startedAt={ride.legStartedAt} duration={16000} label={`Подача: ${ride.order.pickup}`} />;
  const order = preview ?? ride.order;
  const completed = stage === "completed";
  const showJourney = stage === "trip" || completed;
  const car = ride.replay ? { x: 50, y: 60 } : completed ? order.dropoff : stage === "waiting" || stage === "trip" ? order : { x: 54.4, y: 75.8 };
  if (!ride.replay && (ride.onRide || completed || preview)) {
    // Street intersections on the local demo map, in viewBox units.
    const approach = order.id === "market" ? "196,197 190,180 138,188 130,146" : "196,197 190,180 225,175 213,86 263,78";
    const journey = order.id === "market" ? "130,146 125,120 219,105 223,104" : "263,78 213,86 208,48 83,57";
    return <div className="order-map pickup-map" role="group" aria-label="Карта маршрута">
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
          <polyline points={journey} stroke="#197233" strokeWidth="3" vectorEffect="non-scaling-stroke" />
          {!showJourney && stage !== "waiting" && <polyline points={approach} stroke="#526476" strokeDasharray="4 3" strokeWidth="3" vectorEffect="non-scaling-stroke" />}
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
  avatarState: AvatarState;
  status: string;
  muted: boolean;
  toggleMic: () => void;
  manual: boolean;
  finishPhrase: () => void;
  earningsControl: ReactNode;
};

type MapAssistantProps = {
  mapVoice: MapVoiceControls | null;
  startVoice: () => void;
  endVoice: () => void;
  openChat: () => void;
  wakePhrase: { available: boolean; status: "off" | "starting" | "listening" | "error"; toggle: () => void };
};

function MapControlTooltip({ label, children }: { label: string; children: ReactNode }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [phone, setPhone] = useState<HTMLElement | null>(null);
  return <Tooltip onOpenChange={open => {
    if (open) setPhone(trigger.current?.closest<HTMLElement>(".driver-phone") ?? null);
  }}>
    <TooltipTrigger ref={trigger} asChild>{children}</TooltipTrigger>
    {phone && <TooltipContent container={phone} collisionBoundary={phone} side="left" sideOffset={6} collisionPadding={12}>
      {label}
    </TooltipContent>}
  </Tooltip>;
}

function MapAssistant({ mapVoice, startVoice, endVoice, openChat, wakePhrase, showOrb, children }: MapAssistantProps & { showOrb: boolean; children?: ReactNode }) {
  const assistantExpanded = Boolean(mapVoice);
  const assistantToggle = useRef<HTMLButtonElement>(null);
  const showIntroHint = useMobileAssistantIntro(assistantToggle, assistantExpanded);
  return <div className="map-controls" data-expanded={assistantExpanded} data-voice={Boolean(mapVoice)} onKeyDown={event => {
    if (event.key === "Escape" && assistantExpanded) {
      endVoice();
      assistantToggle.current?.focus();
    }
  }}>
    {mapVoice && <span className="map-assistant-orb"><AssistantAvatar state={mapVoice.avatarState} /></span>}
    {!assistantExpanded && wakePhrase.available && <div className="map-wake-control">
      <button type="button" aria-pressed={wakePhrase.status === "listening" || wakePhrase.status === "starting"} onClick={wakePhrase.toggle}>
        {wakePhrase.status === "starting" ? "Отменить запуск" :
          wakePhrase.status === "listening" ? "Выключить активацию" : "Включить активацию голосом"}
      </button>
      {wakePhrase.status === "listening" && <span role="status">Скажите «Привет, Драйви»</span>}
      {wakePhrase.status === "error" && <span role="status">Разрешите микрофон и включите активацию</span>}
    </div>}
    <TooltipProvider delayDuration={250}>
      <MapControlTooltip label={assistantExpanded ? "Завершить разговор" : "Говорить с помощником"}>
        <button ref={assistantToggle} type="button" className="assistant-entry" aria-expanded={assistantExpanded}
          aria-label={assistantExpanded ? "Завершить голосовой разговор" : "Начать голосовой разговор на карте"}
          aria-controls="map-assistant-actions" onClick={assistantExpanded ? endVoice : startVoice}>
          {assistantExpanded ? <X size={18} aria-hidden="true" /> : <AssistantAvatar />}
          {showIntroHint && <span className="mobile-assistant-hint">Нажмите, чтобы говорить</span>}
        </button>
      </MapControlTooltip>
      {children}
    </TooltipProvider>
    <div id="map-assistant-actions" className="map-assistant-actions" hidden={!assistantExpanded}>
      {mapVoice && <>
        <span className="map-voice-status" role="status">{mapVoice.status}</span>
        <button type="button" aria-label={mapVoice.muted ? "Включить микрофон" : "Выключить микрофон"}
          aria-pressed={!mapVoice.muted} onClick={mapVoice.toggleMic}>
          {mapVoice.muted ? <MicOff size={18} /> : <Mic size={18} />}
        </button>
      </>}
      <button type="button" aria-label="Открыть чат" onClick={openChat}>
        <MessageCircle size={16} />
      </button>
      {mapVoice?.earningsControl}
      {mapVoice?.manual && <button className="manual-phrase" type="button" aria-label="Отправить запись" onClick={mapVoice.finishPhrase}><SendHorizontal size={16} /></button>}
    </div>
    {!showOrb && !assistantExpanded && <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="driver-avatar-button" aria-label="Команда водителя">
          <Portrait photo={driverPhoto} />
        </button>
      </PopoverTrigger>
      <PopoverContent side="left" sideOffset={6} aria-label="Команда водителя"
        className="w-fit rounded-full bg-accent px-3 py-1.5 text-sm font-semibold text-accent-foreground">
        Ledoroob, вперёд!
      </PopoverContent>
    </Popover>}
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

function OfferCard({ item, ride, previewId, onPreview }: {
  item: Order; ride: Ride; previewId: string | null; onPreview: () => void;
}) {
  const waitingForPassenger = Boolean(ride.earnings?.offer);
  const deadline = item.noticeDeadline ?? item.feedDeadline;
  const canRespond = () => item.pausedAt !== undefined || deadline === undefined || Date.now() < deadline;
  const [fareInput, setFareInput] = useState<string | null>(null);
  const choosingFare = item.pausedAt !== undefined;
  const fareTrigger = useRef<HTMLButtonElement>(null);
  const workspace = fareTrigger.current?.closest<HTMLElement>(".ride-workspace");
  const [sendingFare, setSendingFare] = useState(false);
  const amount = Number(fareInput);
  const validFare = Number.isSafeInteger(amount) && amount > 0 && amount <= 100000;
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
  if (workspace && choosingFare && !waitingForPassenger) {
    const first = item.suggestedFare > item.fare ? item.suggestedFare : Math.ceil(item.fare * 1.1 / 10) * 10;
    const step = Math.max(10, Math.round(item.fare / 100) * 10);
    const closeSheet = () => { if (!sendingFare) void ride.setFarePaused(item, false); };
    sheet = <Dialog.Root open onOpenChange={open => { if (!open) closeSheet(); }}><Dialog.Portal container={workspace}>
      <Dialog.Overlay className="fare-sheet-scrim" />
      <Dialog.Content asChild aria-describedby={undefined} onCloseAutoFocus={event => {
        event.preventDefault();
        fareTrigger.current?.focus({ preventScroll: true });
      }}><MapSheet className={fareInput === null ? "fare-picker" : "fare-picker fare-manual"}>
      <Dialog.Title>{fareInput === null ? "Предложить цену" : "Своя цена"}</Dialog.Title>
      <strong>{item.pickup} → {item.destination}</strong>
      {fareInput === null ? <>
        <Button disabled={sendingFare} onClick={() => void sendOffer()}>Принять за {item.fare} ₽</Button>
        <p className="fare-options-label">Предложите свою цену</p>
        <div className="fare-options" role="group" aria-label="Предложить свою цену">
          {[first, first + step, first + 2 * step].filter(price => price <= 100000).map(price =>
            <button key={price} type="button" disabled={sendingFare} onClick={() => void sendOffer(price)}>{price} ₽</button>)}
          <button type="button" disabled={sendingFare} aria-label="Ввести свою сумму" onClick={() => setFareInput("")}><Pencil size={16} /></button>
        </div>
        <Button type="button" variant="secondary" disabled={sendingFare} onClick={async () => {
          if (sendingFare) return;
          setSendingFare(true);
          try { await ride.dismiss(item.id, item.noticeDeadline); }
          finally { setSendingFare(false); }
        }}>Пропустить</Button>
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
        <small>Рекомендуем {item.suggestedFare} ₽</small>
        {fareInput === "" ? (
          <Button type="button" variant="secondary" disabled={sendingFare} onClick={closeSheet}>Закрыть</Button>
        ) : (
          <Button type="submit" disabled={!validFare || sendingFare}>Предложить</Button>
        )}
      </form>}
    </MapSheet></Dialog.Content></Dialog.Portal></Dialog.Root>;
  }
  return <article className="offer-card" aria-label={`Заказ · ${item.passenger}`}>
    {sheet}
    <div className="offer-map-row"><p className="offer-tip"><AudioLines size={13} aria-hidden="true" /><span className="sr-only">Подсказка помощника. </span>{item.reason}</p>
      {ride.drive ? <strong className="enroute-label">Заявка по пути</strong> : <button type="button" className="offer-preview" aria-label={`Маршрут: ${item.pickup} — ${item.destination}`}
        aria-pressed={previewId === item.id} onClick={onPreview}><Route size={13} aria-hidden="true" />Маршрут</button>}
    </div>
    <div className="offer-person">
      <Portrait photo={item.photo} />
      <div>
        <strong>{item.passenger}</strong>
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
        <Button className={item.noticeDeadline ? "smart-accept" : item.feedDeadline ? "feed-accept" : undefined} disabled={waitingForPassenger}
          onClick={() => { if (canRespond()) void ride.respond(item); }}>
          <span>{ride.drive && !item.noticeDeadline ? "Откликнуться" : "Принять"}</span>
          {item.feedDeadline && item.feedStartedAt && !item.noticeDeadline &&
            <FeedCountdown key={item.feedDeadline} deadline={item.feedDeadline} startedAt={item.feedStartedAt} />}
        </Button>
        <Button ref={fareTrigger} type="button" className="p-0"
          aria-label="Предложить свою цену" title="Предложить свою цену" aria-haspopup="dialog" aria-expanded={choosingFare}
          disabled={waitingForPassenger || sendingFare} onClick={() => {
            if (!canRespond()) return;
            setFareInput(null);
            void ride.setFarePaused(item, true);
          }}><BanknoteArrowUp size={20} aria-hidden="true" /></Button>
      </>}
    </div>
  </article>;
}

const noticeFadeMs = 220;
const offerLifetimeMs = 15_000;

function SmartNotifications({ items, renderCard, children }: {
  items: Order[]; renderCard: (item: Order) => ReactNode; children: ReactNode;
}) {
  // Keep expired cards through their fade even if the next feed snapshot arrives first.
  const [cards, setCards] = useState(items);
  const stack = useRef<HTMLDivElement>(null);
  const previousPositions = useRef(new Map<HTMLElement, number>());
  useEffect(() => {
    const now = Date.now();
    setCards(previous => [...items, ...previous.filter(old => old.noticeDeadline && old.noticeDeadline <= now &&
      now < old.noticeDeadline + noticeFadeMs && !items.some(item => item.id === old.id))]);
  }, [items]);
  useLayoutEffect(() => {
    const rows = Array.from(stack.current?.querySelectorAll<HTMLElement>(":scope > aside, :scope > article, :scope > .timed-feed-offer") ?? []);
    const positions = new Map(rows.map(row => [row, row.offsetTop]));
    const previous = previousPositions.current;
    previousPositions.current = positions;
    const newNotice = rows.some(row => row.matches(".smart-notification") && !previous.has(row));
    if (!newNotice || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const [row, top] of positions) {
      const before = previous.get(row);
      if (before !== undefined && top > before) {
        row.animate([{ translate: `0 ${before - top}px` }, { translate: "0 0" }], {
          duration: 230, easing: "ease-out",
        });
      } else if (before === undefined && row.matches(".smart-notification")) {
        row.animate([{ translate: "0 -24px", opacity: 0 }, { translate: "0 0", opacity: 1 }], {
          duration: 230, easing: "ease-out",
        });
      }
    }
  });
  return <div ref={stack} className="replay-offer-stack">
    {cards.map(notice => <TimedNotice key={notice.id + ":" + notice.noticeDeadline} deadline={notice.noticeDeadline!} pausedAt={notice.pausedAt}>
      {renderCard(notice)}
    </TimedNotice>)}
    {children}
  </div>;
}

function TimedNotice({ deadline, children, feed = false, pausedAt }: { deadline: number; children: ReactNode; feed?: boolean; pausedAt?: number }) {
  const [mountedAt] = useState(Date.now);
  const [phase, setPhase] = useState<"active" | "leaving" | "hidden">("active");
  useEffect(() => {
    if (pausedAt !== undefined) return;
    const remaining = deadline - Date.now();
    const expiry = window.setTimeout(() => setPhase("leaving"), Math.max(0, remaining));
    const removal = window.setTimeout(() => setPhase("hidden"), Math.max(0, remaining + noticeFadeMs));
    return () => { clearTimeout(expiry); clearTimeout(removal); };
  }, [deadline, pausedAt]);
  if (pausedAt === undefined && (phase === "hidden" || mountedAt >= deadline)) return null;
  const Element = feed ? "div" : "aside";
  return <Element className={feed ? "timed-feed-offer" : "smart-notification"}
    data-fare-paused={pausedAt === undefined ? undefined : true}
    aria-label={feed ? undefined : "Смарт-уведомление"} inert={pausedAt === undefined && phase === "leaving"}
    style={{ "--notice-duration": offerLifetimeMs + "ms",
      "--held-fraction": pausedAt === undefined ? undefined : Math.min(1, Math.max(0, (deadline - pausedAt) / offerLifetimeMs)),
      "--notice-remaining": (deadline - mountedAt) + "ms", "--notice-fade": noticeFadeMs + "ms" } as CSSProperties}>
    {children}
  </Element>;
}

export function DriverOrders({ ride, mapVoice, startVoice, endVoice, openChat, wakePhrase }: MapAssistantProps & { ride: Ride }) {
  const [chat, setChat] = useState(false);
  const [draft, setDraft] = useState("");
  const { order, stage, price, messages } = ride;
  const [expanded, setExpanded] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const { showDemand } = ride;
  const [previewId, setPreviewId] = useState<Order["id"] | null>(null);
  const drive = ride.drive;
  const waitingForPassenger = Boolean(ride.earnings?.offer);
  const offers = drive ? ride.visibleOrders.filter(item => item.id === drive.orderId && (drive.phase === "offered" || waitingForPassenger)) : ride.visibleOrders;
  const displayed = ride.replay && ride.submittedOrder ? [ride.submittedOrder] : offers;
  const smartOrders = offers.filter(item => item.noticeDeadline);
  const feed = waitingForPassenger ? displayed : displayed.filter(item => !item.noticeDeadline);
  const renderCard = (item: Order) => <OfferCard key={item.id} item={item} ride={ride} previewId={previewId}
    onPreview={() => setPreviewId(current => current === item.id ? null : item.id)} />;
  const renderFeedCard = (item: Order) => item.feedDeadline ? (
    <TimedNotice key={item.id + ":" + item.feedDeadline} deadline={item.feedDeadline} pausedAt={item.pausedAt} feed>{renderCard(item)}</TimedNotice>
  ) : renderCard(item);
  const preview = stage === "offer" && !drive ? displayed.find(item => item.id === previewId) : undefined;
  useEffect(() => {
    if (ride.onRide || drive) { setPreviewId(null); }
  }, [ride.onRide, drive?.startedAt]);
  const switchLabel = showDemand ? "Показать заказы" : "Показать спрос";
  const assistant = <MapAssistant mapVoice={mapVoice} startVoice={startVoice} endVoice={endVoice} openChat={openChat} wakePhrase={wakePhrase}
    showOrb={stage === "completed"}>
    {!ride.onRide && !drive && stage !== "completed" && <MapControlTooltip label={switchLabel}>
      <button type="button" className="map-view-switch" aria-label={switchLabel} onClick={ride.toggleDemand}>
        {showDemand ? <ClipboardList size={21} aria-hidden="true" /> : <MapPinned size={21} aria-hidden="true" />}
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
  return <section className="driver-phone" aria-label={ride.onRide ? title : "Карта заказов"}>
    <h2 className="sr-only">{title}</h2>
    <div className="ride-workspace" data-stage={stage}>
      <div className="ride-map-area">
        {showDemand && !drive && !ride.onRide ? <section className={shiftStyles.workingDemand} aria-label="Карта спроса и заработка">
          <DemandView mapControls={assistant} instruction={ride.mapInstruction} onTarget={ride.rememberDistrict}
            onDepart={district => { void ride.command({ action: "demand_depart", district }); }} />
        </section> : <><OrderMap ride={ride} preview={preview} />{assistant}</>}
      </div>
      {drive && <MapSheet className="district-drive-sheet" aria-label="Маршрут в район"><div className="district-drive-bar">
        <div role="status"><strong>{drive.exitName ?? `В район «${drive.district}»`}</strong><small>{waitingForPassenger ? "Ждём подтверждения пассажира…" : ride.driveNotice || "Поиск заказов включён"}</small></div>
        <Button variant="secondary" onClick={ride.cancelDrive}>Отменить маршрут</Button>
      </div></MapSheet>}
      {!drive && !ride.onRide && ride.driveNotice && !showDemand && <p className="ride-status-notice" role="status">{ride.driveNotice}</p>}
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
      </MapSheet> : (!showDemand || drive) && (!drive || displayed.length > 0) && <div className="order-feed" data-replay={ride.replay ? true : undefined}
        role="region" aria-label="Предложения пассажиров" tabIndex={ride.replay && displayed.length > 2 ? 0 : undefined}>
        {ride.replay && stage === "offer" && !waitingForPassenger ?
          <SmartNotifications items={smartOrders} renderCard={renderCard}>{feed.map(renderFeedCard)}</SmartNotifications> :
          feed.map(renderCard)}
        {!displayed.length && <div className="offer-card empty-offers">
          <h3>{!ride.replay && !ride.error ? "Загружаем заказы…" : ride.replayEnded ? "Смена завершена" : "Пока нет заказов"}</h3>
          {ride.restartDemo && (ride.replay || ride.error) && <Button variant="secondary" onClick={ride.restartDemo}>Повторить демо</Button>}
        </div>}
      </div>}
    </div>
  </section>;
}
