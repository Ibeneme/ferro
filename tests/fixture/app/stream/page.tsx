import { Await, type PageProps } from "ferrojs";
export const load = () => ({ slow: new Promise<string>((r) => setTimeout(r, 700, "late-value")) });
export default function Stream({ data }: PageProps<typeof load>) {
  return <main><h1>shell</h1><Await promise={data.slow} fallback={<i>waiting</i>}>{(v) => <b>{v}</b>}</Await></main>;
}
