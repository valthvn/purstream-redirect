(function () {
  "use strict";

  var FALLBACK_URL = "https://purstream.wiki/";
  var CACHE_KEY = "purstream:live-url";
  var CACHE_TTL_MS = 6 * 60 * 60 * 1000;
  var API_TIMEOUT_MS = 4000;
  var LOAD_TIMEOUT_MS = 10000;

  var frame = document.getElementById("app-frame");
  var splash = document.getElementById("splash");
  var spinner = document.getElementById("spinner");
  var statusText = document.getElementById("status-text");
  var domainBadge = document.getElementById("domain-badge");
  var domainText = document.getElementById("domain-text");
  var directBtn = document.getElementById("direct-btn");
  var retryBtn = document.getElementById("retry-btn");

  var loadTimer = null;

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(function () {});
  }

  // Même contrat que le résolveur serveur : racine HTTPS canonique
  // uniquement, aucun identifiant, port, chemin ou query.
  function safeRootUrl(value) {
    if (typeof value !== "string") return null;
    var candidate = value.trim();
    if (!candidate || /\s/.test(candidate)) return null;
    try {
      var url = new URL(candidate);
      if (url.protocol !== "https:") return null;
      if (url.username || url.password || url.port) return null;
      if (url.pathname !== "/" || url.search) return null;
      if (url.hostname.indexOf(".") === -1) return null;
      return "https://" + url.hostname + "/";
    } catch (e) {
      return null;
    }
  }

  function readCache() {
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      var entry = JSON.parse(raw);
      if (!entry || typeof entry.savedAt !== "number") return null;
      var age = Date.now() - entry.savedAt;
      if (age < 0 || age > CACHE_TTL_MS) return null;
      return safeRootUrl(entry.url);
    } catch (e) {
      return null;
    }
  }

  function writeCache(url) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ url: url, savedAt: Date.now() }));
    } catch (e) {}
  }

  function clearCache() {
    try {
      localStorage.removeItem(CACHE_KEY);
    } catch (e) {}
  }

  function showStatus(text) {
    statusText.textContent = text;
  }

  function updateTarget(url) {
    try {
      domainText.textContent = new URL(url).hostname;
    } catch (e) {}
    domainBadge.hidden = false;
    directBtn.href = url;
  }

  function isWiki(url) {
    try {
      return new URL(url).hostname === "purstream.wiki";
    } catch (e) {
      return false;
    }
  }

  function isSplashVisible() {
    return !splash.classList.contains("hidden");
  }

  function hideSplash() {
    splash.classList.add("hidden");
  }

  // Réaffiche l'écran de secours même si le splash avait été masqué :
  // une cible corrigée qui ne répond pas ne doit jamais laisser un
  // iframe blanc sans issue.
  function showFailure(message) {
    if (loadTimer) {
      clearTimeout(loadTimer);
      loadTimer = null;
    }
    spinner.hidden = true;
    showStatus(message);
    directBtn.hidden = false;
    retryBtn.hidden = false;
    splash.classList.remove("hidden");
  }

  function load(url) {
    if (frame.dataset.url === url) return;
    frame.dataset.url = url;
    updateTarget(url);

    if (loadTimer) clearTimeout(loadTimer);
    loadTimer = setTimeout(function () {
      showFailure("Le site met trop de temps à répondre.");
    }, LOAD_TIMEOUT_MS);

    frame.src = url;
  }

  frame.addEventListener("load", function () {
    if (!frame.dataset.url) return;
    if (loadTimer) {
      clearTimeout(loadTimer);
      loadTimer = null;
    }
    setTimeout(hideSplash, 200);
  });

  setTimeout(function () {
    if (isSplashVisible()) directBtn.hidden = false;
  }, 3500);

  // Réessayer repart d'un résolveur vierge : le cache local est effacé
  // avant rechargement pour ne jamais réafficher une adresse morte.
  retryBtn.addEventListener("click", function () {
    clearCache();
    location.reload();
  });

  function init() {
    var cached = readCache();
    if (cached && isWiki(cached)) cached = null;
    if (cached) load(cached);

    var controller = new AbortController();
    var timeoutId = setTimeout(function () {
      controller.abort();
    }, API_TIMEOUT_MS);

    fetch("/api/status", {
      signal: controller.signal,
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then(function (response) {
        if (!response.ok) throw new Error("HTTP " + response.status);
        return response.json();
      })
      .then(function (data) {
        var live = safeRootUrl(data && data.url);
        if (!live) throw new Error("URL invalide");

        if (isWiki(live)) {
          // Le wiki refuse l'iframe : sans cache à afficher, on propose
          // l'accès direct plutôt qu'un écran noir.
          if (!cached) {
            spinner.hidden = true;
            showStatus("Adresse officielle indisponible pour le moment.");
            directBtn.href = live;
            directBtn.hidden = false;
            retryBtn.hidden = false;
          }
          return;
        }

        writeCache(live);
        if (frame.dataset.url !== live) {
          load(live);
        } else {
          updateTarget(live);
        }
        showStatus("Connecté au serveur officiel.");
      })
      .catch(function () {
        if (!cached) {
          spinner.hidden = true;
          showStatus("Serveur officiel momentanément indisponible.");
          directBtn.href = FALLBACK_URL;
          directBtn.hidden = false;
          retryBtn.hidden = false;
        } else {
          showStatus("Vérification impossible, dernière adresse connue utilisée.");
        }
      })
      .finally(function () {
        clearTimeout(timeoutId);
      });
  }

  init();
})();
