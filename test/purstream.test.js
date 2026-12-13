import test from "node:test";
import assert from "node:assert/strict";

import {
  FALLBACK_URL,
  createResolver,
  normalizeTarget,
  pickServerStatusUrl,
  pickStatusUrl,
} from "../lib/purstream.js";
import {
  NOW,
  errorResponse,
  fakeFetch,
  htmlResponse,
  isoAt,
  jsonResponse,
  serverStatusPayload,
  statusPayload,
} from "./support.js";

const MINUTE = 60_000;

test("normalizeTarget accepte les racines HTTPS et le nom nu", () => {
  const valid = new Map([
    ["https://purstream.eat/", "https://purstream.eat/"],
    ["https://purstream.eat", "https://purstream.eat/"],
    ["purstream.eat", "https://purstream.eat/"],
    [" purstream.eat ", "https://purstream.eat/"],
    ["https://Purstream.EAT/", "https://purstream.eat/"],
    ["purstream.eat:443", "https://purstream.eat/"],
    ["https://purstream.eat/#section", "https://purstream.eat/"],
    ["https://purstream.wiki/", "https://purstream.wiki/"],
  ]);
  for (const [input, expected] of valid) {
    assert.equal(normalizeTarget(input), expected, input);
  }
});

test("normalizeTarget rejette tout ce qui n'est pas une racine HTTPS DNS", () => {
  const invalid = [
    null,
    undefined,
    42,
    {},
    "",
    "   ",
    "http://purstream.eat/",
    "ftp://purstream.eat/",
    "//purstream.eat/",
    "https://user:pass@purstream.eat/",
    "https://user@purstream.eat/",
    "https://purstream.eat:8443/",
    "https://purstream.eat/path",
    "https://purstream.eat/path/",
    "https://purstream.eat/?x=1",
    "https://localhost/",
    "https://192.168.1.1/",
    "https://[::1]/",
    "purstream",
    "https://purstream.eat./",
    "https://-purstream.eat/",
    "https://purstream_eat.example/",
    "https://exa mple.com/",
    "javascript:alert(1)",
    "data:text/html,hi",
  ];
  for (const input of invalid) {
    assert.equal(normalizeTarget(input), null, String(input));
  }
});

test("pickServerStatusUrl prend le serveur main joignable", () => {
  assert.equal(
    pickServerStatusUrl(serverStatusPayload(), NOW),
    "https://purstream.eat/",
  );
});

test("pickServerStatusUrl ne retombe jamais sur un autre serveur", () => {
  const onlySources = serverStatusPayload({
    servers: [
      { id: "sources", label: "Sources", url: "https://zebi.example.net/", reachable: true, statusCode: 200 },
    ],
  });
  assert.equal(pickServerStatusUrl(onlySources, NOW), null);

  const mainWithoutId = serverStatusPayload({
    servers: [
      { label: "Plateforme", url: "https://purstream.eat/", reachable: true, statusCode: 200 },
    ],
  });
  assert.equal(pickServerStatusUrl(mainWithoutId, NOW), "https://purstream.eat/");

  const sourcesLabelledPlateforme = serverStatusPayload({
    servers: [
      { id: "sources", label: "Plateforme", url: "https://zebi.example.net/", reachable: true, statusCode: 200 },
    ],
  });
  assert.equal(pickServerStatusUrl(sourcesLabelledPlateforme, NOW), null);
});

