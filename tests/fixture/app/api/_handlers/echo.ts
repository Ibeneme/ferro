export async function POST(request: Request) { return new Response(await request.text(), { headers: { "x-type": request.headers.get("content-type") ?? "" } }); }
export const GET = () => new Response("höla ✓");
