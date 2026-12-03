import type { ReactNode } from "react";
import type { Viewport } from "next";
import { QueryProvider } from "./query-provider";
import "./globals.css";

export const metadata = { title: "Drive Assistant" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", interactiveWidget: "resizes-content" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru">
      <body>
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
