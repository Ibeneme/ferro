export const render = "incremental"; export const cache = { maxAge: 60 }; let n = 0; export const GET = () => Response.json({ n: ++n, pid: process.pid });
