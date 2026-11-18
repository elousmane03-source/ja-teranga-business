# JA TERANGA BUSINESS

Plateforme (SaaS) qui permet aux vendeuses du Sénégal de créer leur boutique en ligne, installable sur téléphone (PWA), en français.

- Site : https://jateranga.com
- Espace vendeuses : https://jateranga.com/app
- Espace administratrice : https://jateranga.com/sa
- Boutiques : https://jateranga.com/b/nom-de-la-boutique

## Fonctionnement
- **Formules** (30 jours à partir de l'activation) : STARTER 2 500 FCFA · BUSINESS 5 000 FCFA · PREMIUM 8 500 FCFA. Essai gratuit 3 jours.
- **Abonnements** : paiement Wave / Orange Money avec référence vérifiée par l'administratrice, ou Wave automatique (API Wave Checkout, activation seulement si Wave confirme : succès + montant exact + XOF).
- **Boutiques** : produits, photos, panier en 3 étapes, commande avec prénom / nom / téléphone / adresse, paiement Wave ou Orange Money directement à la vendeuse (Wave automatique possible avec la clé de la vendeuse).
- **Alertes e-mail** (FormSubmit) : nouvelle boutique, abonnement lancé, à vérifier, payé ; commandes pour les vendeuses.

## Technique
- Node.js ≥ 18, **aucune dépendance** (`node server.js`).
- Fichiers : `server.js` (serveur + API), `public/` (pages : `index.html`, `app.html`, `boutique.html`, `sa.html`, `sw.js`…).
- Hébergement : Railway, volume monté sur `/data`.

## Variables d'environnement
| Nom | Rôle |
|---|---|
| `PORT` / `HOST` | ex. `8080` / `0.0.0.0` |
| `DATA_DIR` | dossier des données (ex. `/data`) |
| `UPLOADS_DIR` | dossier des photos |
| `URL_PUBLIQUE` | `https://jateranga.com` |
| `SUPERADMIN_PASSWORD` | mot de passe initial de /sa (**ne jamais le mettre dans le code**) |
| `CLE_CHIFFREMENT` | facultatif, chiffre les clés Wave sur le disque |

## Ce qui n'est PAS dans ce dépôt (volontairement)
Base de données (boutiques, commandes, abonnements), photos, mots de passe, clés API Wave, clé de chiffrement.
Ces données restent uniquement sur le volume Railway.

## Lancer en local
```bash
DATA_DIR=./data PORT=3000 SUPERADMIN_PASSWORD=un-mot-de-passe-long node server.js
```
