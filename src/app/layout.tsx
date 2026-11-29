import "@fontsource-variable/archivo/wdth.css";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import { SiteHeader } from "@/components/SiteHeader";
import { UiProvider } from "@/components/ui/UiProvider";
import { THEME_BOOT } from "@/lib/theme";

export const metadata: Metadata = {
  title: "Crosslister",
  description: "List an item once and sell it on eBay, Facebook Marketplace and Vinted",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#171b22" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body>
        <UiProvider>
          <SiteHeader />
          {children}
        </UiProvider>
      </body>
    </html>
  );
}
