"use client";

import { useEffect, useState } from "react";
import { Music2, Trophy } from "lucide-react";
import type { FeatureCollection, Point } from "geojson";
import type { ExpressionSpecification } from "maplibre-gl";
import { MapMarker, MarkerContent, useMap } from "@/shared/ui/map";
import { demoEvents, endsInWindow, type DemoEvent } from "./shift/demo-events";
import styles from "./shift-insights.module.css";

// Synthetic pickup groups: longitude, latitude, order counts for the two half-hour windows.
const samples: [number, number, number, number][] = [
  // Губинский
  [129.7491, 62.0417, 11, 5],
  [129.7626, 62.0295, 7, 14],
  [129.7617, 62.0353, 3, 8],
  [129.7564, 62.0337, 9, 17],
  [129.7513, 62.0385, 5, 11],
  // Октябрьский
  [129.6867, 62.0392, 11, 9],
  [129.686, 62.0482, 5, 5],
  [129.6918, 62.0517, 14, 11],
  [129.6782, 62.0351, 8, 7],
  [129.6976, 62.0446, 17, 3],
  // Промышленный
  [129.7675, 62.0656, 1, 5],
  [129.7962, 62.057, 4, 11],
  [129.7909, 62.0731, 2, 7],
  [129.7681, 62.0578, 5, 3],
  [129.7733, 62.074, 3, 9],
  // Центр
  [129.7181, 62.0383, 8, 7],
  [129.7095, 62.0401, 11, 9],
  [129.721, 62.0343, 5, 5],
  // Аэропорт
  [129.7576, 62.0941, 5, 11],
  [129.7424, 62.0856, 11, 5],
  [129.7723, 62.0967, 7, 14],
  [129.7307, 62.085, 3, 8],
  [129.7539, 62.0891, 9, 17],
  // Строительный
  [129.7079, 62.0527, 5, 3],
  [129.7208, 62.0513, 3, 9],
  [129.733, 62.0538, 1, 5],
  [129.7303, 62.059, 4, 11],
  [129.7097, 62.0637, 2, 7],
  // Сайсары
  [129.675, 62.0247, 7, 4],
  [129.6769, 62.0173, 3, 2],
  [129.6779, 62.0136, 9, 5],
  [129.6818, 62.0263, 5, 3],
  [129.6805, 62.0239, 11, 1],
  // Автодорожный
  [129.6997, 62.0038, 1, 5],
  [129.704, 62.002, 4, 11],
  [129.6842, 61.99, 2, 7],
  [129.6841, 62.0021, 5, 3],
  [129.6845, 61.9969, 3, 9],
  ...demoEvents.map((event): [number, number, number, number] => [
    event.exitCoordinates[0], event.exitCoordinates[1],
    event.baselineOrders[0] + (endsInWindow(event, 0) ? event.extraPickups : 0),
    event.baselineOrders[1] + (endsInWindow(event, 1) ? event.extraPickups : 0),
  ]),
];
const pickups: FeatureCollection<Point> = {
  type: "FeatureCollection",
  features: samples.map(([lng, lat, now, later]) => ({
    type: "Feature", geometry: { type: "Point", coordinates: [lng, lat] }, properties: { now, later },
  })),
};
const detailZoom = 12;
const layerId = "demo-demand-hotspots";

export function DemandHotspots({ period, selectedEvent, onSelectEvent }: {
  period: 0 | 1; selectedEvent: DemoEvent | null; onSelectEvent: (event: DemoEvent | null) => void;
}) {
  const { map, isLoaded } = useMap();
  const [showEvents, setShowEvents] = useState(false);
  useEffect(() => {
    if (!map || !isLoaded) return;
    let previousZoom = map.getZoom();
    const threshold = detailZoom + 0.75;
    setShowEvents(previousZoom >= threshold);
    const syncZoom = () => {
      const zoom = map.getZoom();
      setShowEvents(zoom >= threshold);
      if (previousZoom >= threshold && zoom < threshold) onSelectEvent(null);
      previousZoom = zoom;
    };
    map.on("zoomend", syncZoom);
    return () => { map.off("zoomend", syncZoom); };
  }, [map, isLoaded, onSelectEvent]);
  useEffect(() => {
    if (!map || !isLoaded) return;
    const orders: ExpressionSpecification = ["get", period === 0 ? "now" : "later"];
    const spread: ExpressionSpecification = ["interpolate", ["linear"], orders, 1, 0.65, 9, 1, 17, 1.45];
    map.addSource(layerId, { type: "geojson", data: pickups });
    map.addLayer({
      id: layerId, type: "heatmap", source: layerId, minzoom: detailZoom,
      paint: {
        "heatmap-weight": ["interpolate", ["linear"], orders, 0, 0, 17, 1],
        "heatmap-intensity": 2.5,
        "heatmap-radius": ["interpolate", ["exponential", 1.6], ["zoom"],
          12, ["*", 30, spread], 14, ["*", 100, spread], 17, ["*", 300, spread]],
        "heatmap-opacity": ["interpolate", ["linear"], ["zoom"], detailZoom, 0, 13, 0.94],
        "heatmap-color": ["interpolate", ["linear"], ["heatmap-density"],
          0, "rgba(150,234,40,0)", 0.09, "rgba(150,234,40,0.48)", 0.28, "#79cc34",
          0.52, "#379335", 0.75, "#146414", 1, "#084521"],
      },
    }, map.getLayer("waterway") ? "waterway" : undefined);
    return () => {
      if (map.getLayer(layerId)) map.removeLayer(layerId);
      if (map.getSource(layerId)) map.removeSource(layerId);
    };
  }, [map, isLoaded, period]);

  return demoEvents.filter(event => showEvents || event === selectedEvent).map(event => {
    const Icon = event.id === "concert" ? Music2 : Trophy;
    return <MapMarker key={event.id} longitude={event.exitCoordinates[0]} latitude={event.exitCoordinates[1]} anchor="bottom">
      <MarkerContent><button type="button" className={styles.eventPin} aria-label={event.title}
        aria-pressed={selectedEvent === event} onClick={click => { click.stopPropagation(); onSelectEvent(event); }}>
        <Icon size={17} aria-hidden="true" />
      </button></MarkerContent>
    </MapMarker>;
  });
}
