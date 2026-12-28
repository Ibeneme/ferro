import { Link } from "ferrojs";
import { Counter, Frame, Where } from "../components/Parts.jsx";
import "./global.css";
export const metadata = { title: { default: "Home", template: "%s | Site" }, description: "Pages", icon: "data:," };
export default function Layout({ children }) {
  return (
    <html lang="en">
      <body>
        <nav>
          <Link href="/">Home</Link> <Link href="/one">One</Link> <Link href="/two?q=1">Two</Link> <Link href="/slow">Slow</Link>{" "}
          <Link href="/shop/a">A</Link> <Link href="/shop/b">B</Link> <Link href="/tall">Tall</Link> <Link href="/tall#end">End</Link>{" "}
          <Link href="/nowhere">Missing</Link> <Link href="/file.txt">File</Link> <a href="/one">Plain</a>
        </nav>
        <Counter name="layout" />
        <input aria-label="Search" />
        <Frame>{children}</Frame>
        <footer><Counter name="footer" /></footer>
      </body>
    </html>
  );
}
