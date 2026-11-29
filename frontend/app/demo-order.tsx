"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { CityMapBackground } from "./city-map-background";
import { DemandView } from "./shift-maps";
import shiftStyles from "./shift-insights.module.css";
import Image, { type StaticImageData } from "next/image";
import { ArrowLeft, AudioLines, CarFront, ChevronRight, ClipboardList, MapPin, MapPinned, MessageCircle, MessageSquareText, Mic, MicOff, SendHorizontal, ShieldCheck, Star, X } from "lucide-react";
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

function Portrait({ photo, alt = "" }: { photo: StaticImageData; alt?: string }) {
  return <Image className="team-portrait" src={photo} alt={alt} width={36} height={36} unoptimized />;
}

export const demoOrders = [
  { id: "market", photo: marketPassengerPhoto, fare: 500, suggestedFare: 550, minutes: 4, tripMinutes: 9, tripKm: 3.1, pickup: "ТЦ «Туймаада»", destination: "Площадь Ленина",
    passenger: "Анна", distance: "1,2 км", meeting: "У главного входа в ТЦ «Туймаада»", reason: "Короткая подача", x: 36, y: 56, dropoff: { x: 62, y: 40 } },
  { id: "theatre", photo: theatrePassengerPhoto, fare: 620, suggestedFare: 650, minutes: 6, tripMinutes: 14, tripKm: 5.4, pickup: "Театр оперы и балета", destination: "Автовокзал",
    passenger: "Иван", distance: "2,4 км", meeting: "У главного входа в театр", reason: "Высокий спрос у места назначения", x: 73, y: 30, dropoff: { x: 23, y: 22 } },
] as const;
type Order = (typeof demoOrders)[number];
export type OrderStage = "offer" | "bidding" | "pickup" | "waiting" | "trip" | "completed";
export const arrivalCommand = "Сообщить пассажиру, что я на месте";
export type Ride = ReturnType<typeof useDemoRide>;

export function useDemoRide(apiOrigin: string) {
  const [snapshot, setSnapshot] = useState<DemoSnapshot>({
    revision: 0, stage: "offer", order: null, visible: demoOrders.map(item => item.id),
    price: 0, ratings: {}, messages: [], draft: null,
  });
  const [error, setError] = useState("");
  const revision = useRef(0);
  const session = useRef("");
  const resume = useRef<Promise<void> | null>(null);

  function sync(state: DemoSnapshot) {
    if (state.revision >= revision.current) {
      revision.current = state.revision;
      setSnapshot(state);
    }
  }

  function context() {
    return { session: session.current, revision: revision.current, request_id: crypto.randomUUID() };
  }

  useEffect(() => {
    if (session.current) return;
    const saved = sessionStorage.getItem("drive-demo-ride");
    session.current = saved || crypto.randomUUID();
    sessionStorage.setItem("drive-demo-ride", session.current);
    if (saved) {
      resume.current = applyDemoCommand({ ...context(), action: "resume" }, { baseURL: apiOrigin })
        .then(result => sync(result.state)).catch(() => setError("Не удалось восстановить поездку. Обновите страницу."));
    }
  }, [apiOrigin]);

  async function command(data: Pick<DemoCommandRequestRequest, "action" | "order" | "value" | "text">) {
    await resume.current;
    setError("");
    try {
      const result = await applyDemoCommand({ ...context(), ...data }, { baseURL: apiOrigin });
      sync(result.state);
      return result;
    } catch {
      setError("Не удалось получить результат. Проверьте соединение и повторите действие.");
    }
  }

  const order = demoOrders.find(item => item.id === snapshot.order) ?? demoOrders[0];
  const { stage, messages, price } = snapshot;
  const arrival = `Здравствуйте! Я на месте. ${order.meeting}.`;
  const onRide = stage === "pickup" || stage === "waiting" || stage === "trip";
  return { stage, messages, price, order, arrival, onRide, error, draft: snapshot.draft,
    context: async () => { await resume.current; return context(); }, sync,
    visibleOrders: demoOrders.filter(item => snapshot.visible.includes(item.id)),
    respond: (item: Order, counter: boolean) => command({ action: counter ? "bid" : "accept", order: item.id,
      ...(counter ? { value: item.suggestedFare } : {}) }),
    dismiss: (id: Order["id"]) => command({ action: "decline", order: id }),
    advance: () => command({ action: stage === "trip" ? "finish" : stage === "waiting" ? "start" : "arrive", order: order.id }),
    returnToOrders: (stars?: number) => command({ action: stars ? "rate" : "skip_rating", order: order.id, value: stars }),
    restore: () => command({ action: "restore" }),
    messagePassenger: (text: string) => command({ action: "send_passenger", order: order.id, text }),
    notified: messages.some(message => message.text === arrival) };
}

