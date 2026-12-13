import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { ThemeScript } from "@/components/theme-script";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "IndieBill",
    template: "%s · IndieBill",
  },
  description:
    "Create professional invoices and quotations, share them anywhere, accept UPI or Razorpay payments, and track every balance in one workspace built for freelancers.",
  openGraph: {
    title: "IndieBill",
    description:
      "Create professional invoices and quotations, share them anywhere, accept UPI or Razorpay payments, and track every balance in one workspace built for freelancers.",
    siteName: "IndieBill",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      data-theme="light"
      data-scroll-behavior="smooth"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased scroll-smooth`}
    >
      <body className="min-h-full flex flex-col">
        <ThemeScript />
        {children}
        <SpeedInsights />
      </body>
    </html>
  );
}
