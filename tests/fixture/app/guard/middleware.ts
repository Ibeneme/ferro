import { defineMiddleware, getCookies, redirect } from "ferrojs";
export default defineMiddleware(async (request, next) => {
  if (getCookies(request).session !== "ok") redirect("/styled");
  const response = await next();
  response.headers.set("x-guard", "passed");
  return response;
});
