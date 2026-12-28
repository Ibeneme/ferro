// Middleware may answer by itself. The tests use this to reach the worker with any kind of request.
import type { Middleware } from "ferrojs";

const handlers = import.meta.glob<Record<string, (request: Request) => Response | Promise<Response>>>("./_handlers/*.ts");

const middleware: Middleware = async (request, next) => {
  const load = handlers[`./_handlers/${new URL(request.url).pathname.split("/")[2]}.ts`];
  const handler = (await load?.())?.[request.method];
  return handler ? handler(request) : next();
};
export default middleware;
