"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { driverScreens } from "./driver-screens";
import styles from "../shift-insights.module.css";
import { DesignNav, type ShiftDesign } from "./design-nav";

export function DesignPreview({ design }: { design: Exclude<ShiftDesign, "drivee"> }) {
  const [section, setSection] = useState<"earnings" | "demand">("earnings");
  const brand = design === "uber" ? "Uber" : "Grab";
  return <main className={styles.referencePage}>
      <div className={styles.previewNav}>
        <Link href="/"><ArrowLeft size={16} aria-hidden="true" />К заказам</Link>
        <DesignNav current={design} />
      </div>
      <header className={styles.previewHeader}>
        <h1>Что видит водитель {brand}</h1>
        <p>Экраны из официальных материалов {brand}. Вид приложения зависит от страны и версии.</p>
      </header>
      <div className={styles.tabs} role="group" aria-label="Раздел приложения">
        <button aria-pressed={section === "earnings"} onClick={() => setSection("earnings")}>Заработок</button>
        <button aria-pressed={section === "demand"} onClick={() => setSection("demand")}>Спрос и возможности</button>
      </div>
      {driverScreens[design][section].map(screen => <figure key={screen.image} className={styles.referenceScreen}>
        <figcaption><h2>{screen.title}</h2><p>{screen.description}</p></figcaption>
        <a href={screen.image} target="_blank" rel="noreferrer" aria-label={`Увеличить изображение «${screen.title}»`}>
          <img src={screen.image} alt={`${brand} — ${screen.title}`} />
        </a>
        <a className={styles.sourceLink} href={screen.source} target="_blank" rel="noreferrer">Материал {brand} ↗</a>
      </figure>)}
  </main>;
}
