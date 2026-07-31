import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { AccountGate } from "../components/account-gate";
import { SiteNavigation } from "../components/site-navigation";

export const metadata: Metadata = {
  title: "Тихая ночь — ведущий для Мафии",
  description: "Ведущий настольной игры «Мафия» в вашем телефоне",
  applicationName: "Тихая ночь",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  themeColor: "#11100f",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru">
      <body>
        <div className="ambient" aria-hidden="true" />
        <AccountGate>
          <SiteNavigation />
          {children}
        </AccountGate>
      </body>
    </html>
  );
}
