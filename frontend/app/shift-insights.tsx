"use client";

import { ChartColumn, X } from "lucide-react";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { DemandView } from "./shift-maps";
import styles from "./shift-insights.module.css";

export function ShiftInsights() {
  return <Dialog>
    <DialogTrigger asChild><button type="button" className={styles.trigger}><ChartColumn size={17} />Моя смена</button></DialogTrigger>
    <DialogContent className={styles.panel} showCloseButton={false} aria-describedby={undefined}>
      <header className={styles.row}><DialogTitle>Моя смена</DialogTitle>
        <DialogClose className={styles.close} aria-label="Закрыть аналитику"><X size={20} /></DialogClose></header>
      <DemandView />
    </DialogContent>
  </Dialog>;
}
