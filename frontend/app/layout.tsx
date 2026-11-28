import type { ReactNode } from "react";
import { QueryProvider } from "./query-provider";
import "./globals.css";

export const metadata = { title: "Drive Assistant" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru">
      <body>
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
