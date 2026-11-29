"use client";

import { Component, type ReactNode, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { ChevronDown, CircleHelp, MapPin, Navigation, TrendingUp, X } from "lucide-react";
import { endsInForecast, type DemoEvent } from "./shift/demo-events";
import type { MapRef } from "@/shared/ui/map";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/shared/ui/tooltip";
import type { YakutskDistrict } from "./yakutsk-map";
import boundaries from "./shift/yakutsk-districts.json";
import { CityMapBackground } from "./city-map-background";
import styles from "./shift-insights.module.css";

const YakutskMap = dynamic(() => import("./yakutsk-map").then(module => module.YakutskMap), { ssr: false });

class MapFallback extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

const districts = [
  { name: "Центр", demand: [2, 1], rates: [470, 490, 460, 520, 650, 780, 730, 610] },
  { name: "Аэропорт", demand: [1, 2], rates: [630, 740, 610, 490, 470, 540, 650, 740] },
  { name: "Строительный", demand: [0, 1], rates: [440, 420, 410, 450, 570, 620, 570, 500] },
  { name: "Сайсары", demand: [1, 0], rates: [420, 460, 510, 530, 620, 690, 640, 560] },
  { name: "Автодорожный", demand: [0, 1], rates: [390, 410, 470, 540, 610, 630, 580, 500] },
  { name: "Октябрьский", demand: [2, 1], rates: [490, 550, 530, 570, 650, 720, 690, 600] },
  { name: "Губинский", demand: [1, 2], rates: [450, 510, 480, 520, 600, 690, 660, 570] },
  { name: "Промышленный", demand: [0, 1], rates: [420, 470, 500, 560, 640, 600, 500, 440] },
] satisfies { name: YakutskDistrict; demand: number[]; rates: number[] }[];

const districtLocations: Record<YakutskDistrict, string> = {
  Центр: "Центре", Аэропорт: "Аэропорту", Строительный: "Строительном",
  Сайсары: "Сайсарах", Автодорожный: "Автодорожном", Октябрьский: "Октябрьском",
  Губинский: "Губинском", Промышленный: "Промышленном",
};

// Project the same geographic boundaries into the offline diagram, with north at the top.
function schematicPoint([longitude, latitude]: number[]) {
  return [(longitude - 129.57) / 0.28 * 360, (62.116 - latitude) / 0.157 * 260];
}
const shapes = districts.map(({ name }) => ({
  points: boundaries[name].ring.map(point => schematicPoint(point).join(",")).join(" "),
  anchor: schematicPoint(boundaries[name].anchor),
}));
const demandBands = [
  { label: "10–15", color: "#d5e6cb" },
  { label: "5–9", color: "#96da42" },
  { label: "2–4", color: "#24793b" },
];
const weekdays = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
const shortDays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const incomeBands = [
  { min: 0, label: "<450", color: "#d5e6cb" },
  { min: 450, label: "450–549", color: "#96da42" },
  { min: 550, label: "550–649", color: "#54a442" },
  { min: 650, label: "650+", color: "#186332" },
];
function MapLegend({ caption, bands, help }: { caption: string; bands: { label: string; color: string }[]; help?: ReactNode }) {
  return <figure className={styles.mapLegend} aria-label={caption}>
    <figcaption>{caption}{help}</figcaption>
    <div className={styles.bandScale}>{bands.map(band =>
      <span key={band.label}><i aria-hidden="true" style={{ backgroundColor: band.color }} />{band.label}</span>
    )}</div>
  </figure>;
}
const dayFactors = [0.92, 1, 0.95, 1.04, 1.12, 1.17, 0.97];
const firstHour = 13;
const hourLabel = (i: number) => (firstHour + i) + ":00";

function InlineSelect({ label, display, value, options, onChange }: {
  label: string; display: string; value: number; options: string[]; onChange: (index: number) => void;
}) {
  return <Select value={String(value)} onValueChange={next => onChange(Number(next))}>
    <SelectTrigger size="sm" aria-label={label} className={styles.periodTrigger}>
      <SelectValue>{display}</SelectValue>
    </SelectTrigger>
    <SelectContent position="popper" align="start" collisionPadding={8} className={styles.periodMenu}>
      {options.map((option, index) => <SelectItem key={option} value={String(index)}>{option}</SelectItem>)}
    </SelectContent>
  </Select>;
}

function EarningsHelp() {
  const [expanded, setExpanded] = useState(false);
  return <TooltipProvider delayDuration={150}>
          <Tooltip open={expanded} onOpenChange={setExpanded}>
            <TooltipTrigger asChild>
              <button type="button" aria-label="Как рассчитан заработок"
                onClick={event => { event.preventDefault(); setExpanded(!expanded); }}>
                <CircleHelp size={16} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6} collisionPadding={12} className="max-w-64 leading-relaxed">
              Типичный заработок в выбранный день недели и час по демоданным за четыре недели.
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>;
}

