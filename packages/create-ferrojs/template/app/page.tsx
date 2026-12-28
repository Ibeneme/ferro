// The home page: http://localhost:3000/
import { Link, type Metadata } from "ferrojs";
import { Counter } from "@/components/Counter";
import { Card } from "@/components/ui/Card";

export const metadata: Metadata = { description: "The home page of my app." };

export default function HomePage() {
  return (
    <>
      <h1 className="text-5xl font-bold tracking-tight text-balance">Your app is running.</h1>
      <p className="mt-4 text-lg text-stone-600">
        Open <code className="rounded bg-stone-200 px-1.5 py-0.5 text-base">app/page.tsx</code>, change this text and
        save. The page updates by itself.
      </p>

      <section className="mt-12 grid gap-4 sm:grid-cols-2">
        <Card title="Pages">
          Each folder in <code>app</code> is a page. See the <Link href="/blog">blog</Link> for one with many pages.
        </Card>
        <Card title="Components">
          This counter is the only part of the page that sends JavaScript to the browser.
          <Counter start={0} />
        </Card>
      </section>
    </>
  );
}
