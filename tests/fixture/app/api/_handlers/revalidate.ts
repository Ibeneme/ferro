import { revalidatePath, revalidateTag } from "ferrojs";
export async function POST(request: Request) { const { tag, path } = await request.json(); if (tag) await revalidateTag(tag); if (path) await revalidatePath(path); return Response.json({ ok: true }); }