test("pickServerStatusUrl exige reachable, un 200 et de la fraîcheur", () => {
  const withMain = (main) => serverStatusPayload({ servers: [main] });
  const base = { id: "main", url: "https://purstream.eat/", reachable: true, statusCode: 200 };

  assert.equal(pickServerStatusUrl(withMain({ ...base, reachable: false }), NOW), null);
  assert.equal(pickServerStatusUrl(withMain({ id: "main", url: base.url }), NOW), null);
  assert.equal(pickServerStatusUrl(withMain({ ...base, statusCode: 503 }), NOW), null);
  assert.equal(pickServerStatusUrl(withMain({ ...base, statusCode: null }), NOW), null);
  // statusCode absent : accepté, reachable===true reste exigé.
  assert.equal(
    pickServerStatusUrl(withMain({ id: "main", url: base.url, reachable: true }), NOW),
    "https://purstream.eat/",
  );

  const stale = serverStatusPayload({ checkedAt: isoAt(NOW - 16 * MINUTE) });
  assert.equal(pickServerStatusUrl(stale, NOW), null);
  const noDate = serverStatusPayload({ checkedAt: undefined });
  assert.equal(pickServerStatusUrl(noDate, NOW), null);
  const future = serverStatusPayload({ checkedAt: isoAt(NOW + 5 * MINUTE) });
  assert.equal(pickServerStatusUrl(future, NOW), null);
  const skewed = serverStatusPayload({ checkedAt: isoAt(NOW + 30_000) });
  assert.equal(pickServerStatusUrl(skewed, NOW), "https://purstream.eat/");

  // Le checkedAt du serveur prime sur celui du payload.
  const probeStale = withMain({ ...base, checkedAt: isoAt(NOW - 60 * MINUTE) });
  assert.equal(pickServerStatusUrl(probeStale, NOW), null);
});

test("pickServerStatusUrl rejette les formes inattendues", () => {
  for (const data of [null, undefined, "x", 42, [], {}, { servers: "x" }, { servers: [null, 42] }]) {
    assert.equal(pickServerStatusUrl(data, NOW), null, JSON.stringify(data));
  }
  const httpMain = serverStatusPayload({
    servers: [{ id: "main", url: "http://purstream.eat/", reachable: true, statusCode: 200 }],
  });
  assert.equal(pickServerStatusUrl(httpMain, NOW), null);
});

test("pickStatusUrl exige le statut ok (s'il est présent) et la fraîcheur", () => {
  assert.equal(pickStatusUrl(statusPayload(), NOW), "https://purstream.eat/");
  assert.equal(
    pickStatusUrl(statusPayload({ status: undefined }), NOW),
    "https://purstream.eat/",
  );
  assert.equal(pickStatusUrl(statusPayload({ status: "down" }), NOW), null);
  assert.equal(pickStatusUrl(statusPayload({ checkedAt: isoAt(NOW - 16 * MINUTE) }), NOW), null);
  assert.equal(pickStatusUrl(statusPayload({ checkedAt: undefined }), NOW), null);
  assert.equal(pickStatusUrl(statusPayload({ domain: "purstream.eat/path" }), NOW), null);
  assert.equal(pickStatusUrl(statusPayload({ domain: 42 }), NOW), null);
  assert.equal(pickStatusUrl(null, NOW), null);
});

function resolverWith(routes, nowFn = () => NOW) {
  const fake = fakeFetch(routes);
  const resolver = createResolver({ fetchFn: fake.fetchFn, now: nowFn });
  return { ...fake, resolver };
}

test("resolveLiveUrl sert server-status quand il est valide", async () => {
  const { resolver, calls } = resolverWith({ serverStatus: serverStatusPayload() });
  const result = await resolver.resolve();
  assert.deepEqual(result, { url: "https://purstream.eat/", source: "server-status", cached: false });
  // Les deux endpoints sont démarrés en parallèle.
  assert.equal(calls.length, 2);
  assert.ok(calls[0].includes("/api/server-status"));
  assert.ok(calls[1].includes("/api/status"));
});

test("resolveLiveUrl descend vers /api/status si main est injoignable", async () => {
  const down = serverStatusPayload({
    servers: [{ id: "main", url: "https://purstream.eat/", reachable: false, statusCode: null }],
  });
  const { resolver } = resolverWith({ serverStatus: down, status: statusPayload() });
  assert.deepEqual(await resolver.resolve(), {
    url: "https://purstream.eat/",
    source: "status",
    cached: false,
  });
});

test("resolveLiveUrl survit à un 200 HTML de server-status", async () => {
  const { resolver } = resolverWith({ serverStatus: htmlResponse(), status: statusPayload() });
  const result = await resolver.resolve();
  assert.equal(result.source, "status");
  assert.equal(result.url, "https://purstream.eat/");
});

