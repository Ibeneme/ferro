let cancelled = 0;
export function GET(request: Request) {
  if (new URL(request.url).searchParams.has("count")) return Response.json({ cancelled });
  request.signal.addEventListener("abort", () => cancelled++);
  return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("first")); }, cancel() { cancelled++; } }));
}
