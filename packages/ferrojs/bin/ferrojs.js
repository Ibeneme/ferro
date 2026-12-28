#!/usr/bin/env node
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  console.error(`\n  FerroJS needs Node.js 22.12 or newer. You have ${process.versions.node}.\n  Get it from https://nodejs.org\n`);
  process.exit(1);
}
const { main } = await import("../src/cli.js");
main(process.argv.slice(2)).catch((error) => {
  console.error(`\n  ${process.env.FERRO_DEBUG ? error.stack : error.message}\n`);
  process.exit(1);
});
