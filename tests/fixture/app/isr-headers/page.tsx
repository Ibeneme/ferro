import type { LoadArgs } from "ferrojs";
export const render = "incremental";
export const cache = { maxAge: 60 };
export const load = ({ request }: LoadArgs) => ({ cookie: request.headers.get("cookie") });
export default () => <p>never</p>;
