// Runs the official standalone server in several processes that share one port.
const cluster = require("node:cluster");
cluster.setupPrimary({ exec: `${__dirname}/.next/standalone/server.js` });
for (let i = 0; i < Number(process.env.PROCESSES); i++) cluster.fork();
