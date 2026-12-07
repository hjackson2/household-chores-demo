import fs from "node:fs"; import { build } from "esbuild"; import crypto from "node:crypto";
const files = { "/index.html": "text/html; charset=utf-8", "/app.js": "application/javascript", "/app.css": "text/css", "/sw.js": "application/javascript", "/queue.js": "application/javascript", "/settings.js": "application/javascript", "/setup.js": "application/javascript", "/alerts.js": "application/javascript", "/me.js": "application/javascript", "/help.js": "application/javascript", "/chores.js": "application/javascript", "/help.json": "application/json; charset=utf-8",
  "/manifest.webmanifest": "application/manifest+json", "/icon-192.png": "image/png", "/icon-512.png": "image/png", "/icon-512-maskable.png": "image/png", "/icon-192-maskable.png": "image/png", "/apple-touch-icon.png": "image/png" };
// Browser copy of the shared chore rules (catalog + duplicate check) as window.ChoreLib.
fs.writeFileSync("ui/chores.js", "// generated from src/core/chores.js by build.mjs\n(()=>{" + fs.readFileSync("src/core/chores.js", "utf8").replace(/^export /gm, "") + "\nwindow.ChoreLib={ROOMS,CATALOG,findDuplicates,uniqueName,ROOM_CHECKLISTS,ROOM_CHORE_ROOMS,roomChore,norm,baseName,roomLabel,choreLabel,timeTokens,dueIdx};})();\n");
const h = crypto.createHash("sha256"); for (const f of Object.keys(files)) h.update(fs.readFileSync(f === "/help.json" ? "content/help.json" : "ui" + f)); 
const V = h.digest("hex").slice(0, 10); const A = {};
for (const [f, type] of Object.entries(files)) { const buf = fs.readFileSync(f === "/help.json" ? "content/help.json" : "ui" + f); const bin = type.startsWith("image/");
  A[f] = { type, b64: bin, body: bin ? buf.toString("base64") : buf.toString("utf8").replaceAll("__V__", V) }; }
fs.writeFileSync("src/assets.gen.js", `export const VERSION=${JSON.stringify(V)};export const ASSETS=${JSON.stringify(A)};`);
await build({ entryPoints: ["src/api/worker.js"], bundle: true, format: "esm", outfile: "dist/worker.js", minify: true, loader: { ".json": "json" } });
console.log("built", V, fs.statSync("dist/worker.js").size);
