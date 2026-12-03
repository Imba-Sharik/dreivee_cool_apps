import type { ComponentPropsWithRef } from "react";

type Props = ComponentPropsWithRef<"article"> & {
  as?: "article" | "aside";
  toggle?: { expanded: boolean; onClick: () => void };
};

export function MapSheet({ as: Element = "article", className = "", toggle, children, ...props }: Props) {
  return <Element {...props} className={`map-sheet ${className}`}>
    {toggle ? <button className="sheet-toggle" type="button" aria-expanded={toggle.expanded}
      aria-label={toggle.expanded ? "Свернуть детали" : "Развернуть детали"} onClick={toggle.onClick}><span /></button>
      : <div className="sheet-grip" aria-hidden="true"><span /></div>}
    {children}
  </Element>;
}