test("resolveLiveUrl ignore un server-status périmé au profit de /api/status", async () => {
  const { resolver } = resolverWith({
    serverStatus: serverStatusPayload({ checkedAt: isoAt(NOW - 30 * MINUTE) }),
    status: statusPayload(),
  });
  const result = await resolver.resolve();
  assert.equal(result.source, "status");
});

test("resolveLiveUrl retombe sur le wiki quand tout échoue", async () => {
  const routes = [
    {},
    { serverStatus: errorResponse(), status: errorResponse() },
    { serverStatus: new Error("réseau coupé"), status: new Error("réseau coupé") },
    { serverStatus: htmlResponse(), status: htmlResponse() },
    { serverStatus: "pas du JSON exploitable", status: 42 },
  ];
  for (const route of routes) {
    const { resolver } = resolverWith(route);
    assert.deepEqual(await resolver.resolve(), {
      url: FALLBACK_URL,
      source: "fallback",
      cached: false,
    });
  }
});

test("resolveLiveUrl coupe court sur un amont qui ne répond pas", async () => {
  const hanging = async (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(new Error("aborted")));
    });
  const resolver = createResolver({ fetchFn: hanging, now: () => NOW, timeoutMs: 20 });
  const started = Date.now();
  const result = await resolver.resolve();
  assert.equal(result.url, FALLBACK_URL);
  assert.ok(Date.now() - started < 1000, "le timeout borne l'attente");
});

test("le cache positif dure 60 s puis re-résout", async () => {
  let now = NOW;
  const { resolver, calls } = resolverWith({ serverStatus: serverStatusPayload() }, () => now);

  assert.equal((await resolver.resolve()).cached, false);
  const second = await resolver.resolve();
  assert.deepEqual(second, { url: "https://purstream.eat/", source: "server-status", cached: true });
  assert.equal(calls.length, 2);

  now += 61_000;
  assert.equal((await resolver.resolve()).cached, false);
  assert.equal(calls.length, 4);
});

test("le fallback n'est mis en cache que 15 s", async () => {
  let now = NOW;
  const { resolver, calls } = resolverWith({}, () => now);

  assert.equal((await resolver.resolve()).source, "fallback");
  assert.equal((await resolver.resolve()).cached, true);
  assert.equal(calls.length, 2);

  now += 16_000;
  assert.equal((await resolver.resolve()).cached, false);
  assert.equal(calls.length, 4);
});

test("un positif expiré n'est jamais servi quand l'amont tombe", async () => {
  let now = NOW;
  let upstreamUp = true;
  const fake = fakeFetch({
    serverStatus: () => (upstreamUp ? jsonResponse(serverStatusPayload()) : errorResponse()),
  });
  const resolver = createResolver({ fetchFn: fake.fetchFn, now: () => now });

  assert.equal((await resolver.resolve()).url, "https://purstream.eat/");

  upstreamUp = false; // amont HS au tour suivant
  now += 61_000;
  const result = await resolver.resolve();
  assert.equal(result.url, FALLBACK_URL);
  assert.equal(result.source, "fallback");
});

test("les résolutions concurrentes partagent un seul aller-retour amont", async () => {
  const slow = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return jsonResponse(serverStatusPayload());
  };
  // slow() sert les deux endpoints ; /api/status renverra un payload non
  // retenu par pickStatusUrl (pas de champ domain), sans effet ici.
  const { resolver, calls } = resolverWith({ serverStatus: slow, status: slow });
  const results = await Promise.all([resolver.resolve(), resolver.resolve(), resolver.resolve()]);
  assert.equal(calls.length, 2);
  for (const result of results) {
    assert.equal(result.url, "https://purstream.eat/");
  }
});

test("resetCache repart sur une résolution fraîche", async () => {
  const { resolver, calls } = resolverWith({ serverStatus: serverStatusPayload() });
  await resolver.resolve();
  resolver.resetCache();
  assert.equal((await resolver.resolve()).cached, false);
  assert.equal(calls.length, 4);
});
