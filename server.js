"use strict";
/* =====================================================================
   JA TERANGA BUSINESS — plateforme SaaS : chaque vendeuse crée sa boutique en ligne
   Serveur Node.js sans dépendance externe (Node >= 18).
   Données : fichiers JSON sur le volume (DATA_DIR). Photos : UPLOADS_DIR.
   ===================================================================== */
const http = require("http");
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const RACINE = __dirname;
const PUBLIC = path.join(RACINE, "public");
const DATA = process.env.DATA_DIR || path.join(RACINE, "data");
const UPLOADS = process.env.UPLOADS_DIR || path.join(DATA, "uploads");
const URL_PUBLIQUE = (process.env.URL_PUBLIQUE || "").replace(/\/+$/, "");
/* Les trois formules officielles. Tout est vérifié côté serveur. */
const FORMULES = {
  starter:  { id: "starter",  nom: "STARTER",  prix: 2500,  produits: 15,   photos: 3,  promos: false, stats: false, export: false, sansMention: false },
  business: { id: "business", nom: "BUSINESS", prix: 5000,  produits: 100,  photos: 6,  promos: true,  stats: true,  export: false, sansMention: false },
  premium:  { id: "premium",  nom: "PREMIUM",  prix: 8500, produits: 1000, photos: 10, promos: true,  stats: true,  export: true,  sansMention: true }
};
const DUREE_JOURS = 30;
const FORMULE_ESSAI = "business";
const ESSAI_JOURS = Number(process.env.ESSAI_JOURS) || 3;
const JOUR = 24 * 3600 * 1000;
const MAX_BODY = 14 * 1024 * 1024;
const MAX_IMAGE = 6 * 1024 * 1024;
const SESSION_MS = 30 * JOUR;
const RESERVES = new Set(["app", "admin", "api", "sa", "b", "u", "www", "static", "public", "icones", "boutique", "maboutique", "ja-teranga", "jateranga", "aide", "contact", "connexion", "inscription", "abonnement", "webhooks", "test"]);

fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(UPLOADS, { recursive: true });
fs.mkdirSync(path.join(DATA, "commandes"), { recursive: true });

/* ---------------------------------------------------------------------
   Stockage JSON (écriture atomique, une file d'écriture par fichier)
   --------------------------------------------------------------------- */
const DBF = path.join(DATA, "db.json");
function chargerJSON(f, defaut) { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return defaut; } }
const files = new Map();
function ecrireAtomique(f, contenu) {
  const prec = files.get(f) || Promise.resolve();
  const p = prec.then(async () => {
    const tmp = f + "." + crypto.randomBytes(4).toString("hex") + ".tmp";
    await fsp.writeFile(tmp, contenu, { mode: 0o600 });
    await fsp.rename(tmp, f);
  }).catch(e => console.error("Écriture " + path.basename(f) + " :", e.message));
  files.set(f, p);
  return p;
}
let DB = chargerJSON(DBF, null) || { vendeuses: [], boutiques: [], paiements: [], sessions: {}, config: {} };
for (const k of ["vendeuses", "boutiques", "paiements"]) if (!Array.isArray(DB[k])) DB[k] = [];
if (!DB.sessions) DB.sessions = {};
if (!DB.config) DB.config = {};
const sauverDB = () => ecrireAtomique(DBF, JSON.stringify(DB));

const cacheCmd = new Map();
const fichierCmd = bid => path.join(DATA, "commandes", bid.replace(/[^a-z0-9]/gi, "") + ".json");
function commandesDe(bid) {
  if (!cacheCmd.has(bid)) cacheCmd.set(bid, chargerJSON(fichierCmd(bid), []));
  return cacheCmd.get(bid);
}
const sauverCommandes = bid => ecrireAtomique(fichierCmd(bid), JSON.stringify(commandesDe(bid).slice(0, 5000)));

/* ---------------------------------------------------------------------
   Outils
   --------------------------------------------------------------------- */
