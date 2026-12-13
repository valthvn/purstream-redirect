export const NOW = Date.parse("2026-12-13T21:40:00.000Z");

export function isoAt(time) {
  return new Date(time).toISOString();
}

export function jsonResponse(body, { contentType = "application/json; charset=utf-8" } = {}) {
  return {
    ok: true,
    status: 200,
    headers: {
      get(name) {
        return name.toLowerCase() === "content-type" ? contentType : null;
      },
    },
    async json() {
      return body;
    },
  };
}

export function htmlResponse() {
  return {
    ok: true,
    status: 200,
    headers: {
      get(name) {
        return name.toLowerCase() === "content-type" ? "text/html; charset=utf-8" : null;
      },
    },
    async json() {
      throw new SyntaxError("Unexpected token '<'");
    },
  };
}

export function errorResponse() {
  return {
    ok: false,
    status: 503,
    headers: { get: () => "application/json" },
    async json() {
      throw new Error("no body");
    },
  };
}

/**
 * fetch factice par endpoint. Chaque route peut être :
 * un objet (répondu en JSON), une réponse, une Error (levée),
 * ou une fonction (url, init) => réponse.
 */
export function fakeFetch({ serverStatus, status } = {}) {
  const calls = [];
  async function fetchFn(url, init) {
    calls.push(String(url));
    const route = String(url).includes("/api/server-status") ? serverStatus : status;
    if (route === undefined) return errorResponse();
    if (route instanceof Error) throw route;
    if (typeof route === "function") return route(url, init);
    if (route && typeof route === "object" && "ok" in route) return route;
    return jsonResponse(route);
  }
  return { fetchFn, calls };
}

export function serverStatusPayload(overrides = {}) {
  return {
    checkedAt: isoAt(NOW),
    servers: [
      {
        id: "main",
        label: "Plateforme",
        url: "https://purstream.eat/",
        reachable: true,
        statusCode: 200,
      },
      {
        id: "sources",
        label: "Sources",
        url: "https://zebi.example.net/",
        reachable: true,
        statusCode: 200,
      },
    ],
    ...overrides,
  };
}

export function statusPayload(overrides = {}) {
  return {
    domain: "purstream.eat",
    status: "ok",
    checkedAt: isoAt(NOW),
    ...overrides,
  };
}
