import type { LayoutProps } from "ferrojs";
export const load = async () => ({ menu: "nested-menu" });
export default ({ data, children }: LayoutProps<typeof load>) => <div data-menu={data.menu}>{children}</div>;
