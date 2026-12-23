/* eslint-disable no-irregular-whitespace */
// /api/invoice.js — Serverless function that returns a printable HTML invoice
// Auth: token éphémère signé HMAC-SHA256 (via /api/missions action generate_invoice_token)
//       Valide 30 min — jamais le JWT Supabase en clair dans l'URL

import crypto from "crypto";
import { partHoraire, montantsDeCloture } from "./_cloture.js";
import { dureeTexte } from "./_temps.js";
import { assurerAvoir, lireAvoirs } from "./_avoirs.js";

function escHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** « 12 rue X, 75003 Paris » — vide si rien n'est connu. */
export function adressePostale(p) {
  const rue = String(p?.adresse || "").trim();
  const cpVille = [p?.code_postal, p?.ville].map(v => String(v || "").trim()).filter(Boolean).join(" ");
  return [rue, cpVille].filter(Boolean).join(", ");
}

/**
 * L'adresse du client sur la facture : celle de son profil, sinon celle de la
 * prestation. Depuis l'inscription en deux étapes (19/12/2026), le client ne donne
 * plus d'adresse à l'inscription mais à la réservation : son profil reste vide, et
 * la facture — archivée telle quelle à sa première émission — partait sans adresse
 * client, mention pourtant obligatoire (relecture du 20/12/2026).
 *
 * Deux garde-fous (relecture du 21/12/2026) :
 *   - un profil sans rue (ville ou code postal seuls) ne suffit pas : l'adresse
 *     complète de la prestation est préférée ;
 *   - une prestation déclarée chez un tiers (CGPS art. 10B) a lieu chez le client
 *     du client : son adresse n'est PAS celle du client, elle n'est jamais reprise.
 */
export function adresseDuClient(profil, mission) {
  const duProfil = adressePostale(profil);
  if (String(profil?.adresse || "").trim()) return duProfil;
  const declaration = mission?.tiers_declaration;
  const chezUnTiers = !!declaration && declaration.lieu !== "etablissement_propre";
  if (chezUnTiers || !String(mission?.adresse || "").trim()) return duProfil;
  return adressePostale({ adresse: mission.adresse, ville: mission.ville });
}

/**
 * La série de factures d'UN prestataire (16/11/2026). Chaque prestataire est
 * l'émetteur de ses factures : sa numérotation doit être continue, sans trou
 * (art. 242 nonies A, annexe II au CGI). Une série unique pour toute la
 * plateforme y laissait des trous — les numéros des autres. Préfixe stable tiré
 * de son identifiant : `FAC-3F2A9C1B04E2-000001`. Douze caractères, non huit :
 * deux prestataires au même début d'identifiant partageraient une série — et
 * ses trous (relecture du 17/11/2026, aucune facture émise avec huit).
 */
export function prefixeSerie(prestataireId) {
  const code = String(prestataireId || "").replace(/-/g, "").slice(0, 12).toUpperCase();
  return /^[0-9A-F]{12}$/.test(code) ? `FAC-${code}-` : null;
}

/** Le numéro qui suit le plus grand déjà émis dans la série, ou le premier. */
export function numeroSuivant(prefixe, emis) {
  let max = 0;
  for (const n of emis || []) {
    const s = String(n || "");
    if (!s.startsWith(prefixe)) continue;
    const v = Number(s.slice(prefixe.length));
    if (Number.isInteger(v) && v > max) max = v;
  }
  return `${prefixe}${String(max + 1).padStart(6, "0")}`;
}

function verifyInvoiceToken(token, missionId, secret) {
  if (!token || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [userId, tokenMissionId, expStr, sig] = parts;
  if (tokenMissionId !== missionId) return null;
  const exp = parseInt(expStr, 10);
  if (isNaN(exp) || Math.floor(Date.now() / 1000) > exp) return null;
  const data2sign = `${userId}.${tokenMissionId}.${expStr}`;
  const expected = crypto.createHmac("sha256", secret).update(data2sign).digest("hex");
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(expected, "hex"))) return null;
  } catch { return null; }
  return userId;
}

export default async function handler(req, res) {
  const supabaseUrl = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
  const boSecret = (process.env.BO_SESSION_SECRET || "").replace(/\s/g, "");

  if (!supabaseUrl || !serviceRoleKey || !boSecret) {
    return res.status(500).send("<h1>Configuration serveur manquante</h1>");
  }

  const { mission_id, token, mois } = req.query;

  // Toutes les factures d'un mois, dans un seul document (demande d'Alexandre du
  // 04/10/2026) : client et prestataire les sortaient une par une, prestation
  // par prestation. Le lien est signé pour ce mois et cet appelant seulement.
  if (mois !== undefined) return facturesDuMois(req, res, { mois, token, supabaseUrl, serviceRoleKey, boSecret });

  if (!mission_id || typeof mission_id !== "string" || !/^[0-9a-f-]{36}$/i.test(mission_id)) {
    return res.status(400).send("<h1>mission_id invalide</h1>");
  }

  // Verify signed ephemeral token (not the raw JWT — never put JWTs in URLs)
  const userId = verifyInvoiceToken(token, mission_id, boSecret);
  if (!userId) {
    return res.status(401).send(`<!DOCTYPE html><html><body style="font-family:sans-serif;padding:40px;background:#0A1628;color:#E8EAF0"><h2>Lien expiré ou invalide</h2><p>Le lien de facture est valable 30 minutes. <a href="/" style="color:#7C6FE0">Retourner à l'application</a> pour en générer un nouveau.</p></body></html>`);
  }

  // Fetch mission from Supabase
  const missionRes = await fetch(
    `${supabaseUrl}/rest/v1/missions?id=eq.${encodeURIComponent(mission_id)}&select=*`,
    {
      headers: {
        "apikey": serviceRoleKey,
        "Authorization": `Bearer ${serviceRoleKey}`,
        "Accept": "application/json",
      },
    }
  );
  if (!missionRes.ok) {
    return res.status(500).send("<h1>Erreur lors de la récupération de la prestation</h1>");
  }
  const missions = await missionRes.json();
  const mission = missions[0];

  if (!mission) {
    return res.status(404).send("<h1>Prestation introuvable</h1>");
  }

  // Double-check ownership (userId extracted from signed token)
  if (mission.client_id !== userId && mission.prestataire_id !== userId) {
    return res.status(403).send("<h1>Accès interdit</h1>");
  }

  const r = await produireFacture(mission, userId, { supabaseUrl, serviceRoleKey });
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.status(r.statut).send(r.html);
}

const NOMS_MOIS = ["janvier","février","mars","avril","mai","juin","juillet","août","septembre","octobre","novembre","décembre"];
const pageSimple = (titre, texte) => `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8">`
  + `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escHtml(titre)}</title></head>`
  + `<body style="font-family:sans-serif;padding:40px;background:#0A1628;color:#E8EAF0"><h2>${escHtml(titre)}</h2>`
  + `<p>${texte}</p><p><a href="/" style="color:#7C6FE0">Retourner à l'application</a></p></body></html>`;

