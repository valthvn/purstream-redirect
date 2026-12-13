/**
 * Source de vérité : l'API publique du wiki officiel de Purstream.
 *
 * On interroge /api/server-status en priorité (elle expose l'URL du serveur
 * "main" avec un état de disponibilité), puis /api/status en secours (elle
 * expose simplement le domaine actif). Si les deux tombent, on retombe sur
 * le wiki : il est toujours en ligne et sert de point d'entrée sûr, jamais
 * sur un ancien domaine mort (purstream.ad, etc.).
 */

export const WIKI_ORIGIN = "https://purstream.wiki";
export const FALLBACK_URL = `${WIKI_ORIGIN}/`;

const SERVER_STATUS_ENDPOINT = `${WIKI_ORIGIN}/api/server-status`;
const STATUS_ENDPOINT = `${WIKI_ORIGIN}/api/status`;

// Les Edge Functions réutilisent leur isolate : un petit cache mémoire évite
// de taper le wiki à chaque requête. Le CDN ajoute son propre cache par-dessus.
const MEMORY_TTL_MS = 4 * 60 * 1000;
const FETCH_TIMEOUT_MS = 3000;

const REQUEST_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "application/json",
  "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.8",
  Referer: `${WIKI_ORIGIN}/`,
};

let memoryCache = { url: null, source: null, expiresAt: 0 };

/**
 * Nettoie et valide une URL de destination. Retourne une URL absolue terminée
 * par un slash, ou null si la valeur est inutilisable.
 */
export function normalizeTarget(value) {
  if (typeof value !== "string") return null;

  let candidate = value.trim();
  if (!candidate) return null;
  if (!/^https?:\/\//i.test(candidate)) candidate = `https://${candidate}`;

  try {
    const url = new URL(candidate);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname.includes(".")) return null;
    if (url.username || url.password) return null;

    url.hash = "";
    return url.href.endsWith("/") ? url.href : `${url.href}/`;
  } catch {
    return null;
  }
}

function pickServerUrl(data) {
  if (!data || !Array.isArray(data.servers)) return null;

  const servers = data.servers.filter((server) => server && typeof server === "object");
  const main =
    servers.find((server) => server.id === "main") ||
    servers.find((server) => server.label === "Plateforme") ||
    servers[0];

  if (!main) return null;
  if (main.reachable === false) return null;

  return normalizeTarget(main.url);
}

function pickStatusUrl(data) {
  if (!data || typeof data.domain !== "string" || !data.domain.trim()) return null;
  return normalizeTarget(`https://${data.domain.trim()}/`);
}

async function fetchJson(endpoint) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(endpoint, {
      headers: REQUEST_HEADERS,
      redirect: "follow",
      signal: controller.signal,
    });

    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Résout l'URL officielle actuellement active.
 * @param {{ refresh?: boolean }} options
 * @returns {Promise<{ url: string, source: "server-status" | "status" | "fallback", cached: boolean }>}
 */
export async function resolveLiveUrl({ refresh = false } = {}) {
  const now = Date.now();

  if (!refresh && memoryCache.url && now < memoryCache.expiresAt) {
    return { url: memoryCache.url, source: memoryCache.source, cached: true };
  }

  let url = pickServerUrl(await fetchJson(SERVER_STATUS_ENDPOINT));
  let source = "server-status";

  if (!url) {
    url = pickStatusUrl(await fetchJson(STATUS_ENDPOINT));
    source = "status";
  }

  if (!url) {
    url = FALLBACK_URL;
    source = "fallback";
  }

  memoryCache = { url, source, expiresAt: now + MEMORY_TTL_MS };

  return { url, source, cached: false };
}
