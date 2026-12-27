import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/components/ThemeProvider";
import AppRouteChrome from "@/components/AppRouteChrome";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  preload: false,
  display: "swap",
});

export const metadata: Metadata = {
  title: "Govt Mock Test",
  description: "Practice mock tests for government exams.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

const THEME_BOOTSTRAP_SCRIPT = `try{var k="govt-mock-test-theme",l="govt-mock-theme",v=localStorage.getItem(k);if(!v)v=localStorage.getItem(l);var t=v==="dark-purple"||v==="dark"?"dark-purple":v==="pure-black"?"pure-black":"light";var r=document.documentElement;r.dataset.theme=t;r.style.colorScheme=t==="light"?"light":"dark";if(t==="light"){r.classList.remove("dark")}else{r.classList.add("dark")}}catch(e){var r=document.documentElement;r.dataset.theme="light";r.style.colorScheme="light";r.classList.remove("dark")}`;

export default function RootLayout({
  children,
}: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      data-theme="light"
      suppressHydrationWarning
    >
      <head>
        <script
          id="theme-bootstrap"
          dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP_SCRIPT }}
        />
      </head>
      <body className="min-h-full bg-[var(--background)] text-[var(--foreground)]">
        <ThemeProvider>
          <AppRouteChrome>{children}</AppRouteChrome>
        </ThemeProvider>
      </body>
    </html>
  );
}
