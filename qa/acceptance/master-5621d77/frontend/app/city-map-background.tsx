import { useId } from "react";

export function CityMapBackground() {
  const patternId = useId();
  return <svg className="map-streets" viewBox="0 0 360 260" preserveAspectRatio="none" aria-hidden="true">
      <defs><pattern id={patternId} width="60" height="48" patternTransform="rotate(-18)" patternUnits="userSpaceOnUse">
        <rect width="60" height="48" fill="#fcfbf8" /><rect x="3" y="3" width="54" height="42" rx="4" fill="#e4e4db" />
        <path d="M9 12h16v8H9z M33 9h16v14H33z M12 28h33v9H12z" fill="#d7d8ce" /></pattern></defs>
      <rect width="360" height="260" fill={`url(#${patternId})`} />
      <path d="M270 0Q210 55 282 108T294 260H360V0Z" fill="#c9ddbd" />
      <path d="M332 -10Q265 60 320 120T327 270" stroke="#adcfdb" strokeWidth="37" fill="none" />
      <path d="M-5 203Q122 119 368 75 M35 -8Q164 137 184 270" stroke="white" strokeWidth="12" fill="none" />
      <path d="M-5 203Q122 119 368 75" stroke="#f4d8a2" strokeWidth="5" fill="none" />
    </svg>;
}