function OrderMap({ ride }: { ride: Ride }) {
  const { order, stage } = ride;
  const completed = stage === "completed";
  const showJourney = stage === "trip";
  const target = showJourney ? order.dropoff : order;
  const car = stage === "waiting" || stage === "trip" ? order : { x: 54.4, y: 75.8 };
  if (ride.onRide || completed) {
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
          {(stage === "pickup" || showJourney) && <polyline points={showJourney ? journey : approach} stroke="#3579bf" strokeWidth="3" vectorEffect="non-scaling-stroke" />}
        </g>
      </svg>
      {!completed && <>
        <span className="pickup-landmark pickup-market" aria-hidden="true">Туймаада</span>
        <span className="pickup-landmark pickup-theatre" aria-hidden="true">Театр оперы</span>
        <span className="map-city">Якутск</span>
        <span className="pickup-marker" style={{ left: `${target.x}%`, top: `${target.y}%` }} role="img" aria-label={showJourney ? `Назначение: ${order.destination}` : `Подача: ${order.pickup}`}>
          <MapPin size={34} fill="currentColor" aria-hidden="true" />
        </span>
        <span className="pickup-car" style={{ left: `${car.x}%`, top: `${car.y}%` }} role="img" aria-label="Ваш автомобиль"><i /></span>
      </>}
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
};

type MapAssistantProps = { mapVoice: MapVoiceControls | null; startVoice: () => void; endVoice: () => void; openChat: () => void };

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

function MapAssistant({ mapVoice, startVoice, endVoice, openChat, showOrb, children }: MapAssistantProps & { showOrb: boolean; children?: ReactNode }) {
  const assistantExpanded = Boolean(mapVoice);
  const assistantToggle = useRef<HTMLButtonElement>(null);
  return <div className="map-controls" data-expanded={assistantExpanded} data-voice={Boolean(mapVoice)} onKeyDown={event => {
    if (event.key === "Escape" && assistantExpanded) {
      endVoice();
      assistantToggle.current?.focus();
    }
  }}>
    {mapVoice && <span className="map-assistant-orb"><AssistantAvatar state={mapVoice.avatarState} /></span>}
    <TooltipProvider delayDuration={250}>
      <MapControlTooltip label={assistantExpanded ? "Завершить разговор" : "Говорить с помощником"}>
        <button ref={assistantToggle} type="button" className="assistant-entry" aria-expanded={assistantExpanded}
          aria-label={assistantExpanded ? "Завершить голосовой разговор" : "Начать голосовой разговор на карте"}
          aria-controls="map-assistant-actions" onClick={assistantExpanded ? endVoice : startVoice}>
          {assistantExpanded ? <X size={18} aria-hidden="true" /> : <AssistantAvatar />}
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
        {mapVoice.manual && <button type="button" aria-label="Отправить запись" onClick={mapVoice.finishPhrase}><SendHorizontal size={16} /></button>}
      </>}
      <button type="button" aria-label="Открыть чат" onClick={openChat}>
        <MessageCircle size={16} />
      </button>
    </div>
    {!showOrb && <Portrait photo={driverPhoto} alt="Водитель" />}
  </div>;
}

