import { esc, emailHtml, sendEmail, euros } from "./_email.js";
import { verifyUser, refuserCompteBloque } from "./_auth.js";
import { empreintes, filtreListeNoire, ligneListeNoire, inscrireListeNoire, dansLaConservation } from "./_liste_noire.js";
import { appUrl } from "./_url.js";
import { validerSiret } from "./_siret.js";
import { entrepriseSirene } from "./_references.js";
import { ecrireVerifie } from "./_ecriture.js";
import { envoyerAccuseInscription } from "./_accuse_inscription.js";
import { STATUTS_EN_COURS, VERSEMENTS_DUS, creancesOuvertes, resilierAbonnement, effacerPieces, anonymiserPrestations, supprimerCompteAuth } from "./_suppression.js";

// Rate limiting anti-spam pour les soumissions de contact publiques
const _contactRl = new Map();
function checkContactRateLimit(ip, max = 3) {
  const now = Date.now();
  const rec = _contactRl.get(ip) || { count: 0, reset: now + 600_000 }; // 10 min
  if (now > rec.reset) { rec.count = 0; rec.reset = now + 600_000; }
  rec.count++;
  _contactRl.set(ip, rec);
  return rec.count > max;
}

export default async function handler(req, res) {
  // ICS calendar file generation
  if (req.method === "GET" && req.query.ics === "1") {
    const { title = "Prestation ALANE", date, start = "08:00", end = "17:00", location = "", description = "" } = req.query;
    if (!date) return res.status(400).json({ error: "date requis" });
    const sanitizeIcs = (s) => String(s || "").replace(/[\r\n]/g, " ").replace(/,/g, "\\,");
    const toIcsDt = (dateStr, timeStr) => { const [y,m,d] = dateStr.split("-"); const [hh,mm] = timeStr.split(":"); return `${y}${m.padStart(2,"0")}${d.padStart(2,"0")}T${hh.padStart(2,"0")}${mm.padStart(2,"0")}00`; };
    const uid = `${Date.now()}@alane.fr`;
    const now = new Date().toISOString().replace(/[-:]/g,"").slice(0,15);
    const ics = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//ALANE//Mission//FR","CALSCALE:GREGORIAN","METHOD:PUBLISH","BEGIN:VEVENT",`UID:${uid}`,`DTSTAMP:${now}`,`DTSTART:${toIcsDt(date,start)}`,`DTEND:${toIcsDt(date,end)}`,`SUMMARY:${sanitizeIcs(title)}`,`LOCATION:${sanitizeIcs(location)}`,`DESCRIPTION:${sanitizeIcs(description)}`, "END:VEVENT","END:VCALENDAR"].join("\r\n");
    res.setHeader("Content-Type","text/calendar; charset=utf-8");
    res.setHeader("Content-Disposition",'attachment; filename="prestation-alane.ics"');
    return res.status(200).send(ics);
  }

  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const ADMIN_EMAIL = process.env.ADMIN_EMAIL;

  // ── welcome: send welcome email after registration ────────────────
  if (req.body?.action === "welcome") {
    const _welcomeCaller = await verifyUser(req, (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, ""), (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, ""));
    if (!_welcomeCaller) return res.status(401).json({ error: "Non authentifié" });
    const { email, prenom, nom, role } = req.body;
    if (!email || !prenom) return res.status(200).json({ ok: true });

    // Anti-abus : vérifier immédiatement la blacklist dès l'inscription
    // Si un identifiant match, marquer trial_exhausted=true avant même l'approbation BO
    const SUPABASE_URL2 = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "") || process.env.SUPABASE_URL;
    const SERVICE_KEY2  = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
    if (SUPABASE_URL2 && SERVICE_KEY2) {
      try {
        const svcHeaders = {
          "apikey": SERVICE_KEY2,
          "Authorization": `Bearer ${SERVICE_KEY2}`,
          "Content-Type": "application/json",
        };
        // Le compte qui vient d'être créé, c'est l'APPELANT, dont le jeton est
        // vérifié. Il était cherché par l'adresse reçue dans la requête, via
        // `?email=` — qui ne filtre pas et rend le compte le plus récent : la
        // pénalité pouvait tomber sur quelqu'un d'autre (recette, 01/10/2026).
        const newUser = _welcomeCaller;
        if (newUser) {
          const meta3 = newUser.user_metadata || {};
          const tel3   = meta3.telephone || null;
          // `profiles.rib` d'abord — voir migration 2026-07-30_rgpd_iban_hors_du_jeton.
          let rib3 = meta3.rib;
          try {
            // SUPABASE_URL2, pas SUPABASE_URL : ce dernier est déclaré plus bas
            // dans la même fonction, si bien que le lire ici levait
            // « Cannot access before initialization » à chaque inscription. Le
            // catch l'avalait, `rib3` restait à `meta3.rib` — vide depuis que
            // l'IBAN a quitté le jeton — et le contrôle anti-recréation ne
            // reconnaissait plus jamais un IBAN déjà blacklisté.
            const rP3 = await fetch(`${SUPABASE_URL2}/rest/v1/profiles?id=eq.${newUser.id}&select=rib&limit=1`, { headers: svcHeaders });
            const dP3 = await rP3.json().catch(() => []);
            if (Array.isArray(dP3) && dP3[0]?.rib) rib3 = dP3[0].rib;
          } catch (e) {
            console.error("[signup] lecture de profiles.rib impossible :", e.message);
          }
          // Empreintes normalisées (api/_liste_noire.js, décision D4) : le
          // téléphone sous toutes ses écritures, et le SIRET d'un prestataire —
          // seul `kbis`, celui d'un client professionnel, était lu.
          const filtre3 = filtreListeNoire(empreintes({ email: newUser.email, telephone: tel3, iban: rib3, siret: meta3.siret || meta3.kbis }));
          if (filtre3) {
            const blParams3 = new URLSearchParams({ and: dansLaConservation(filtre3), select: "id", limit: "1" });
            const blRes3 = await fetch(`${SUPABASE_URL2}/rest/v1/account_blacklist?${blParams3}`, { headers: svcHeaders });
            const blData3 = await blRes3.json();
            if (Array.isArray(blData3) && blData3.length > 0) {
              await fetch(`${SUPABASE_URL2}/rest/v1/profiles?id=eq.${newUser.id}`, {
                method: "PATCH",
                headers: { ...svcHeaders, "Prefer": "return=minimal" },
                body: JSON.stringify({ trial_exhausted: true }),
              }).catch(e => console.error("[support/welcome] échec ignoré :", e?.message));
              console.log("[welcome] Compte blacklisté détecté à l'inscription — trial_exhausted=true");
            }
          }
        }
      } catch (blErr) {
        console.error("[welcome] Erreur check blacklist:", blErr.message);
      }
    }

    // Prestataire : l'accusé de réception d'Alexandre (api/_accuse_inscription.js),
    // envoyé une seule fois — le traitement automatique le rattrape quand
    // l'inscription n'a pas de session. L'ancien texte promettait une
    // validation « sous 24 h » qui n'a pas lieu.
    //
    // L'adresse est celle du COMPTE appelant, jamais celle du corps de la
    // requête : sinon n'importe qui pourrait faire écrire ALANE à n'importe qui.
    if (role === "prestataire") {
      const SBa  = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
      const KEYa = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
      const resultat = await envoyerAccuseInscription(_welcomeCaller.id, _welcomeCaller.email, SBa,
        { "apikey": KEYa, "Authorization": `Bearer ${KEYa}` });
      return res.status(200).json({ ok: true, accuse: resultat });
    }

    const welcomeHtml = emailHtml(`
      <p>Bonjour <strong>${esc(prenom)}</strong>,</p>
      <p>Votre compte <strong>ALANE</strong> est ouvert : vous pouvez dès maintenant chercher un prestataire et réserver.</p>
      <p>Si vous avez des questions, n'hésitez pas à contacter notre support.</p>
      <p>À très bientôt,<br/><strong>L'équipe ALANE</strong></p>
    `);
        // Le compte d'un client est validé d'office à sa création (handle_new_user) :
    // ce message lui annonçait une validation par l'équipe qui n'a jamais lieu
    // (étude du 13/10/2026). L'objet n'est pas du HTML : pas d'échappement.
    await sendEmail({ to: _welcomeCaller.email || email, subject: `Bienvenue sur ALANE, ${String(prenom).slice(0, 60)} !`, html: welcomeHtml });

    // L'alerte à l'administration n'est PAS envoyée ici.
    //
    // Elle l'a été un moment, en doublon de l'action `notify_signup` que le
    // même écran appelle deux lignes plus haut — et elle ne partait jamais :
    // j'y appliquais `.replace(/\s/g,"")` à ADMIN_EMAIL, qui est l'exception
    // documentée de la règle 1.4. « ALANE <direction@alane.fr> » devenait
    // « ALANE<direction@alane.fr> », que Resend refuse.
    //
    // Elle vit maintenant à deux endroits, et deux seulement : `notify_signup`
    // pour l'envoi immédiat, et le balayage du traitement automatique qui
    // rattrape tout ce que le navigateur n'a pas réussi à déclencher.

    return res.status(200).json({ ok: true });
  }

  // ── booking_confirm: send booking confirmation email to client ────
  if (req.body?.action === "booking_confirm") {
    // ── Tout est relu en base (01/10/2026) ──────────────────────────────
    //
    // Le destinataire et TOUT le contenu venaient du corps de la requête :
    // n'importe quel compte connecté pouvait faire envoyer, sous la marque
    // ALANE, un courriel au texte de son choix à l'adresse de son choix. Le
    // message promettait en outre un argent « sécurisé en escrow » et « libéré
    // après validation mutuelle » — faux depuis août : le prestataire est payé
    // 48 h après la fin, sans validation (CGPS 7.2). Seul l'identifiant de la
    // prestation est désormais lu ; elle doit appartenir à l'appelant, et le
    // courriel part à l'adresse de son compte.
    const SB  = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
    const KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
    const appelant = await verifyUser(req, SB, KEY);
    if (!appelant) return res.status(401).json({ error: "Non authentifié" });
    const missionId = String(req.body.mission_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(missionId)) return res.status(400).json({ error: "mission_id invalide" });
    const h = { "apikey": KEY, "Authorization": `Bearer ${KEY}` };
    const mr = await fetch(`${SB}/rest/v1/missions?id=eq.${missionId}&select=client_id,prestataire_id,metier,sector,date,date_debut,date_fin,heure_debut,hours,adresse,ville,montant_total,status`, { headers: h });
    const m = (await mr.json().catch(() => null))?.[0];
    if (!mr.ok || !m) return res.status(404).json({ error: "Prestation introuvable" });
    if (m.client_id !== appelant.id) return res.status(403).json({ error: "Non autorisé" });
    if (!appelant.email) {
      console.error(`[booking_confirm] compte ${appelant.id} sans adresse — confirmation NON envoyée.`);
      return res.status(200).json({ ok: false, reason: "no email" });
    }
    let prestaName = null;
    if (m.prestataire_id) {
      const pr = await fetch(`${SB}/rest/v1/profiles?id=eq.${m.prestataire_id}&select=prenom,nom`, { headers: h });
      const p = (await pr.json().catch(() => null))?.[0];
      if (p) prestaName = [p.prenom, p.nom ? `${String(p.nom).charAt(0)}.` : ""].filter(Boolean).join(" ");
    }
    const clientName = appelant.user_metadata?.prenom || null;
    // En attente d'acceptation, la réservation n'est pas « confirmée » : le
    // prestataire peut encore refuser — et le client est alors remboursé.
    const enAttente = m.status === "pending_acceptance";
    const job = m.metier || m.sector || null;
    const date = m.date_debut && m.date_fin && m.date_debut !== m.date_fin ? `du ${m.date_debut} au ${m.date_fin}` : (m.date || m.date_debut || null);
    const bookingHtml = `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#0A1628;font-family:'DM Sans',system-ui,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#0A1628;padding:32px 0;"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#0D1B3E;border-radius:20px;overflow:hidden;border:1px solid rgba(255,255,255,0.10);">
<tr><td style="background:linear-gradient(135deg,#7C6FE0,#162547);padding:32px 28px 24px;text-align:center;">
<div style="font-size:42px;margin-bottom:10px;">${enAttente ? "📨" : "✅"}</div>
<h1 style="color:#ffffff;font-size:22px;font-weight:800;margin:0 0 6px;">${enAttente ? "Paiement reçu, demande transmise" : "Réservation confirmée !"}</h1>
<p style="color:rgba(255,255,255,0.7);font-size:14px;margin:0;">${enAttente ? "Votre prestataire doit encore l'accepter" : "Votre prestation a bien été enregistrée"}</p></td></tr>
<tr><td style="padding:28px;">
<p style="color:#F0F0F5;font-size:15px;margin:0 0 20px;">Bonjour <strong>${esc(clientName) || "cher client"}</strong>,</p>
<table width="100%" cellpadding="0" cellspacing="0" style="background:#162547;border-radius:14px;overflow:hidden;margin-bottom:24px;border:1px solid rgba(124,111,224,0.25);"><tr><td style="padding:18px 20px;">
<p style="color:#7C6FE0;font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;margin:0 0 14px;">Détails de la prestation</p>
${[["👤 Prestataire", esc(prestaName) || "À confirmer"], ["💼 Prestation", esc(job) || "—"], ["📅 Date", esc(date) || "—"], ["🕐 Heure de début", esc(m.heure_debut ? String(m.heure_debut).slice(0, 5) : "") || "—"], ["⏱️ Durée", m.hours ? `${esc(String(m.hours))} h` : "—"], ["📍 Lieu", [esc(m.adresse), esc(m.ville)].filter(Boolean).join(", ") || "—"], ["💶 Total réglé", m.montant_total != null ? esc(euros(m.montant_total)) : "—"]].map(([l, v]) => `<table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:10px;"><tr><td style="color:#8B8FA8;font-size:13px;width:48%;">${l}</td><td style="color:#F0F0F5;font-size:13px;font-weight:700;text-align:right;">${v}</td></tr></table>`).join("")}
</td></tr></table>
${enAttente ? `<p style="color:#F0B429;font-size:13px;font-weight:600;margin:0 0 12px;">Si le prestataire ne peut pas l'accepter, vous êtes intégralement remboursé.</p>` : ""}
<p style="color:#8B8FA8;font-size:13px;margin:0 0 20px;">Votre paiement est conservé par Stripe, notre prestataire de paiement, puis reversé au prestataire 48 h après la fin de la prestation, sauf réclamation de votre part dans ce délai.</p>
<div style="text-align:center;margin-top:20px;"><a href='${appUrl()}' style="display:inline-block;background:linear-gradient(135deg,#7C6FE0,#5B4FCF);color:#fff;text-decoration:none;padding:14px 32px;border-radius:12px;font-weight:700;font-size:15px;">Suivre ma prestation →</a></div>
</td></tr><tr><td style="padding:18px 28px;border-top:1px solid rgba(255,255,255,0.08);text-align:center;"><p style="color:#4A4E6A;font-size:11px;margin:0;">L'équipe ALANE · <a href='${appUrl()}' style="color:#7C6FE0;text-decoration:none;">www.alane.fr</a></p></td></tr>
</table></td></tr></table></body></html>`;
    await sendEmail({ to: appelant.email, subject: `${enAttente ? "📨 Demande transmise" : "✅ Réservation confirmée"} — ${esc(job) || "Prestation"} · ALANE`, html: bookingHtml });
    return res.status(200).json({ ok: true });
  }

  // ── notify_signup: notify admin of new registration ──────────────
  if (req.body?.action === "notify_signup") {
    const _signupCaller = await verifyUser(req, (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, ""), (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, ""));
    if (!_signupCaller) return res.status(401).json({ error: "Non authentifié" });
    // L'identité est lue en base, et l'adresse est celle du compte connecté.
    // Elles venaient de la requête : n'importe quel compte pouvait faire
    // envoyer à la direction, autant de fois qu'il le voulait, des alertes
    // « nouvelle inscription » au nom et à l'adresse de son choix (audit
    // « sécurité », 01/10/2026). Une seule alerte par compte : la date
    // `alerte_inscription_at` sert de verrou, pour les deux rôles.
    const SB_S  = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
    const KEY_S = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
    let profilS;
    try {
      const pr = await fetch(`${SB_S}/rest/v1/profiles?id=eq.${_signupCaller.id}&select=prenom,nom,role,alerte_inscription_at`, {
        headers: { "apikey": KEY_S, "Authorization": `Bearer ${KEY_S}` },
      });
      const pd = await pr.json().catch(() => null);
      if (!pr.ok || !Array.isArray(pd)) throw new Error(`profil illisible (${pr.status})`);
      profilS = pd[0] || null;
    } catch (e) {
      console.error(`[notify_signup] profil de ${_signupCaller.id} illisible :`, e.message);
      return res.status(503).json({ error: "Réessayez dans un instant." });
    }
    if (profilS?.alerte_inscription_at) return res.status(200).json({ ok: true, deja: true });
    const metaS = _signupCaller.user_metadata || {};
    const prenom = profilS?.prenom || metaS.prenom || "";
    const nom    = profilS?.nom    || metaS.nom    || "";
    const role   = profilS?.role   || metaS.role   || "";
    const email  = _signupCaller.email || "";
    if (!email || !["prestataire", "client"].includes(role)) return res.status(400).json({ error: "Compte incomplet" });

    const notifDest = ADMIN_EMAIL || "direction@alane.fr";
    const roleLabel = role === "prestataire" ? "Prestataire" : "Client";
    const html = emailHtml(`
      <p>Un nouveau compte est en attente de validation.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;">
        <tr><td style="padding:8px 0;border-bottom:1px solid #eee;color:#888;width:120px;">Nom</td><td style="padding:8px 0;border-bottom:1px solid #eee;font-weight:600;">${esc(prenom)} ${esc(nom)}</td></tr>
        <tr><td style="padding:8px 0;border-bottom:1px solid #eee;color:#888;">Email</td><td style="padding:8px 0;border-bottom:1px solid #eee;">${esc(email)}</td></tr>
        <tr><td style="padding:8px 0;color:#888;">Rôle</td><td style="padding:8px 0;"><span style="background:${role === "prestataire" ? "#7C6FE020" : "#F0B42920"};color:${role === "prestataire" ? "#7C6FE0" : "#F0B429"};padding:3px 10px;border-radius:20px;font-size:13px;font-weight:700;">${esc(roleLabel)}</span></td></tr>
      </table>
      <p style="text-align:center;margin:24px 0;"><a href='${appUrl()}?bo=1' style="background:#7C6FE0;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:700;font-size:15px;">Accéder au backoffice</a></p>
    `);

    const cleanSubject = `Nouvelle inscription ${roleLabel} — ${String(prenom||"").replace(/[\r\n]/g," ")} ${String(nom||"").replace(/[\r\n]/g," ")}`;
    const envoye = await sendEmail({ to: notifDest, subject: cleanSubject, html });

    // Marquer le compte comme signalé, pour que le balayage du traitement
    // automatique ne redouble pas cette alerte. On ne marque QUE si l'envoi a
    // été accepté : sinon le balayage doit reprendre le dossier, c'est
    // précisément son rôle. Le résultat de sendEmail était ignoré, ce qui
    // rendait un refus de Resend invisible de bout en bout.
    if (envoye === true) {
      const SB  = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
      const KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
      if (SB && KEY) {
        try {
          const maj = await fetch(`${SB}/rest/v1/profiles?id=eq.${_signupCaller.id}`, {
            method: "PATCH",
            headers: { "apikey": KEY, "Authorization": `Bearer ${KEY}`, "Content-Type": "application/json", "Prefer": "return=minimal" },
            body: JSON.stringify({ alerte_inscription_at: new Date().toISOString() }),
          });
          if (!maj.ok) {
            const detail = await maj.text().catch(() => "");
            console.error(`[notify_signup] marquage refusé (${maj.status}) : ${detail.slice(0, 160)}`
              + " — le balayage automatique renverra une alerte, sans conséquence.");
          }
        } catch (e) {
          console.error("[notify_signup] marquage impossible :", e.message);
        }
      }
    } else if (envoye !== true) {
      console.error(`[notify_signup] alerte NON envoyée pour ${esc(email)} — le balayage automatique la reprendra.`);
    }
    return res.status(200).json({ ok: true, envoye: envoye === true });
  }

  // ── mes_invitations : le bilan « Invitez vos clients » du prestataire ──
  //
  // Le navigateur ne lit que SA ligne de `profiles` (RLS) : il ne peut pas
  // compter les clients qu'il a invités. Le serveur les compte pour lui, et ne
  // rend que des nombres — jamais un nom ni une adresse (02/11/2026).
  if (req.body?.action === "mes_invitations") {
    const SUPABASE_URL = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
    const SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
    if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return res.status(500).json({ error: "Config missing" });
    const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
    if (!caller) return res.status(401).json({ error: "Non authentifié" });
    const lecture = { "apikey": SERVICE_ROLE_KEY, "Authorization": `Bearer ${SERVICE_ROLE_KEY}`, "Prefer": "count=exact" };
    const compter = async (filtre, role = "client") => {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/profiles?referred_by=eq.${caller.id}&role=eq.${role}${filtre}&select=id`,
        { method: "HEAD", headers: lecture });
      if (!r.ok) throw new Error(`comptage refusé (${r.status})`);
      return parseInt((r.headers.get("content-range") || "").split("/")[1], 10) || 0;
    };
    try {
      // Les comptages partent ensemble : l'un après l'autre, l'écran attendait
      // cinq allers-retours (relecture du 04/11/2026).
      const depuis = new Date(Date.now() - 365 * 86400000).toISOString();
      // allSettled : ne rejette jamais — un échec se lit dans son résultat, plus bas.
      const recompensesP = Promise.allSettled([
        compter("&invitation_recompensee_at=not.is.null"),
        compter(`&invitation_mois_offert=is.true&invitation_recompensee_at=gte.${encodeURIComponent(depuis)}`),
      ]);
      // Le parrainage entre prestataires (« 3 filleuls abonnés = 1 mois offert »,
      // stripe-webhook.js) : le même lien sert aux deux, le rôle se choisit à
      // l'inscription. Son écran lisait les fiches des filleuls depuis le
      // navigateur, que la RLS refuse : il affichait toujours zéro.
      const [inscrits, prestataires, prestatairesAbonnes] = await Promise.all([
        compter(""), compter("", "prestataire"), compter("&plan_abonnement=neq.free", "prestataire"),
      ]);
      let recompenses = null, moisSurUnAn = null;
      try {
        const [r1, r2] = await recompensesP;
        if (r1.status === "rejected") throw r1.reason;
        if (r2.status === "rejected") throw r2.reason;
        [recompenses, moisSurUnAn] = [r1.value, r2.value];
      } catch (e) {
        // Avant la migration 2026-11-02_invitation_clients.sql : les inscrits
        // se comptent, les récompenses pas encore. On le dit, sans échouer.
        console.error("[mes_invitations] récompenses illisibles :", e.message);
      }
      return res.status(200).json({ inscrits, recompenses, mois_sur_un_an: moisSurUnAn, prestataires, prestataires_abonnes: prestatairesAbonnes });
    } catch (e) {
      console.error("[mes_invitations] lecture impossible :", e.message);
      return res.status(502).json({ error: "Le bilan de vos invitations est indisponible pour le moment." });
    }
  }

  // ── declarer_siret : le prestataire déclare SON SIRET, une seule fois ──
  //
  // Voir api/_siret.js (13/11/2026). Le navigateur n'a pas le droit d'écrire
  // `profiles.siret` (migration secu_profils_siret_non_modifiable) : c'est ici,
  // en service role, après vérification — format et clé, puis registre SIRENE
  // (entreprise existante et active) —, et SEULEMENT si la fiche n'en a pas
  // encore : un changement passe par le support.
  if (req.body?.action === "declarer_siret") {
    const SUPABASE_URL = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
    const SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
    if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return res.status(500).json({ error: "Configuration serveur manquante" });
    const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
    if (!caller) return res.status(401).json({ error: "Session expirée — reconnectez-vous." });
    if (await refuserCompteBloque(res, caller, SUPABASE_URL, SERVICE_ROLE_KEY)) return;
    const v = validerSiret(req.body?.siret);
    if (!v.ok) return res.status(400).json({ error: v.erreur });
    const sr = { "apikey": SERVICE_ROLE_KEY, "Authorization": `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json" };

    const fr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}&select=role,siret,missions_enabled,missions_enabled_at`, { headers: sr });
    const fiche = await fr.json().catch(() => null);
    if (!fr.ok || !Array.isArray(fiche)) {
      console.error(`[declarer_siret] fiche de ${caller.id} illisible (${fr.status})`);
      return res.status(503).json({ error: "Votre dossier est momentanément indisponible. Réessayez dans un instant." });
    }
    if (fiche[0]?.role !== "prestataire") return res.status(403).json({ error: "Réservé aux prestataires." });
    // Accès déjà ouvert : l'échéance de l'attestation URSSAF court, depuis
    // l'inscription faute de SIRET. Un premier SIRET la ferait partir de
    // l'immatriculation — d'une entreprise créée la veille, elle reculerait.
    // C'est la faille fermée le 14/10/2026 : ce cas passe par le support.
    // L'accès ouvert UNE fois suffit : suspendu ensuite (attestation manquante),
    // le compte a `missions_enabled` à false, et un premier SIRET y aurait
    // reculé l'échéance avant la réouverture (relecture du 13/11/2026).
    if (fiche[0]?.missions_enabled === true || fiche[0]?.missions_enabled_at) {
      return res.status(409).json({ error: "Votre accès aux prestations est déjà ouvert : pour ajouter votre SIRET, écrivez à support@alane.fr." });
    }
    // Un SIREN (9 chiffres) admis à l'inscription se COMPLÈTE par le SIRET de la
    // même entreprise — même immatriculation, rien ne recule. Tout autre SIRET
    // déjà présent ne se remplace pas.
    // Celui du compte aussi : un compte ancien peut l'avoir dans user_metadata
    // sans l'avoir sur sa fiche — le remplacer l'effaçait aux yeux de la liste
    // noire (relecture du 13/11/2026).
    // L'écriture plus bas se conditionne à la valeur de la FICHE (un SIREN venu
    // du seul compte se complète sur une fiche vide).
    const actuel = String(fiche[0]?.siret || caller.user_metadata?.siret || "").replace(/\s/g, "");
    const completion = /^\d{9}$/.test(actuel) && v.siret.startsWith(actuel);
    if (actuel && !completion) {
      return res.status(409).json({ error: "Un SIRET est déjà enregistré sur votre dossier. Pour le modifier, écrivez à support@alane.fr." });
    }

    // Chaque essai qui arrive ici interroge le registre SIRENE, partagé avec les
    // traitements planifiés (7 requêtes/s) : 5 par 10 minutes et par compte. Les
    // erreurs de saisie, refusées plus haut sans appel, ne comptent pas.
    if (checkContactRateLimit(`siret:${caller.id}`, 5)) {
      return res.status(429).json({ error: "Trop d'essais. Réessayez dans quelques minutes, ou écrivez à support@alane.fr." });
    }
    let entreprise;
    try { entreprise = await entrepriseSirene(v.siret); }
    catch (e) {
      console.error("[declarer_siret] registre SIRENE :", e.message);
      return res.status(503).json({ error: "Le registre des entreprises ne répond pas. Réessayez dans un instant." });
    }
    if (!entreprise) return res.status(400).json({ error: "Ce SIRET est introuvable dans le registre des entreprises. Vérifiez les 14 chiffres — une entreprise créée il y a quelques jours peut aussi ne pas y figurer encore." });
    if (!entreprise.actif) return res.status(400).json({ error: "Cette entreprise est fermée d'après le registre des entreprises." });

    // Conditionnée à l'état lu : deux envois simultanés n'écrivent pas deux numéros.
    const wr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}&${fiche[0]?.siret ? `siret=eq.${encodeURIComponent(fiche[0].siret)}` : "siret=is.null"}`, {
      method: "PATCH", headers: { ...sr, "Prefer": "return=representation" }, body: JSON.stringify({ siret: v.siret }),
    });
    const ecrit = await wr.json().catch(() => null);
    if (!wr.ok) {
      console.error(`[declarer_siret] SIRET de ${caller.id} non enregistré (${wr.status}) : ${JSON.stringify(ecrit).slice(0, 200)}`);
      return res.status(502).json({ error: "Votre SIRET n'a pas pu être enregistré. Réessayez." });
    }
    if (!Array.isArray(ecrit) || ecrit.length === 0) {
      return res.status(409).json({ error: "Un SIRET est déjà enregistré sur votre dossier. Pour le modifier, écrivez à support@alane.fr." });
    }

    // Aussi dans user_metadata, comme le fait le back-office : la liste noire
    // (validation du profil, suppression du compte) et le contrôle de la
    // validation l'y lisent. Écrit sur la fiche seulement, il leur échappait —
    // et l'anti-recréation avec (relecture du 13/11/2026).
    // Le service d'authentification FUSIONNE user_metadata : n'envoyer que le
    // SIRET. Relire puis réécrire le tout écrasait une modification du profil
    // faite entre-temps (relecture du 13/11/2026).
    try {
      const mr = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${caller.id}`, {
        method: "PUT", headers: sr, body: JSON.stringify({ user_metadata: { siret: v.siret } }),
      });
      if (!mr.ok) throw new Error(`écriture refusée (${mr.status})`);
    } catch (e) {
      console.error(`[declarer_siret] SIRET de ${caller.id} enregistré sur la fiche mais PAS dans le compte — liste noire aveugle sur lui :`, e.message);
    }

    // La liste noire, comme à la validation du profil : un SIRET d'un compte
    // supprimé retrouve sa consommation (essai épuisé), il ne repart pas à zéro.
    try {
      const filtreBl = filtreListeNoire(empreintes({ siret: v.siret }));
      if (filtreBl) {
        const blParams = new URLSearchParams({ and: dansLaConservation(filtreBl), select: "id,missions_completed_month", limit: "1" });
        const blRes = await fetch(`${SUPABASE_URL}/rest/v1/account_blacklist?${blParams}`, { headers: sr });
        const bl = await blRes.json().catch(() => null);
        if (!blRes.ok || !Array.isArray(bl)) throw new Error(`liste noire illisible (${blRes.status})`);
        if (bl.length) {
          const restaure = { trial_exhausted: true };
          if (Number(bl[0].missions_completed_month) > 0) restaure.missions_completed_month = Number(bl[0].missions_completed_month);
          const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}`, { method: "PATCH", headers: { ...sr, "Prefer": "return=minimal" }, body: JSON.stringify(restaure) });
          if (!pr.ok) console.error(`[declarer_siret] ${caller.id} : SIRET en liste noire, consommation NON restaurée (${pr.status})`);
          else console.warn(`[declarer_siret] ${caller.id} : SIRET en liste noire — consommation restaurée`);
        }
      }
    } catch (e) {
      console.error(`[declarer_siret] liste noire non vérifiée pour ${caller.id} — elle le sera à la validation du profil :`, e.message);
    }

    console.log(`[declarer_siret] SIRET ${completion ? "complété" : "déclaré"} par ${caller.id}`);
    return res.status(200).json({ ok: true, entreprise: entreprise.nom });
  }

  // ── track_referral: link new user to referrer ────────────────────
  if (req.body?.action === "track_referral") {
    const { newUserId, referrerUUID } = req.body;
    if (!newUserId || !referrerUUID) return res.status(400).json({ error: "Missing fields" });
    const isUuid = v => /^[0-9a-f-]{36}$/i.test(String(v || ""));
    if (!isUuid(newUserId) || !isUuid(referrerUUID)) return res.status(400).json({ error: "IDs invalides" });
    if (newUserId === referrerUUID) return res.status(400).json({ error: "Auto-parrainage interdit" });

    // S-09: le parrainage ne peut être enregistré que par le nouvel utilisateur lui-même
    const SUPABASE_URL_REF = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
    const SERVICE_ROLE_KEY_REF = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
    if (!SUPABASE_URL_REF || !SERVICE_ROLE_KEY_REF) return res.status(500).json({ error: "Config missing" });
    const callerRef = await verifyUser(req, SUPABASE_URL_REF, SERVICE_ROLE_KEY_REF);
    if (!callerRef) return res.status(401).json({ error: "Non authentifié" });
    if (callerRef.id !== newUserId) return res.status(403).json({ error: "Non autorisé — vous ne pouvez enregistrer que votre propre parrainage" });

    const SUPABASE_URL     = SUPABASE_URL_REF;
    const SERVICE_ROLE_KEY = SERVICE_ROLE_KEY_REF;

    const hdrs = {
      "apikey": SERVICE_ROLE_KEY,
      "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      "Prefer": "return=minimal",
    };

    try {
      // Rattachement du filleul à son parrain. La récompense n'est PLUS évaluée
      // ici : la plateforme promet « 3 filleuls ABONNÉS », et un filleul qui vient
      // de s'inscrire n'a rien souscrit. L'évaluation se fait donc au moment où il
      // souscrit réellement, dans le webhook Stripe.
      // Le parrain doit exister. L'identifiant vient du navigateur : sans ce
      // contrôle, n'importe quelle chaîne au format uuid était rattachée.
      const lecture = { "apikey": SERVICE_ROLE_KEY, "Authorization": `Bearer ${SERVICE_ROLE_KEY}` };
      const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${referrerUUID}&select=id`, { headers: lecture });
      const parrainRows = await pr.json().catch(() => []);
      if (!pr.ok || !Array.isArray(parrainRows) || parrainRows.length === 0) {
        return res.status(404).json({ error: "Parrain introuvable." });
      }

      // Déjà rattaché à CE parrain : c'est la base qui l'a fait à la création du
      // compte (handle_new_user, 24/09/2026). Rien à refaire, ce n'est pas une erreur.
      const fr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${newUserId}&select=referred_by,created_at`, { headers: lecture });
      const filleulRows = await fr.json().catch(() => []);
      if (Array.isArray(filleulRows) && filleulRows[0]?.referred_by === referrerUUID) {
        return res.status(200).json({ ok: true, deja: true });
      }
      // Un parrainage se noue À L'INSCRIPTION. Un compte ancien pouvait se
      // rattacher après coup à n'importe quel prestataire, et lui faire gagner
      // le mois offert de « Invitez vos clients » pour un client qui n'était
      // pas nouveau (02/11/2026). Le filet ne sert qu'à la session qui suit
      // l'inscription : vingt-quatre heures suffisent largement.
      const creeLe = Date.parse(filleulRows?.[0]?.created_at || "");
      if (!Number.isFinite(creeLe) || Date.now() - creeLe > 24 * 3600000) {
        console.error(`[track_referral] rattachement refusé — compte ${newUserId} créé il y a plus de 24 h`);
        return res.status(409).json({ error: "Le parrainage se fait à l'inscription." });
      }

      const patchFilleul = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${newUserId}&referred_by=is.null`, {
        method: "PATCH", headers: { ...hdrs, "Prefer": "return=representation" },
        body: JSON.stringify({ referred_by: referrerUUID }),
      });
      const lignes = await patchFilleul.json().catch(() => []);
      if (!patchFilleul.ok || !Array.isArray(lignes) || lignes.length === 0) {
        // Filtre sur referred_by IS NULL : un parrainage ne se réattribue pas.
        console.error(`[track_referral] rattachement refusé — filleul ${newUserId} déjà parrainé ou écriture impossible (${patchFilleul.status})`);
        return res.status(409).json({ error: "Ce compte est déjà rattaché à un parrain." });
      }

      // Le compteur est recalculé depuis la source plutôt qu'incrémenté : deux
      // inscriptions simultanées se perdaient mutuellement.
      const cntRes = await fetch(
        `${SUPABASE_URL}/rest/v1/profiles?referred_by=eq.${referrerUUID}&select=id`,
        { method: "HEAD", headers: { ...hdrs, "Prefer": "count=exact" } }
      );
      const plage = cntRes.headers.get("content-range") || "";
      const newCount = parseInt(plage.split("/")[1], 10) || 0;
      await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${referrerUUID}`, {
        method: "PATCH", headers: hdrs,
        body: JSON.stringify({ referral_count: newCount }),
      }).catch(e => console.error("[track_referral] compteur non mis à jour :", e.message));

      return res.status(200).json({ ok: true, newCount });
    } catch (e) {
      console.error("track_referral error:", e);
      return res.status(500).json({ error: "Erreur serveur" });
    }
  }

  // ── delete_account: RGPD art. 17 droit à l'effacement ───────────
  if (req.body?.action === "delete_account") {
    const SUPABASE_URL     = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
    const SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
    if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return res.status(500).json({ error: "Configuration manquante" });
    const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
    if (!caller) return res.status(401).json({ error: "Non authentifié" });
    const userId = caller.id;
    const hdrs = { "apikey": SERVICE_ROLE_KEY, "Authorization": `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json" };
    try {
      // S-10: block deletion if user has active missions
      //
      // « À remplacer » et « en litige » manquaient : un client pouvait supprimer
      // son compte en pleine contestation, et la prestation en attente d'un
      // remplaçant perdait son client. Une lecture refusée ne vaut pas « rien en
      // cours » : on ne supprime pas sans savoir.
      const activeMissionsRes = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?or=(client_id.eq.${userId},prestataire_id.eq.${userId})&status=in.(${STATUTS_EN_COURS.join(",")})&select=id&limit=1`,
        { headers: hdrs }
      );
      const activeMissions = await activeMissionsRes.json().catch(() => null);
      if (!activeMissionsRes.ok || !Array.isArray(activeMissions)) {
        console.error(`[delete_account] contrôle des prestations en cours impossible (${activeMissionsRes.status}) — suppression refusée pour ${userId}`);
        return res.status(503).json({ error: "Vérification impossible pour le moment — réessayez dans quelques minutes." });
      }
      if (activeMissions.length > 0) {
        return res.status(409).json({ error: "Impossible de supprimer votre compte : vous avez une prestation en cours. Terminez ou annulez vos prestations actives avant de supprimer votre compte." });
      }

      // Versement encore en attente : depuis que le virement est différé de 48 h
      // après la fin (CGPS art. 17.1), une prestation validée n'est plus payée
      // dans la foulée. Un prestataire qui supprimait son compte le soir même
      // perdait donc son argent : son profil disparaît, le traitement des
      // versements ne retrouve plus son compte Stripe, et la somme reste bloquée
      // sans que personne ne s'en aperçoive.
      //
      // L'article 16.1 des CGPS l'écrivait déjà — « la résiliation n'est pas
      // possible si des fonds sont en séquestre au nom de l'utilisateur » — mais
      // rien ne le vérifiait.
      const versementsRes = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?prestataire_id=eq.${userId}`
        + `&payout_status=in.(${VERSEMENTS_DUS.join(",")})`
        + `&select=id,payout_due_at&order=payout_due_at&limit=1`,
        { headers: hdrs }
      );
      if (versementsRes.ok) {
        const enAttente = await versementsRes.json().catch(() => []);
        if (Array.isArray(enAttente) && enAttente.length > 0) {
          const due = enAttente[0].payout_due_at
            ? new Date(enAttente[0].payout_due_at).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long" })
            : null;
          return res.status(409).json({
            error: "Impossible de supprimer votre compte : un versement vous est encore dû"
              + (due ? `, prévu le ${due}` : "")
              + ". Attendez qu'il soit émis, ou écrivez à support@alane.fr.",
          });
        }
      } else {
        // On ne supprime pas un compte sans avoir pu vérifier qu'on ne lui doit
        // rien : le silence coûterait de l'argent à quelqu'un.
        console.error(`[delete_account] contrôle des versements impossible (${versementsRes.status}) — suppression refusée pour ${userId}`);
        return res.status(503).json({ error: "Vérification impossible pour le moment — réessayez dans quelques minutes." });
      }

      // Une somme due à ALANE, active ou contestée, partait avec le compte
      // (étude du 13/10/2026). Elle se règle ou se tranche d'abord.
      const dues = await creancesOuvertes(userId, SUPABASE_URL, hdrs, "delete_account");
      if (!dues.lisible) {
        return res.status(503).json({ error: "Vérification impossible pour le moment — réessayez dans quelques minutes." });
      }
      if (dues.nombre > 0) {
        return res.status(409).json({
          error: `Impossible de supprimer votre compte : une somme de ${euros(dues.total)} reste due à ALANE. `
            + "Écrivez à support@alane.fr pour la régler ou la contester ; votre compte pourra être supprimé ensuite.",
        });
      }

      // L'abonnement d'abord : il n'était pas résilié, et Stripe continuait de
      // prélever chaque mois un compte qui n'existait plus. S'il ne peut pas
      // l'être, on s'arrête là — rien n'a encore été effacé.
      if (!await resilierAbonnement(userId, SUPABASE_URL, hdrs, "delete_account")) {
        return res.status(503).json({ error: "Votre abonnement n'a pas pu être résilié : votre compte n'a pas été supprimé. "
          + "Réessayez dans quelques minutes, ou écrivez à support@alane.fr." });
      }

      // Empreinte anti-recréation, AVANT l'anonymisation qui rend les données
      // illisibles.
      //
      // La suppression par le backoffice alimentait `account_blacklist` ; la
      // suppression par l'utilisateur lui-même, non. Or c'est le chemin que les
      // gens empruntent. Il suffisait donc de supprimer son compte depuis
      // l'application, puis de se réinscrire, pour retrouver un essai gratuit —
      // et recommencer autant de fois que voulu. Le dispositif anti-abus
      // n'existait que pour les comptes supprimés par l'administration.
      //
      // La table ne stocke que des empreintes, jamais de données en clair : elle
      // reste compatible avec le droit à l'effacement, qu'elle sert même, en
      // évitant de conserver les identifiants pour arriver au même résultat.
      let empreinteBL = null;
      try {
        const prSup = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}&select=rib,siret&limit=1`, { headers: hdrs });
        const pdSup = prSup.ok ? await prSup.json().catch(() => []) : [];
        const ribSup = (Array.isArray(pdSup) && pdSup[0]?.rib) || caller.user_metadata?.rib || null;
        const telSup   = caller.user_metadata?.telephone || null;
        // La fiche d'abord : le navigateur ne peut pas l'écrire, user_metadata si (13/11/2026).
        const siretSup = (Array.isArray(pdSup) && pdSup[0]?.siret) || caller.user_metadata?.siret || caller.user_metadata?.kbis || null;

        // Calculée ici, inscrite une fois le compte supprimé (`inscrireListeNoire`).
        if (caller.email || telSup || ribSup || siretSup) {
          empreinteBL = ligneListeNoire(
            { email: caller.email, telephone: telSup, iban: ribSup, siret: siretSup },
            { reason: "account_deleted: suppression par l'utilisateur" });
        }
      } catch (blErr) {
        // On ne bloque pas la suppression : le droit à l'effacement prime sur le
        // dispositif anti-abus. Mais on le signale.
        console.error("[delete_account] empreinte anti-recréation non calculée :", blErr.message);
      }

      // Non bloquant (le compte est supprimé plus bas), mais un échec est dit :
      // un profil resté nominatif après une demande d'effacement est à reprendre.
      await ecrireVerifie(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}`,
        { prenom: "Anonymisé", nom: "Anonymisé", cashback_balance: 0, missions_completed_month: 0, commandes_mois: 0 },
        hdrs, "delete_account/anonymisation du profil");
      // L'anonymisation des prestations efface l'adresse d'intervention, y compris
      // sur des prestations déjà facturées. C'est licite tant que la facture, elle,
      // est conservée : l'article L123-22 du Code de commerce impose dix ans de
      // conservation des pièces justificatives, et le RGPD art. 17.3.b réserve
      // expressément les traitements nécessaires à une obligation légale.
      //
      // C'est l'objet de `factures_archives` (migration 2026-08-07) : la facture y
      // est figée à l'émission, avec l'identité des parties et l'adresse telles
      // qu'elles étaient. Effacer ici ne détruit donc plus la pièce comptable.
      //
      // Si l'archive est absente — migration non appliquée — on le signale : sans
      // elle, cette anonymisation détruirait une pièce à conserver.
      try {
        const archRes = await fetch(`${SUPABASE_URL}/rest/v1/factures_archives?select=numero&limit=1`, { headers: hdrs });
        if (archRes.status === 404) {
          console.error("[delete_account] factures_archives absente — l'anonymisation des "
            + "prestations va effacer des données figurant sur des factures déjà émises. "
            + "Appliquer 2026-08-07_factures_archivees.sql.");
        }
      } catch (e) {
        console.error("[delete_account] vérification de l'archive impossible :", e.message);
      }

      await anonymiserPrestations(userId, SUPABASE_URL, hdrs, "delete_account");
      await fetch(`${SUPABASE_URL}/rest/v1/candidatures?prestataire_id=eq.${userId}`, { method: "DELETE", headers: hdrs });
      await fetch(`${SUPABASE_URL}/rest/v1/notifications?user_id=eq.${userId}`, { method: "DELETE", headers: hdrs });
      await fetch(`${SUPABASE_URL}/rest/v1/support_tickets?user_id=eq.${userId}`, {
        method: "PATCH", headers: { ...hdrs, "Prefer": "return=minimal" },
        body: JSON.stringify({ user_email: null, user_name: null, user_id: null }),
      });
      if (!await effacerPieces(userId, SUPABASE_URL, hdrs, "delete_account")) {
        // Le compte n'est pas supprimé : sinon les pièces d'identité resteraient
        // dans le stockage, introuvables, et l'écran dirait le contraire. Un
        // nouvel essai les retrouve par le dossier du compte.
        return res.status(503).json({ error: "Vos documents n'ont pas pu être effacés pour le moment : votre compte n'a pas été supprimé. "
          + "Réessayez dans quelques minutes, ou écrivez à support@alane.fr." });
      }
      // La réponse de la base est lue : elle refusait la suppression de tout
      // prestataire ayant déjà travaillé, et l'écran annonçait « supprimé ».
      // Les données sont effacées : l'empreinte s'inscrit même si la fermeture du
      // compte échoue ici — le support la termine à la main, et l'empreinte ne
      // doit pas se perdre en route (relecture du 20/10/2026).
      const compteSupprime = await supprimerCompteAuth(userId, SUPABASE_URL, hdrs, "delete_account");
      await inscrireListeNoire(SUPABASE_URL, hdrs, empreinteBL, `delete_account ${userId}`);
      if (!compteSupprime) {
        return res.status(500).json({ error: "Vos données ont été effacées, mais la fermeture du compte n'a pas abouti. "
          + "Écrivez à support@alane.fr : nous la terminerons." });
      }
      return res.status(200).json({ success: true });
    } catch (e) {
      console.error("delete_account error:", e.message);
      return res.status(500).json({ error: "Erreur lors de la suppression. Contactez le support." });
    }
  }

  // ── default: support ticket ───────────────────────────────────────
  const { subject, message, userEmail, userName, _hp } = req.body || {};
  if (!subject || !message) return res.status(400).json({ error: "Sujet et message requis" });
  if (message.length < 10) return res.status(400).json({ error: "Le message doit contenir au moins 10 caractères" });
  if (subject.length > 200) return res.status(400).json({ error: "Le sujet ne doit pas dépasser 200 caractères" });
  if (message.length > 5000) return res.status(400).json({ error: "Le message ne doit pas dépasser 5000 caractères" });
  if (userEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(userEmail)) return res.status(400).json({ error: "Adresse email invalide" });
  // Anti-spam : honeypot + rate limit (tous les utilisateurs, limite plus haute si authentifié)
  if (_hp) return res.status(200).json({ success: true }); // Champ honeypot rempli = bot

  const SUPABASE_URL     = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
  const SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return res.status(500).json({ error: "Configuration serveur manquante" });
  }

  // Le formulaire est public — il sert aussi aux visiteurs non inscrits — mais
  // l'identité, elle, ne se déclare pas.
  //
  // `userId` était lu depuis le corps de la requête, et servait à deux choses :
  // relever la limite anti-spam de 3 à 20 messages par dix minutes, et attribuer
  // le ticket à un compte. Il suffisait donc d'inventer un identifiant pour
  // obtenir la limite haute, et d'en copier un vrai pour faire écrire un ticket
  // au nom de quelqu'un d'autre.
  //
  // Le jeton est vérifié quand il est présent ; l'identifiant retenu est celui
  // qu'il porte, jamais celui du corps.
  const ticketCaller = req.headers.authorization
    ? await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY)
    : null;
  const ticketUserId = ticketCaller?.id || null;

  const rlIp = (req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",").at(-1).trim();
  const rlMax = ticketUserId ? 20 : 3; // 20/10min pour authentifiés, 3/10min pour anonymes
  if (checkContactRateLimit(rlIp, rlMax)) return res.status(429).json({ error: "Trop de messages envoyés — réessayez dans 10 minutes" });

  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/support_tickets`, {
      method: "POST",
      headers: {
        "apikey": SERVICE_ROLE_KEY,
        "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
        "Prefer": "return=minimal",
      },
      body: JSON.stringify({ subject, message, user_email: userEmail||null, user_name: userName||null, user_id: ticketUserId, status: "open" }),
    });

    if (!r.ok) {
      console.error("Supabase support error:", await r.text());
      return res.status(500).json({ error: "Impossible d'enregistrer le ticket" });
    }

    if (ADMIN_EMAIL) {
      await sendEmail({
        to: ADMIN_EMAIL,
        subject: `[Support] ${subject}`,
        html: emailHtml(`
          <p>Nouveau ticket support reçu.</p>
          <table style="width:100%;border-collapse:collapse;margin:16px 0;">
            <tr><td style="padding:8px 0;border-bottom:1px solid #eee;color:#888;width:120px;">De</td><td style="padding:8px 0;border-bottom:1px solid #eee;font-weight:600;">${esc(userName)||"Inconnu"} (${esc(userEmail)||"email inconnu"})</td></tr>
            <tr><td style="padding:8px 0;color:#888;">Sujet</td><td style="padding:8px 0;font-weight:600;">${esc(subject)}</td></tr>
          </table>
          <div style="background:#f8f8fb;border-left:3px solid #7C6FE0;padding:14px 16px;border-radius:0 8px 8px 0;margin-top:16px;white-space:pre-wrap;">${esc(message)}</div>
        `),
      });
    }

    return res.status(200).json({ success: true });
  } catch (e) {
    console.error("support.js error:", e);
    return res.status(500).json({ error: "Erreur serveur" });
  }
}
