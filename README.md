# Purstream — PWA & redirection automatique (Vercel)

Application Web Progressive + fonctions Edge qui **redirigent toujours vers
le domaine officiel actif de Purstream**, en s'appuyant sur l'API publique
de [purstream.wiki](https://purstream.wiki/).

Le domaine officiel change régulièrement. L'application n'est donc jamais
figée sur une adresse : elle résout le domaine vivant au moment de la
requête et se corrige toute seule.

---

## Routes

| Route | Rôle |
| --- | --- |
| `/` | PWA plein écran : résout le domaine actif via `/api/status`, l'affiche dans une iframe, avec cache local 6 h corrigé en arrière-plan. |
| `/api/status` | JSON `{ url, domain, source, cached, checkedAt }` — URL officielle résolue (`GET`, `HEAD`, `OPTIONS`). |
| `/direct`, `/go`, `/api/redirect`, `/api/index` | Redirection HTTP **307** vers le domaine actif, jamais mise en cache. |

## Résolution de l'URL

Les deux endpoints du wiki sont interrogés **en parallèle** (timeout 3 s
chacun) et exploités dans cet ordre, avec rejet fail-closed à chaque cran :

1. `https://purstream.wiki/api/server-status` → serveur `main` uniquement
   (jamais un autre serveur de la liste), `reachable === true`,
   `statusCode` 200 s'il est présent, sondage de moins de 15 minutes.
2. Sinon `https://purstream.wiki/api/status` → champ `domain`, statut
   `ok` s'il est présent, `checkedAt` de moins de 15 minutes.
3. Sinon `https://purstream.wiki/` — le wiki, point d'entrée toujours connu.

Toute cible candidate passe par `normalizeTarget` : racine HTTPS
canonique uniquement (`https://<hôte DNS>/`) — schéma `http` rejeté,
identifiants intégrés, ports non standards, chemins et queries rejetés.
Une réponse HTML avec un code 200, un JSON inattendu ou une forme
périmée ne peut donc jamais devenir une redirection.

Caches :

- mémoire Edge : 60 s pour un domaine résolu, 15 s pour le fallback wiki
  (un positif arrivé à expiration n'est jamais resservi si l'amont tombe ;
  les résolutions concurrentes partagent un seul aller-retour) ;
- CDN : `s-maxage=120, stale-while-revalidate=600` sur `/api/status` ;
- navigateur : dernière URL valide 6 h dans `localStorage`, vérifiée à
  chaque ouverture. Passé 6 h, elle est ignorée et une résolution fraîche
  est exigée. Le wiki n'est jamais chargé en iframe (il l'interdit) :
  sans cache utilisable, l'écran propose un accès direct et un bouton
  « Réessayer » qui efface le cache local avant rechargement.

Comportement hors-ligne : le service worker garde le shell de la PWA
(`stale-while-revalidate`) pour que l'application installée s'ouvre
toujours ; `/api/*` n'est jamais mis en cache par le service worker.

## Installation de la PWA

### PC / Mac (Chrome, Edge, Brave)
1. Ouvrir `https://purstream-redirect.vercel.app`.
2. Cliquer sur l'icône **Installer** dans la barre d'adresse (ou menu `…` → *Installer Purstream*).

### Android (Chrome)
Menu `⋮` → **Ajouter à l'écran d'accueil** / **Installer l'application**.

### iPhone / iPad (Safari)
Bouton Partager → **Sur l'écran d'accueil**.

## Tests

```bash
npm test   # node --test : résolution, handlers, PWA, service worker, config
```

Aucune dépendance externe. Les tests simulent les pannes amont (timeout,
HTML 200, JSON inattendu, payloads périmés, formes incohérentes).

## Déploiement

Le repo est relié à Vercel : **chaque push sur `main` déclenche un
déploiement de production**. Aucune étape de build (site statique +
fonctions Edge).

```bash
npm i -g vercel
vercel --prod
```

## Structure

```
api/
  redirect.js     # redirect 307 (/direct, /go via vercel.json)
  index.js        # même redirect 307 (alias historique)
  status.js       # résolution JSON de l'URL active
lib/
  purstream.js    # API du wiki + validation stricte + cache
  handlers.js     # handlers redirect/status partagés
public/
  index.html      # PWA (shell)
  app.js          # logique PWA : résolution, cache local, secours
  app.css         # styles du shell
  sw.js           # service worker : installabilité + cache du shell
  manifest.json   # manifeste d'installation
  *.png / *.ico   # icônes
vercel.json       # rewrites /direct, /go et en-têtes (CSP, sw, manifest)
test/             # suite node --test
```