function CompletedTrip({ ride, children, onFinish }: { ride: Ride; children: ReactNode; onFinish: (stars?: number) => void }) {
  const [stars, setStars] = useState(0);
  return <section className="driver-phone feedback-screen" aria-labelledby="completed-trip-title">
    <div className="feedback-map" aria-hidden="true"><OrderMap ride={ride} /></div>
    {children}
    <form className="feedback-sheet" onSubmit={event => {
      event.preventDefault();
      if (stars) onFinish(stars);
    }}>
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

export function DriverOrders({ ride, mapVoice, startVoice, endVoice, openChat }: MapAssistantProps & { ride: Ride }) {
  const [chat, setChat] = useState(false);
  const [draft, setDraft] = useState("");
  const { order, stage, price, messages } = ride;
  const [expanded, setExpanded] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [showDemand, setShowDemand] = useState(false);
  const switchLabel = showDemand ? "Показать заказы" : "Показать спрос";
  const assistant = <MapAssistant mapVoice={mapVoice} startVoice={startVoice} endVoice={endVoice} openChat={openChat} showOrb={stage === "completed"}>
    {!ride.onRide && stage !== "completed" && <MapControlTooltip label={switchLabel}>
      <button type="button" className="map-view-switch" aria-label={switchLabel} onClick={() => setShowDemand(current => !current)}>
        {showDemand ? <ClipboardList size={21} aria-hidden="true" /> : <MapPinned size={21} aria-hidden="true" />}
      </button>
    </MapControlTooltip>}
  </MapAssistant>;
  function openPassengerChat() {
    if (mapVoice) endVoice();
    setChat(true);
  }
  const history = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (chat && history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [chat, messages.length]);
  const trip = stage === "trip";
  const quickReplies = trip ? ["Скоро будем на месте", "Хорошо"] : ["Я на месте", "У какого входа вы ждёте?"];
  if (stage === "completed") return <CompletedTrip ride={ride} onFinish={stars => {
    if (mapVoice) endVoice();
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
        {showDemand && !ride.onRide ? <section className={shiftStyles.workingDemand} aria-label="Карта спроса и заработка">
          <DemandView mapControls={assistant} />
        </section> : <><OrderMap ride={ride} />{assistant}</>}
      </div>
      {ride.onRide ? <article className="ride-sheet" aria-label="Демозаказ">
        <button className="sheet-toggle" type="button" aria-expanded={expanded} aria-label={expanded ? "Свернуть детали" : "Развернуть детали"} onClick={() => setExpanded(!expanded)}><span /></button>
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
          if (trip && mapVoice) endVoice();
          ride.advance();
          setExpanded(false);
          setSupportOpen(false);
          setDraft("");
        }}>{trip ? "Завершить поездку" : stage === "waiting" ? "Начать поездку" : "Я на месте"}</Button>
      </article> : !showDemand && <div className="order-feed" aria-label="Предложения пассажиров">
        {ride.visibleOrders.map(item => <article className="offer-card" key={item.id} aria-label={`Заказ · ${item.passenger}`}>
          <p className="offer-tip"><AudioLines size={13} aria-hidden="true" /><span className="sr-only">Подсказка помощника. </span>{item.reason}</p>
          <div className="offer-person">
            <Portrait photo={item.photo} />
            <div>
              <strong>{item.passenger}</strong>
              <small><span className="sr-only">Откуда: </span>{item.pickup}</small>
              <small><span aria-hidden="true">→ </span><span className="sr-only">Куда: </span>{item.destination}</small>
            </div>
            <div className="offer-distance"><span className="sr-only">До подачи: </span>{item.minutes} мин<small>{item.distance}</small></div>
          </div>
          <div className="offer-fare">
            <strong>{item.fare} ₽</strong>
            <button type="button" className="counter-offer" onClick={() => ride.respond(item, true)}>
              Предложить {item.suggestedFare} ₽
            </button>
          </div>
          <div className="order-actions">
            <Button variant="secondary" onClick={() => ride.dismiss(item.id)}>Отклонить</Button>
            <Button onClick={() => ride.respond(item, false)}>Принять</Button>
          </div>
        </article>)}
        {!ride.visibleOrders.length && <div className="offer-card empty-offers"><h3>Пока нет заказов</h3><Button variant="secondary" onClick={ride.restore}>Повторить демо</Button></div>}
      </div>}
    </div>
  </section>;
}