async function facturesDuMois(req, res, { mois, token, supabaseUrl, serviceRoleKey, boSecret }) {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (typeof mois !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(mois)) {
    return res.status(400).send(pageSimple("Mois invalide", "Le mois demandé n'est pas lisible."));
  }
  const userId = verifyInvoiceToken(token, `mois-${mois}`, boSecret);
  if (!userId) {
    return res.status(401).send(pageSimple("Lien expiré ou invalide", "Le lien est valable 30 minutes : retournez à l'application pour en générer un nouveau."));
  }
  const [an, m] = mois.split("-").map(Number);
  const debut = `${mois}-01`;
  const fin = m === 12 ? `${an + 1}-01-01` : `${an}-${String(m + 1).padStart(2, "0")}-01`;
  const libelleMois = `${NOMS_MOIS[m - 1]} ${an}`;

  // Celles de l'appelant (client OU prestataire), réalisées ou déjà numérotées,
  // dont la prestation a eu lieu dans le mois — la même règle que pour une
  // facture seule.
  const hdrs = { "apikey": serviceRoleKey, "Authorization": `Bearer ${serviceRoleKey}`, "Accept": "application/json" };
  // `date` est NULLE sur une prestation de plusieurs jours, qui porte
  // `date_debut` : un filtre sur `date` seule l'écartait du document, sans le
  // dire (relecture du 05/10/2026). Même parade que la clôture automatique.
  const filtre = `and=(or(client_id.eq.${userId},prestataire_id.eq.${userId}),`
    + `or(status.eq.completed,invoice_number.not.is.null),`
    + `or(and(date.gte.${debut},date.lt.${fin}),and(date.is.null,date_debut.gte.${debut},date_debut.lt.${fin})))`
    + `&order=id.asc&limit=501`;
  const lr = await fetch(`${supabaseUrl}/rest/v1/missions?${filtre}&select=*`, { headers: hdrs });
  const liste = await lr.json().catch(() => null);
  if (!lr.ok || !Array.isArray(liste)) {
    console.error(`[invoice/mois] prestations de ${userId} illisibles pour ${mois} (${lr.status})`);
    return res.status(500).send(pageSimple("Factures indisponibles", "Vos prestations n'ont pas pu être lues. Réessayez dans un instant."));
  }
  if (liste.length === 0) {
    return res.status(200).send(pageSimple(`Aucune facture en ${libelleMois}`, "Aucune prestation réalisée ce mois-ci n'a donné lieu à une facture."));
  }
  // Tri par JOUR de prestation, quel que soit le champ qui le porte : `date`,
  // ou `date_debut` pour une prestation de plusieurs jours (date nulle).
  // PostgREST ne sait pas trier sur l'un OU l'autre : `date.asc.nullslast`
  // rejetait toutes les prestations de plusieurs jours en fin de liste — elles
  // recevaient leur numéro après celles de la fin du mois, et le plafond les
  // écartait en premier (relecture du 06/10/2026).
  liste.sort((a, b) => {
    const ja = String(a.date || a.date_debut || "").slice(0, 10);
    const jb = String(b.date || b.date_debut || "").slice(0, 10);
    return ja < jb ? -1 : ja > jb ? 1 : String(a.id).localeCompare(String(b.id));
  });
  const tronque = liste.length > 100;
  const missions = liste.slice(0, 100);

  // Les factures déjà numérotées, par lots de quatre : chaque facture interroge
  // la base plusieurs fois. Celles qui attendent leur numéro, UNE PAR UNE : en
  // parallèle, elles se disputaient le compteur (trois tentatives chacune), et
  // dans chaque lot l'une échouait presque à coup sûr — sans compter un ordre
  // de numérotation livré au hasard (relecture du 05/10/2026).
  const rendre = (mi) => produireFacture(mi, userId, { supabaseUrl, serviceRoleKey })
    .catch(e => { console.error(`[invoice/mois] facture ${mi.id} :`, e.message); return { statut: 500, html: "" }; });
  const parId = new Map();
  const numerotees = missions.filter(mi => mi.invoice_number);
  for (let i = 0; i < numerotees.length; i += 4) {
    const lot = numerotees.slice(i, i + 4);
    const r = await Promise.all(lot.map(rendre));
    lot.forEach((mi, k) => parId.set(mi.id, r[k]));
  }
  for (const mi of missions.filter(mi => !mi.invoice_number)) parId.set(mi.id, await rendre(mi));
  const rendus = missions.map(mi => parId.get(mi.id));
  const reussies = rendus.filter(r => r.statut === 200 && r.html.includes('<div class="page">'));
  const echecs = rendus.length - reussies.length;
  if (echecs) console.error(`[invoice/mois] ${echecs} facture(s) non éditée(s) pour ${userId} en ${mois}`);
  if (reussies.length === 0) {
    return res.status(503).send(pageSimple("Factures indisponibles", "Aucune facture n'a pu être éditée. Réessayez dans un instant, ou ouvrez-les une à une depuis vos prestations."));
  }

  // Assemblage : l'en-tête et les styles de la première, puis le corps de
  // chacune — sans ses boutons —, une par page à l'impression.
  const premiere = reussies[0].html;
  const tete = premiere.slice(0, premiere.indexOf("<body>")).replace("</style>",
    "    .facture-du-mois { page-break-after: always; break-after: page; margin-bottom: 28px; }\n"
    + "    .facture-du-mois:last-of-type { page-break-after: auto; break-after: auto; }\n"
    + "    .bandeau-mois { max-width: 700px; margin: 0 auto 18px; color: #E8EAF0; font-family: inherit; }\n"
    + "    @media print { .bandeau-mois { display: none !important; } }\n  </style>");
  const script = premiere.slice(premiere.indexOf("<script>"), premiere.indexOf("</script>") + "</script>".length);
  const corps = reussies.map(r => {
    const a = r.html.indexOf('<div class="page">');
    const b = r.html.indexOf('<button class="print-btn"', a);
    return `<div class="facture-du-mois">${r.html.slice(a, b)}</div></div>`;
  }).join("\n");
  const avis = [
    tronque ? "Seules les 100 premières factures du mois sont réunies ici ; ouvrez les suivantes depuis vos prestations." : "",
    echecs ? `${echecs} facture(s) n'ont pas pu être éditées : ouvrez-les depuis la prestation concernée.` : "",
  ].filter(Boolean).map(t => `<p style="color:#F0B429;font-size:13px">${escHtml(t)}</p>`).join("");

  const html = `${tete}<body>
  <div class="bandeau-mois">
    <h2 style="margin:0 0 6px">Vos factures — ${escHtml(libelleMois)}</h2>
    <p style="margin:0 0 12px;color:#9BA0BA;font-size:13px">${reussies.length} document(s), un par page à l'impression.</p>
    ${avis}
    <button class="print-btn" onclick="window.print()">🖨️ Imprimer / Télécharger toutes en PDF</button>
    <button class="retour-btn" onclick="retourApplication()">← Retour à l'application</button>
  </div>
  ${corps}
  ${script}
</body>
</html>`;
  return res.status(200).send(html);
}