const modes = ["Сейчас", "Через 30 мин", "Когда и где выгоднее"] as const;
type MapMode = typeof modes[number];
type DistrictTip = { index: number; heading: string; reason: string };

function DistrictMap({ selected, select, labels, colors, title, badges, tip, demandPeriod, modePicker, mapControls, children, selectedEvent, onSelectEvent }: {
  selectedEvent: DemoEvent | null; onSelectEvent: (event: DemoEvent | null) => void;
  children?: ReactNode;
  modePicker: ReactNode;
  mapControls?: ReactNode;
  demandPeriod?: 0 | 1;
  selected: number; select: (index: number) => void; labels: string[]; colors: string[]; title: string; badges?: string[];
  tip: DistrictTip;
}) {
  const mapRef = useRef<MapRef>(null);
  const tipRef = useRef<HTMLElement>(null);
  const [destination, setDestination] = useState<YakutskDistrict | null>(null);
  const recommended = districts[tip.index].name;
  function showDistrict() {
    select(tip.index);
    const [lng, lat] = boundaries[recommended].anchor;
    const map = mapRef.current;
    if (!map) return;
    const coveredHeight = tipRef.current ? map.getContainer().getBoundingClientRect().bottom - tipRef.current.getBoundingClientRect().top : 0;
    map.easeTo({ center: [lng, lat], offset: [0, -coveredHeight / 2], zoom: Math.max(map.getZoom(), demandPeriod === undefined ? 12.5 : 13.2),
      duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 400 });
  }
  const schematic = <div className={styles.map} role="group" aria-label={title + " · схема"}>
    <CityMapBackground />
    <svg viewBox="0 0 360 260" preserveAspectRatio="none" aria-hidden="true" className={styles.areas}>
      {districts.map((zone, i) => <polygon key={zone.name} className={styles.territory}
        points={shapes[i].points} fill={colors[i]} onClick={() => select(i)} />)}
      <polygon className={styles.activeTerritory} points={shapes[selected].points} />
    </svg>
    {districts.map((zone, i) => <button key={zone.name} type="button" className={styles.zone}
      style={{ left: shapes[i].anchor[0] / 360 * 100 + "%", top: shapes[i].anchor[1] / 260 * 100 + "%" }} aria-pressed={i === selected}
      aria-label={zone.name + ", " + labels[i]} onClick={() => select(i)}>
      <span className={badges ? styles.badgeDistrict : undefined}>{zone.name} {badges && <small aria-hidden="true">{badges[i]}</small>}</span><strong><i aria-hidden="true" style={{ backgroundColor: colors[i] }} />{labels[i]}</strong></button>)}
    <a className={styles.boundaryCredit} href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>
  </div>;
  return <div className={styles.advisedMap}>
    <MapFallback fallback={schematic}><YakutskMap mapRef={mapRef} selected={selected} select={select} title={title} demandPeriod={demandPeriod}
      selectedEvent={selectedEvent} onSelectEvent={onSelectEvent} compactCredits={Boolean(mapControls)}
      earnings={Boolean(badges)} zones={districts.map((zone, i) => ({ name: zone.name, color: colors[i], label: labels[i], badge: badges?.[i] }))} /></MapFallback>
    <div className={styles.legendOverlay}>
      {demandPeriod !== undefined
        ? <MapLegend caption="До заказа, мин" bands={demandBands} />
        : <MapLegend caption="Заработок, ₽/ч" bands={incomeBands} help={<EarningsHelp />} />}
    </div>
    <aside ref={tipRef} className={styles.districtTip} aria-label="Рекомендация по району">
      {mapControls && <div className={styles.phoneMapTools}>{mapControls}</div>}
      {modePicker}
      {selectedEvent && demandPeriod !== undefined ? <div className={styles.eventCard} aria-live="polite">
        <Image src={selectedEvent.photo} width={128} height={96} alt="" unoptimized />
        <div><h3>{selectedEvent.title}</h3>
          <p>Окончание в {Math.floor(selectedEvent.endsAt / 60)}:{String(selectedEvent.endsAt % 60).padStart(2, "0")}.
            {" "}{demandPeriod === 1 && endsInForecast(selectedEvent)
              ? `Ожидаем больше заказов ${selectedEvent.exit}.`
              : `После окончания зрители будут искать машину ${selectedEvent.exit}.`}</p>
        </div>
        <button type="button" aria-label="Закрыть карточку события" onClick={() => onSelectEvent(null)}><X size={18} /></button>
      </div> : <>
      <div className={styles.tipBody} tabIndex={0} role="region" aria-label="Подробности рекомендации">
        <TrendingUp size={20} aria-hidden="true" />
        <div aria-live="polite"><h3>{tip.heading}</h3><p>{tip.reason}</p></div>
        {children}
      </div>
      <div className={styles.tipActions} data-demand={demandPeriod !== undefined}>
        <button type="button" onClick={showDistrict}><MapPin size={15} aria-hidden="true" />{demandPeriod === undefined ? "Показать район" : "На карте"}</button>
        <button type="button" onClick={() => { showDistrict(); setDestination(recommended); }}>
          <Navigation size={15} aria-hidden="true" />{demandPeriod === undefined ? "Выехать в район" : `Поехать в ${recommended}`}
        </button>
      </div>
      {destination && <span role="status" className={styles.tripStatus}>Вы направляетесь в район «{destination}»</span>}
      </>}
    </aside>
  </div>;
}

