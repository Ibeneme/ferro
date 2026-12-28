import { Await } from "ferrojs";
export const metadata = { title: "Slow" };
export const load = () => ({ late: new Promise((done) => setTimeout(done, 400, "x".repeat(20_000))) });
export default ({ data }) => <><h1>Slow</h1><Await promise={data.late} fallback={<p>wait</p>}>{(text) => <p data-testid="late">{text}</p>}</Await></>;
