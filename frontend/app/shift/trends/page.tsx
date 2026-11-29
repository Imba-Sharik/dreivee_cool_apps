import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { DemandView } from "../../shift-maps";
import styles from "../../shift-insights.module.css";

export default function EarningsTrendsPage() {
  return <main className={styles.trendsPage} aria-label="Тенденции заработка в Якутске">
    <Link className={styles.back} href="/shift/"><ArrowLeft size={18} />К моей смене</Link>
    <DemandView initialMode="Когда и где выгоднее" />
  </main>;
}
