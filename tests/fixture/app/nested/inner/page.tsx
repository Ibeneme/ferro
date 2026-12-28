import { use } from "react";
import type { PageProps } from "ferrojs";
export const load = () => ({ value: new Promise<string>((r) => setTimeout(r, 300, "inner-done")) });
export default ({ data }: PageProps<typeof load>) => <p>{use(data.value)}</p>;