// Un avoir, rendu sous la facture qu'il corrige, sur sa propre page à
// l'impression. Il reprend les parties de la facture archivée : un avoir
// corrige une facture telle qu'elle a été émise.
const eurAvoir = (x) => Math.abs(Number(x) || 0).toFixed(2).replace(".", ",");
const dateCourte = (iso) => {
  const d = iso ? new Date(iso) : null;
  return d && !isNaN(d.getTime()) ? d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Paris" }) : "";
};
export function blocAvoir(av, f = {}) {
  const c = av?.contenu || {};
  const presta = c.prestataire || {};
  const client = c.client || {};
  const tva = Math.abs(Number(av?.montant_tva) || 0);
  const factureNum = c.facture?.numero || f.invoiceNum || "";
  const factureLe = dateCourte(c.facture?.emise_le) || f.issueDate || "";
  return `
    <div class="card" style="page-break-before:always;break-before:page;margin-top:28px">
      <div class="header" style="margin-bottom:14px">
        <div>
          <div class="logo">${escHtml(presta.societe || presta.nom || f.prestaCompany || f.prestaName || "Prestataire")}</div>
          <div class="logo-sub">Prestataire indépendant${(presta.siret || f.prestaSiret) ? ` · SIRET ${escHtml(presta.siret || f.prestaSiret)}` : ""}</div>
        </div>
        <div class="invoice-meta">
          <div class="invoice-label">Avoir</div>
          <div class="invoice-num">${escHtml(av?.numero || "")}</div>
          <div class="invoice-date">Émis le ${escHtml(dateCourte(av?.emise_le || c.emise_le))}</div>
        </div>
      </div>
      <div class="section-title">Avoir sur la facture ${escHtml(factureNum)}${factureLe ? ` du ${escHtml(factureLe)}` : ""}</div>
      <div class="line-item">
        <div class="line-desc">
          <div class="line-desc-main">${escHtml(c.motif || "Remboursement de la prestation")}</div>
          <div class="line-desc-detail">Client : ${escHtml(client.nom || f.clientName || "—")}${(client.societe || f.clientCompany) ? ` — ${escHtml(client.societe || f.clientCompany)}` : ""}</div>
          ${c.prestation?.metier ? `<div class="line-desc-detail">Prestation : ${escHtml(c.prestation.metier)}${c.prestation.date ? ` du ${escHtml(c.prestation.date)}` : ""}</div>` : ""}
        </div>
        <div class="line-amount">−${escHtml(eurAvoir(av?.montant_ht))} €</div>
      </div>
      <div class="totals">
        <div class="total-row">
          <span class="total-row-label">Total HT</span>
          <span class="total-row-value">−${escHtml(eurAvoir(av?.montant_ht))} €</span>
        </div>
        <div class="total-row">
          <span class="total-row-label">TVA</span>
          <span class="total-row-value">${tva > 0 ? `−${escHtml(eurAvoir(tva))} €` : "0,00 €"}</span>
        </div>
        <div class="total-row total-ttc">
          <span class="total-row-label">Total de l'avoir</span>
          <span class="total-row-value">−${escHtml(eurAvoir(av?.montant_ttc))} €</span>
        </div>
      </div>
      <div class="legal">
        ${c.total ? "Cet avoir annule intégralement la facture citée." : "Cet avoir annule partiellement la facture citée, à hauteur du montant ci-dessus."}
        <br/>Avoir établi par le mandataire de facturation du prestataire, en son nom et pour son compte, en vertu du mandat qu'il a accepté (art. 289, I-2 du CGI).
      </div>
    </div>`;
}

