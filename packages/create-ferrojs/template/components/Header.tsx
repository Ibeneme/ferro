import { Link } from "ferrojs";

const pages = [
  { href: "/", name: "Home" },
  { href: "/about", name: "About" },
  { href: "/blog", name: "Blog" },
  { href: "/contact", name: "Contact" },
];

export function Header() {
  return (
    <header className="border-b border-stone-200 bg-white">
      <nav aria-label="Main" className="mx-auto flex max-w-3xl flex-wrap gap-x-6 gap-y-2 px-6 py-4">
        {pages.map((page) => (
          // The current page gets aria-current="page", which the last two classes style.
          <Link
            key={page.href}
            href={page.href}
            className="text-stone-600 hover:text-stone-900 aria-[current=page]:font-semibold aria-[current=page]:text-accent"
          >
            {page.name}
          </Link>
        ))}
      </nav>
    </header>
  );
}
