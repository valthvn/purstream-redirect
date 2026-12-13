import { FALLBACK_URL, normalizeTarget, resolveLiveUrl } from "./purstream.js";

const REDIRECT_CACHE_CONTROL = "no-store, max-age=0, must-revalidate";
const STATUS_CACHE_CONTROL = "public, max-age=0, s-maxage=120, stale-while-revalidate=600";
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

/**
 * Redirection 307 vers le domaine officiel actif. Le 307 préserve la
 * méthode ; la réponse n'est jamais mise en cache, donc une redirection
 * ne peut pas survire à un changement de domaine.
 */
export function createRedirectHandler(resolve = resolveLiveUrl) {
  return async function handler() {
    let url = FALLBACK_URL;
    try {
      url = normalizeTarget((await resolve()).url) ?? FALLBACK_URL;
    } catch {
      url = FALLBACK_URL;
    }
    return new Response(null, {
      status: 307,
      headers: { Location: url, "Cache-Control": REDIRECT_CACHE_CONTROL },
    });
  };
}

function jsonResponse(payload, status, { head = false, extraHeaders = {} } = {}) {
  const body = JSON.stringify(payload);
  return new Response(head ? null : body, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...(head ? { "Content-Length": String(new TextEncoder().encode(body).length) } : {}),
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

/**
 * État JSON de la résolution : { url, domain, source, cached, checkedAt }.
 * Sert le domaine résolu c'est-à-dire, en dernier recours, le wiki.
 * Toujours en 200 : un échec amont est dégradé en fallback, jamais en
 * erreur ni en cible invalide.
 */
export function createStatusHandler(resolve = resolveLiveUrl) {
  return async function handler(request) {
    const method = typeof request?.method === "string" ? request.method.toUpperCase() : "GET";

    if (method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: { ...CORS_HEADERS, "Access-Control-Max-Age": "86400" },
      });
    }

    if (method !== "GET" && method !== "HEAD") {
      return jsonResponse(
        { error: "method_not_allowed" },
        405,
        { extraHeaders: { Allow: "GET, HEAD, OPTIONS" } },
      );
    }

    let result = null;
    try {
      result = await resolve();
    } catch {
      result = null;
    }

    const url = normalizeTarget(result?.url) ?? FALLBACK_URL;
    const urlObject = new URL(url);

    return jsonResponse(
      {
        url,
        domain: urlObject.hostname,
        source: ["server-status", "status", "fallback"].includes(result?.source)
          ? result.source
          : "fallback",
        cached: Boolean(result?.cached),
        checkedAt: new Date().toISOString(),
      },
      200,
      {
        head: method === "HEAD",
        extraHeaders: { "Cache-Control": STATUS_CACHE_CONTROL },
      },
    );
  };
}
