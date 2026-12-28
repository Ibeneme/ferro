import { useNonce } from "ferrojs";
export const metadata = { title: "Two" };
export const load = ({ request }) => ({ q: new URL(request.url).searchParams.get("q") });
export default ({ data }) => <><h1>Two {data.q}</h1><script nonce={useNonce()} dangerouslySetInnerHTML={{ __html: "window.ran = (window.ran ?? 0) + 1" }} /></>;
