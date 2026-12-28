import type { Metadata } from "ferrojs";
export const metadata: Metadata = {
  title: "Meta & more", canonical: "https://example.com/meta", openGraph: { images: ["https://example.com/a.png"] },
  jsonLd: { "@type": "Thing", name: "</script><script>alert(1)</script>" },
};
export default () => <p>meta</p>;
