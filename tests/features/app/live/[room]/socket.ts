import { defineSocket, getCookies, publish } from "ferrojs";
export default defineSocket({
  open(socket, { request, params }) {
    if (params.room === "private" && !getCookies(request).user) return new Response("Sign in first", { status: 401 });
    if (params.room === "broken") throw new Error("open failed");
    socket.data.room = String(params.room);
    socket.subscribe(socket.data.room);
    if (params.room === "news") return;
    socket.send(`worker ${process.pid}`);
  },
  async message(socket, data) {
    if (typeof data !== "string") return socket.send(data.map((b) => b + 1));
    if (data === "bye") return socket.close();
    if (data === "throw") throw new Error("message failed");
    if (data === "slow") await new Promise((resolve) => setTimeout(resolve, 100));
    if (data === "leave") return socket.unsubscribe(socket.data.room);
    if (data.startsWith("flood")) for (let i = 0; i < 5000; i++) socket.send("x".repeat(20_000));
    publish(socket.data.room, data);
  },
  close(socket) {
    publish(socket.data.room, "left");
  },
});
