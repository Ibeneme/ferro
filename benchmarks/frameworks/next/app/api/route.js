export const GET = (request) => Response.json({ hello: new URL(request.url).searchParams.get("name") });
