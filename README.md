# 📱 Purstream — PWA & redirection automatique (Vercel)

Application Web Progressive + fonctions Edge qui **redirigent toujours vers le
domaine officiel actif de Purstream**, en s'appuyant sur l'API publique de
[purstream.wiki](https://purstream.wiki/).

Le domaine officiel change régulièrement (`purstream.ad`, `purstream.la`,
`purstream.eat`…). L'application n'est donc jamais figée sur une adresse :
elle interroge le wiki à chaque lancement et se corrige toute seule.

---

## Ce que fait le repo

| Route | Rôle |
| --- | --- |
| `/` | PWA plein écran : affiche le domaine actif dans une iframe, avec cache local 6 h et correction en arrière-plan. |
| `/api/status` | JSON `{ url, domain, source, cached, checkedAt }` — URL officielle résolue. |
| `/direct` ou `/go` | Redirection HTTP **307** immédiate vers le domaine actif. |
| `/api/redirect` | Même redirection, en accès direct. |

### Résolution de l'URL

1. `https://purstream.wiki/api/server-status` → serveur `main` (s'il est `reachable`).
2. Sinon `https://purstream.wiki/api/status` → champ `domain`.
3. Sinon `https://purstream.wiki/` (le wiki, toujours en ligne).

Toutes les valeurs sont validées (`normalizeTarget`) : protocole HTTP(S), nom
d'hôte valide, URL terminée par un slash. Un ancien domaine mort ne peut donc
plus être renvoyé par erreur.

Cache :

- mémoire Edge : 4 minutes par isolate ;
- CDN : `s-maxage=120, stale-while-revalidate=600` sur `/api/status` ;
- navigateur : 6 h, corrigé dès que l'API répond.

---

## Installation de la PWA

### PC / Mac (Chrome, Edge, Brave)
1. Ouvrir `https://purstream-redirect.vercel.app`.
2. Cliquer sur l'icône **Installer** dans la barre d'adresse (ou menu `…` → *Installer Purstream*).

### Android (Chrome)
Menu `⋮` → **Ajouter à l'écran d'accueil** / **Installer l'application**.

### iPhone / iPad (Safari)
Bouton Partager → **Sur l'écran d'accueil**.

---

## Déploiement

Le repo est relié à Vercel : **chaque push sur `main` déclenche un déploiement
de production**. Aucune étape de build (site statique + fonctions Edge).

```bash
npm i -g vercel
vercel --prod
```

---

## Structure

```
api/
  index.js        # redirect 307 (alias)
  redirect.js     # redirect 307 (/direct, /go)
  status.js       # résolution JSON de l'URL active
lib/
  purstream.js    # source de vérité : API du wiki + validation + cache
public/
  index.html      # PWA
  manifest.json   # manifeste d'installation
  sw.js           # service worker (installation PWA uniquement)
  *.png / *.ico   # icônes officielles
vercel.json       # rewrites / en-têtes
```

> Le fichier `middleware.js` (reverse proxy de la SPA) a été retiré : il faisait
> échouer le déploiement Vercel et ne pouvait pas fonctionner (API sur un autre
> domaine, CORS, chemins d'assets absolus). La redirection 307 est la bonne
> approche.
