/**
 * Source de vérité : l'API publique du wiki officiel de Purstream.
 *
 * Résolution, dans l'ordre :
 * 1. /api/server-status — serveur "main" uniquement, reachable === true,
 *    statusCode 200 s'il est présent, sondage frais.
 * 2. /api/status — champ `domain`, statut "ok" s'il est présent, frais.
 * 3. https://purstream.wiki/ — point d'entrée toujours connu.
 *
 * Tout ce qui ne passe pas les contrôles est rejeté et fait descendre
 * d'un cran : une réponse invalide ne peut jamais devenir une cible.
 */

export const WIKI_ORIGIN = "https://purstream.wiki";
export const FALLBACK_URL = `${WIKI_ORIGIN}/`;

export const SERVER_STATUS_ENDPOINT = `${WIKI_ORIGIN}/api/server-status`;
export const STATUS_ENDPOINT = `${WIKI_ORIGIN}/api/status`;

export const FETCH_TIMEOUT_MS = 3000;
export const POSITIVE_TTL_MS = 60_000;
export const FALLBACK_TTL_MS = 15_000;
// Le wiki revérifie ses sondes toutes les ~5 minutes. Au-delà de cette
// fenêtre, un payload est considéré comme périmé et ignoré.
export const FRESH_MS = 15 * 60 * 1000;
const CLOCK_SKEW_MS = 60_000;

const REQUEST_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "application/json",
  "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.8",
  Referer: `${WIKI_ORIGIN}/`,
};

function isValidHostname(hostname) {
  if (!hostname || hostname.length > 253 || hostname.endsWith(".")) return false;
  const labels = hostname.split(".");
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) return false;
  }
  // Le TLD alphabétique exclut les adresses IP et les noms à une étiquette.
  return /^[a-z]{2,}$/.test(labels[labels.length - 1]);
}

/**
 * Valide une URL de destination et la réduit à sa racine canonique
 * `https://<hôte>/`. Retourne null si la valeur est inutilisable :
 * schéma autre que HTTPS (nu accepté, donc préfixé en HTTPS), identifiants
 * intégrés, port non standard, chemin hors racine, query, hôte non DNS.
 * Un fragment est simplement retiré.
 */
export function normalizeTarget(value) {
  if (typeof value !== "string") return null;

  const candidate = value.trim();
  if (!candidate || /\s/.test(candidate) || candidate.startsWith("//")) return null;

  let withScheme = candidate;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    if (!/^https:\/\//i.test(candidate)) return null;
  } else {
    withScheme = `https://${candidate}`;
  }

  try {
    const url = new URL(withScheme);
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if (url.port) return null;
    if (url.pathname !== "/" || url.search) return null;
    if (!isValidHostname(url.hostname)) return null;
    return `https://${url.hostname}/`;
  } catch {
    return null;
  }
}

function isFresh(value, now) {
  if (typeof value !== "string") return false;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return false;
  return time <= now + CLOCK_SKEW_MS && time >= now - FRESH_MS;
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Extrait l'URL du serveur principal. Ne retombe jamais sur un autre
 * serveur de la liste : un serveur "sources" ou équivalent n'est pas le
 * domaine officiel et ne doit jamais devenir la cible.
 */
export function pickServerStatusUrl(data, now = Date.now()) {
  if (!isPlainObject(data) || !Array.isArray(data.servers)) return null;

  const main = data.servers.find(
    (server) =>
      isPlainObject(server) &&
      (server.id === "main" || (server.id === undefined && server.label === "Plateforme")),
  );
  if (!main) return null;
  if (main.reachable !== true) return null;
  if (main.statusCode !== undefined && main.statusCode !== 200) return null;
  if (!isFresh(main.checkedAt ?? data.checkedAt, now)) return null;

  return normalizeTarget(main.url);
}

/** Extrait le domaine actif de /api/status, sous réserve de fraîcheur. */
export function pickStatusUrl(data, now = Date.now()) {
  if (!isPlainObject(data)) return null;
  if (data.status !== undefined && data.status !== "ok") return null;
  if (!isFresh(data.checkedAt, now)) return null;
  return normalizeTarget(data.domain);
}

async function fetchJson(endpoint, doFetch, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await doFetch(endpoint, {
      headers: REQUEST_HEADERS,
      redirect: "follow",
      signal: controller.signal,
    });
    if (!response || response.ok !== true) return null;

    const contentType =
      response.headers && typeof response.headers.get === "function"
        ? response.headers.get("content-type")
        : null;
    // Un 200 HTML (challenge Cloudflare, page d'erreur) n'est pas du JSON
    // exploitable, même si son corps parsait par hasard.
    if (contentType && !/json/i.test(contentType)) return null;

    const data = await response.json();
    return data ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Crée un résolveur autonome (cache propre, horloge et fetch injectables
 * pour les tests). Les deux endpoints sont interrogés en parallèle : le
 * chemin heureux coûte un aller-retour, le pire cas coûte un timeout,
 * pas deux.
 */
export function createResolver({
  fetchFn = null,
  now = Date.now,
  timeoutMs = FETCH_TIMEOUT_MS,
  positiveTtlMs = POSITIVE_TTL_MS,
  fallbackTtlMs = FALLBACK_TTL_MS,
} = {}) {
  const doFetch = fetchFn ?? ((...args) => globalThis.fetch(...args));
  let cache = null;
  let inflight = null;

  async function resolveUncached() {
    const startedAt = now();
    const serverStatusPromise = fetchJson(SERVER_STATUS_ENDPOINT, doFetch, timeoutMs);
    const statusPromise = fetchJson(STATUS_ENDPOINT, doFetch, timeoutMs);

    let url = null;
    let source = "fallback";
    try {
      url = pickServerStatusUrl(await serverStatusPromise, startedAt);
      source = "server-status";
      if (!url) {
        url = pickStatusUrl(await statusPromise, startedAt);
        source = "status";
      }
    } catch {
      url = null;
      source = "fallback";
    }

    if (!url) {
      url = FALLBACK_URL;
      source = "fallback";
    }

    cache = {
      url,
      source,
      expiresAt: now() + (source === "fallback" ? fallbackTtlMs : positiveTtlMs),
    };
    return { url, source, cached: false };
  }

  async function resolve() {
    if (cache && now() < cache.expiresAt) {
      return { url: cache.url, source: cache.source, cached: true };
    }
    if (inflight) return inflight;
    inflight = resolveUncached();
    try {
      return await inflight;
    } finally {
      inflight = null;
    }
  }

  function resetCache() {
    cache = null;
    inflight = null;
  }

  return { resolve, resetCache };
}

/** Résolveur partagé par les Edge Functions (cache mémoire par isolate). */
export const liveResolver = createResolver();
export const resolveLiveUrl = liveResolver.resolve;
