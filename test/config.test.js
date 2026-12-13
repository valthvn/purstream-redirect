import test from "node:test";
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";

const root = new URL("../", import.meta.url);
const publicFile = (name) => new URL(`public/${name.replace(/^\//, "")}`, root);

async function readJson(relative) {
  return JSON.parse(await readFile(new URL(relative, root), "utf8"));
}

test("vercel.json : chaque rewrite pointe vers une fonction existante", async () => {
  const vercel = await readJson("vercel.json");
  assert.deepEqual(
    vercel.rewrites.map((rewrite) => rewrite.source).sort(),
    ["/direct", "/go"],
  );
  for (const rewrite of vercel.rewrites) {
    assert.equal(rewrite.destination, "/api/redirect");
    assert.ok(existsSync(new URL("api/redirect.js", root)), "api/redirect.js");
  }
});

test("vercel.json : en-têtes sans doublon parasite sur les routes API", async () => {
  const vercel = await readJson("vercel.json");
  for (const rule of vercel.headers) {
    const keys = rule.headers.map((header) => header.key.toLowerCase());
    assert.equal(new Set(keys).size, keys.length, `doublon dans ${rule.source}`);
    // Le Cache-Control des redirections est émis par le handler, pas ici.
    assert.ok(!rule.source.startsWith("/api/"), `règle API redondante : ${rule.source}`);
  }
});

test("vercel.json : CSP identique sur / et /index.html, sans assouplissement inline", async () => {
  const vercel = await readJson("vercel.json");
  const csp = (source) =>
    vercel.headers
      .find((rule) => rule.source === source)
      ?.headers.find((header) => header.key === "Content-Security-Policy")?.value;
  assert.ok(csp("/"));
  assert.equal(csp("/index.html"), csp("/"));
  assert.match(csp("/"), /script-src 'self'/);
  assert.match(csp("/"), /style-src 'self'/);
  assert.match(csp("/"), /frame-src https:/);
  assert.match(csp("/"), /frame-ancestors 'none'/);
  assert.ok(!csp("/").includes("unsafe-inline"));
  assert.ok(!csp("/").includes("unsafe-eval"));
});

test("index.html : aucun script ni style inline, toutes les références existent", async () => {
  const html = await readFile(publicFile("index.html"), "utf8");
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(html), "script inline");
  assert.ok(!/<style[\s>]/.test(html), "style inline");
  assert.ok(!/\son\w+\s*=/.test(html), "attribut de handler inline");

  const references = [...html.matchAll(/(?:href|src)="(\/[^"]*)"/g)].map((match) => match[1]);
  assert.ok(references.includes("/app.js"));
  assert.ok(references.includes("/app.css"));
  for (const reference of references) {
    assert.ok(existsSync(publicFile(reference)), `${reference} existe dans public/`);
  }
});

test("manifest.json : icônes présentes avec les dimensions déclarées", async () => {
  const manifest = await readJson("public/manifest.json");
  assert.equal(manifest.start_url, "/");
  assert.ok(manifest.icons.length >= 3);
  assert.ok(manifest.icons.some((icon) => icon.purpose === "maskable"));

  for (const icon of manifest.icons) {
    const file = publicFile(icon.src);
    assert.ok(existsSync(file), icon.src);
    const bytes = await readFile(file);
    assert.equal(bytes.toString("ascii", 1, 4), "PNG", icon.src);
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    assert.equal(icon.sizes, `${width}x${height}`, icon.src);
  }
});

test("sw.js : chaque URL précachée existe dans public/", async () => {
  const sw = await readFile(publicFile("sw.js"), "utf8");
  const block = sw.match(/PRECACHE_URLS = \[([\s\S]*?)\]/)[1];
  const urls = [...block.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  assert.ok(urls.length >= 5);
  for (const url of urls) {
    const target = url === "/" ? publicFile("index.html") : publicFile(url);
    assert.ok(existsSync(target), url);
  }
});

test("aucun paramètre refresh ne subsiste dans le code", async () => {
  for (const relative of ["lib/purstream.js", "lib/handlers.js", "public/app.js"]) {
    const source = await readFile(new URL(relative, root), "utf8");
    assert.ok(!source.includes("refresh"), relative);
  }
});

test("chaque fonction api/ déclare le runtime edge et un handler par défaut", async () => {
  for (const name of ["index", "redirect", "status"]) {
    const source = await readFile(new URL(`api/${name}.js`, root), "utf8");
    assert.match(source, /runtime:\s*"edge"/, name);
    assert.match(source, /export default/, name);
  }
  await stat(new URL("lib/handlers.js", root));
  await stat(new URL("lib/purstream.js", root));
});
