import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const code = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
const ORIGIN = "https://purstream-redirect.vercel.app";

function keyOf(input) {
  const raw = typeof input === "string" ? input : input.url;
  return new URL(raw, ORIGIN).href;
}

function createHarness() {
  const stores = new Map();
  const fetchCalls = [];
  let offline = false;
  let version = 1;

  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        async addAll(urls) {
          for (const url of urls) {
            const response = await harnessFetch(url);
            store.set(keyOf(url), response);
          }
        },
        async match(request, { ignoreSearch = false } = {}) {
          const key = keyOf(request);
          if (!ignoreSearch) return store.get(key);
          const wanted = new URL(key);
          for (const [candidate, response] of store) {
            const candidateUrl = new URL(candidate);
            if (candidateUrl.origin === wanted.origin && candidateUrl.pathname === wanted.pathname) {
              return response;
            }
          }
          return undefined;
        },
        async put(request, response) {
          store.set(keyOf(request), response);
        },
      };
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name) {
      return stores.delete(name);
    },
  };

  async function harnessFetch(input) {
    const url = keyOf(input);
    fetchCalls.push(url);
    if (offline) throw new Error("hors-ligne");
    return new Response(`contenu-v${version}:${new URL(url).pathname}`, { status: 200 });
  }

  const listeners = new Map();
  const selfObj = {
    location: { origin: ORIGIN },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    async skipWaiting() {},
    clients: { async claim() {} },
  };

  const sandbox = { self: selfObj, caches, fetch: harnessFetch, console, URL };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);

  async function dispatch(type, event) {
    const fn = listeners.get(type);
    assert.equal(typeof fn, "function", `listener ${type}`);
    fn(event);
    if (event.promise) await event.promise;
  }

  function fetchEvent(request) {
    const event = {
      request,
      responded: null,
      respondWith(promise) {
        this.responded = promise;
      },
    };
    listeners.get("fetch")(event);
    return event;
  }

  return {
    stores,
    fetchCalls,
    dispatch,
    fetchEvent,
    setOffline: (value) => {
      offline = value;
    },
    bumpVersion: () => {
      version += 1;
    },
  };
}

async function tick() {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

test("install précache le shell et activate purge les anciens caches", async () => {
  const harness = createHarness();
  harness.stores.set("purstream-shell-v0", new Map([["legacy", new Response("x")]]));

  const installEvent = { waitUntil(p) { this.promise = p; } };
  await harness.dispatch("install", installEvent);
  const keys = [...harness.stores.get("purstream-shell-v1").keys()];
  const paths = keys.map((key) => new URL(key).pathname).sort();
  assert.deepEqual(paths, [
    "/",
    "/android-chrome-192x192.png",
    "/app.css",
    "/app.js",
    "/apple-touch-icon.png",
    "/favicon.ico",
    "/manifest.json",
  ]);

  const activateEvent = { waitUntil(p) { this.promise = p; } };
  await harness.dispatch("activate", activateEvent);
  assert.equal(harness.stores.has("purstream-shell-v0"), false);
  assert.equal(harness.stores.has("purstream-shell-v1"), true);
});

test("navigation : stale-while-revalidate sur le shell", async () => {
  const harness = createHarness();
  await harness.dispatch("install", { waitUntil(p) { this.promise = p; } });

  harness.bumpVersion();
  const request = { method: "GET", url: `${ORIGIN}/`, mode: "navigate" };
  const first = harness.fetchEvent(request);
  assert.ok(first.responded, "la navigation est interceptée");
  assert.equal(await (await first.responded).text(), "contenu-v1:/");

  await tick(); // le fetch réseau d'arrière-plan met le cache à jour

  const second = harness.fetchEvent(request);
  assert.equal(await (await second.responded).text(), "contenu-v2:/");
});

test("hors-ligne avec shell en cache : la navigation répond encore", async () => {
  const harness = createHarness();
  await harness.dispatch("install", { waitUntil(p) { this.promise = p; } });
  harness.setOffline(true);

  const event = harness.fetchEvent({ method: "GET", url: `${ORIGIN}/`, mode: "navigate" });
  assert.ok(event.responded);
  assert.equal(await (await event.responded).text(), "contenu-v1:/");
});

test("/api/*, cross-origin et non-GET ne sont jamais interceptés", async () => {
  const harness = createHarness();
  await harness.dispatch("install", { waitUntil(p) { this.promise = p; } });

  for (const request of [
    { method: "GET", url: `${ORIGIN}/api/status`, mode: "cors" },
    { method: "GET", url: `${ORIGIN}/api/redirect`, mode: "cors" },
    { method: "GET", url: "https://purstream.eat/", mode: "navigate" },
    { method: "POST", url: `${ORIGIN}/`, mode: "navigate" },
    { method: "GET", url: `${ORIGIN}/autre-chose.txt`, mode: "cors" },
  ]) {
    const event = harness.fetchEvent(request);
    assert.equal(event.responded, null, request.url);
  }
});
