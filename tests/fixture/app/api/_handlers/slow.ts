export const GET = async (r: Request) => { await new Promise((d) => setTimeout(d, Number(new URL(r.url).searchParams.get("ms")))); return new Response("done"); };
