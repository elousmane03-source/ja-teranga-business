# JA TERANGA (ex-MaBoutique SN) — en ligne

- Site : https://ja-teranga.up.railway.app
- Vendeuses : /app · Boutiques : /b/<adresse> · Super-admin : /sa
- Railway : projet 830f259d…, service ja-teranga 5d74a3f6-2331-4f8a-bc38-9a961403c11f, volume a85d9145 (/data), domaine 3a992558 (port 8080)
- Variables : PORT=8080, HOST, DATA_DIR=/data, UPLOADS_DIR=/data/uploads, NODE_ENV=production, URL_PUBLIQUE, SUPERADMIN_PASSWORD (initial dans .sa-initial)
- Paiement abonnement : Wave 78 563 13 52 (corrigé automatiquement par migration au déploiement 4c3b4281) ; OM 78 563 13 52. Mot de passe SA changé par elle (plus d'accès de mon côté) + lien Wave Business M_sn_atrj2oLtY7o4, alertes ndiayejamorant12@gmail.com

## Journal
- 2026-11-17 : 1er déploiement 9c7d991f SUCCESS
- Renommage en JA TERANGA (textes, icônes « JA », domaine ja-teranga.up.railway.app ; l'ancien domaine maboutique-sn ne répond plus) — déploiement 8e63e5aa SUCCESS. Sauvegarde : sauvegardes/avant-ja-teranga/
- Elle corrige : son Wave Business = 78 563 13 52. Modification impossible de mon côté (mot de passe super-admin changé par elle) → guidée pour le faire dans /sa.
- Système d'abonnement officiel : formules STARTER 2 500 / BUSINESS 5 000 / PREMIUM 10 000 FCFA, 30 jours dès l'activation ; demande avec référence de transaction (Wave ou OM), validation uniquement par l'admin ; suspension/activation manuelle ; historique + journal. Wave Checkout automatique retiré. Migration : numéro Wave 75 442 53 62 → 78 563 13 52, OM 78 563 13 52 + lien qrcode.orange.sn. Déploiement 4c3b4281 SUCCESS. Sauvegarde : sauvegardes/avant-formules/
- Essai gratuit ramené à 3 jours (nouvelles inscriptions) — déploiement 6c2aa387-5cb9-4195-ab65-943d1a6a79b1
- Nom « JA TERANGA BUSINESS » + essais existants ramenés à 3 jours (migration) — déploiement 5018fb74-269c-43d2-ac32-ab83a00fedeb. Sauvegarde : sauvegardes/avant-business/

## 2026-10-20 — Deploy c12e2163 (SUCCESS) : boutiques animées + Wave automatique par vendeuse
- Boutique publique /b/<slug> : animations (entrée, cartes en cascade, catégories, envol panier, feuilles du bas, confettis au paiement confirmé), prix barré + badge -%.
- Paiement Wave automatique : chaque vendeuse colle SA clé API Wave Business dans /app → Réglages. Clé chiffrée (AES-256-GCM), jamais renvoyée au navigateur.
  Commande Wave → session Wave Checkout → l'argent va sur le compte Wave de la vendeuse → statut « Paiement reçu » automatique (montant + devise vérifiés).
  Webhook facultatif : /webhooks/wave/<idBoutique> (signing secret wave_sn_WHS_…). Vérification de secours toutes les 120 s.
- Orange Money : reste manuel (API marchande OM = contrat Sonatel, RCCM/NINEA).
- Testé en local avec un faux serveur Wave : clé invalide refusée, paiement auto OK, webhook à signature fausse → 401, OM manuel.

## 2026-10-20 — Deploy 53e32428 (SUCCESS) : abonnements payés par Wave, activation automatique
- /sa → Configuration → « ⚡ Abonnements payés par Wave » : la propriétaire colle SA clé API Wave Business (chiffrée, jamais réaffichée).
- /app → Abonnement → Wave → « Payer X FCFA avec Wave » → session Wave Checkout → retour /app?abo=<id> → formule activée automatiquement
  seulement si Wave confirme succeeded + montant exact + XOF + client_reference. E-mails vendeuse + propriétaire.
- Webhook facultatif : https://ja-teranga.up.railway.app/webhooks/wave/plateforme (signing secret). Vérif de secours toutes les 120 s.
- Méthode manuelle (référence + validation admin) et Orange Money inchangées. Sessions non payées masquées (wave_attente/wave_expire).
- Testé en local (faux Wave) : mauvaise clé refusée, activation OK, montant falsifié refusé, expiré, webhook idempotent (pas de double activation), signature fausse 401.

## 2026-10-20 — Deploy 844f2953-849f-452e-908c-1f575525d8c9 : exemple e-mail neutre (Ex. awa.diop@gmail.com), « Sérum éclat » → « Sérum visage » sur l accueil. Aucune référence Éclat Duo dans JA TERANGA.

## 2026-10-20 — Deploy 52906992-6289-4364-ad0c-d95d22a0ec60 : QR de paiement des abonnements
- /sa → Configuration : ajouter/changer/retirer le QR Wave et le QR Orange Money (lu par jsQR, remplit le lien s il est vide).
- /app → Abonnement : le QR s affiche (scannable) + bouton « Enregistrer le QR » + boutons Wave/OM avec les vrais logos.
- Boutiques publiques : vrais logos Wave et Orange Money sur les boutons de paiement.

## 2026-10-20 — Deploy a79e8a38-fe76-4610-a0b6-a62eb1fee1cd : PREMIUM = 8 500 FCFA / 30 jours (correction de la propriétaire, remplace 7 500 du deploy b7f7ae97).

## 2026-11-17 — Deploy 1e877e7a-4ebd-44b9-86ac-26865930ca7a : boutique vendeuse « pro » + abonnement sans QR
- /b/<slug> : barre du haut fixe (logo, nom, ville, panier), présentation, garanties avec icônes (plus d emojis), recherche, tri par prix, catégories, cartes produits épurées (dispo en premier), barre panier avec total, pied de page complet (contact, logos paiement, livraison, ©).
- /app → Abonnement : le QR n est plus montré aux vendeuses ; gros boutons « Payer X avec Wave / Orange Money » qui ouvrent directement l application (montant pré-rempli pour Wave). Les QR ne sont plus envoyés par /api/v/moi.

## 2026-11-17 — Deploy 72facbe5-d613-4725-9109-f00186125008 : livraison plus « seulement WhatsApp »
- Texte par défaut : « Livraison disponible. La boutique vous contacte après votre commande pour fixer les frais et le délai de livraison. » (migration auto des boutiques qui avaient l ancien texte par défaut).
- Carte Service client : « Par appel ou WhatsApp ». Nouvel exemple dans Réglages.

## 2026-11-17 — Deploy 7ceaeb00-e458-4310-bbc6-a7f828d7b8a7 (SUCCESS) : panier refait + nouveau cadre d'accueil (sw jt-v13)
- Accueil boutique : bannière couleur statique + logo qui chevauche, nom, ville / nb produits / livraison, boutons. Rien d'animé derrière le logo.
- Cartes : « Commander » + bouton panier (ajout sans quitter la page, toast « Ajouté au panier »).
- Panier en 3 étapes : 1. Panier (prix unitaire, +/−, corbeille, sous-total, Continuer / Valider) → 2. Informations (récap + Modifier) → 3. Paiement.
- « Commander » sur une carte = va directement aux informations. Barre du bas = « Voir le panier ».
- Test local Playwright 390/360/1366 px : 0 erreur JS, pas de débordement. Live : / /app /sa 200, /b/inexistant 404.


## 2026-11-17 — Domaine jateranga.com préparé dans Railway (PAS encore acheté)
- RDAP jateranga.com = 404 (libre ce jour) ; Railway customDomainAvailable = true.
- customDomainCreate id c0acaf91-ee2f-4bd8-b450-b4e91c88106c sur service ja-teranga (5d74a3f6).
- DNS à créer chez le registrar : @ CNAME/ALIAS → mm0vnzxj.up.railway.app ; TXT _railway-verify → railway-verify=71e2b168e724c62f1cf28bd15e1d6af94da3d4e78bf12e810ea4fe8d7d760ebf
- Après vérification + certificat : passer URL_PUBLIQUE à https://jateranga.com puis redeploy (retours Wave).

## 2026-11-17 — Deploy c0e9be3f-1f2f-4aea-b00e-255dcf82e3f1 (SUCCESS) : alertes e-mail abonnements
- Nouveaux e-mails à la propriétaire (config emailAlertes de /sa) : « 🆕 Nouvelle boutique — essai 3 jours lancé » et « 🚀 Abonnement lancé par Wave » (avant paiement). Existaient déjà : « 💳 Abonnement à vérifier » (référence) et « 💰 Abonnement payé par Wave ».
- Tous les sujets commencent par « JA TERANGA BUSINESS · » (filtre Gmail facile).
- Arrêt propre SIGTERM (écriture synchrone de la base + exit 0) pour stopper les e-mails Railway « Deployment crashed » à chaque mise à jour.
- Constat Gmail : l'alerte PREMIUM 8 500 (19:02) était dans le SPAM → remise en boîte de réception (étoile). Activation FormSubmit envoyée aussi à « ndiayejamoranr12@gmail.com » (faute de frappe probable dans l'e-mail de la boutique Éclat duo sur JA TERANGA).
- Test local avec fetch simulé : 2 nouveaux e-mails OK, arrêt SIGTERM propre, base conservée. Sauvegarde : sauvegardes/avant-alertes/server.js

## 2026-11-18 — jateranga.com ACHETÉ par la propriétaire chez Namecheap (RDAP : enregistré 2026-11-18T00:05Z, expire 2027-11-18, NS registrar-servers.com). En attente des 2 enregistrements DNS (ALIAS @ + TXT _railway-verify).

## 2026-11-18 — jateranga.com EN SERVICE + Deploy 7af8cabe-2f0f-478f-8ceb-7b695a1e22da (SUCCESS)
- DNS Namecheap : ALIAS @ → mm0vnzxj.up.railway.app ; TXT _railway-verify OK (corrigé après « : », « verify= », « vrailway-erify= »). MX privateemail ajoutés par Namecheap (Expand Email essai 1 mois → couper l'auto-renew).
- Railway : verified=true, certificat VALID. https://jateranga.com / /app /sa /b/eclat-duo = 200. L'ancienne adresse ja-teranga.up.railway.app reste active.
- Variable URL_PUBLIQUE = https://jateranga.com (liens e-mails, retours Wave, URL webhook affichée dans /sa).
- server.js : Referer FormSubmit figé sur https://ja-teranga.up.railway.app (origine déjà activée) → pas de nouvelle activation des alertes.
- Propagation DNS : quelques résolveurs renvoyaient encore 162.255.119.139 (ancienne redirection parking Namecheap) quelques minutes.
- Deploy 3affc1a9-3b93-41b2-8da6-f2a2cee7571a (SUCCESS) : ajout railway.json (startCommand) — ignoré, Railway lance encore « npm start » ; l'e-mail « Deployment crashed » vient de npm qui reçoit SIGTERM (le site ne plante pas). startCommand « node server.js » réglé via serviceInstanceUpdate → effectif au PROCHAIN deploy (à vérifier : plus de « > node server.js » npm dans les logs).
