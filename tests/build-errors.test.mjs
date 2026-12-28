// Every mistake here must stop the build with a message that says what to do.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { ferro, root } from "./helpers.mjs";

const page = "export default () => <p>x</p>;";
const cases = [
  ["no pages", {}, /There are no pages yet/],
  ["API route", { "app/page.tsx": page, "app/api/x/route.ts": "export const GET = () => new Response();" }, /no API routes since version 0\.2/],
  ["site with a path", { "app/page.tsx": page, "ferrojs.config.ts": 'export default { site: "example.com/x" };' }, /"site" must be your address without a path/],
  ["picture host with a star", { "app/page.tsx": page, "ferrojs.config.ts": 'export default { images: { remote: ["*.example.com"] } };' }, /"images\.remote" must be a list of hosts/],
  ["same URL twice", { "app/(a)/x/page.tsx": page, "app/(b)/x/page.tsx": page }, /match the same URLs/],
  ["missing paths()", { "app/[id]/page.tsx": `export const render = "static"; ${page}` }, /must list its pages/],
  ["unknown render mode", { "app/page.tsx": `export const render = "sttic"; ${page}` }, /render must be "static"/],
  ["incremental without cache", { "app/page.tsx": `export const render = "incremental"; ${page}` }, /also needs: export const cache/],
  ["no default export", { "app/page.tsx": "export const x = 1;" }, /must have a default export/],
  ["prerender failure", { "app/page.tsx": 'export default () => { throw new Error("broken page"); };' }, /Could not prerender \/[\s\S]*broken page/],
  ["secret in the browser", { "app/page.tsx": 'import C from "../c";\nexport default () => <C />;', "c.tsx": '"use client";\nexport default () => <p>{process.env.DB_PASSWORD}</p>;' }, /DB_PASSWORD, which is only available on the server/],
  ["server file in the browser", { "app/page.tsx": 'import C from "../c";\nexport default () => <C />;', "c.tsx": '"use client";\nimport { db } from "./db.server";\nexport default () => <p>{db}</p>;', "db.server.ts": "export const db = 1;" }, /cannot import \.\/db\.server/],
  ["function sent to an island", { "app/page.tsx": 'import C from "../c";\nexport default () => <C save={() => 1} />;', "c.tsx": '"use client";\nexport default function Save(p: any) { return <p>{typeof p.save}</p>; }' }, /prop "save" of <Save> is a function/],
  ["speed budget", { "app/page.tsx": 'import C from "../c";\nexport const performance = { maxClientJS: "1KB" };\nexport default () => <C />;', "c.tsx": '"use client";\nexport default () => <p>x</p>;' }, /\/ sends [\d.]+ KB of JavaScript; its limit is 1KB/],
  ["action that is not a function", { "app/page.tsx": 'import { x } from "../a";\nexport default () => <p>{x}</p>;', "a.ts": '"use server";\nexport const x = 1;' }, /a\.ts starts with "use server", so it can only export functions, but "x" is not one/],
  ["use server inside a function", { "app/page.tsx": 'export default () => { const save = async () => { "use server"; }; return <form action={save} />; }' }, /"use server" must be the first line of its own file/],
  ["socket without a default export", { "app/page.tsx": page, "app/live/socket.ts": "export const x = 1;" }, /socket\.ts must have: export default defineSocket/],
  ["data cache without an age", { "app/page.tsx": `import { cacheData } from "ferrojs";\ncacheData("x", () => 1);\n${page}` }, /cacheData\("x"\) needs/],
  ["config typo", { "app/page.tsx": page, "ferrojs.config.ts": "export default { sever: {} };" }, /"sever" is not a known option/],
  ["public file and page share a URL", { "app/about/page.tsx": page, "public/about": "x" }, /have the same URL/],
];

test("build errors", { concurrency: 4 }, async (t) => {
  await Promise.all(
    cases.map(([name, files, expected], i) =>
      t.test(name, async () => {
        const dir = path.join(root, "tests/.tmp", `error-${process.pid}-${i}`);
        await mkdir(path.join(dir, "app"), { recursive: true });
        await writeFile(path.join(dir, "package.json"), '{"type":"module"}');
        for (const [file, content] of Object.entries(files)) {
          await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
          await writeFile(path.join(dir, file), content);
        }
        const { code, output } = await ferro(dir, "build");
        assert.equal(code, 1, output);
        assert.match(output, expected);
      }),
    ),
  );
});
