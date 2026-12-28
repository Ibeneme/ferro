export async function POST(request: Request) { let n = 0; for await (const c of request.body!) n += c.length; return Response.json({ n }); }
