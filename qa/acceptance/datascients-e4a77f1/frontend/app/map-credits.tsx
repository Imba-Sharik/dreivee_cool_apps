import { Info } from "lucide-react";
import styles from "./shift-insights.module.css";

export function MapCredits({ belowZoom = false, carto = true }: { belowZoom?: boolean; carto?: boolean }) {
  return <details className={styles.mapCredits} data-below-zoom={belowZoom}>
    <summary aria-label="Источники карты" title="Источники карты"><Info size={16} aria-hidden="true" /></summary>
    <div>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>
      {carto && <> · © <a href="https://carto.com/attributions" target="_blank" rel="noreferrer">CARTO</a></>}
    </div>
  </details>;
}
