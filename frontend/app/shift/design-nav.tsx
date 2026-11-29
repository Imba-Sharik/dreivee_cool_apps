import Link from "next/link";
import styles from "../shift-insights.module.css";

const designs = [
  { id: "drivee", label: "Drivee", href: "/shift/" },
  { id: "uber", label: "Uber", href: "/shift/uber/" },
  { id: "grab", label: "Grab", href: "/shift/grab/" },
] as const;

export type ShiftDesign = typeof designs[number]["id"];

export function DesignNav({ current }: { current: ShiftDesign }) {
  return <nav className={styles.designNav} aria-label="Приложения водителей">
    {designs.map(({ id, label, href }) => <Link key={id} href={href}
      aria-current={id === current ? "page" : undefined}>{label}</Link>)}
  </nav>;
}