const id = (n = 8) => crypto.randomBytes(n).toString("hex");
const txt = (v, max = 200) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
const txtLong = (v, max = 3000) => String(v == null ? "" : v).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, max);
const tel = v => txt(v, 30).replace(/[^\d+ ]/g, "");
const telIntl = t => { let d = String(t || "").replace(/\D/g, ""); if (d.length === 9) d = "221" + d; return d; };
const fcfa = v => String(Math.round(v || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " FCFA";
const emailOk = e => /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(e);
const couleurOk = c => /^#[0-9a-f]{6}$/i.test(c) ? c : "#0E9F6E";
const lienOk = u => { try { const x = new URL(u); return x.protocol === "https:" ? x.toString() : ""; } catch { return ""; } };
function slugifier(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}
function hacher(mdp, sel = id(16)) { return { sel, hash: crypto.scryptSync(String(mdp), sel, 64).toString("hex") }; }
function verifierMdp(mdp, h) {
  if (!h || !h.sel) return false;
  const a = Buffer.from(hacher(mdp, h.sel).hash, "hex"), b = Buffer.from(h.hash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function egalSur(a, b) { a = Buffer.from(String(a)); b = Buffer.from(String(b)); return a.length === b.length && crypto.timingSafeEqual(a, b); }
function urlBase(req) {
  if (URL_PUBLIQUE) return URL_PUBLIQUE;
  const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0];
  return proto + "://" + (req.headers["x-forwarded-host"] || req.headers.host);
}
function ipDe(req) { return String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim(); }
const compteurs = new Map();
function limite(cle, max, fenetreMs) {
  const t = compteurs.get(cle) || { n: 0, depuis: Date.now() };
  if (Date.now() - t.depuis > fenetreMs) { t.n = 0; t.depuis = Date.now(); }
  t.n++; compteurs.set(cle, t);
  return t.n > max;
}
setInterval(() => { const now = Date.now(); for (const [k, t] of compteurs) if (now - t.depuis > 6 * 3600 * 1000) compteurs.delete(k); }, 3600 * 1000).unref();

/* ---------------------------------------------------------------------
   Super-administratrice (propriétaire de la plateforme)
   --------------------------------------------------------------------- */
(function initSuperAdmin() {
  if (process.env.SUPERADMIN_PASSWORD) {
    // La variable ne s'applique que si elle a changé : un mot de passe modifié dans /sa reste valable après redémarrage.
    const emp = crypto.createHash("sha256").update("mb:" + process.env.SUPERADMIN_PASSWORD).digest("hex");
    if (DB.config.saEnv !== emp) { DB.config.sa = hacher(process.env.SUPERADMIN_PASSWORD); DB.config.saEnv = emp; sauverDB(); }
    return;
  }
  if (!DB.config.sa) {
    const mdp = id(6);
    DB.config.sa = hacher(mdp);
    fs.writeFileSync(path.join(DATA, "SUPERADMIN-MOT-DE-PASSE.txt"), "Mot de passe super-admin initial : " + mdp + "\n", { mode: 0o600 });
    console.log("\n  Mot de passe super-admin initial : " + mdp + "\n");
    sauverDB();
  }
})();

/* ---------------------------------------------------------------------
   Sessions (cookie HttpOnly)
   --------------------------------------------------------------------- */
function lireCookies(req) {
  const o = {};
  String(req.headers.cookie || "").split(";").forEach(c => { const i = c.indexOf("="); if (i > 0) o[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim()); });
  return o;
}
function creerSession(res, req, type, qui) {
  const jeton = id(24), h = crypto.createHash("sha256").update(jeton).digest("hex");
  DB.sessions[h] = { type, qui, exp: Date.now() + SESSION_MS };
  sauverDB();
  const secure = String(req.headers["x-forwarded-proto"] || "").startsWith("https") ? "; Secure" : "";
  res.setHeader("Set-Cookie", (type === "sa" ? "mb_sa" : "mb_s") + "=" + jeton + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=" + SESSION_MS / 1000 + secure);
}
function session(req, type) {
  const jeton = lireCookies(req)[type === "sa" ? "mb_sa" : "mb_s"]; if (!jeton) return null;
  const h = crypto.createHash("sha256").update(jeton).digest("hex"), s = DB.sessions[h];
  if (!s || s.type !== type || s.exp < Date.now()) return null;
  return { ...s, h };
}
function finirSession(req, res, type) {
  const s = session(req, type); if (s) { delete DB.sessions[s.h]; sauverDB(); }
  res.setHeader("Set-Cookie", (type === "sa" ? "mb_sa" : "mb_s") + "=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
}
setInterval(() => { let m = false; for (const [h, s] of Object.entries(DB.sessions)) if (s.exp < Date.now()) { delete DB.sessions[h]; m = true; } if (m) sauverDB(); }, 3600 * 1000).unref();

/* ---------------------------------------------------------------------
   Abonnement
   --------------------------------------------------------------------- */
const iso = t => t ? new Date(t).toISOString() : null;
function etatAbonnement(b) {
  const a = b.abonnement || {}, now = Date.now();
  const payeActif = (a.finLe || 0) > now && !!FORMULES[a.formule];
  const essai = !payeActif && (a.essaiFin || 0) > now;
  const statut = a.suspendu ? "suspendu" : payeActif ? "actif" : essai ? "essai" : "expire";
  const fin = payeActif ? a.finLe : essai ? a.essaiFin : Math.max(a.finLe || 0, a.essaiFin || 0);
  const effective = statut === "actif" ? a.formule : statut === "essai" ? FORMULE_ESSAI : null;
  return {
    actif: statut === "actif" || statut === "essai", statut,
    formule: payeActif ? a.formule : null, nomFormule: payeActif ? FORMULES[a.formule].nom : essai ? "Essai gratuit" : "Aucune",
    derniereFormule: a.formule || null,
    debut: payeActif ? iso(a.debut) : essai ? iso(a.essaiDebut || (a.essaiFin - ESSAI_JOURS * JOUR)) : null,
    fin: iso(fin), joursRestants: statut === "actif" || statut === "essai" ? Math.max(0, Math.ceil((fin - now) / JOUR)) : 0,
    droits: effective ? FORMULES[effective] : null
  };
}
const droitsDe = b => etatAbonnement(b).droits;
function journaliser(b, action, details, par) {
  if (!Array.isArray(DB.journal)) DB.journal = [];
  DB.journal.push({ id: id(6), date: new Date().toISOString(), boutiqueId: b.id, boutique: b.nom, action, details: details || "", par: par || "systeme" });
  if (DB.journal.length > 20000) DB.journal = DB.journal.slice(-20000);
}
/* Active une formule pour 30 jours. Renouvellement anticipé de la même formule : les 30 jours
   commencent à la fin de la période en cours (aucun jour perdu). Changement de formule : début immédiat. */
function activerFormule(b, formule, par, details) {
  const f = FORMULES[formule]; if (!f) throw Object.assign(new Error("Formule inconnue."), { code: 400 });
  const a = b.abonnement || (b.abonnement = {}), now = Date.now();
  let debut = now;
  if (a.formule === formule && (a.finLe || 0) > now && !a.suspendu) debut = a.finLe;
  else a.debut = now;
  a.formule = formule; a.finLe = debut + DUREE_JOURS * JOUR; a.suspendu = false;
  if (!a.debut) a.debut = now;
  journaliser(b, "activation", f.nom + " du " + new Date(debut).toISOString().slice(0, 10) + " au " + new Date(a.finLe).toISOString().slice(0, 10) + (details ? " — " + details : ""), par);
  return { debut: iso(debut), fin: iso(a.finLe) };
}
const jourFr = t => new Date(t).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Dakar" });

const LIVRAISON_DEFAUT = "Livraison disponible. La boutique vous contacte après votre commande pour fixer les frais et le délai de livraison.";
/* Migration des anciennes données (MaBoutique SN, abonnement unique à 3 000 FCFA) */
(function migrer() {
  let m = false;
  for (const b of DB.boutiques) { const a = b.abonnement || {}; if ((a.finLe || 0) > 0 && !a.formule) { a.formule = "starter"; a.debut = a.debut || Date.now(); m = true; } }
  for (const p of DB.paiements) {
    if (p.statut === "paye") { p.statut = "accepte"; p.traiteLe = p.traiteLe || p.payeLe; m = true; }
    if (!p.formule) { p.formule = "starter"; m = true; }
    if (!p.code) { p.code = p.reference || ("JT-" + id(3).toUpperCase()); m = true; }
  }
  const c = DB.config;
  if (c.numeroManuel !== undefined || c.lienManuel !== undefined) {
    c.numeroWave = c.numeroWave || c.numeroManuel || ""; c.lienWave = c.lienWave || c.lienManuel || "";
    c.titulaire = c.titulaire || c.titulaireManuel || "";
    delete c.numeroManuel; delete c.lienManuel; delete c.titulaireManuel; m = true;
  }
  // Correction demandée par la propriétaire : son Wave Business est le 78 563 13 52
  if (c.numeroWave === "75 442 53 62") { c.numeroWave = "78 563 13 52"; m = true; }
  if (!c.migrOM) { c.numeroOM = c.numeroOM || "78 563 13 52"; c.lienOM = c.lienOM || "https://qrcode.orange.sn/dcFo2OTdgq1lywp1gnsScs"; c.migrOM = 1; m = true; }
  if (c.wave) { delete c.wave; m = true; }
  if (!Array.isArray(DB.journal)) { DB.journal = []; m = true; }
  // Livraison : n'est plus présentée comme « seulement sur WhatsApp » (demande de la propriétaire)
  for (const b of DB.boutiques) if (b.livraison === "Livraison à convenir sur WhatsApp.") { b.livraison = LIVRAISON_DEFAUT; m = true; }
  // Essai gratuit ramené à ESSAI_JOURS pour toutes les boutiques (demande de la propriétaire)
  if (c.essaiMax !== ESSAI_JOURS) {
    for (const b of DB.boutiques) {
      const a = b.abonnement || {}; const debut = a.essaiDebut || Date.parse(b.creeLe) || Date.now();
      if (!a.essaiDebut) a.essaiDebut = debut;
      if ((a.essaiFin || 0) > debut + ESSAI_JOURS * JOUR) { a.essaiFin = debut + ESSAI_JOURS * JOUR; journaliser(b, "essai", "Essai gratuit ramené à " + ESSAI_JOURS + " jours", "systeme"); }
    }
    c.essaiMax = ESSAI_JOURS; m = true;
  }
  if (m) sauverDB();
})();

/* ---------------------------------------------------------------------
   Alertes e-mail aux vendeuses (FormSubmit, gratuit) + file de renvoi
   La 1re alerte vers une adresse déclenche un e-mail d'activation FormSubmit.
   --------------------------------------------------------------------- */
const FILE_ALERTES = path.join(DATA, "alertes-en-attente.json");
let FILE = chargerJSON(FILE_ALERTES, []);
const sauverFile = () => ecrireAtomique(FILE_ALERTES, JSON.stringify(FILE.slice(-500)));
async function emailDirect(destinataire, sujet, champs, base) {
  try {
    const r = await fetch("https://formsubmit.co/ajax/" + encodeURIComponent(destinataire), {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", Referer: (process.env.FORMSUBMIT_REFERER || "https://ja-teranga.up.railway.app") + "/" }, // origine déjà activée chez FormSubmit : ne pas changer (sinon nouvelle activation)
      body: JSON.stringify({ _subject: /^JA TERANGA/.test(sujet) ? sujet : "JA TERANGA BUSINESS · " + sujet, _template: "table", _captcha: "false", ...champs }), signal: AbortSignal.timeout(90000)
    });
    const j = await r.json().catch(() => ({}));
    return r.ok && String(j.success) === "true" ? { ok: true } : { ok: false, erreur: j.message || "Erreur e-mail " + r.status };
  } catch (e) { return { ok: false, erreur: e.name === "TimeoutError" || e.name === "AbortError" ? "Le service d'e-mail ne répond pas." : e.message }; }
}
async function email(destinataire, sujet, champs, base) {
  if (!emailOk(destinataire)) return { ok: false, erreur: "Adresse e-mail absente." };
  const r = await emailDirect(destinataire, sujet, champs, base);
  if (!r.ok) { FILE.push({ id: id(6), destinataire, sujet, champs, base, essais: 1, cree: Date.now(), prochain: Date.now() + 2 * 60000 }); sauverFile(); }
  return r;
}
let fileOccupee = false;
async function traiterFile() {
  if (fileOccupee || !FILE.length) return; fileOccupee = true;
  try {
    for (const a of FILE.filter(x => x.prochain <= Date.now())) {
      const r = await emailDirect(a.destinataire, a.sujet + " (renvoi)", a.champs, a.base);
      if (r.ok || Date.now() - a.cree > 48 * 3600 * 1000) FILE = FILE.filter(x => x.id !== a.id);
      else { a.essais++; a.prochain = Date.now() + Math.min(30, 2 * a.essais) * 60000; }
    }
    sauverFile();
  } finally { fileOccupee = false; }
}
setInterval(traiterFile, 60000).unref();

/* ---------------------------------------------------------------------
   Paiement Wave automatique des vendeuses (API Checkout Wave Business)
   Chaque vendeuse colle SA clé API : l'argent arrive directement sur SON compte Wave Business.
   Une commande n'est marquée payée que si l'API Wave confirme (succeeded + montant + devise).
   Les clés sont chiffrées (AES-256-GCM) sur le disque et ne sont jamais renvoyées au navigateur.
   --------------------------------------------------------------------- */
const FICHIER_CLE = path.join(DATA, ".cle-chiffrement");
const CLE_CHIFFREMENT = (() => {
  if (process.env.CLE_CHIFFREMENT) return crypto.createHash("sha256").update(process.env.CLE_CHIFFREMENT).digest();
  try { return Buffer.from(fs.readFileSync(FICHIER_CLE, "utf8").trim(), "hex"); }
  catch { const k = crypto.randomBytes(32); fs.writeFileSync(FICHIER_CLE, k.toString("hex"), { mode: 0o600 }); return k; }
})();
function chiffrer(t) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", CLE_CHIFFREMENT, iv);
  const e = Buffer.concat([c.update(String(t), "utf8"), c.final()]);
  return iv.toString("hex") + ":" + c.getAuthTag().toString("hex") + ":" + e.toString("hex");
}
function dechiffrer(t) {
  try { const [iv, tag, e] = String(t).split(":"); const d = crypto.createDecipheriv("aes-256-gcm", CLE_CHIFFREMENT, Buffer.from(iv, "hex")); d.setAuthTag(Buffer.from(tag, "hex")); return Buffer.concat([d.update(Buffer.from(e, "hex")), d.final()]).toString("utf8"); }
  catch { return ""; }
}
const WAVE_BASE = () => process.env.WAVE_API_BASE || "https://api.wave.com";
const waveAutoOk = b => !!(b.waveApi && b.waveApi.actif && b.waveApi.cle && b.wave && b.wave.actif);
async function waveVendeuse(b, methode, chemin, corps, cleBrute) {
  const cle = cleBrute || (b.waveApi && dechiffrer(b.waveApi.cle)); if (!cle) throw new Error("Clé API Wave absente.");
  const r = await fetch(WAVE_BASE() + chemin, { method: methode, headers: { Authorization: "Bearer " + cle, "Content-Type": "application/json" }, body: corps ? JSON.stringify(corps) : undefined, signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(r.status === 401 ? "Clé API Wave refusée (invalide ou révoquée)." : r.status === 403 ? "Wave refuse l'accès : vérifiez que la clé autorise l'API Checkout." : "Wave : " + (j.message || j.code || ("erreur " + r.status))); e.statut = r.status; throw e; }
  return j;
}
async function confirmerCommandeWave(b, cmd, req) {
  if (!cmd || cmd.statut !== "a_verifier" || !cmd.waveSession) return false;
  cmd.waveVerifieLe = Date.now();
  const sess = await waveVendeuse(b, "GET", "/v1/checkout/sessions/" + encodeURIComponent(cmd.waveSession));
  if (sess.payment_status === "succeeded" && Number(sess.amount) === Number(cmd.total) && sess.currency === "XOF" && (!sess.client_reference || sess.client_reference === cmd.id)) {
    cmd.statut = "paiement_recu"; cmd.majLe = new Date().toISOString();
    cmd.payeAuto = { moyen: "wave", transaction: sess.transaction_id || "", le: new Date().toISOString() };
    sauverCommandes(b.id);
    const v = DB.vendeuses.find(x => x.id === b.vendeuseId); const dest = b.emailAlertes || (v && v.email);
    if (dest && b.alertesEmail !== false) email(dest, "✅ Paiement reçu " + fcfa(cmd.total) + " — commande " + cmd.numero + " — " + cmd.client.prenom + " " + cmd.client.nom, {
      "Boutique": b.nom, "Commande": cmd.numero, "Client": cmd.client.prenom + " " + cmd.client.nom, "📞 Téléphone": cmd.client.telephone, "📍 Adresse": cmd.client.adresse,
      "Produits": cmd.articles.map(a => a.qte + " × " + a.nom).join(" | "), "Montant reçu": fcfa(cmd.total) + " sur votre Wave Business (confirmé par Wave)", "Transaction Wave": cmd.payeAuto.transaction || "—",
      "À faire": "Préparez et livrez la commande : " + (req ? urlBase(req) : URL_PUBLIQUE) + "/app#commandes"
    }, req ? urlBase(req) : URL_PUBLIQUE).catch(() => {});
    console.log("Commande " + cmd.numero + " payée (Wave auto) — " + b.nom);
    return true;
  }
  if (sess.checkout_status === "expired") { cmd.waveExpire = true; sauverCommandes(b.id); }
  return false;
}
/* Vérification de secours : commandes Wave automatiques récentes encore « à vérifier » */
setInterval(async () => {
  for (const b of DB.boutiques) {
    if (!b.waveApi || !b.waveApi.cle) continue;
    for (const cmd of commandesDe(b.id).slice(0, 50)) {
      if (cmd.statut === "a_verifier" && cmd.waveSession && !cmd.waveExpire && Date.now() - Date.parse(cmd.date) < 40 * 60000 && Date.now() - (cmd.waveVerifieLe || 0) > 90000) {
        try { await confirmerCommandeWave(b, cmd); } catch (e) { cmd.waveVerifieLe = Date.now(); }
      }
    }
  }
}, 120000).unref();
/* ---------------------------------------------------------------------
   Abonnements payés par Wave avec la clé API de la PROPRIÉTAIRE (activation automatique)
   L'abonnement n'est activé que si Wave confirme : succeeded + montant exact + XOF + référence.
   --------------------------------------------------------------------- */
const waveAboOk = () => !!(DB.config.waveApi && DB.config.waveApi.actif && DB.config.waveApi.cle);
const wavePlateforme = (methode, chemin, corps, cleBrute) => waveVendeuse(null, methode, chemin, corps, cleBrute || dechiffrer((DB.config.waveApi || {}).cle || ""));
const EN_COURS_WAVE = new Set();
async function confirmerAbonnementWave(pay, base) {
  if (!pay || pay.statut !== "wave_attente" || !pay.waveSession || EN_COURS_WAVE.has(pay.id)) return false;
  EN_COURS_WAVE.add(pay.id);
  try {
    pay.waveVerifieLe = Date.now();
    const sess = await wavePlateforme("GET", "/v1/checkout/sessions/" + encodeURIComponent(pay.waveSession));
    if (pay.statut !== "wave_attente") return false;
    if (sess.payment_status === "succeeded" && Number(sess.amount) === Number(pay.montant) && sess.currency === "XOF" && sess.client_reference === pay.id) {
      const b = DB.boutiques.find(x => x.id === pay.boutiqueId);
      pay.reference = sess.transaction_id || ("WAVE-" + pay.waveSession); pay.auto = true; pay.traiteLe = new Date().toISOString();
      if (!b) { pay.statut = "accepte"; pay.note = "Payé par Wave mais boutique supprimée"; sauverDB(); return true; }
      const v = DB.vendeuses.find(x => x.id === b.vendeuseId) || {};
      if ((b.abonnement || {}).suspendu) {
        pay.statut = "en_attente"; pay.note = "Payé par Wave (confirmé) mais boutique suspendue : à décider";
        journaliser(b, "demande", FORMULES[pay.formule].nom + " payé par Wave (trans. " + pay.reference + ") — boutique suspendue, décision admin", "wave"); sauverDB();
        return false;
      }
      pay.activation = activerFormule(b, pay.formule, "wave", "paiement Wave automatique " + pay.code + " (trans. " + pay.reference + ")");
      pay.statut = "accepte"; sauverDB();
      console.log("Abonnement " + pay.formule + " activé (Wave auto) — " + b.nom);
      if (v.email) email(b.emailAlertes || v.email, "✅ Abonnement " + FORMULES[pay.formule].nom + " activé — " + b.nom, { "Bonjour": v.prenom || "", "Formule": FORMULES[pay.formule].nom, "Montant reçu": fcfa(pay.montant) + " (confirmé par Wave)", "Transaction Wave": pay.reference, "Valable jusqu'au": jourFr(pay.activation.fin), "Votre espace": (base || URL_PUBLIQUE) + "/app#abonnement" }, base).catch(() => {});
      if (DB.config.emailAlertes) email(DB.config.emailAlertes, "💰 Abonnement payé par Wave — " + b.nom + " — " + FORMULES[pay.formule].nom + " " + fcfa(pay.montant), { "Boutique": b.nom + " (" + b.slug + ")", "Vendeuse": (v.prenom || "") + " " + (v.nom || "") + " — " + (v.telephone || ""), "Formule": FORMULES[pay.formule].nom, "Montant": fcfa(pay.montant) + " reçu sur votre Wave Business", "Transaction Wave": pay.reference, "Activé jusqu'au": jourFr(pay.activation.fin), "Info": "Activation automatique, rien à faire." }, base).catch(() => {});
      return true;
    }
    if (sess.checkout_status === "expired") { pay.statut = "wave_expire"; sauverDB(); }
    return false;
  } finally { EN_COURS_WAVE.delete(pay.id); }
}
setInterval(async () => {
  if (!DB.config.waveApi || !DB.config.waveApi.cle) return;
  for (const pay of DB.paiements.filter(x => x.statut === "wave_attente")) {
    if (Date.now() - Date.parse(pay.creeLe) > 24 * 3600 * 1000) { pay.statut = "wave_expire"; sauverDB(); continue; }
    if (Date.now() - Date.parse(pay.creeLe) < 45 * 60000 && Date.now() - (pay.waveVerifieLe || 0) > 90000) { try { await confirmerAbonnementWave(pay); } catch { pay.waveVerifieLe = Date.now(); } }
  }
}, 120000).unref();
const PAY_CACHES = new Set(["wave_attente", "wave_expire"]);
function verifierSignatureWave(brut, entete, secret) {
  const parts = String(entete || "").split(","); const t = (parts.find(x => x.startsWith("t=")) || "").slice(2);
  const v1 = parts.filter(x => x.startsWith("v1=")).map(x => x.slice(3));
  if (!t || !v1.length || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const attendu = crypto.createHmac("sha256", secret).update(t + brut).digest("hex");
  return v1.some(v => egalSur(v, attendu));
}

/* ---------------------------------------------------------------------
   HTTP : réponses, corps, fichiers
   --------------------------------------------------------------------- */
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8" };
const ENTETES = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin" };
function envoyer(res, code, obj, entetes = {}) {
  const corps = JSON.stringify(obj);
  res.writeHead(code, { ...ENTETES, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...entetes });
  res.end(corps);
}
function lireBrut(req) {
  return new Promise((ok, ko) => {
    let n = 0; const morceaux = [];
    req.on("data", c => { n += c.length; if (n > MAX_BODY) { ko(Object.assign(new Error("Fichier trop lourd (14 Mo maximum)."), { code: 413 })); req.destroy(); } else morceaux.push(c); });
    req.on("end", () => ok(Buffer.concat(morceaux).toString("utf8")));
    req.on("error", ko);
  });
}
async function lireCorps(req) { const b = await lireBrut(req); try { return b ? JSON.parse(b) : {}; } catch { throw Object.assign(new Error("Requête invalide."), { code: 400 }); } }
async function fichier(res, base, rel, cache = "public, max-age=3600") {
  const f = path.join(base, rel);
  if (!f.startsWith(base + path.sep)) { res.writeHead(404); return res.end(); }
  try {
    const st = await fsp.stat(f); if (!st.isFile()) throw 0;
    res.writeHead(200, { ...ENTETES, "Content-Type": TYPES[path.extname(f).toLowerCase()] || "application/octet-stream", "Content-Length": st.size, "Cache-Control": cache });
    fs.createReadStream(f).pipe(res);
  } catch { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); res.end("Introuvable"); }
}
const BID_PLATEFORME = "0000000000000000"; // dossier des QR de paiement de la plateforme
async function enregistrerImage(bid, dataUrl) {
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!m) throw Object.assign(new Error("Image invalide (JPG, PNG ou WEBP)."), { code: 400 });
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > MAX_IMAGE) throw Object.assign(new Error("Image trop lourde (6 Mo maximum)."), { code: 413 });
  const sig = buf.subarray(0, 12).toString("hex");
  const ext = sig.startsWith("ffd8ff") ? "jpg" : sig.startsWith("89504e47") ? "png" : (sig.startsWith("52494646") && buf.subarray(8, 12).toString() === "WEBP") ? "webp" : "";
  if (!ext) throw Object.assign(new Error("Le fichier n'est pas une image valide."), { code: 400 });
  const dir = path.join(UPLOADS, bid); await fsp.mkdir(dir, { recursive: true });
  const nom = id(6) + "." + ext; await fsp.writeFile(path.join(dir, nom), buf);
  return "/u/" + bid + "/" + nom;
}
async function supprimerImage(url) {
  const m = /^\/u\/([a-f0-9]+)\/([a-f0-9]+\.(jpg|png|webp))$/.exec(String(url || "")); if (!m) return;
  await fsp.unlink(path.join(UPLOADS, m[1], m[2])).catch(() => {});
}

/* ---------------------------------------------------------------------
   Vues publiques des objets
   --------------------------------------------------------------------- */
const STATUTS_PRODUIT = ["disponible", "bientot", "sur_commande", "rupture"];
const STATUTS_CMD = ["a_verifier", "paiement_recu", "expediee", "livree", "annulee"];
function boutiquePublique(b) {
  const d = droitsDe(b) || FORMULES.starter;
  return {
    nom: b.nom, slug: b.slug, slogan: b.slogan || "", description: b.description || "", logo: b.logo || "", couleur: b.couleur || "#0E9F6E",
    whatsapp: b.whatsapp || "", livraison: b.livraison || "", ville: b.ville || "", sansMention: !!d.sansMention,
    paiement: { numero: b.numeroPaiement || "", titulaire: b.titulaire || "", wave: { actif: !!(b.wave && b.wave.actif), lien: (b.wave && b.wave.lien) || "", auto: waveAutoOk(b) }, om: { actif: !!(b.om && b.om.actif), lien: (b.om && b.om.lien) || "" } },
    produits: (b.produits || []).filter(p => p.visible !== false).slice(0, d.produits).map(p => ({ id: p.id, nom: p.nom, prix: p.prix, prixBarre: d.promos ? (p.prixBarre || null) : null, description: p.description || "", photos: (p.photos || []).slice(0, d.photos), categorie: p.categorie || "", statut: p.statut }))
  };
}
function waveAutoPlateforme(req) {
  const w = DB.config.waveApi || {}, cle = w.cle ? dechiffrer(w.cle) : "";
  return { actif: !!w.actif && !!cle, configuree: !!cle, cleFin: cle ? "••••" + cle.slice(-4) : "", webhook: !!w.webhook, verifieeLe: w.verifieeLe || null, urlWebhook: (URL_PUBLIQUE || (req ? urlBase(req) : "")) + "/webhooks/wave/plateforme" };
}
function paiementVendeuse(x) {
  return { id: x.id, code: x.code, formule: x.formule, nomFormule: (FORMULES[x.formule] || {}).nom || x.formule, montant: x.montant, mode: x.mode, reference: x.reference, creeLe: x.creeLe, traiteLe: x.traiteLe || null, statut: x.statut, motifRefus: x.motifRefus || "", activation: x.activation || null, auto: !!x.auto };
}
function boutiquePrivee(b) {
  const { produits, waveApi, ...reste } = b;
  const w = waveApi || {}, cle = w.cle ? dechiffrer(w.cle) : "";
  return { ...reste, produits: produits || [], abonnement: etatAbonnement(b),
    waveAuto: { actif: !!w.actif, configuree: !!cle, cleFin: cle ? "••••" + cle.slice(-4) : "", webhook: !!w.webhook, verifieeLe: w.verifieeLe || null, urlWebhook: (URL_PUBLIQUE || "") + "/webhooks/wave/" + b.id } };
}
function vendeusePublique(v) { return { id: v.id, prenom: v.prenom, nom: v.nom, email: v.email, telephone: v.telephone, creeLe: v.creeLe }; }

/* ---------------------------------------------------------------------
   Pages
   --------------------------------------------------------------------- */
const gabarits = {};
async function gabarit(nom) {
  if (!gabarits[nom] || process.env.NODE_ENV !== "production") gabarits[nom] = await fsp.readFile(path.join(PUBLIC, nom), "utf8");
  return gabarits[nom];
}
const echapHtml = s => String(s || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
async function pageBoutique(req, res, slug) {
  const b = DB.boutiques.find(x => x.slug === slug);
  if (!b) { res.writeHead(404, { ...ENTETES, "Content-Type": "text/html; charset=utf-8" }); return res.end((await gabarit("introuvable.html"))); }
  const ab = etatAbonnement(b);
  const donnees = ab.actif ? boutiquePublique(b) : { nom: b.nom, slug: b.slug, logo: b.logo || "", couleur: b.couleur || "#0E9F6E", whatsapp: b.whatsapp || "", fermee: true, produits: [] };
  if (ab.actif) { b.vues = (b.vues || 0) + 1; if (b.vues % 20 === 0) sauverDB(); }
  const base = urlBase(req);
  const image = b.logo ? base + b.logo : ((b.produits || []).find(p => p.photos && p.photos[0]) || { photos: [base + "/icones/partage.png"] }).photos[0];
  const html = (await gabarit("boutique.html"))
    .replace(/\{\{TITRE\}\}/g, echapHtml(b.nom + (b.slogan ? " — " + b.slogan : "")))
    .replace(/\{\{DESCRIPTION\}\}/g, echapHtml(b.description || b.slogan || ("Boutique en ligne " + b.nom + " : commandez et payez par Wave ou Orange Money.")))
    .replace(/\{\{IMAGE\}\}/g, echapHtml(String(image).startsWith("http") ? image : base + image))
    .replace(/\{\{URL\}\}/g, echapHtml(base + "/b/" + b.slug))
    .replace(/\{\{COULEUR\}\}/g, couleurOk(b.couleur))
    .replace("<!--DONNEES-->", '<script id="donnees" type="application/json">' + JSON.stringify(donnees).replace(/</g, "\\u003c") + "</script>");
  res.writeHead(200, { ...ENTETES, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
  res.end(html);
}

/* ---------------------------------------------------------------------
   Routeur
   --------------------------------------------------------------------- */
function origineOk(req) {
  const o = req.headers.origin; if (!o) return true;
  try { const h = new URL(o).host; return h === req.headers.host || h === req.headers["x-forwarded-host"]; } catch { return false; }
}
function vendeuseConnectee(req) {
  const s = session(req, "v"); if (!s) return null;
  const v = DB.vendeuses.find(x => x.id === s.qui); if (!v) return null;
  const b = DB.boutiques.find(x => x.vendeuseId === v.id); if (!b) return null;
  return { v, b };
}

async function routeur(req, res) {
  const u = new URL(req.url, "http://x");
  const p = decodeURIComponent(u.pathname), m = req.method;

  let mt;
  /* ----- Webhook Wave de la plateforme (abonnements) ----- */
  if (m === "POST" && p === "/webhooks/wave/plateforme") {
    const brut = await lireBrut(req);
    const secret = DB.config.waveApi && DB.config.waveApi.webhook ? dechiffrer(DB.config.waveApi.webhook) : "";
    const ok = secret && (req.headers["wave-signature"] ? verifierSignatureWave(brut, req.headers["wave-signature"], secret) : String(req.headers.authorization || "").startsWith("Bearer ") && egalSur(String(req.headers.authorization).slice(7), secret));
    if (!ok) return envoyer(res, 401, { erreur: "Signature invalide" });
    envoyer(res, 200, { ok: true });
    let ev = {}; try { ev = JSON.parse(brut); } catch {}
    if (ev.type === "checkout.session.completed" && ev.data) {
      const pay = DB.paiements.find(x => x.statut === "wave_attente" && (x.waveSession === ev.data.id || x.id === ev.data.client_reference));
      if (pay) confirmerAbonnementWave(pay, urlBase(req)).catch(e => console.error("Webhook Wave plateforme :", e.message));
    }
    return;
  }
  /* ----- Webhook Wave d'une vendeuse (optionnel : la vérification marche aussi sans) ----- */
  if (m === "POST" && (mt = /^\/webhooks\/wave\/([a-f0-9]+)$/.exec(p))) {
    const brut = await lireBrut(req);
    const b = DB.boutiques.find(x => x.id === mt[1]);
    const secret = b && b.waveApi && b.waveApi.webhook ? dechiffrer(b.waveApi.webhook) : "";
    const ok = secret && (req.headers["wave-signature"] ? verifierSignatureWave(brut, req.headers["wave-signature"], secret) : String(req.headers.authorization || "").startsWith("Bearer ") && egalSur(String(req.headers.authorization).slice(7), secret));
    if (!ok) return envoyer(res, 401, { erreur: "Signature invalide" });
    envoyer(res, 200, { ok: true });
    let ev = {}; try { ev = JSON.parse(brut); } catch {}
    if (ev.type === "checkout.session.completed" && ev.data) {
      const cmd = commandesDe(b.id).find(x => x.waveSession === ev.data.id || x.id === ev.data.client_reference);
      if (cmd) confirmerCommandeWave(b, cmd, req).catch(e => console.error("Webhook Wave vendeuse :", e.message));
    }
    return;
  }

  /* =================== API publique des boutiques =================== */
  if ((mt = /^\/api\/b\/([a-z0-9-]+)\/commandes$/.exec(p)) && m === "POST") {
    if (limite("cmd:" + ipDe(req), 20, 3600 * 1000)) return envoyer(res, 429, { erreur: "Trop de commandes envoyées. Contactez la boutique sur WhatsApp." });
    const b = DB.boutiques.find(x => x.slug === mt[1]);
    if (!b || !etatAbonnement(b).actif) return envoyer(res, 404, { erreur: "Boutique indisponible." });
    const c = await lireCorps(req);
    const articles = [];
    for (const a of (Array.isArray(c.articles) ? c.articles : []).slice(0, 30)) {
      const x = (b.produits || []).filter(y => y.visible !== false).slice(0, (droitsDe(b) || FORMULES.starter).produits).find(y => y.id === a.id);
      if (!x) return envoyer(res, 400, { erreur: "Un produit n'existe plus. Rechargez la page." });
      if (!x.prix || !["disponible", "sur_commande"].includes(x.statut)) return envoyer(res, 400, { erreur: "« " + x.nom + " » n'est pas disponible." });
      const qte = Math.min(50, Math.max(1, Math.round(Number(a.qte)) || 1));
      articles.push({ id: x.id, nom: x.nom, prix: x.prix, qte, sousTotal: x.prix * qte });
    }
    if (!articles.length) return envoyer(res, 400, { erreur: "Votre commande est vide." });
    const prenom = txt(c.prenom, 60), nom = txt(c.nom, 80), telephone = tel(c.telephone), adresse = txt(c.adresse, 200);
    if (prenom.length < 2) return envoyer(res, 400, { erreur: "Indiquez votre prénom." });
    if (nom.length < 2) return envoyer(res, 400, { erreur: "Indiquez votre nom." });
    if (telephone.replace(/\D/g, "").length < 9) return envoyer(res, 400, { erreur: "Indiquez un numéro de téléphone valide." });
    if (adresse.length < 3) return envoyer(res, 400, { erreur: "Indiquez votre adresse de livraison." });
    const mode = c.mode === "wave" && b.wave && b.wave.actif ? "Wave" : c.mode === "om" && b.om && b.om.actif ? "Orange Money" : "";
    if (!mode) return envoyer(res, 400, { erreur: "Choisissez un moyen de paiement proposé par la boutique." });
    const total = articles.reduce((s, a) => s + a.sousTotal, 0), d = new Date();
    const cmd = {
      id: id(8), numero: "MB-" + d.toISOString().slice(2, 10).replace(/-/g, "") + "-" + id(2).toUpperCase(), date: d.toISOString(), statut: "a_verifier",
      client: { prenom, nom, telephone, adresse, note: txt(c.note, 300) }, articles, total, mode, jeton: id(12)
    };
    let lienWave = "";
    if (mode === "Wave" && waveAutoOk(b)) {
      const base = urlBase(req);
      try {
        const sess = await waveVendeuse(b, "POST", "/v1/checkout/sessions", { amount: String(total), currency: "XOF", client_reference: cmd.id, success_url: base + "/b/" + b.slug + "?paiement=ok", error_url: base + "/b/" + b.slug + "?paiement=echec" });
        cmd.waveSession = sess.id; lienWave = sess.wave_launch_url || "";
      } catch (e) { console.error("Wave auto (" + b.slug + ") :", e.message); }
    }
    const liste = commandesDe(b.id); liste.unshift(cmd); sauverCommandes(b.id);
    const v = DB.vendeuses.find(x => x.id === b.vendeuseId);
    const dest = b.emailAlertes || (v && v.email);
    if (dest && b.alertesEmail !== false) {
      email(dest, "🛍️ Nouvelle commande " + cmd.numero + " — " + prenom + " " + nom + " — " + telephone, {
        "Boutique": b.nom, "Commande": cmd.numero, "Client": prenom + " " + nom, "📞 Numéro à appeler": telephone, "WhatsApp du client": "https://wa.me/" + telIntl(telephone),
        "📍 Adresse": adresse, "Produits": articles.map(a => a.qte + " × " + a.nom + " — " + fcfa(a.sousTotal)).join(" | "), "Total": fcfa(total),
        "Paiement": lienWave ? "⚡ Paiement Wave automatique en cours — vous recevrez un 2e e-mail « ✅ Paiement reçu » dès que Wave confirme. Sans cet e-mail, la commande n'est pas payée." : "⏳ PAS ENCORE VÉRIFIÉ — le client a été envoyé vers " + mode + ". Vérifiez la réception dans " + mode + ", puis validez dans votre espace : " + urlBase(req) + "/app#commandes"
      }, urlBase(req)).catch(() => {});
    }
    return envoyer(res, 200, { ok: true, commande: { id: cmd.id, numero: cmd.numero, total, mode, jeton: cmd.jeton, lienWave, auto: !!lienWave } });
  }
  if ((mt = /^\/api\/b\/([a-z0-9-]+)\/commandes\/statut$/.exec(p)) && m === "POST") {
    const b = DB.boutiques.find(x => x.slug === mt[1]); if (!b) return envoyer(res, 404, { erreur: "Introuvable" });
    const c = await lireCorps(req);
    const cmd = commandesDe(b.id).find(x => x.id === String(c.id || ""));
    if (!cmd || typeof c.jeton !== "string" || !egalSur(c.jeton, cmd.jeton)) return envoyer(res, 404, { erreur: "Commande introuvable." });
    if (cmd.statut === "a_verifier" && cmd.waveSession && !cmd.waveExpire && Date.now() - (cmd.waveVerifieLe || 0) > 6000) {
      try { await confirmerCommandeWave(b, cmd, req); } catch (e) { console.error("Vérif Wave :", e.message); }
    }
    return envoyer(res, 200, { ok: true, statut: cmd.statut, numero: cmd.numero, auto: !!cmd.waveSession, payeAuto: !!cmd.payeAuto, expire: !!cmd.waveExpire });
  }

  /* =================== Comptes vendeuses =================== */
  if (m === "POST" && p === "/api/inscription") {
    if (limite("insc:" + ipDe(req), 8, 3600 * 1000)) return envoyer(res, 429, { erreur: "Trop d'inscriptions depuis cet appareil. Réessayez plus tard." });
    const c = await lireCorps(req);
    const nomB = txt(c.boutique, 60), prenom = txt(c.prenom, 60), nom = txt(c.nom, 80), mail = txt(c.email, 120).toLowerCase(), telephone = tel(c.telephone), mdp = String(c.motDePasse || "");
    let slug = slugifier(c.slug || nomB);
    if (nomB.length < 2) return envoyer(res, 400, { erreur: "Indiquez le nom de votre boutique." });
    if (prenom.length < 2) return envoyer(res, 400, { erreur: "Indiquez votre prénom." });
    if (!emailOk(mail)) return envoyer(res, 400, { erreur: "Adresse e-mail invalide." });
    if (telephone.replace(/\D/g, "").length < 9) return envoyer(res, 400, { erreur: "Numéro de téléphone invalide." });
    if (mdp.length < 8) return envoyer(res, 400, { erreur: "Le mot de passe doit contenir au moins 8 caractères." });
    if (slug.length < 3) return envoyer(res, 400, { erreur: "L'adresse de la boutique doit contenir au moins 3 lettres." });
    if (RESERVES.has(slug)) return envoyer(res, 400, { erreur: "Cette adresse est réservée, choisissez-en une autre." });
    if (DB.vendeuses.some(x => x.email === mail)) return envoyer(res, 400, { erreur: "Un compte existe déjà avec cet e-mail. Connectez-vous." });
    if (DB.boutiques.some(x => x.slug === slug)) return envoyer(res, 400, { erreur: "L'adresse « " + slug + " » est déjà prise. Choisissez-en une autre." });
    const v = { id: id(8), prenom, nom, email: mail, telephone, mdp: hacher(mdp), creeLe: new Date().toISOString() };
    const b = {
      id: id(8), vendeuseId: v.id, slug, nom: nomB, slogan: "", description: "", logo: "", couleur: "#0E9F6E", ville: "",
      whatsapp: telephone, numeroPaiement: telephone, titulaire: prenom + " " + nom, wave: { actif: true, lien: "" }, om: { actif: true, lien: "" },
      livraison: LIVRAISON_DEFAUT, emailAlertes: mail, alertesEmail: true, creeLe: new Date().toISOString(), vues: 0,
      abonnement: { essaiDebut: Date.now(), essaiFin: Date.now() + ESSAI_JOURS * JOUR, finLe: 0 }, produits: []
    };
    DB.vendeuses.push(v); DB.boutiques.push(b); sauverDB();
    creerSession(res, req, "v", v.id);
    if (DB.config.emailAlertes) email(DB.config.emailAlertes, "🆕 Nouvelle boutique — essai " + ESSAI_JOURS + " jours lancé — " + b.nom, {
      "Boutique": b.nom + " (" + urlBase(req) + "/b/" + b.slug + ")", "Vendeuse": prenom + " " + nom + " — " + telephone, "E-mail": mail,
      "Essai gratuit": FORMULES[FORMULE_ESSAI].nom + " pendant " + ESSAI_JOURS + " jours, jusqu'au " + jourFr(b.abonnement.essaiFin),
      "À savoir": "Aucun paiement pour l'instant. Vous recevrez un e-mail quand elle lancera un abonnement payant.", "Votre espace": urlBase(req) + "/sa"
    }, urlBase(req)).catch(() => {});
    return envoyer(res, 200, { ok: true });
  }
  if (m === "POST" && p === "/api/connexion") {
    if (limite("cnx:" + ipDe(req), 12, 15 * 60000)) return envoyer(res, 429, { erreur: "Trop de tentatives. Réessayez dans 15 minutes." });
    const c = await lireCorps(req);
    const v = DB.vendeuses.find(x => x.email === txt(c.email, 120).toLowerCase());
    if (!v || !verifierMdp(c.motDePasse, v.mdp)) return envoyer(res, 401, { erreur: "E-mail ou mot de passe incorrect." });
    creerSession(res, req, "v", v.id);
    return envoyer(res, 200, { ok: true });
  }
  if (m === "POST" && p === "/api/deconnexion") { finirSession(req, res, "v"); return envoyer(res, 200, { ok: true }); }

  if (p.startsWith("/api/v/")) {
    const ctx = vendeuseConnectee(req);
    if (!ctx) return envoyer(res, 401, { erreur: "Session expirée. Reconnectez-vous." });
    if (m !== "GET" && !origineOk(req)) return envoyer(res, 403, { erreur: "Origine refusée." });
    const { v, b } = ctx;
    const ab = etatAbonnement(b);

    if (m === "GET" && p === "/api/v/moi") {
      const cmds = commandesDe(b.id), debutMois = new Date(); debutMois.setDate(1); debutMois.setHours(0, 0, 0, 0);
      const valides = cmds.filter(c => ["paiement_recu", "expediee", "livree"].includes(c.statut));
      const d = ab.droits || {};
      const stats = {
        commandes: cmds.length, aVerifier: cmds.filter(c => c.statut === "a_verifier").length,
        caMois: d.stats ? valides.filter(c => new Date(c.date) >= debutMois).reduce((s, c) => s + c.total, 0) : null,
        caTotal: d.stats ? valides.reduce((s, c) => s + c.total, 0) : null, produits: (b.produits || []).length, vues: b.vues || 0
      };
      return envoyer(res, 200, {
        vendeuse: vendeusePublique(v), boutique: boutiquePrivee(b), stats,
        paiements: DB.paiements.filter(x => x.boutiqueId === b.id && !PAY_CACHES.has(x.statut)).slice().reverse().map(paiementVendeuse),
        formules: Object.values(FORMULES), dureeJours: DUREE_JOURS,
        plateforme: { essaiJours: ESSAI_JOURS, formuleEssai: FORMULE_ESSAI, titulaire: DB.config.titulaire || "",
          wave: { numero: DB.config.numeroWave || "", lien: DB.config.lienWave || "", auto: waveAboOk() }, om: { numero: DB.config.numeroOM || "", lien: DB.config.lienOM || "" } }
      });
    }
    if (m === "PUT" && p === "/api/v/boutique") {
      const c = await lireCorps(req);
      if (c.nom !== undefined) { const n = txt(c.nom, 60); if (n.length < 2) return envoyer(res, 400, { erreur: "Nom de boutique trop court." }); b.nom = n; }
      if (c.slug !== undefined && slugifier(c.slug) !== b.slug) {
        const s = slugifier(c.slug);
        if (s.length < 3 || RESERVES.has(s)) return envoyer(res, 400, { erreur: "Adresse de boutique invalide ou réservée." });
        if (DB.boutiques.some(x => x.slug === s && x.id !== b.id)) return envoyer(res, 400, { erreur: "Cette adresse est déjà prise." });
        b.slug = s;
      }
      if (c.slogan !== undefined) b.slogan = txt(c.slogan, 100);
      if (c.description !== undefined) b.description = txtLong(c.description, 1200);
      if (c.ville !== undefined) b.ville = txt(c.ville, 60);
      if (c.couleur !== undefined) b.couleur = couleurOk(c.couleur);
      if (c.whatsapp !== undefined) b.whatsapp = tel(c.whatsapp);
      if (c.numeroPaiement !== undefined) b.numeroPaiement = tel(c.numeroPaiement);
      if (c.titulaire !== undefined) b.titulaire = txt(c.titulaire, 80);
      if (c.livraison !== undefined) b.livraison = txtLong(c.livraison, 600);
      if (c.emailAlertes !== undefined) { const e = txt(c.emailAlertes, 120).toLowerCase(); if (e && !emailOk(e)) return envoyer(res, 400, { erreur: "E-mail d'alerte invalide." }); b.emailAlertes = e; }
      if (c.alertesEmail !== undefined) b.alertesEmail = !!c.alertesEmail;
      if (c.wave) b.wave = { actif: !!c.wave.actif, lien: lienOk(c.wave.lien) };
      if (c.om) b.om = { actif: !!c.om.actif, lien: lienOk(c.om.lien) };
      if (c.logo !== undefined) {
        if (c.logo === "") { await supprimerImage(b.logo); b.logo = ""; }
        else if (String(c.logo).startsWith("data:")) { const ancien = b.logo; b.logo = await enregistrerImage(b.id, c.logo); await supprimerImage(ancien); }
      }
      sauverDB();
      return envoyer(res, 200, { ok: true, boutique: boutiquePrivee(b) });
    }
    if (m === "PUT" && p === "/api/v/wave-auto") {
      if (limite("wcfg:" + b.id, 15, 3600 * 1000)) return envoyer(res, 429, { erreur: "Trop d'essais, réessayez dans une heure." });
      const c = await lireCorps(req); const w = b.waveApi || {};
      if (c.supprimer) { delete b.waveApi; sauverDB(); return envoyer(res, 200, { ok: true, boutique: boutiquePrivee(b), message: "Paiement Wave automatique désactivé et clé effacée." }); }
      const cle = typeof c.cle === "string" ? c.cle.trim() : "";
      if (cle) {
        if (!/^wave_[a-z]{2}_(prod|test|dev)_[A-Za-z0-9_\-]{10,}$/.test(cle)) return envoyer(res, 400, { erreur: "Cette clé ne ressemble pas à une clé API Wave (elle commence par wave_sn_prod_…)." });
        try { await waveVendeuse(b, "GET", "/v1/checkout/sessions/search?client_reference=verif-" + b.id, null, cle); }
        catch (e) { if (e.statut === 401 || e.statut === 403) return envoyer(res, 400, { erreur: e.message }); return envoyer(res, 502, { erreur: "Impossible de joindre Wave pour vérifier la clé. Réessayez." }); }
        w.cle = chiffrer(cle); w.verifieeLe = new Date().toISOString();
      }
      const wh = typeof c.webhook === "string" ? c.webhook.trim() : "";
      if (wh) { if (wh.length < 10) return envoyer(res, 400, { erreur: "Secret du webhook invalide." }); w.webhook = chiffrer(wh); }
      if (c.actif !== undefined) w.actif = !!c.actif && !!w.cle;
      b.waveApi = w; sauverDB();
      return envoyer(res, 200, { ok: true, boutique: boutiquePrivee(b), message: cle ? "Clé vérifiée auprès de Wave ✓" : "Enregistré ✓" });
    }
    if (m === "POST" && p === "/api/v/test-email") {
      if (limite("test:" + b.id, 5, 3600 * 1000)) return envoyer(res, 429, { erreur: "Trop d'essais, réessayez dans une heure." });
      const dest = b.emailAlertes || v.email;
      const r = await emailDirect(dest, "✅ Test — alertes commandes " + b.nom, { "Message": "Les nouvelles commandes de votre boutique arriveront ici, avec le nom et le numéro du client à appeler." }, urlBase(req));
      return envoyer(res, r.ok ? 200 : 502, r.ok ? { ok: true, message: "E-mail envoyé à " + dest + ". Si c'est le premier, ouvrez l'e-mail « Activate FormSubmit » et cliquez sur « Activate Form »." } : { erreur: r.erreur });
    }
    /* ----- Produits ----- */
    if (m === "POST" && p === "/api/v/produits") {
      if (!ab.actif) return envoyer(res, 402, { erreur: ab.statut === "suspendu" ? "Votre abonnement est suspendu. Contactez JA TERANGA BUSINESS." : "Votre abonnement est expiré : renouvelez-le pour ajouter des produits." });
      if ((b.produits || []).length >= ab.droits.produits) return envoyer(res, 402, { erreur: "Votre formule permet " + ab.droits.produits + " produits. Passez à une formule supérieure pour en ajouter plus." });
      const c = await lireCorps(req);
      const pr = await produitDepuis(b, c, {});
      b.produits.unshift(pr); sauverDB();
      return envoyer(res, 200, { ok: true, produit: pr });
    }
    if ((mt = /^\/api\/v\/produits\/([a-f0-9]+)$/.exec(p))) {
      const i = (b.produits || []).findIndex(x => x.id === mt[1]);
      if (i < 0) return envoyer(res, 404, { erreur: "Produit introuvable." });
      if (m === "PUT") {
        if (!ab.actif) return envoyer(res, 402, { erreur: "Votre abonnement n'est pas actif : renouvelez-le pour modifier vos produits." });
        const c = await lireCorps(req);
        b.produits[i] = await produitDepuis(b, c, b.produits[i]); sauverDB();
        return envoyer(res, 200, { ok: true, produit: b.produits[i] });
      }
      if (m === "DELETE") {
        const [x] = b.produits.splice(i, 1); for (const ph of x.photos || []) await supprimerImage(ph);
        sauverDB(); return envoyer(res, 200, { ok: true });
      }
    }
    if (m === "PUT" && p === "/api/v/produits-ordre") {
      const c = await lireCorps(req); const ordre = Array.isArray(c.ordre) ? c.ordre : [];
      b.produits.sort((x, y) => (ordre.indexOf(x.id) + 1 || 9999) - (ordre.indexOf(y.id) + 1 || 9999)); sauverDB();
      return envoyer(res, 200, { ok: true });
    }
    /* ----- Commandes ----- */
    if (m === "GET" && p === "/api/v/commandes") {
      return envoyer(res, 200, { commandes: commandesDe(b.id).slice(0, 500).map(({ jeton, ...c }) => c) });
    }
    if (m === "GET" && p === "/api/v/commandes.csv") {
      if (!ab.droits || !ab.droits.export) return envoyer(res, 402, { erreur: "L'export des commandes est inclus dans la formule PREMIUM." });
      const q = v => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
      const lignes = [["Numéro", "Date", "Statut", "Prénom", "Nom", "Téléphone", "Adresse", "Produits", "Total (FCFA)", "Paiement"].map(q).join(";")];
      for (const c of commandesDe(b.id)) lignes.push([c.numero, c.date.slice(0, 16).replace("T", " "), c.statut, c.client.prenom, c.client.nom, c.client.telephone, c.client.adresse, c.articles.map(a => a.qte + " x " + a.nom).join(", "), c.total, c.mode].map(q).join(";"));
      res.writeHead(200, { ...ENTETES, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="commandes-' + b.slug + '.csv"', "Cache-Control": "no-store" });
      return res.end("\ufeff" + lignes.join("\r\n"));
    }
    if ((mt = /^\/api\/v\/commandes\/([a-f0-9]+)$/.exec(p))) {
      const liste = commandesDe(b.id), c = liste.find(x => x.id === mt[1]);
      if (!c) return envoyer(res, 404, { erreur: "Commande introuvable." });
      if (m === "PATCH") {
        const corps = await lireCorps(req);
        if (corps.statut !== undefined) { if (!STATUTS_CMD.includes(corps.statut)) return envoyer(res, 400, { erreur: "Statut invalide." }); c.statut = corps.statut; c.majLe = new Date().toISOString(); }
        if (corps.noteInterne !== undefined) c.noteInterne = txt(corps.noteInterne, 500);
        sauverCommandes(b.id); return envoyer(res, 200, { ok: true });
      }
      if (m === "DELETE") { liste.splice(liste.indexOf(c), 1); sauverCommandes(b.id); return envoyer(res, 200, { ok: true }); }
    }
    /* ----- Abonnement : demande d'activation (jamais d'activation automatique) ----- */
    if (m === "POST" && p === "/api/v/abonnement/demande") {
      if (limite("dem:" + b.id, 10, 3600 * 1000)) return envoyer(res, 429, { erreur: "Trop de demandes. Réessayez plus tard." });
      if (ab.statut === "suspendu") return envoyer(res, 403, { erreur: "Votre abonnement est suspendu. Contactez JA TERANGA BUSINESS." });
      const c = await lireCorps(req);
      const f = FORMULES[c.formule]; if (!f) return envoyer(res, 400, { erreur: "Choisissez une formule." });
      const mode = c.mode === "wave" ? "wave" : c.mode === "om" ? "om" : "";
      if (!mode) return envoyer(res, 400, { erreur: "Choisissez Wave ou Orange Money." });
      if (!(mode === "wave" ? DB.config.numeroWave || DB.config.lienWave || DB.config.qrWave : DB.config.numeroOM || DB.config.lienOM || DB.config.qrOM)) return envoyer(res, 400, { erreur: "Ce moyen de paiement n'est pas encore disponible." });
      const reference = txt(c.reference, 60).toUpperCase().replace(/\s+/g, "");
      if (reference.length < 5) return envoyer(res, 400, { erreur: "Indiquez la référence de transaction (au moins 5 caractères), visible dans l'historique de votre application." });
      const numeroPayeur = tel(c.numeroPayeur);
      if (numeroPayeur.replace(/\D/g, "").length < 9) return envoyer(res, 400, { erreur: "Indiquez le numéro qui a effectué le paiement." });
      if (DB.paiements.some(x => x.boutiqueId === b.id && x.statut === "en_attente")) return envoyer(res, 400, { erreur: "Vous avez déjà une demande en cours de vérification." });
      if (DB.paiements.some(x => x.reference === reference && x.statut !== "refuse" && x.statut !== "annule")) return envoyer(res, 400, { erreur: "Cette référence de transaction a déjà été utilisée." });
      const pay = { id: id(8), code: "JT-" + new Date().toISOString().slice(2, 10).replace(/-/g, "") + "-" + id(2).toUpperCase(), boutiqueId: b.id, formule: f.id, montant: f.prix, mode, reference, numeroPayeur, creeLe: new Date().toISOString(), statut: "en_attente" };
      DB.paiements.push(pay); journaliser(b, "demande", f.nom + " — " + f.prix + " FCFA par " + (mode === "wave" ? "Wave" : "Orange Money") + " — réf. " + reference, "vendeuse"); sauverDB();
      if (DB.config.emailAlertes) email(DB.config.emailAlertes, "💳 Abonnement à vérifier — " + b.nom + " — " + f.nom + " " + fcfa(f.prix), {
        "Boutique": b.nom + " (" + b.slug + ")", "Vendeuse": v.prenom + " " + v.nom + " — " + v.telephone, "Formule": f.nom, "Montant attendu": fcfa(f.prix),
        "Moyen": mode === "wave" ? "Wave" : "Orange Money", "Référence de transaction": reference, "Payé depuis": numeroPayeur,
        "À faire": "Vérifiez dans votre application que " + fcfa(f.prix) + " est bien arrivé avec cette référence, puis acceptez ou refusez dans " + urlBase(req) + "/sa"
      }, urlBase(req)).catch(() => {});
      return envoyer(res, 200, { ok: true, paiement: paiementVendeuse(pay) });
    }
    if (m === "POST" && p === "/api/v/abonnement/wave") {
      if (!waveAboOk()) return envoyer(res, 400, { erreur: "Le paiement Wave automatique n'est pas disponible. Utilisez la méthode avec référence." });
      if (limite("aw:" + b.id, 12, 3600 * 1000)) return envoyer(res, 429, { erreur: "Trop d'essais. Réessayez plus tard." });
      if (ab.statut === "suspendu") return envoyer(res, 403, { erreur: "Votre abonnement est suspendu. Contactez JA TERANGA BUSINESS." });
      if (DB.paiements.some(x => x.boutiqueId === b.id && x.statut === "en_attente")) return envoyer(res, 400, { erreur: "Vous avez déjà une demande en cours de vérification. Annulez-la d'abord si vous n'avez pas payé." });
      const c = await lireCorps(req); const f = FORMULES[c.formule]; if (!f) return envoyer(res, 400, { erreur: "Choisissez une formule." });
      const base = urlBase(req);
      const pay = { id: id(8), code: "JT-" + new Date().toISOString().slice(2, 10).replace(/-/g, "") + "-" + id(2).toUpperCase(), boutiqueId: b.id, formule: f.id, montant: f.prix, mode: "wave", reference: "", numeroPayeur: "", creeLe: new Date().toISOString(), statut: "wave_attente" };
      let sess;
      try { sess = await wavePlateforme("POST", "/v1/checkout/sessions", { amount: String(f.prix), currency: "XOF", client_reference: pay.id, success_url: base + "/app?abo=" + pay.id + "#abonnement", error_url: base + "/app#abonnement" }); }
      catch (e) { console.error("Wave abonnement :", e.message); return envoyer(res, 502, { erreur: "Wave ne répond pas pour le moment. Réessayez ou payez avec la méthode par référence." }); }
      if (!sess || !sess.id || !sess.wave_launch_url) return envoyer(res, 502, { erreur: "Réponse Wave inattendue. Réessayez." });
      pay.waveSession = sess.id; DB.paiements.push(pay); sauverDB();
      if (DB.config.emailAlertes) email(DB.config.emailAlertes, "🚀 Abonnement lancé par Wave — " + b.nom + " — " + f.nom + " " + fcfa(f.prix), {
        "Boutique": b.nom + " (" + b.slug + ")", "Vendeuse": (v.prenom || "") + " " + (v.nom || "") + " — " + (v.telephone || ""), "Formule": f.nom, "Montant": fcfa(f.prix), "Code": pay.code,
        "État": "Paiement Wave ouvert, PAS encore payé. Vous recevrez un 2e e-mail « Abonnement payé » dès que Wave confirme (l'abonnement s'active alors tout seul).",
        "Votre espace": base + "/sa"
      }, base).catch(() => {});
      return envoyer(res, 200, { ok: true, id: pay.id, lien: sess.wave_launch_url });
    }
    if (m === "POST" && p === "/api/v/abonnement/wave/verifier") {
      const c = await lireCorps(req);
      const pay = DB.paiements.find(x => x.id === String(c.id || "") && x.boutiqueId === b.id);
      if (!pay) return envoyer(res, 404, { erreur: "Paiement introuvable." });
      if (pay.statut === "wave_attente" && Date.now() - (pay.waveVerifieLe || 0) > 4000) { try { await confirmerAbonnementWave(pay, urlBase(req)); } catch (e) { console.error("Vérif Wave abonnement :", e.message); } }
      return envoyer(res, 200, { ok: true, statut: pay.statut, paiement: paiementVendeuse(pay), abonnement: etatAbonnement(b) });
    }
    if (m === "POST" && p === "/api/v/abonnement/annuler") {
      const c = await lireCorps(req);
      const pay = DB.paiements.find(x => x.id === String(c.id || "") && x.boutiqueId === b.id && x.statut === "en_attente");
      if (!pay) return envoyer(res, 404, { erreur: "Demande introuvable." });
      pay.statut = "annule"; pay.traiteLe = new Date().toISOString(); journaliser(b, "annulation", "Demande " + pay.code + " annulée", "vendeuse"); sauverDB();
      return envoyer(res, 200, { ok: true });
    }
    if (m === "PUT" && p === "/api/v/mot-de-passe") {
      const c = await lireCorps(req);
      if (!verifierMdp(c.ancien, v.mdp)) return envoyer(res, 400, { erreur: "Mot de passe actuel incorrect." });
      if (String(c.nouveau || "").length < 8) return envoyer(res, 400, { erreur: "Le nouveau mot de passe doit contenir au moins 8 caractères." });
      v.mdp = hacher(c.nouveau); sauverDB(); return envoyer(res, 200, { ok: true });
    }
    return envoyer(res, 404, { erreur: "Route inconnue." });
  }

  /* =================== Super-admin =================== */
  if (m === "POST" && p === "/api/sa/connexion") {
    if (limite("sa:" + ipDe(req), 8, 15 * 60000)) return envoyer(res, 429, { erreur: "Trop de tentatives. Réessayez dans 15 minutes." });
    const c = await lireCorps(req);
    if (!verifierMdp(c.motDePasse, DB.config.sa)) return envoyer(res, 401, { erreur: "Mot de passe incorrect." });
    creerSession(res, req, "sa", "sa"); return envoyer(res, 200, { ok: true });
  }
  if (m === "POST" && p === "/api/sa/deconnexion") { finirSession(req, res, "sa"); return envoyer(res, 200, { ok: true }); }
  if (p.startsWith("/api/sa/")) {
    if (!session(req, "sa")) return envoyer(res, 401, { erreur: "Session expirée. Reconnectez-vous." });
    if (m !== "GET" && !origineOk(req)) return envoyer(res, 403, { erreur: "Origine refusée." });
    if (m === "GET" && p === "/api/sa/tableau") {
      const boutiques = DB.boutiques.map(b => {
        const v = DB.vendeuses.find(x => x.id === b.vendeuseId) || {};
        return { id: b.id, nom: b.nom, slug: b.slug, creeLe: b.creeLe, produits: (b.produits || []).length, commandes: commandesDe(b.id).length, vues: b.vues || 0, abonnement: etatAbonnement(b), vendeuse: { prenom: v.prenom, nom: v.nom, email: v.email, telephone: v.telephone } };
      });
      const nomB = id => (DB.boutiques.find(b => b.id === id) || {}).nom || "(boutique supprimée)";
      const paiements = DB.paiements.filter(x => !PAY_CACHES.has(x.statut)).slice().reverse().map(x => ({ ...x, boutique: nomB(x.boutiqueId), nomFormule: (FORMULES[x.formule] || {}).nom || x.formule }));
      const debutMois = new Date(); debutMois.setDate(1); debutMois.setHours(0, 0, 0, 0);
      const acceptes = DB.paiements.filter(x => x.statut === "accepte");
      const parFormule = {}; for (const f of Object.keys(FORMULES)) parFormule[f] = boutiques.filter(b => b.abonnement.formule === f).length;
      return envoyer(res, 200, {
        boutiques, paiements, journal: (DB.journal || []).slice(-1000).reverse(), formules: Object.values(FORMULES),
        stats: { boutiques: boutiques.length, actives: boutiques.filter(b => b.abonnement.statut === "actif").length, essais: boutiques.filter(b => b.abonnement.statut === "essai").length, expirees: boutiques.filter(b => b.abonnement.statut === "expire").length, suspendues: boutiques.filter(b => b.abonnement.statut === "suspendu").length, enAttente: DB.paiements.filter(x => x.statut === "en_attente").length, parFormule,
          revenusMois: acceptes.filter(x => new Date(x.traiteLe) >= debutMois).reduce((s, x) => s + x.montant, 0), revenusTotal: acceptes.reduce((s, x) => s + x.montant, 0) },
        config: { essaiJours: ESSAI_JOURS, numeroWave: DB.config.numeroWave || "", lienWave: DB.config.lienWave || "", numeroOM: DB.config.numeroOM || "", lienOM: DB.config.lienOM || "", titulaire: DB.config.titulaire || "", emailAlertes: DB.config.emailAlertes || "", qrWave: DB.config.qrWave || "", qrOM: DB.config.qrOM || "", waveAuto: waveAutoPlateforme(req) }
      });
    }
    if (m === "PUT" && p === "/api/sa/wave-auto") {
      if (limite("swcfg", 20, 3600 * 1000)) return envoyer(res, 429, { erreur: "Trop d'essais, réessayez dans une heure." });
      const c = await lireCorps(req); const w = DB.config.waveApi || {};
      if (c.supprimer) { delete DB.config.waveApi; sauverDB(); return envoyer(res, 200, { ok: true, waveAuto: waveAutoPlateforme(req), message: "Clé effacée : retour à la vérification manuelle." }); }
      const cle = typeof c.cle === "string" ? c.cle.trim() : "";
      if (cle) {
        if (!/^wave_[a-z]{2}_(prod|test|dev)_[A-Za-z0-9_\-]{10,}$/.test(cle)) return envoyer(res, 400, { erreur: "Cette clé ne ressemble pas à une clé API Wave (elle commence par wave_sn_prod_…)." });
        try { await wavePlateforme("GET", "/v1/checkout/sessions/search?client_reference=verif-plateforme", null, cle); }
        catch (e) { if (e.statut === 401 || e.statut === 403) return envoyer(res, 400, { erreur: e.message }); return envoyer(res, 502, { erreur: "Impossible de joindre Wave pour vérifier la clé. Réessayez." }); }
        w.cle = chiffrer(cle); w.verifieeLe = new Date().toISOString();
      }
      const wh = typeof c.webhook === "string" ? c.webhook.trim() : "";
      if (wh) { if (wh.length < 10) return envoyer(res, 400, { erreur: "Secret du webhook invalide." }); w.webhook = chiffrer(wh); }
      if (c.actif !== undefined) w.actif = !!c.actif && !!w.cle;
      DB.config.waveApi = w; sauverDB();
      return envoyer(res, 200, { ok: true, waveAuto: waveAutoPlateforme(req), message: cle ? "Clé vérifiée auprès de Wave ✓" : "Enregistré ✓" });
    }
    if (m === "PUT" && p === "/api/sa/config") {
      const c = await lireCorps(req);
      for (const k of ["numeroWave", "numeroOM"]) if (c[k] !== undefined) DB.config[k] = tel(c[k]);
      for (const k of ["lienWave", "lienOM"]) if (c[k] !== undefined) { const l = lienOk(c[k]); if (c[k] && !l) return envoyer(res, 400, { erreur: "Le lien doit commencer par https://" }); DB.config[k] = l; }
      if (c.titulaire !== undefined) DB.config.titulaire = txt(c.titulaire, 80);
      for (const k of ["qrWave", "qrOM"]) if (c[k] !== undefined) {
        const ancien = DB.config[k];
        if (c[k] === "") DB.config[k] = "";
        else if (String(c[k]).startsWith("data:")) DB.config[k] = await enregistrerImage(BID_PLATEFORME, c[k]);
        else continue;
        if (ancien && ancien !== DB.config[k]) await supprimerImage(ancien);
      }
      if (c.emailAlertes !== undefined) { const e = txt(c.emailAlertes, 120).toLowerCase(); if (e && !emailOk(e)) return envoyer(res, 400, { erreur: "E-mail invalide." }); DB.config.emailAlertes = e; }
      if (c.nouveauMdp) { if (String(c.nouveauMdp).length < 10) return envoyer(res, 400, { erreur: "Mot de passe : 10 caractères minimum." }); DB.config.sa = hacher(c.nouveauMdp); }
      sauverDB(); return envoyer(res, 200, { ok: true });
    }
    if ((mt = /^\/api\/sa\/paiements\/([a-f0-9]+)\/(accepter|refuser)$/.exec(p)) && m === "POST") {
      const pay = DB.paiements.find(x => x.id === mt[1]); if (!pay) return envoyer(res, 404, { erreur: "Paiement introuvable." });
      if (pay.statut !== "en_attente") return envoyer(res, 400, { erreur: "Cette demande a déjà été traitée." });
      const b = DB.boutiques.find(x => x.id === pay.boutiqueId); if (!b) return envoyer(res, 404, { erreur: "Boutique introuvable." });
      const v = DB.vendeuses.find(x => x.id === b.vendeuseId) || {};
      const c = await lireCorps(req);
      pay.traiteLe = new Date().toISOString();
      if (mt[2] === "accepter") {
        if ((b.abonnement || {}).suspendu) return envoyer(res, 400, { erreur: "Réactivez d'abord l'abonnement de cette boutique (il est suspendu)." });
        pay.activation = activerFormule(b, pay.formule, "admin", "paiement " + pay.code + " (réf. " + pay.reference + ")");
        pay.statut = "accepte"; sauverDB();
        if (v.email) email(b.emailAlertes || v.email, "✅ Abonnement " + FORMULES[pay.formule].nom + " activé — " + b.nom, { "Bonjour": v.prenom || "", "Formule": FORMULES[pay.formule].nom, "Montant reçu": fcfa(pay.montant), "Valable jusqu'au": jourFr(pay.activation.fin), "Votre espace": urlBase(req) + "/app#abonnement" }, urlBase(req)).catch(() => {});
        return envoyer(res, 200, { ok: true, activation: pay.activation });
      }
      pay.statut = "refuse"; pay.motifRefus = txt(c.motif, 200) || "Paiement introuvable";
      journaliser(b, "refus", "Demande " + pay.code + " refusée : " + pay.motifRefus, "admin"); sauverDB();
      if (v.email) email(b.emailAlertes || v.email, "❌ Demande d'abonnement refusée — " + b.nom, { "Bonjour": v.prenom || "", "Formule demandée": FORMULES[pay.formule].nom, "Référence": pay.reference, "Motif": pay.motifRefus, "Que faire ?": "Vérifiez la référence de transaction et refaites une demande depuis " + urlBase(req) + "/app#abonnement" }, urlBase(req)).catch(() => {});
      return envoyer(res, 200, { ok: true });
    }
    if ((mt = /^\/api\/sa\/boutiques\/([a-f0-9]+)\/(activer|suspendre|reactiver|supprimer)$/.exec(p)) && m === "POST") {
      const b = DB.boutiques.find(x => x.id === mt[1]); if (!b) return envoyer(res, 404, { erreur: "Boutique introuvable." });
      const a = b.abonnement || (b.abonnement = {}); const c = await lireCorps(req);
      if (mt[2] === "activer") {
        if (!FORMULES[c.formule]) return envoyer(res, 400, { erreur: "Choisissez une formule." });
        const motif = txt(c.motif, 200); if (motif.length < 3) return envoyer(res, 400, { erreur: "Indiquez le motif de l'activation manuelle (ex. paiement en espèces)." });
        const act = activerFormule(b, c.formule, "admin", "activation manuelle : " + motif);
        DB.paiements.push({ id: id(8), code: "JT-MAN-" + id(2).toUpperCase(), boutiqueId: b.id, formule: c.formule, montant: Math.max(0, Math.round(Number(c.montant)) || 0), mode: "manuel", reference: "MANUEL", numeroPayeur: "", creeLe: new Date().toISOString(), traiteLe: new Date().toISOString(), statut: "accepte", activation: act, note: motif });
      }
      if (mt[2] === "suspendre") { a.suspendu = true; journaliser(b, "suspension", txt(c.motif, 200), "admin"); }
      if (mt[2] === "reactiver") { a.suspendu = false; journaliser(b, "reactivation", "", "admin"); }
      if (mt[2] === "supprimer") {
        if (c.confirmation !== b.slug) return envoyer(res, 400, { erreur: "Tapez l'adresse exacte de la boutique pour confirmer." });
        journaliser(b, "suppression", "Boutique " + b.slug + " supprimée", "admin");
        DB.boutiques = DB.boutiques.filter(x => x.id !== b.id); DB.vendeuses = DB.vendeuses.filter(x => x.id !== b.vendeuseId);
        await fsp.rm(path.join(UPLOADS, b.id), { recursive: true, force: true }); await fsp.rm(fichierCmd(b.id), { force: true }); cacheCmd.delete(b.id);
      }
      sauverDB(); return envoyer(res, 200, { ok: true });
    }
    return envoyer(res, 404, { erreur: "Route inconnue." });
  }

  if (p.startsWith("/api/")) return envoyer(res, 404, { erreur: "Route inconnue." });

  /* =================== Pages et fichiers =================== */
  if (m !== "GET" && m !== "HEAD") { res.writeHead(405); return res.end(); }
  if ((mt = /^\/b\/([a-z0-9-]+)\/?$/.exec(p))) return pageBoutique(req, res, mt[1]);
  if (p.startsWith("/u/")) return fichier(res, UPLOADS, p.slice(3), "public, max-age=31536000, immutable");
  if (p === "/" ) return fichier(res, PUBLIC, "index.html", "no-cache");
  if (p === "/app" || p === "/app/") return fichier(res, PUBLIC, "app.html", "no-cache");
  if (p === "/sa" || p === "/sa/") return fichier(res, PUBLIC, "sa.html", "no-cache");
  if (p === "/sw.js") { res.setHeader("Service-Worker-Allowed", "/"); return fichier(res, PUBLIC, "sw.js", "no-cache"); }
  if (p === "/sante") return envoyer(res, 200, { ok: true });
  if (/^\/[a-z0-9-]+$/.test(p) && DB.boutiques.some(b => b.slug === p.slice(1))) { res.writeHead(301, { Location: "/b" + p }); return res.end(); }
  return fichier(res, PUBLIC, p.replace(/^\/+/, ""), /\.(png|jpg|webp|svg|ico)$/.test(p) ? "public, max-age=86400" : "no-cache");
}

async function produitDepuis(b, c, ancien) {
  const nom = txt(c.nom, 120); if (nom.length < 2) throw Object.assign(new Error("Indiquez le nom du produit."), { code: 400 });
  const prix = Math.round(Number(c.prix)); if (!(prix > 0) || prix > 10000000) throw Object.assign(new Error("Indiquez un prix valide en FCFA."), { code: 400 });
  const d = droitsDe(b) || FORMULES.starter;
  const prixBarre = d.promos ? (Math.round(Number(c.prixBarre)) || null) : (ancien.prixBarre || null);
  const statut = STATUTS_PRODUIT.includes(c.statut) ? c.statut : "disponible";
  let photos = [];
  const listePhotos = Array.isArray(c.photos) ? c.photos : [];
  if (listePhotos.length > d.photos) throw Object.assign(new Error("Votre formule permet " + d.photos + " photos par produit."), { code: 402 });
  for (const ph of listePhotos) {
    if (typeof ph !== "string") continue;
    if (ph.startsWith("data:")) photos.push(await enregistrerImage(b.id, ph));
    else if ((ancien.photos || []).includes(ph)) photos.push(ph);
  }
  for (const ph of ancien.photos || []) if (!photos.includes(ph)) await supprimerImage(ph);
  return { id: ancien.id || id(6), nom, prix, prixBarre: prixBarre && prixBarre > prix ? prixBarre : null, description: txtLong(c.description, 2000), categorie: txt(c.categorie, 40), statut, visible: c.visible !== false, photos, creeLe: ancien.creeLe || new Date().toISOString() };
}

http.createServer(async (req, res) => {
  try { await routeur(req, res); }
  catch (e) {
    if (!res.headersSent) envoyer(res, e.code && e.code >= 400 && e.code < 600 ? e.code : 500, { erreur: e.code ? e.message : "Erreur interne. Réessayez." });
    if (!e.code) console.error(e);
  }
}).listen(PORT, HOST, () => console.log("JA TERANGA BUSINESS en ligne sur http://" + HOST + ":" + PORT + "  —  vendeuses : /app  —  super-admin : /sa"));
// Arrêt propre lors d'une mise à jour : on écrit la base de façon synchrone puis on quitte avec le code 0
// (évite les e-mails Railway « Deployment crashed » et toute perte de la dernière modification).
function ecrireSync(f, contenu) { const tmp = f + ".arret.tmp"; fs.writeFileSync(tmp, contenu, { mode: 0o600 }); fs.renameSync(tmp, f); }
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => {
  try { ecrireSync(DBF, JSON.stringify(DB)); ecrireSync(FILE_ALERTES, JSON.stringify(FILE.slice(-500))); } catch (e) { console.error("Arrêt :", e.message); }
  process.exit(0);
});
