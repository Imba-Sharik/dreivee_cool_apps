"use client";

import { ChartColumn, X } from "lucide-react";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { DemandView } from "./shift-maps";
import { useState } from "react";
import type { YakutskDistrict } from "./yakutsk-map";
import styles from "./shift-insights.module.css";

export function ShiftInsights({ onDepart }: { onDepart: (district: YakutskDistrict) => void }) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><button type="button" className={styles.trigger}><ChartColumn size={17} />Моя смена</button></DialogTrigger>
    <DialogContent className={styles.panel} showCloseButton={false} aria-describedby={undefined}>
      <header className={styles.row}><DialogTitle>Моя смена</DialogTitle>
        <DialogClose className={styles.close} aria-label="Закрыть аналитику"><X size={20} /></DialogClose></header>
      <DemandView onDepart={district => { setOpen(false); onDepart(district); }} />
    </DialogContent>
  </Dialog>;
}
