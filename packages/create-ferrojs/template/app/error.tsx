// Shown when a page fails. The real error is only in the server log.
import type { ErrorProps } from "ferrojs";

export default function ErrorPage({ error }: ErrorProps) {
  return (
    <>
      <h1 className="text-4xl font-bold tracking-tight">Something went wrong</h1>
      <p className="mt-4 text-lg text-stone-600">Try again in a moment. If it keeps failing, tell us this code:</p>
      <code className="mt-2 block text-stone-500">{error.digest}</code>
    </>
  );
}
