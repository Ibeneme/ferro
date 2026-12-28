import type { LoadArgs, PageProps } from "ferrojs";
import { getOld, getStory } from "@/lib/db.server";
export const render = "dynamic";
export const load = async ({ params }: LoadArgs<"/news/[id]">) => (params.id === "old" ? { id: "old", ...(await getOld()), at: "" } : getStory(params.id));
export default ({ data }: PageProps<typeof load>) => <p>{`${data.id} v${data.version} ${typeof data.at}`}</p>;
