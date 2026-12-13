import test from "node:test";
import assert from "node:assert/strict";

import { createRedirectHandler, createStatusHandler } from "../lib/handlers.js";
import { FALLBACK_URL, liveResolver } from "../lib/purstream.js";
import redirectDefault from "../api/redirect.js";
import indexDefault from "../api/index.js";
import statusDefault from "../api/status.js";
import { fakeFetch, jsonResponse, serverStatusPayload, statusPayload } from "./support.js";

const okResolver = async () => ({ url: "https://purstream.eat/", source: "server-status", cached: false });

test("redirect répond 307 no-store vers le domaine résolu", async () => {
  const handler = createRedirectHandler(okResolver);
  const response = await handler(new Request("https://local/direct"));
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "https://purstream.eat/");
  assert.equal(response.headers.get("cache-control"), "no-store, max-age=0, must-revalidate");
  assert.equal(await response.text(), "");
});

test("redirect retombe sur le wiki si le résolveur échoue ou ment", async () => {
  const failing = createRedirectHandler(async () => {
    throw new Error("boom");
  });
  assert.equal(
    (await failing(new Request("https://local/go"))).headers.get("location"),
    FALLBACK_URL,
  );

  const lying = createRedirectHandler(async () => ({ url: "http://evil.example/path", source: "status", cached: false }));
  assert.equal(
    (await lying(new Request("https://local/go"))).headers.get("location"),
    FALLBACK_URL,
  );
});

test("/api/redirect et /api/index partagent le même handler par défaut", async () => {
  const previousFetch = globalThis.fetch;
  const fake = fakeFetch({ serverStatus: () => jsonResponse(serverStatusPayload({ checkedAt: new Date().toISOString() })) });
  globalThis.fetch = fake.fetchFn;
  liveResolver.resetCache();
  try {
    for (const handler of [redirectDefault, indexDefault]) {
      const response = await handler(new Request("https://local/api/redirect"));
      assert.equal(response.status, 307);
      assert.equal(response.headers.get("location"), "https://purstream.eat/");
    }
  } finally {
    globalThis.fetch = previousFetch;
    liveResolver.resetCache();
  }
});

test("status répond le JSON de résolution avec son cache CDN", async () => {
  const handler = createStatusHandler(okResolver);
  const response = await handler(new Request("https://local/api/status"));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /application\/json/);
  assert.equal(
    response.headers.get("cache-control"),
    "public, max-age=0, s-maxage=120, stale-while-revalidate=600",
  );
  const body = await response.json();
  assert.equal(body.url, "https://purstream.eat/");
  assert.equal(body.domain, "purstream.eat");
  assert.equal(body.source, "server-status");
  assert.equal(body.cached, false);
  assert.ok(!Number.isNaN(Date.parse(body.checkedAt)));
});

test("status répond HEAD sans corps mais avec les mêmes en-têtes", async () => {
  const handler = createStatusHandler(okResolver);
  const head = await handler(new Request("https://local/api/status", { method: "HEAD" }));
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  assert.ok(Number(head.headers.get("content-length")) > 0);
});

test("status rejette les autres méthodes et répond au préflight CORS", async () => {
  const handler = createStatusHandler(okResolver);
  const post = await handler(new Request("https://local/api/status", { method: "POST" }));
  assert.equal(post.status, 405);
  assert.match(post.headers.get("allow"), /GET/);
  assert.equal((await post.json()).error, "method_not_allowed");

  const preflight = await handler(new Request("https://local/api/status", { method: "OPTIONS" }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
});

test("status dégrade en fallback 200 plutôt qu'en erreur", async () => {
  const handler = createStatusHandler(async () => {
    throw new Error("amont HS");
  });
  const response = await handler(new Request("https://local/api/status"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(
    { url: body.url, domain: body.domain, source: body.source },
    { url: FALLBACK_URL, domain: "purstream.wiki", source: "fallback" },
  );
});

test("status ne laisse jamais passer une URL invalide ni un source inconnu", async () => {
  const handler = createStatusHandler(async () => ({ url: "https://purstream.eat:8443/x", source: "bricolé", cached: 1 }));
  const body = await (await handler(new Request("https://local/api/status"))).json();
  assert.equal(body.url, FALLBACK_URL);
  assert.equal(body.source, "fallback");
  assert.equal(body.cached, true);
});

test("status ignore ?refresh : le cache CDN reste en vigueur", async () => {
  const handler = createStatusHandler(okResolver);
  const response = await handler(new Request("https://local/api/status?refresh=1"));
  assert.match(response.headers.get("cache-control"), /s-maxage=120/);
});

test("le handler /api/status par défaut résout via le fetch global", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch({ status: () => jsonResponse(statusPayload({ checkedAt: new Date().toISOString() })) }).fetchFn;
  liveResolver.resetCache();
  try {
    const body = await (await statusDefault(new Request("https://local/api/status"))).json();
    assert.equal(body.url, "https://purstream.eat/");
    assert.equal(body.source, "status");
  } finally {
    globalThis.fetch = previousFetch;
    liveResolver.resetCache();
  }
});
