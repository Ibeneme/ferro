// http://localhost:3000/contact
// A normal HTML form. It works even when JavaScript is turned off.
import type { Metadata } from "ferrojs";
import { Button } from "@/components/ui/Button";

export const metadata: Metadata = { title: "Contact" };

const field = "mt-1 block w-full rounded-lg border border-stone-400 bg-white px-3 py-2";

export default function ContactPage() {
  return (
    <>
      <h1 className="text-4xl font-bold tracking-tight">Contact</h1>
      <form method="post" action="/api/contact" className="mt-8 max-w-md space-y-5">
        <label className="block font-medium">
          Email
          <input name="email" type="email" required autoComplete="email" className={field} />
        </label>
        <label className="block font-medium">
          Message
          <textarea name="message" required rows={4} className={field} />
        </label>
        <Button type="submit">Send message</Button>
      </form>
    </>
  );
}
