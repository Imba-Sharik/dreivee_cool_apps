import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { DemandView } from "../shift-maps";
import styles from "../shift-insights.module.css";

export default function ShiftPage() {
  return <main className={styles.shiftPage}>
    <Link className={styles.back} href="/"><ArrowLeft size={16} aria-hidden="true" />К заказам</Link>
    <h1>Моя смена</h1>
    <DemandView />
  </main>;
}
