import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const code = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
const HOUR = 60 * 60 * 1000;

function makeElement() {
  const classes = new Set();
  const listeners = new Map();
  return {
    dataset: {},
    hidden: false,
    textContent: "",
    href: "",
    src: "",
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
    },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    __listeners: listeners,
  };
}

// Vrais délais, mais timers détachés pour ne pas retenir le processus.
function fakeSetTimeout(fn, ms) {
  const timer = setTimeout(fn, ms);
  timer.unref?.();
  return timer;
}

async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function boot({ cacheEntry, fetchImpl }) {
  const elements = {
    "app-frame": makeElement(),
    splash: makeElement(),
    spinner: makeElement(),
    "status-text": makeElement(),
    "domain-badge": makeElement(),
    "domain-text": makeElement(),
    "direct-btn": makeElement(),
    "retry-btn": makeElement(),
  };
  elements["direct-btn"].hidden = true;
  elements["retry-btn"].hidden = true;
  elements["domain-badge"].hidden = true;

  const storage = new Map();
  if (cacheEntry !== undefined) {
    storage.set("purstream:live-url", JSON.stringify(cacheEntry));
  }
  let reloaded = false;

  const sandbox = {
    console,
    URL,
    AbortController,
    document: { getElementById: (id) => elements[id] },
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
    },
    navigator: {},
    location: {
      reload: () => {
        reloaded = true;
      },
    },
    fetch: fetchImpl,
    setTimeout: fakeSetTimeout,
    clearTimeout,
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);

  return { elements, storage, reloaded: () => reloaded };
}

function apiResponse(url) {
  return async () => ({ ok: true, status: 200, json: async () => ({ url }) });
}

test("sans cache, charge l'URL de l'API et la met en cache", async () => {
  const { elements, storage } = boot({ fetchImpl: apiResponse("https://purstream.eat/") });
  await flush();
  assert.equal(elements["app-frame"].src, "https://purstream.eat/");
  assert.equal(elements["direct-btn"].href, "https://purstream.eat/");
  assert.equal(elements["domain-text"].textContent, "purstream.eat");
  const cached = JSON.parse(storage.get("purstream:live-url"));
  assert.equal(cached.url, "https://purstream.eat/");
});

test("un cache frais démarre instantanément puis se corrige sur l'API", async () => {
  const { elements } = boot({
    cacheEntry: { url: "https://purstream.example/", savedAt: Date.now() },
    fetchImpl: apiResponse("https://purstream.eat/"),
  });
  assert.equal(elements["app-frame"].src, "https://purstream.example/");
  await flush();
  assert.equal(elements["app-frame"].src, "https://purstream.eat/");
});

test("un cache expiré (> 6 h) n'est jamais chargé", async () => {
  const { elements } = boot({
    cacheEntry: { url: "https://purstream.example/", savedAt: Date.now() - 7 * HOUR },
    fetchImpl: apiResponse("https://purstream.eat/"),
  });
  assert.equal(elements["app-frame"].src, "");
  await flush();
  assert.equal(elements["app-frame"].src, "https://purstream.eat/");
});

test("un cache empoisonné (http, identifiants, chemin) est ignoré", async () => {
  for (const url of ["http://purstream.eat/", "https://u:p@purstream.eat/", "https://purstream.eat/x?y=1"]) {
    const { elements } = boot({
      cacheEntry: { url, savedAt: Date.now() },
      fetchImpl: apiResponse("https://purstream.eat/"),
    });
    assert.equal(elements["app-frame"].src, "", url);
    await flush();
    assert.equal(elements["app-frame"].src, "https://purstream.eat/", url);
  }
});

test("le wiki n'est jamais chargé en iframe : accès direct proposé", async () => {
  const { elements } = boot({ fetchImpl: apiResponse("https://purstream.wiki/") });
  await flush();
  assert.equal(elements["app-frame"].src, "");
  assert.equal(elements["direct-btn"].hidden, false);
  assert.equal(elements["direct-btn"].href, "https://purstream.wiki/");
  assert.equal(elements["retry-btn"].hidden, false);
  assert.equal(elements["domain-badge"].hidden, false);
  assert.equal(elements["domain-text"].textContent, "purstream.wiki");
});

test("une URL d'API invalide retombe sur le wiki en accès direct", async () => {
  const { elements } = boot({ fetchImpl: apiResponse("http://purstream.eat/") });
  await flush();
  assert.equal(elements["app-frame"].src, "");
  assert.equal(elements["direct-btn"].href, "https://purstream.wiki/");
});

test("API injoignable sans cache : secours wiki, aucun iframe", async () => {
  const { elements } = boot({
    fetchImpl: async () => {
      throw new Error("hors-ligne");
    },
  });
  await flush();
  assert.equal(elements["app-frame"].src, "");
  assert.equal(elements["direct-btn"].hidden, false);
  assert.equal(elements["direct-btn"].href, "https://purstream.wiki/");
  assert.equal(elements["domain-badge"].hidden, false);
  assert.equal(elements["domain-text"].textContent, "purstream.wiki");
});

test("API injoignable avec cache frais : le cache reste affiché", async () => {
  const { elements } = boot({
    cacheEntry: { url: "https://purstream.eat/", savedAt: Date.now() },
    fetchImpl: async () => {
      throw new Error("hors-ligne");
    },
  });
  await flush();
  assert.equal(elements["app-frame"].src, "https://purstream.eat/");
  assert.match(elements["status-text"].textContent, /dernière adresse connue/);
});

test("Réessayer efface le cache local avant de recharger", async () => {
  const { elements, storage, reloaded } = boot({
    cacheEntry: { url: "https://purstream.eat/", savedAt: Date.now() },
    fetchImpl: async () => {
      throw new Error("hors-ligne");
    },
  });
  await flush();
  const click = elements["retry-btn"].__listeners.get("click");
  assert.equal(typeof click, "function");
  click();
  assert.equal(storage.has("purstream:live-url"), false);
  assert.equal(reloaded(), true);
});
