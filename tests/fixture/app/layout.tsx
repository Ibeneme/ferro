import { Link, type LayoutProps, type Metadata } from "ferrojs";
import "./global.css";

export const metadata: Metadata = { title: { default: "Fixture", template: "%s | Fixture" }, description: "Root", icon: "data:," };

export default function Layout({ children }: LayoutProps) {
  return (
    <html lang="en">
      <body>
        <nav>
          <Link href="/">Home</Link> <Link href="/styled">Styled</Link> <Link href="/dynamic" prefetch={false}>Dynamic</Link>
        </nav>
        {children}
      </body>
    </html>
  );
}
