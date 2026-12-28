// http://localhost:3000/about
import type { Metadata } from "ferrojs";

export const metadata: Metadata = { title: "About", description: "What this site is about." };

export default function AboutPage() {
  return (
    <>
      <h1 className="text-4xl font-bold tracking-tight">About</h1>
      <p className="mt-4 text-lg text-stone-600">
        This page has no interactive parts, so the browser receives HTML and CSS and no JavaScript.
      </p>
    </>
  );
}
