import { getCookies, type LoadArgs, type PageProps } from "ferrojs";
export const load = async ({ request }: LoadArgs) => {
  if (request.url.endsWith("q=slow")) await new Promise((resolve) => setTimeout(resolve, 300));
  return {
    user: getCookies(request).user ?? "nobody",
    q: new URL(request.url).searchParams.get("q"),
    ip: request.headers.get("x-real-ip"),
  };
};
export default function Dynamic({ data }: PageProps<typeof load>) {
  return <p>user={data.user} q={data.q} ip={data.ip}</p>;
}
