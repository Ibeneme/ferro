import { Await, type PageProps } from "ferrojs";
export const load = () => ({ slow: new Promise<string>((_, reject) => setTimeout(reject, 200, new Error("secret-detail"))) });
export default function Late({ data }: PageProps<typeof load>) {
  return <main><h1>shell</h1><Await promise={data.slow} fallback={<i>waiting</i>}>{(v) => <b>{v}</b>}</Await></main>;
}
