// Shown for any address that does not exist.
import { Link } from "ferrojs";

export default function NotFound() {
  return (
    <>
      <h1 className="text-4xl font-bold tracking-tight">Page not found</h1>
      <p className="mt-4 text-lg text-stone-600">
        Check the address, or go to the{" "}
        <Link href="/" className="text-accent underline">
          home page
        </Link>
        .
      </p>
    </>
  );
}