// Le rendu d'UNE facture, partagé par la facture seule et par l'export du mois.
// Renvoie { statut, html } au lieu d'écrire la réponse : l'export assemble
// plusieurs factures dans un même document (04/10/2026).
async function produireFacture(mission, userId, { supabaseUrl, serviceRoleKey }) {
  const mission_id = mission.id;
  const rendu = (statut, html) => ({ statut, html });
  // Une facture ne s'édite que pour une prestation RÉALISÉE (`completed`).
  // Rien ne le vérifiait : une prestation annulée, remboursée ou jamais
  // effectuée recevait un numéro de la séquence — définitif, puisque la
  // numérotation doit être continue (art. 242 nonies A, ann. II du CGI) —
  // pour une opération qui n'a pas eu lieu (relecture du 30/09/2026).
  // Une facture déjà numérotée reste consultable : une facture émise ne
  // disparaît pas, elle s'annule par un avoir.
  if (mission.status !== "completed" && !mission.invoice_number) {
    return rendu(409, `<!DOCTYPE html><html><body style="font-family:sans-serif;padding:40px;background:#0A1628;color:#E8EAF0">`
      + `<h2>Pas de facture pour cette prestation</h2>`
      + `<p>Une facture n'est établie que pour une prestation réalisée. Celle-ci ne l'a pas été (annulée, remboursée ou en cours).</p>`
      + `<p><a href="/" style="color:#7C6FE0">Retourner à l'application</a></p></body></html>`);
  }

  // Fetch client profile + auth email
  let clientName = "";
  let clientEmail = "";
  let clientCompany = "";
  let clientSiret = "";
  // Nom ET adresse des deux parties : mention obligatoire (art. 242 nonies A,
  // annexe II au CGI). La facture ne portait que l'e-mail du client et aucune
  // adresse (relecture du 16/11/2026).
  let clientAdresse = "";

  if (mission.client_id) {
    const [profileRes, authRes] = await Promise.all([
      fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(mission.client_id)}&select=prenom,nom,societe_nom,siret,adresse,code_postal,ville`, {
        headers: { "apikey": serviceRoleKey, "Authorization": `Bearer ${serviceRoleKey}`, "Accept": "application/json" },
      }),
      fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(mission.client_id)}`, {
        headers: { "apikey": serviceRoleKey, "Authorization": `Bearer ${serviceRoleKey}` },
      }),
    ]);
    if (profileRes.ok) {
      const profiles = await profileRes.json();
      const p = profiles[0];
      if (p) {
        clientName = [p.prenom, p.nom].filter(Boolean).join(" ");
        clientCompany = p.societe_nom || "";
        clientSiret = p.siret || "";
        clientAdresse = adresseDuClient(p, mission);
      }
    }
    if (!clientAdresse) clientAdresse = adresseDuClient(null, mission);
    if (authRes.ok) {
      const authUser = await authRes.json();
      clientEmail = authUser.email || "";
      if (!clientName) {
        const meta = authUser.user_metadata || {};
        clientName = [meta.prenom, meta.nom].filter(Boolean).join(" ") || authUser.email || "";
      }
    }
  }

  // Fetch prestataire profile
  let prestaName = "";
  let prestaCompany = "";
  let prestaSiret = "";
  let prestaStatutPro = "auto-entrepreneur";
  // Mandat de facturation : ALANE ne peut facturer AU NOM du prestataire que
  // s'il l'a expressément mandatée, par écrit et au préalable (art. 289, I-2 du
  // CGI). Sans mandat, le document reste une attestation de prestation, sans
  // numéro séquentiel — tirer un numéro sans mandat entamerait une numérotation
  // qu'on ne pourrait plus justifier.
  let mandatAccepte = false;
  let prestaAdresse = "";

  if (mission.prestataire_id) {
    const [prestaProfileRes, prestaAuthRes] = await Promise.all([
      fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(mission.prestataire_id)}&select=prenom,nom,societe_nom,siret,mandat_facturation_at,adresse,code_postal,ville`, {
        headers: { "apikey": serviceRoleKey, "Authorization": `Bearer ${serviceRoleKey}`, "Accept": "application/json" },
      }),
      fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(mission.prestataire_id)}`, {
        headers: { "apikey": serviceRoleKey, "Authorization": `Bearer ${serviceRoleKey}` },
      }),
    ]);
    if (prestaProfileRes.ok) {
      const profiles = await prestaProfileRes.json();
      const p = profiles[0];
      if (p) {
        prestaName = [p.prenom, p.nom].filter(Boolean).join(" ") || "Prestataire";
        prestaCompany = p.societe_nom || "";
        prestaSiret = p.siret || "";
        mandatAccepte = Boolean(p.mandat_facturation_at);
        prestaAdresse = adressePostale(p);
      }
    }
    if (prestaAuthRes.ok) {
      const prestaAuth = await prestaAuthRes.json();
      const sp = prestaAuth?.user_metadata?.statut_pro || "auto-entrepreneur";
      prestaStatutPro = sp;
    }
  }

  // Numérotation séquentielle.
  //
  // Un nouveau numéro était tiré à CHAQUE affichage de la facture : la même
  // prestation en changeait à chaque ouverture, et le compteur grimpait à chaque
  // consultation. Or l'article 242 nonies A de l'annexe II au CGI impose une
  // numérotation continue, sans rupture, et un numéro qui identifie durablement la
  // facture. Le numéro est donc attribué une seule fois puis conservé sur la
  // prestation ; les affichages suivants le relisent.
  const hdrsDB = { "apikey": serviceRoleKey, "Authorization": `Bearer ${serviceRoleKey}`, "Content-Type": "application/json", "Prefer": "return=representation" };
  let invoiceNum = mission.invoice_number || null;

  // Sans mandat de facturation accepté, aucun numéro n'est tiré : le document
  // reste une attestation. Le numéro déjà attribué à une prestation antérieure,
  // lui, est conservé — une numérotation continue ne se rétracte pas.
  if (!invoiceNum && !mandatAccepte) {
    console.log(`[invoice] prestation ${mission_id} : mandat de facturation non accepté par `
      + `${mission.prestataire_id} — attestation émise, sans numéro.`);
  }

  if (!invoiceNum && mandatAccepte) {
    // Série du prestataire, et un numéro n'est CONSOMMÉ qu'une fois écrit sur la
    // prestation : l'index unique de `missions.invoice_number` refuse un doublon
    // (409), on relit alors la série et on retente. Le compteur global
    // (`platform_settings.invoice_sequence`) était incrémenté AVANT l'écriture :
    // un affichage perdant laissait un numéro jamais attribué — un trou.
    const prefixe = prefixeSerie(mission.prestataire_id);
    try {
      for (let essai = 0; prefixe && !invoiceNum && essai < 5; essai++) {
        // Les prestations ET l'archive : une prestation effacée garde sa facture
        // archivée, et son numéro ne doit pas resservir.
        // Par LIKE, et non par intervalle : la base trie en en_US.UTF-8, qui
        // ignore la ponctuation au premier niveau — une borne « FAC-X. » n'est
        // pas sûre. La lecture est petite ; l'exactitude prime (17/11/2026).
        const like = encodeURIComponent(`${prefixe}*`);
        const [rm, ra] = await Promise.all([
          fetch(`${supabaseUrl}/rest/v1/missions?invoice_number=like.${like}&select=invoice_number&order=invoice_number.desc&limit=1`, { headers: hdrsDB }),
          fetch(`${supabaseUrl}/rest/v1/factures_archives?numero=like.${like}&select=numero&order=numero.desc&limit=1`, { headers: hdrsDB }),
        ]);
        if (!rm.ok || !ra.ok) throw new Error(`série illisible (${rm.status}/${ra.status})`);
        const emis = [...(await rm.json()).map(x => x.invoice_number), ...(await ra.json()).map(x => x.numero)];
        const candidat = numeroSuivant(prefixe, emis);
        const fixRes = await fetch(
          `${supabaseUrl}/rest/v1/missions?id=eq.${encodeURIComponent(mission_id)}&invoice_number=is.null`,
          { method: "PATCH", headers: hdrsDB, body: JSON.stringify({ invoice_number: candidat }) }
        );
        if (fixRes.status === 409) { await new Promise(r => setTimeout(r, 50 * (essai + 1))); continue; }
        if (!fixRes.ok) throw new Error(`numéro non écrit (${fixRes.status}) : ${(await fixRes.text().catch(() => "")).slice(0, 200)}`);
        const fixes = await fixRes.json().catch(() => []);
        if (Array.isArray(fixes) && fixes.length > 0) { invoiceNum = candidat; break; }
        // Un autre affichage l'a numérotée entre-temps : on relit le sien.
        const relu = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${encodeURIComponent(mission_id)}&select=invoice_number`, { headers: hdrsDB });
        invoiceNum = ((await relu.json().catch(() => []))[0] || {}).invoice_number || null;
      }
    } catch (e) {
      console.error(`[invoice] numérotation de ${mission_id} impossible :`, e.message);
    }
  }

  // Aucun numéro n'a pu être tiré du compteur — les trois tentatives de
  // compare-and-swap ont échoué, ou le réglage `invoice_sequence` est illisible.
  //
  // Le repli précédent fabriquait `FAC-{8 premiers caractères de l'identifiant}`.
  // Ce numéro n'appartient pas à la séquence, n'est pas chronologique, et n'était
  // pas conservé : au réaffichage suivant, la même prestation recevait un vrai
  // numéro. Deux documents portant deux numéros différents pour une seule
  // opération, ce que l'article 242 nonies A de l'annexe II au CGI interdit.
  //
  // On refuse donc d'éditer la facture. Ne pas produire de document est
  // rattrapable ; en produire un mal numéroté ne l'est pas.
  //
  // CE REFUS NE VAUT QUE SI UN NUMÉRO ÉTAIT DÛ.
  //
  // Sans mandat de facturation, aucun numéro n'est tiré — c'est voulu, le
  // document est alors une attestation de prestation. Or ce bloc refusait
  // l'édition dans les DEUX cas, si bien que l'attestation n'a jamais pu
  // s'afficher : le prestataire recevait « le numéro n'a pas pu être attribué,
  // réessayez dans un instant », un message qui décrit une panne passagère là où
  // il n'y a qu'un mandat non signé. Réessayer n'y changeait rien.
  if (!invoiceNum && mandatAccepte) {
    console.error(`[invoice] numéro indisponible pour ${mission_id} — édition refusée. `
      + "Vérifier la série du prestataire (missions.invoice_number, factures_archives).");
    return rendu(503, 
      `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8">`
      + `<meta name="viewport" content="width=device-width, initial-scale=1"></head>`
      + `<body style="font-family:sans-serif;padding:40px;background:#0A1628;color:#E8EAF0">`
      + `<h2>Facture momentanément indisponible</h2>`
      + `<p><a href="javascript:history.back()" style="color:#7C6FE0">← Retour</a></p>`
      + `<p>Le numéro de facture n'a pas pu être attribué. Réessayez dans un instant.</p>`
      + `<p>Si le problème persiste, écrivez à `
      + `<a href="mailto:direction@alane.fr" style="color:#7C6FE0">direction@alane.fr</a>.</p>`
      + `</body></html>`
    );
  }
  const today = new Date();
  // Heure de Paris : Vercel tourne en UTC, et une facture émise à 0 h 30 le 1er
  // portait sinon la date de la veille — donc du mois précédent.
  const formatDateEmission = (d) => d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Paris" });
  let issueDate = formatDateEmission(today);

  const hours = Number(mission.actual_hours ?? mission.hours ?? 0);
  const tarifHoraire = Number(mission.tarif_horaire || 0);
  // Le nombre de jours était omis : une prestation récurrente de 5 jours était
  // facturée une seule journée, comme elle n'était payée qu'une journée au
  // prestataire. La facture doit refléter ce qui est réellement dû.
  const nbJours = (mission.date_debut && mission.date_fin)
    ? Math.max(1, Math.round((new Date(mission.date_fin) - new Date(mission.date_debut)) / 86400000) + 1)
    : 1;
  // Le tarif des heures supplémentaires suit jusqu'à la facture : le
  // prestataire facture ce qu'il a vendu, pas une moyenne.
  // Heures ajoutées à certaines journées d'une prestation de plusieurs jours
  // (06/10/2026) : un montant cumulé, à part de la durée par jour.
  const ajoutJournees = Math.max(0, Number(mission.montant_heures_ajoutees) || 0);
  const heuresAjoutees = Math.max(0, Number(mission.heures_ajoutees_total) || 0);
  // Ce que la clôture retire de la part horaire : heures convenues comme non
  // faites (journée écourtée d'une série) et retard non arbitré d'UNE journée
  // d'une série. La facture les ignorait : elle annonçait les journées entières
  // quand le prestataire n'était payé que de ce qu'il avait fait — or son
  // montant doit être celui qui lui est versé (étude du 13/10/2026).
  const { deductions } = montantsDeCloture(mission);
  const deduction = Math.round(((deductions?.valeurPerdue || 0) + (deductions?.valeurRetardUnJour || 0)) * 100) / 100;
  const htCalc = Math.max(0, Math.round((partHoraire(mission, hours, nbJours) + ajoutJournees - deduction) * 100) / 100);
  // Repli sur montant_total seulement s'il n'y a rien à calculer. Il inclut les frais
  // de service d'ALANE, qui ne relèvent pas de la facture du prestataire : c'est un
  // pis-aller, signalé pour qu'il ne passe pas inaperçu.
  if (htCalc <= 0) {
    console.error(`[invoice] tarif ou durée absents sur la prestation ${mission_id} — `
      + `repli sur montant_total, qui inclut les frais de service.`);
  }
  const ht = htCalc > 0 ? htCalc : Number(mission.montant_total || 0);
  const htFormatted = ht.toFixed(2).replace(".", ",");

  // TVA : 0% pour auto-entrepreneur (art. 293 B CGI), 20% pour les autres statuts
  const isAutoEntrepreneur = prestaStatutPro.toLowerCase().includes("auto");
  const tvaRate = isAutoEntrepreneur ? 0 : 0.20;
  const tvaAmount = Math.round(ht * tvaRate * 100) / 100;
  const ttc = Math.round((ht + tvaAmount) * 100) / 100;
  const tvaFormatted = tvaAmount.toFixed(2).replace(".", ",");
  const ttcFormatted = ttc.toFixed(2).replace(".", ",");
  // En franchise en base de TVA, la taxe n'est pas « à 0 % » : elle n'est PAS
  // APPLICABLE. La distinction n'est pas de la pédanterie — une facture portant
  // « TVA 0 % » et un « Total TTC » laisse entendre que le prestataire est
  // assujetti au taux zéro, ce qui n'existe pas en droit français et expose la
  // facture à un rejet en cas de contrôle (art. 242 nonies A, ann. II du CGI :
  // la mention exigée est le renvoi à l'article 293 B).
  //
  // Conséquence sur les libellés : sans TVA, il n'y a ni « HT » ni « TTC ».
  // Il y a un montant, et c'est le même des deux côtés.
  const tvaLabel = isAutoEntrepreneur ? "TVA" : "TVA (20 %)";
  const tvaValeur = isAutoEntrepreneur
    ? "Non applicable — art. 293 B du CGI"
    : `${tvaFormatted} €`;
  const libMontant   = isAutoEntrepreneur ? "Montant"       : "Montant HT";
  const libSousTotal = isAutoEntrepreneur ? "Sous-total"    : "Sous-total HT";
  const libTotal     = isAutoEntrepreneur ? "Total à payer" : "Total TTC";
  const legalTvaNote = isAutoEntrepreneur
    ? "TVA non applicable — article 293 B du CGI (auto-entrepreneur)."
    : `TVA de 20 % applicable. SIRET : ${prestaSiret || "—"}.`;
  // Client professionnel : les conditions de règlement, les pénalités de retard
  // et l'indemnité forfaitaire de 40 € sont des mentions obligatoires, même sur
  // une facture déjà réglée (art. L.441-9 du Code de commerce). Elles n'y
  // figuraient que pour un prestataire assujetti à la TVA — aucun ne l'est
  // (relecture du 16/11/2026).
  // Le client est lu dans l'archive plus bas : le test se fait au rendu.
  const MENTIONS_PRO = "Réglée à la réservation, par paiement en ligne via la plateforme — aucun escompte pour paiement anticipé. "
      + "En cas de retard de paiement : pénalités au taux de trois fois le taux d'intérêt légal, et indemnité forfaitaire "
      + "pour frais de recouvrement de 40 € (art. L.441-10 et D.441-5 du Code de commerce).";

  // Frais de service ALANE, déduits de ce que le client a réellement payé. Ils
  // n'entrent PAS dans le total facturé par le prestataire : celui-ci ne les
  // encaisse pas, et les inscrire sur sa facture gonflerait son chiffre d'affaires
  // déclaré — donc ses cotisations URSSAF et son plafond de micro-entreprise — sur
  // un argent qu'il n'a jamais reçu. Ils figurent dans un récapitulatif séparé, pour
  // que le client retrouve le montant qu'il a effectivement réglé.
  // ── Archive immuable ──────────────────────────────────────────────
  //
  // La facture était reconstruite depuis les données vivantes à chaque
  // affichage. Un prestataire qui change de raison sociale voyait donc toutes
  // ses factures passées changer ; une suppression de compte les vidait de
  // l'identité des parties et de l'adresse d'intervention, alors que l'article
  // L123-22 du Code de commerce impose de les conserver dix ans.
  //
  // À la première émission — celle qui attribue le numéro — l'état est figé.
  // Les affichages suivants relisent cet instantané.
  //
  // Un archivage indisponible (migration non appliquée, base en panne) ne bloque
  // pas l'édition : on retombe sur les données vivantes, en le signalant.
  const dejaEmise = Boolean(mission.invoice_number);
  let archive = null;
  // Une attestation n'a pas de numéro : rien à retrouver, rien à figer. Elle se
  // reconstruit à chaque affichage, ce qui est cohérent — elle ne vaut pas
  // pièce comptable et ne prétend rien conserver.
  try {
    if (!invoiceNum) throw new Error("attestation sans numéro");
    const ar = await fetch(
      `${supabaseUrl}/rest/v1/factures_archives?numero=eq.${encodeURIComponent(invoiceNum)}&select=contenu&limit=1`,
      { headers: hdrsDB }
    );
    if (ar.ok) {
      const ad = await ar.json().catch(() => []);
      archive = (Array.isArray(ad) && ad[0]?.contenu) || null;
    } else if (ar.status === 404) {
      console.error("[invoice] table factures_archives absente — migration "
        + "2026-08-07_factures_archivees.sql non appliquée. La facture reste "
        + "reconstruite depuis les données vivantes.");
    }
  } catch (e) {
    console.error("[invoice] archive illisible :", e.message);
  }

  if (archive) {
    // La date d'émission est celle de l'archive. Elle était recalculée à chaque
    // affichage : une facture émise en août se disait « émise le » jour où on
    // la rouvrait (constaté le 04/10/2026 en préparant l'export du mois).
    const emiseLe = archive.emise_le ? new Date(archive.emise_le) : null;
    if (emiseLe && !isNaN(emiseLe.getTime())) issueDate = formatDateEmission(emiseLe);
    // La facture est relue telle qu'elle a été émise. Les données vivantes ont
    // pu changer depuis — c'est précisément ce qu'on refuse de refléter.
    clientName     = archive.client?.nom          ?? clientName;
    clientEmail    = archive.client?.email        ?? clientEmail;
    clientCompany  = archive.client?.societe      ?? clientCompany;
    clientSiret    = archive.client?.siret        ?? clientSiret;
    prestaName     = archive.prestataire?.nom     ?? prestaName;
    prestaCompany  = archive.prestataire?.societe ?? prestaCompany;
    prestaSiret    = archive.prestataire?.siret   ?? prestaSiret;
    // Les archives d'avant le 16/11/2026 n'ont pas d'adresse : on n'y en ajoute
    // pas une d'aujourd'hui — une facture émise ne change plus.
    clientAdresse  = archive.client?.adresse      ?? "";
    prestaAdresse  = archive.prestataire?.adresse ?? "";
  }

  const totalPayeClient = Number(mission.montant_total || 0);
  const fraisServiceCalc = Math.round((totalPayeClient - ttc) * 100) / 100;
  // Une valeur négative ou aberrante signifie que montant_total ne correspond pas à
  // cette prestation : on n'affiche alors aucun récapitulatif plutôt qu'un chiffre faux.
  const fraisService = (fraisServiceCalc > 0 && fraisServiceCalc < ttc) ? fraisServiceCalc : 0;
  const fraisFormatted = fraisService.toFixed(2).replace(".", ",");
  // Les frais de service sont réglés par le CLIENT et perçus par ALANE. Ils ne
  // regardent pas le prestataire : il ne les encaisse pas, ne les déclare pas et
  // ne les facture pas. Les lui montrer sur sa propre facture l'invitait à croire
  // que le client lui devait 20,20 € quand il en a facturé 15,00 — et à porter le
  // mauvais chiffre dans sa déclaration de chiffre d'affaires.
  //
  // Le document reste unique : même facture, même numéro, mêmes montants
  // facturés. Seul le récapitulatif de ce que le CLIENT a réglé est réservé à
  // celui qui l'a réglé.
  const estClient = mission.client_id === userId;
  const totalPayeFormatted = totalPayeClient.toFixed(2).replace(".", ",");
  if (totalPayeClient > 0 && fraisService === 0 && Math.abs(totalPayeClient - ttc) > 0.01) {
    console.error(`[invoice] frais de service non déductibles sur ${mission_id} : `
      + `payé ${totalPayeClient} €, facturé ${ttc} € — récapitulatif omis.`);
  }

  const missionDate = mission.date || "";
  const heureDebut = mission.heure_debut || "";
  const metier = mission.metier || "Prestation de service";

  // Première émission : on fige l'état. Écriture en insertion simple — le
  // déclencheur de la table refuse toute modification ultérieure, et le numéro
  // en est la clé primaire : une seconde tentative sur le même numéro échoue en
  // conflit, ce qui est le comportement voulu.
  //
  // L'échec n'interrompt pas l'édition : le client attend sa facture, et un
  // archivage manqué se rattrape. Il est journalisé en erreur pour être vu.
  //
  // La condition ne porte que sur l'absence d'archive, pas sur la première
  // émission : les factures numérotées AVANT cette migration n'en ont aucune et
  // continueraient sinon de se réécrire indéfiniment. Les figer maintenant fige
  // un état peut-être déjà dérivé — c'est toujours mieux que de le laisser
  // dériver encore.
  // Pas d'archivage sans numéro : la clé de l'archive EST le numéro.
  if (!archive && invoiceNum) {
    if (dejaEmise) {
      console.log(`[invoice] archivage tardif de ${invoiceNum} — facture émise avant la mise en place de l'archive.`);
    }
    try {
      const ins = await fetch(`${supabaseUrl}/rest/v1/factures_archives`, {
        method: "POST",
        headers: { ...hdrsDB, "Prefer": "return=minimal" },
        body: JSON.stringify({
          numero: invoiceNum,
          mission_id,
          emise_le: today.toISOString(),
          montant_ht: ht,
          montant_tva: tvaAmount,
          montant_ttc: ttc,
          contenu: {
            version: 2,
            emise_le: today.toISOString(),
            client: { nom: clientName, email: clientEmail, societe: clientCompany, siret: clientSiret, adresse: clientAdresse },
            prestataire: { nom: prestaName, societe: prestaCompany, siret: prestaSiret, statut_pro: prestaStatutPro, adresse: prestaAdresse },
            prestation: {
              metier, secteur: mission.sector || null,
              date: missionDate, heure_debut: heureDebut,
              heures: hours, nb_jours: nbJours, tarif_horaire: tarifHoraire,
              adresse: mission.adresse || null, ville: mission.ville || null,
            },
            montants: {
              ht, tva: tvaAmount, ttc,
              taux_tva: tvaRate,
              frais_service: fraisService,
              total_paye_client: totalPayeClient,
            },
          },
        }),
      });
      if (!ins.ok && ins.status !== 409) {
        const txt = await ins.text().catch(() => "");
        console.error(`[invoice] archivage de ${invoiceNum} échoué (${ins.status}) : ${txt.slice(0, 200)}`);
      }
    } catch (e) {
      console.error(`[invoice] archivage de ${invoiceNum} impossible :`, e.message);
    }
  }
  // Les avoirs qui corrigent cette facture (revue du 23/12/2026). Émis ici
  // s'il en manque un : une prestation remboursée AVANT que sa facture soit
  // émise reçoit sa facture, puis son avoir, au même affichage. Un échec
  // n'empêche pas la facture de s'afficher — il est journalisé, et l'avoir
  // sera émis au prochain affichage.
  let avoirs = [];
  if (invoiceNum) {
    const hdrsLecture = { "apikey": serviceRoleKey, "Authorization": `Bearer ${serviceRoleKey}`, "Accept": "application/json" };
    await assurerAvoir({ ...mission, invoice_number: invoiceNum }, { supabaseUrl, headers: hdrsLecture, contexte: "invoice/avoir" });
    try {
      avoirs = await lireAvoirs(mission_id, supabaseUrl, hdrsLecture);
    } catch (e) {
      console.error(`[invoice] avoirs de ${mission_id} illisibles — facture affichée sans eux :`, e.message);
    }
  }

  const secteur = mission.sector || "";
  const ville = mission.ville || "";
  const adresse = mission.adresse || "";

  // Une prestation prolongée porte deux tarifs. Les fondre en une seule ligne
  // afficherait un prix unitaire qui n'a jamais été convenu : la facture doit
  // montrer ce qui a été commandé, et ce qui a été prolongé.
  const eurTarif = (t) => Number(t).toFixed(2).replace(".", ",");
  const tarifSupp = Number(mission.extra_hours_tarif) > 0 ? Number(mission.extra_hours_tarif) : tarifHoraire;
  // La ligne n'est scindée que si les deux tarifs DIFFÈRENT. Une prolongation
  // acceptée au tarif de la commande — ce que faisait l'ancien mécanisme, avant
  // que le prestataire ne fixe son prix — ne se distingue de rien : l'écrire
  // « 3h × 12,50 € + 1h supplémentaire × 12,50 € » n'apporterait qu'une
  // question de plus au client, pour un total identique.
  const heuresSupp = tarifSupp === tarifHoraire
    ? 0
    : Math.min(hours, Math.max(0, Number(mission.extra_hours_appliquees) || 0));
  const suffixeJours = nbJours > 1 ? ` × ${nbJours} jours` : "";
  const lineItem = htCalc <= 0
    ? metier
    : heuresSupp > 0
      ? `${metier} — ${dureeTexte(hours - heuresSupp)} × ${eurTarif(tarifHoraire)} €/h`
        + ` + ${dureeTexte(heuresSupp)} ajoutées à la demande du client × ${eurTarif(tarifSupp)} €/h${suffixeJours}`
      : `${metier} — ${dureeTexte(hours)} × ${eurTarif(tarifHoraire)} €/h${suffixeJours}`;
  const ligneAjout = (ajoutJournees > 0
    ? ` + ${heuresAjoutees}h ajoutées à certaines journées (${eurTarif(ajoutJournees)} €)`
    : "")
    + (deduction > 0 ? ` − heures non effectuées (${eurTarif(deduction)} €)` : "");

  // Le document est celui du PRESTATAIRE, émetteur de la facture : son nom en
  // tête, et pas celui de la plateforme, nulle part (décision d'Alexandre du
  // 29/10/2026). Le logo ALANE en tête la faisait passer pour le vendeur de la
  // prestation — l'inverse de sa qualité d'intermédiaire (CGPS art. 4). Le
  // mandat de facturation reste mentionné, sans nommer le mandataire.
  const html = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${invoiceNum ? `Facture ${escHtml(invoiceNum)}` : "Attestation de prestation"}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;
      background: #0A1628;
      color: #E8EAF0;
      min-height: 100vh;
      padding: 32px 16px 80px;
    }
    .page {
      max-width: 700px;
      margin: 0 auto;
    }
    .header {
      background: linear-gradient(135deg, #0A1628, #162547);
      border-radius: 16px 16px 0 0;
      padding: 28px 28px 20px;
      border-bottom: 2px solid #1E3A5F;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
    }
    .logo {
      font-size: 28px;
      font-weight: 900;
      color: #7C6FE0;
      letter-spacing: 2px;
    }
    .logo-sub {
      color: #8899AA;
      font-size: 11px;
      margin-top: 4px;
    }
    .invoice-meta { text-align: right; }
    .invoice-label {
      font-size: 13px;
      font-weight: 800;
      color: #E8EAF0;
      text-transform: uppercase;
      letter-spacing: 1px;
    }
    .invoice-num {
      font-size: 18px;
      font-weight: 900;
      color: #7C6FE0;
      margin-top: 4px;
    }
    .invoice-date {
      color: #8899AA;
      font-size: 12px;
      margin-top: 4px;
    }
    .card {
      background: #0D1B3E;
      border: 1px solid #1E3A5F;
      border-top: none;
      padding: 24px 28px;
    }
    .card:last-of-type { border-radius: 0 0 16px 16px; }
    .parties {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 20px;
    }
    .party-label {
      font-size: 10px;
      font-weight: 700;
      color: #8899AA;
      text-transform: uppercase;
      letter-spacing: 1px;
      margin-bottom: 6px;
    }
    .party-name {
      font-size: 15px;
      font-weight: 700;
      color: #E8EAF0;
    }
    .party-detail {
      font-size: 12px;
      color: #8899AA;
      margin-top: 3px;
    }
    .section-title {
      font-size: 11px;
      font-weight: 800;
      color: #8899AA;
      text-transform: uppercase;
      letter-spacing: 1px;
      margin-bottom: 14px;
    }
    .line-header {
      display: flex;
      justify-content: space-between;
      padding-bottom: 8px;
      border-bottom: 1px solid #1E3A5F;
      margin-bottom: 10px;
    }
    .line-header span {
      font-size: 11px;
      font-weight: 700;
      color: #8899AA;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .line-item {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      padding: 12px 0;
      border-bottom: 1px solid #1E3A5F;
    }
    .line-desc { flex: 1; }
    .line-desc-main {
      font-size: 14px;
      font-weight: 700;
      color: #E8EAF0;
    }
    .line-desc-detail {
      font-size: 11px;
      color: #8899AA;
      margin-top: 3px;
    }
    .line-amount {
      font-size: 15px;
      font-weight: 800;
      color: #E8EAF0;
      min-width: 80px;
      text-align: right;
      padding-left: 16px;
    }
    .totals { margin-top: 14px; }
    .total-row {
      display: flex;
      justify-content: space-between;
      padding: 6px 0;
    }
    .total-row-label {
      font-size: 13px;
      color: #8899AA;
    }
    .total-row-value {
      font-size: 13px;
      font-weight: 600;
      color: #E8EAF0;
    }
    .total-row.total-ttc .total-row-label {
      font-size: 16px;
      font-weight: 800;
      color: #E8EAF0;
    }
    .total-row.total-ttc .total-row-value {
      font-size: 20px;
      font-weight: 900;
      color: #7C6FE0;
    }
    .payment-badge {
      display: flex;
      align-items: center;
      gap: 12px;
      background: rgba(34, 197, 94, 0.1);
      border: 1px solid rgba(34, 197, 94, 0.3);
      border-radius: 10px;
      padding: 14px 16px;
    }
    .payment-badge-icon { font-size: 22px; }
    .payment-badge-title {
      font-size: 13px;
      font-weight: 800;
      color: #22C55E;
    }
    .payment-badge-sub {
      font-size: 11px;
      color: #8899AA;
      margin-top: 2px;
    }
    .legal {
      font-size: 10px;
      color: #556677;
      line-height: 1.6;
      margin-top: 14px;
    }
    .print-btn {
      display: block;
      width: 100%;
      max-width: 700px;
      margin: 20px auto 0;
      padding: 16px;
      background: #7C6FE0;
      color: #fff;
      border: none;
      border-radius: 12px;
      font-size: 15px;
      font-weight: 700;
      cursor: pointer;
      font-family: inherit;
      letter-spacing: 0.3px;
    }
    .print-btn:hover { background: #6A5FCC; }

    /* Retour à l'application.
       La facture s'ouvre dans un onglet, et sur une application installée sur
       l'écran d'accueil il n'y a NI barre d'adresse, NI bouton « précédent » :
       on arrivait sur la facture sans aucun moyen d'en repartir autrement que
       par le gestionnaire d'applications. Le bouton vit donc DANS le document,
       seul endroit qui fonctionne quel que soit le mode d'ouverture. */
    .retour-btn {
      display: block;
      width: 100%;
      max-width: 700px;
      margin: 12px auto 0;
      padding: 14px;
      background: transparent;
      color: #9BA0BA;
      border: 1px solid rgba(255,255,255,0.18);
      border-radius: 12px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      font-family: inherit;
    }
    .retour-btn:hover { color: #E8EAF0; border-color: rgba(255,255,255,0.35); }
    @media print {
      body { background: #fff !important; color: #111 !important; padding: 0 !important; }
      .header {
        background: #0A1628 !important;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      .card { background: #f4f6fa !important; border-color: #dde3ee !important; }
      .print-btn, .retour-btn { display: none !important; }
      .logo { color: #7C6FE0 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .invoice-num { color: #7C6FE0 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .total-row.total-ttc .total-row-value { color: #7C6FE0 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .party-name, .line-desc-main, .total-row.total-ttc .total-row-label { color: #111 !important; }
      .party-detail, .line-desc-detail, .invoice-date, .logo-sub, .section-title,
      .total-row-label, .line-header span, .payment-badge-sub, .legal { color: #555 !important; }
    }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      <div>
        <div class="logo">${escHtml(prestaCompany || prestaName || "Prestataire")}</div>
        <div class="logo-sub">Prestataire indépendant${prestaSiret ? ` · SIRET ${escHtml(prestaSiret)}` : ""}</div>
      </div>
      <div class="invoice-meta">
        <div class="invoice-label">${invoiceNum ? "Facture" : "Attestation de prestation"}</div>
        <div class="invoice-num">${escHtml(invoiceNum || "sans numéro")}</div>
        <div class="invoice-date">Émise le ${escHtml(issueDate)}</div>
      </div>
    </div>

    <div class="card">
      <div class="parties">
        <div>
          <div class="party-label">Client</div>
          <div class="party-name">${escHtml(clientName || "—")}</div>
          ${clientCompany ? `<div class="party-detail">${escHtml(clientCompany)}</div>` : ""}
          ${clientAdresse ? `<div class="party-detail">${escHtml(clientAdresse)}</div>` : ""}
          ${clientEmail ? `<div class="party-detail">${escHtml(clientEmail)}</div>` : ""}
          ${clientSiret ? `<div class="party-detail">SIRET : ${escHtml(clientSiret)}</div>` : ""}
        </div>
        <div>
          <div class="party-label">Prestataire</div>
          <div class="party-name">${escHtml(prestaName || "—")}</div>
          ${prestaCompany ? `<div class="party-detail">${escHtml(prestaCompany)}</div>` : ""}
          ${prestaAdresse ? `<div class="party-detail">${escHtml(prestaAdresse)}</div>` : ""}
          ${prestaSiret ? `<div class="party-detail">SIRET : ${escHtml(prestaSiret)}</div>` : ""}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="section-title">Détail de la prestation</div>
      <div class="line-header">
        <span>Description</span>
        <span>${escHtml(libMontant)}</span>
      </div>
      <div class="line-item">
        <div class="line-desc">
          <div class="line-desc-main">${escHtml(lineItem + ligneAjout)}</div>
          ${secteur ? `<div class="line-desc-detail">Secteur : ${escHtml(secteur)}</div>` : ""}
          ${missionDate ? `<div class="line-desc-detail">Date : ${escHtml(missionDate)}${heureDebut ? " à " + escHtml(heureDebut) : ""}</div>` : ""}
          ${hours > 0 ? `<div class="line-desc-detail">Durée : ${escHtml(dureeTexte(hours))}</div>` : ""}
          ${ville ? `<div class="line-desc-detail">Ville : ${escHtml(ville)}</div>` : ""}
          ${adresse ? `<div class="line-desc-detail">Adresse : ${escHtml(adresse)}</div>` : ""}
        </div>
        <div class="line-amount">${escHtml(htFormatted)} €</div>
      </div>
      <div class="totals">
        <div class="total-row">
          <span class="total-row-label">${escHtml(libSousTotal)}</span>
          <span class="total-row-value">${escHtml(htFormatted)} €</span>
        </div>
        <div class="total-row">
          <span class="total-row-label">${escHtml(tvaLabel)}</span>
          <span class="total-row-value">${escHtml(tvaValeur)}</span>
        </div>
        <div class="total-row total-ttc">
          <span class="total-row-label">${escHtml(libTotal)}</span>
          <span class="total-row-value">${escHtml(ttcFormatted)} €</span>
        </div>
      </div>
    </div>

    ${(fraisService > 0 && estClient) ? `
    <div class="card">
      <div class="section-title">Récapitulatif de votre paiement</div>
      <div class="totals">
        <div class="total-row">
          <span class="total-row-label">Prestation (facturée ci-dessus par le prestataire)</span>
          <span class="total-row-value">${escHtml(ttcFormatted)} €</span>
        </div>
        <div class="total-row">
          <span class="total-row-label">Frais de service de la plateforme</span>
          <span class="total-row-value">${escHtml(fraisFormatted)} €</span>
        </div>
        <div class="total-row total-ttc">
          <span class="total-row-label">Total réglé</span>
          <span class="total-row-value">${escHtml(totalPayeFormatted)} €</span>
        </div>
      </div>
      <div class="legal">
        Les frais de service rémunèrent la mise en relation et l'usage de la plateforme.
        Ils sont perçus par la plateforme et ne sont pas encaissés par le prestataire : ils ne
        figurent donc pas sur sa facture, dont le total ci-dessus ne concerne que la
        prestation elle-même.
      </div>
    </div>` : ""}

    <div class="card">
      <div class="payment-badge">
        <div class="payment-badge-icon">✅</div>
        <div>
          <div class="payment-badge-title">Prestation validée — Paiement reçu</div>
          <div class="payment-badge-sub">Paiement sécurisé via Stripe</div>
        </div>
      </div>
      <div class="legal">
        ${escHtml(legalTvaNote)}
        ${(invoiceNum && (clientSiret || clientCompany)) ? `<br/>${escHtml(MENTIONS_PRO)}` : ""}
        ${invoiceNum
          ? "<br/>Facture établie par le mandataire de facturation du prestataire, en son nom et pour son compte, en vertu du mandat qu'il a accepté (art. 289, I-2 du CGI). Le prestataire peut la contester depuis son espace."
          : "<br/>Ce document est une attestation de prestation. Il ne constitue pas une facture : le prestataire n'a pas accepté le mandat de facturation, et lui seul peut établir la facture correspondante."}
        ${mandatAccepte ? "Ce document tient lieu de facture acquittée." : ""}
      </div>
    </div>

    ${avoirs.map(av => blocAvoir(av, { prestaName, prestaCompany, prestaSiret, clientName, clientCompany, invoiceNum, issueDate })).join("")}

    <button class="print-btn" onclick="window.print()">🖨️ Imprimer / Télécharger en PDF</button>
    <button class="retour-btn" onclick="retourApplication()">← Retour à l'application</button>
  </div>
  <script>
    // Trois cas, dans cet ordre.
    //
    // 1. La facture a été ouverte dans un NOUVEL onglet : le fermer rend la
    //    main à l'écran d'où l'on venait. window.close() n'est autorisé que
    //    pour un onglet ouvert par script — d'où le repli.
    // 2. Elle a remplacé la page courante : l'historique ramène en arrière.
    // 3. Ni l'un ni l'autre — historique vide, application installée : on
    //    retourne à l'accueil plutôt que de laisser l'utilisateur coincé.
    function retourApplication() {
      try {
        if (window.opener && !window.opener.closed) { window.close(); return; }
      } catch (e) {
        // Accès à opener refusé par le navigateur : on passe au cas suivant.
        console.error("[facture] onglet parent inaccessible :", e.message);
      }
      if (window.history.length > 1) { window.history.back(); return; }
      window.location.assign("/");
    }
  </script>
  <!-- L'impression ne se déclenche PLUS toute seule au chargement.
       Sur téléphone, la feuille de partage s'ouvrait par-dessus le document
       avant qu'on ait pu le lire, et il fallait la fermer pour voir sa propre
       facture. Le bouton reste : imprimer est un geste, pas une fatalité. -->
</body>
</html>`;

  return rendu(200, html);
}

