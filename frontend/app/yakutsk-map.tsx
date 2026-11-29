"use client";

import type { FeatureCollection, Polygon } from "geojson";
import type { Ref } from "react";
import { Info } from "lucide-react";
import { Map, MapControls, MapGeoJSON, MapMarker, MarkerContent, type MapRef } from "@/shared/ui/map";
import styles from "./shift-insights.module.css";
import { DemandHotspots } from "./demand-hotspots";
import type { DemoEvent } from "./shift/demo-events";

import yakutskAreas from "./shift/yakutsk-districts.json";

export type YakutskDistrict = keyof typeof yakutskAreas;

type Zone = { name: YakutskDistrict; label: string; color: string; badge?: string };

export function YakutskMap({ zones, selected, select, title, earnings, mapRef, demandPeriod, selectedEvent, onSelectEvent, compactCredits }: {
  compactCredits: boolean;
  selectedEvent: DemoEvent | null; onSelectEvent: (event: DemoEvent | null) => void;
  demandPeriod?: 0 | 1;
  mapRef: Ref<MapRef>;
  zones: Zone[]; selected: number; select: (i: number) => void; title: string; earnings: boolean;
}) {
  const data: FeatureCollection<Polygon> = { type: "FeatureCollection", features: zones.map((zone, i) => {
    const ring = yakutskAreas[zone.name].ring;
    return { type: "Feature", properties: { index: i, color: zone.color, selected: selected === i },
      geometry: { type: "Polygon", coordinates: [ring] } };
  }) };
  return <div className={styles.geoMap} data-earnings={earnings} role="group" aria-label={title}>
    <Map ref={mapRef} theme="light" attributionControl={compactCredits ? false : { compact: true }}
      locale={{ "AttributionControl.ToggleAttribution": "Источники карты" }} bounds={[[129.647,61.979],[129.797,62.101]]}
      fitBoundsOptions={{ padding: 25 }} maxBounds={[[129.35,61.82],[130.13,62.25]]}
      maxZoom={17} scrollZoom={false} dragRotate={false} touchPitch={false} maxPitch={0}>
      <MapGeoJSON data={data} beforeId="waterway" interactive onClick={({feature}) => select(feature.properties!.index)}
        fillPaint={{ "fill-color": ["get", "color"], "fill-opacity": demandPeriod === undefined ? 0.78 :
          ["interpolate", ["linear"], ["zoom"], 12, 0.78, 13.5, 0.2] }}
        linePaint={{ "line-color": earnings ? ["get","color"] : ["case", ["get", "selected"], "#146414", ["get","color"]],
          "line-width": ["case", ["get", "selected"], earnings ? 2 : 3, 1.25] }} />
      {demandPeriod !== undefined && <DemandHotspots period={demandPeriod} selectedEvent={selectedEvent} onSelectEvent={onSelectEvent} />}
      {zones.map((zone, i) => {
        const [longitude, latitude] = yakutskAreas[zone.name].anchor;
        return <MapMarker key={zone.name} longitude={longitude} latitude={latitude}>
          <MarkerContent><button type="button" className={earnings ? styles.incomeBadge : styles.geoLabel} onClick={() => select(i)}
            aria-label={zone.name + ", " + zone.label} title={zone.name + " · " + zone.label}
            aria-pressed={selected === i}>{earnings ? <>
              <span className={styles.badgeDistrict}>{zone.name} <small aria-hidden="true">{zone.badge}</small></span>
              <strong><i style={{ backgroundColor: zone.color }} />{zone.label}</strong>
            </> : <>{zone.name}<strong>{zone.label}</strong></>}</button></MarkerContent>
        </MapMarker>;
      })}
      <MapControls position="top-right" />
    </Map>
    {compactCredits && <details className={styles.mapCredits}>
      <summary aria-label="Источники карты" title="Источники карты"><Info size={16} aria-hidden="true" /></summary>
      <div>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a> · © <a href="https://carto.com/attributions" target="_blank" rel="noreferrer">CARTO</a></div>
    </details>}
  </div>;
}
