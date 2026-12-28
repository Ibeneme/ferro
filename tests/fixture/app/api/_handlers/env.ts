export const GET = () => Response.json({ name: import.meta.env.FERRO_PUBLIC_NAME, node: process.env.NODE_ENV });