function demandMapData(period: 0 | 1, selected: number) {
  const levels = districts.map(zone => zone.demand[period]);
  // Both demand windows fall in the 18:00–19:00 earnings sample.
  const rateHour = 18 - firstHour;
  const best = levels.reduce((winner, level, i) => {
    if (level !== levels[winner]) return level > levels[winner] ? i : winner;
    return districts[i].rates[rateHour] > districts[winner].rates[rateHour] ? i : winner;
  }, 0);
  const location = districtLocations[districts[best].name];
  const wait = demandBands[levels[best]].label;
  const heading = `В ${location} — ${wait} мин до заказа`;
  const comparison = selected === best ? "" : `В ${districtLocations[districts[selected].name]} — ${demandBands[levels[selected]].label} мин. `;
  return {
    title: "Ожидание по районам Якутска", demandPeriod: period,
    tip: { index: best, heading, reason: `${comparison}Здесь обычно ${districts[best].rates[rateHour]} ₽/ч.` },
    colors: levels.map(level => demandBands[level].color),
    labels: levels.map(level => demandBands[level].label + " мин"),
  };
}

export function DemandView({ mapControls, initialMode = "Сейчас" }: { mapControls?: ReactNode; initialMode?: MapMode }) {
  const [mode, setMode] = useState<MapMode>(initialMode);
  const [day, setDay] = useState(1);
  const [hour, setHour] = useState(1);
  const [selected, setSelected] = useState(0);
  const [selectedEvent, setSelectedEvent] = useState<DemoEvent | null>(null);
  const rates = districts.map(zone => zone.rates.map(rate => Math.round(rate * dayFactors[day] / 10) * 10));
  const hourly = rates[selected];
  const levels = rates.map(row => incomeBands.filter(band => row[hour] >= band.min).length);
  const best = rates.reduce((winner, row, i) => row[hour] > rates[winner][hour] ? i : winner, 0);
  const earnings = mode === "Когда и где выгоднее";
  const mapData = earnings ? {
    title: "Типичный заработок по районам Якутска",
    tip: { index: best, heading: `Где выгоднее · ${districts[best].name}`, reason: `${shortDays[day]}, ${hourLabel(hour)} · ${rates[best][hour]} ₽/ч по данным за 4 недели.` },
    labels: rates.map(row => row[hour] + " ₽/ч"),
    badges: levels.map(level => "₽".repeat(level)),
    colors: levels.map(level => incomeBands[level - 1].color),
  } : demandMapData(mode === "Через 30 мин" ? 1 : 0, selected);
  const modePicker = <div className={styles.options} aria-label="Режим карты" role="group">
    {modes.map(label => <button type="button" key={label} aria-pressed={mode === label} onClick={() => {
      if (label === "Когда и где выгоднее") setSelectedEvent(null);
      setMode(label);
    }}>{label}</button>)}
  </div>;
  return <DistrictMap {...mapData} selected={selected} select={index => { setSelected(index); setSelectedEvent(null); }} modePicker={modePicker}
    mapControls={mapControls} selectedEvent={selectedEvent} onSelectEvent={setSelectedEvent}>
    {earnings && <details className={styles.earningsDetail}>
    <summary>Заработок по часам <ChevronDown size={16} aria-hidden="true" /></summary>
    <div className={styles.earningsSummary}>
      <h3>{districts[selected].name}</h3>
      <div className={styles.periodPicker} role="group" aria-label="Период заработка">
        <InlineSelect label="День недели" display={shortDays[day]} value={day} options={weekdays} onChange={setDay} />
        <InlineSelect label="Время" display={hourLabel(hour)} value={hour}
          options={hourly.map((_, i) => hourLabel(i) + "–" + hourLabel(i + 1))} onChange={setHour} />
      </div>
      <strong aria-live="polite">{hourly[hour]} <small>₽/ч</small></strong>
    </div>
    <div className={styles.bars} role="group" aria-label="Типичный заработок по часам">
      {hourly.map((rate, i) => <button key={i} aria-pressed={hour === i} onClick={() => setHour(i)}
        aria-label={hourLabel(i) + ", " + rate + " ₽/ч"}><i style={{ height: `calc(var(--chart-height, 72px) * ${rate / 1000})` }} />{firstHour + i}</button>)}
    </div>
    </details>}
  </DistrictMap>;
}
