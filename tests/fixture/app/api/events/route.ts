export function GET() {
  let n = 0;
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    async pull(controller) {
      if (n) await new Promise((r) => setTimeout(r, 300));
      controller.enqueue(encoder.encode(`data: ${n++}\n\n`));
      if (n === 3) controller.close();
    },
  }), { headers: { "content-type": "text/event-stream" } });
}
