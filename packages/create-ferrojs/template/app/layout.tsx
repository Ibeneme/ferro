// This wraps every page. Put things here that all pages share.
import type { LayoutProps, Metadata } from "ferrojs";
import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import "./global.css";

export const metadata: Metadata = {
  title: { default: "My app", template: "%s | My app" },
  description: "Built with FerroJS",
  icon: "/favicon.svg",
  openGraph: { siteName: "My app" },
};

export default function RootLayout({ children }: LayoutProps) {
  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col bg-stone-50 text-stone-900 antialiased">
        <Header />
        <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-16">{children}</main>
        <Footer />
      </body>
    </html>
  );
}
