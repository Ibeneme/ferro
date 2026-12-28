export const GET = () => { const h = new Headers(); h.append("set-cookie", "a=1"); h.append("set-cookie", "b=2; Path=/"); return new Response("ok", { headers: h }); };
