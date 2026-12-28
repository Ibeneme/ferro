import type { LoadArgs } from "ferrojs"; export const render = "dynamic"; export default ({ params }: LoadArgs<"/docs/[...path]">) => <p>docs={params.path.join("|")}</p>;
