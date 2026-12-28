import { notFound, type LoadArgs, type PageProps } from "ferrojs";
export const render = "incremental";
export const cache = { maxAge: 1, staleWhileRevalidate: 60, tags: ["item:[id]"], query: ["page"] };
export async function load({ params, request }: LoadArgs<"/isr/[id]">) {
  if (params.id === "missing") notFound();
  if (params.id === "slow") await new Promise((r) => setTimeout(r, 300));
  return { stamp: `${process.pid}-${process.hrtime.bigint()}`, search: new URL(request.url).search };
}
export default ({ data, params }: PageProps<typeof load>) => <p>id={params.id} stamp={data.stamp} search={data.search}</p>;
