import { PARRAINAGE_FILLEULS } from "./_invitation_regles.js";
import { prixMensuelCentimes } from "./_invitation.js";
import { notifier } from "./_push.js";
import { resendBody, euros, sendEmail, esc } from "./_email.js";
import { debiterCashback, alignerReductionSurPaiement } from "./_cashback.js";
import { rafraichirStatutCompte } from "./_connect.js";
export const config = { api: { bodyParser: false } };

async function getRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", c => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/**
 * Ce que le webhook écrit sur la prestation après un paiement réussi, ou null s'il
 * ne doit rien écrire.
 *
 * Le webhook n'affecte que ce que le paiement désigne lui-même : un prestataire
 * (candidature acceptée). Sans prestataire désigné, il ne touche à rien — sans quoi
 * la prestation passait « attribuée » à personne (constaté à la relecture le
 * 26/09/2026 ; dormant, l'événement n'étant pas abonné chez Stripe).
 */
export function patchApresPaiement(intentId, prestataireId, prestataireRetenu) {
  if (prestataireRetenu) return { stripe_payment_intent: intentId, status: "assigned", prestataire_id: prestataireRetenu };
  if (prestataireId) return { stripe_payment_intent: intentId, status: "needs_replacement", prestataire_id: null };
  return null;
}

// Un paiement abouti pour une prestation que RÈGLE DÉJÀ un autre paiement, ou
// qui a été annulée ou refusée avant lui, est remboursé (clé d'idempotence
// propre à ce paiement). Une prestation illisible, ou portant ce même paiement,
// ne déclenche rien.
async function rembourserDoublon(missionId, intent, supabaseUrl, headers, cle) {
  try {
    const r = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${missionId}&select=stripe_payment_intent,status`, { headers });
    const rows = await r.json().catch(() => null);
    const m = Array.isArray(rows) && rows[0];
    if (!r.ok || !m) {
      console.error(`[stripe-webhook] ${intent.id} : prestation ${missionId} illisible (${r.status}) — doublon éventuel NON vérifié.`);
      return;
    }
    if (m.stripe_payment_intent === intent.id) {
      console.log(`[stripe-webhook] ${intent.id} : prestation ${missionId} déjà traitée par ce paiement — rien à faire.`);
      return;
    }
    // Aucun paiement rattaché : ce n'est un doublon que si la prestation est
    // ANNULÉE ou REFUSÉE — le paiement a abouti après sa fermeture, et rien ne le
    // rendait : le journal disait « rien à faire » (relecture du 05/10/2026).
    // Sur une prestation encore vivante, ce paiement peut être le sien : on n'y
    // touche pas.
    // `closed` aussi : la tâche planifiée clôt ainsi une demande restée sans
    // prestataire et sans paiement (relecture du 06/10/2026). Une prestation
    // `closed` après un litige porte, elle, son paiement : elle n'entre pas ici.
    const fermee = ["cancelled", "refused", "rejected", "closed"].includes(m.status);
    if (!m.stripe_payment_intent && !fermee) {
      console.error(`[stripe-webhook] ${intent.id} : prestation ${missionId} (${m.status}) sans paiement rattaché, non mise à jour — à vérifier.`);
      return;
    }
    const rr = await fetch("https://api.stripe.com/v1/refunds", {
      method: "POST",
      headers: { "Authorization": `Bearer ${cle}`, "Content-Type": "application/x-www-form-urlencoded", "Idempotency-Key": `refund-doublon-${intent.id}` },
      body: new URLSearchParams({ payment_intent: intent.id, "metadata[alane_operation]": "doublon", reason: "duplicate" }).toString(),
    });
    const rd = await rr.json().catch(() => null);
    if (rd?.id || rd?.error?.code === "charge_already_refunded") {
      console.error(`[stripe-webhook] DOUBLON ${intent.id} remboursé : prestation ${missionId} `
        + (m.stripe_payment_intent ? `déjà réglée par ${m.stripe_payment_intent}.` : `fermée (${m.status}) avant le paiement.`));
    } else {
      console.error(`[stripe-webhook] ⚠️ DOUBLON ${intent.id} NON remboursé (prestation ${missionId}, réglée par ${m.stripe_payment_intent}) :`, JSON.stringify(rd?.error || rd).slice(0, 200));
    }
  } catch (e) {
    console.error(`[stripe-webhook] doublon ${intent.id} non traité :`, e.message);
  }
}

// Ce paiement porte-t-il une opposition qui interdit de verser ? Ouverte, ou
// PERDUE (la banque a repris l'argent), ou close par remboursement : oui. Seules
// une opposition gagnée (`won`, `warning_closed`) ou évitée (`prevented`) ne
// retiennent rien. « Perdue » comptait comme close : gagner l'autre opposition
// de la prestation levait la retenue d'une opposition perdue (relecture du
// 25/10/2026). Illisible : oui — mieux vaut garder une retenue que payer ce que
// la banque reprendra.
// `null` : illisible POUR UN TEMPS (429, 5xx, réseau). L'appelant ne tranche pas
// et répond 500, pour que Stripe réémette : lue comme « bloquante », une panne
// passagère effaçait le terme de la retenue, et rien ne la levait plus
// (relecture du 27/10/2026). Un refus durable (clé absente ou révoquée : 401)
// ne se répare pas en réémettant — Stripe finirait par désactiver le webhook,
// paiements compris : la retenue est alors maintenue, comme avant, et le
// journal le crie (relecture du 28/10/2026).
export async function oppositionBloquante(paymentIntent, cle, sauf = null) {
  try {
    const r = await fetch(`https://api.stripe.com/v1/disputes?payment_intent=${encodeURIComponent(paymentIntent)}&limit=10`, { headers: { "Authorization": `Bearer ${cle}` } });
    const d = await r.json().catch(() => null);
    if (!r.ok || !Array.isArray(d?.data)) {
      if (r.ok || r.status === 429 || r.status >= 500) {
        console.error(`[dispute.closed] oppositions de ${paymentIntent} illisibles (${r.status}) — Stripe réémettra.`);
        return null;
      }
      console.error(`[dispute.closed] ⚠️ oppositions de ${paymentIntent} REFUSÉES par Stripe (${r.status}) — `
        + "retenue maintenue sans terme, à lever au back-office. Vérifier STRIPE_SECRET_KEY.");
      // « refus » reste vrai (la retenue est maintenue), mais l'appelant le
      // distingue d'une opposition réellement ouverte : il prévient l'équipe
      // (relecture du 29/10/2026).
      return "refus";
    }
    // `sauf` : l'opposition qui vient de se clore, déjà connue.
    return d.data.some(x => x.id !== sauf && !["won", "warning_closed", "prevented"].includes(x.status));
  } catch (e) {
    console.error(`[dispute.closed] oppositions de ${paymentIntent} illisibles — Stripe réémettra :`, e.message);
    return null;
  }
}

// Un paiement abouti qui ne peut être rattaché à rien (candidature retirée,
// métadonnées fausses) est signalé à l'équipe — sauf s'il est DÉJÀ celui de la
// prestation (livraison répétée, ou rattachement par l'application entre-temps).
// Rend "deja_rattache", "signale" ou "illisible".
export async function signalerPaiementOrphelin(missionId, intent, supabaseUrl, headers) {
  let m;
  try {
    const r = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${missionId}&select=stripe_payment_intent,client_id`, { headers });
    const rows = r.ok ? await r.json().catch(() => null) : null;
    if (!Array.isArray(rows)) {
      console.error(`[stripe-webhook] ${intent.id} : prestation ${missionId} illisible (${r.status}) — Stripe réémettra.`);
      return "illisible";
    }
    m = rows[0] || null;
  } catch (e) {
    console.error(`[stripe-webhook] ${intent.id} : prestation ${missionId} illisible :`, e.message);
    return "illisible";
  }
  if (m?.stripe_payment_intent === intent.id) return "deja_rattache";
  const montant = euros((intent.amount_received || intent.amount || 0) / 100);
  // Une trace DURABLE d'abord : un ticket de support, comme pour une contestation
  // — un courriel perdu laissait un client débité sans rien nulle part
  // (relecture du 25/10/2026).
  // Le client : celui du paiement, sinon celui de la prestation — le paiement
  // d'une candidature acceptée ne porte pas `metadata[client]` (relecture du 26/10/2026).
  const client = intent.metadata?.client || m?.client_id || null;
  // Un seul ticket par paiement : Stripe livre « au moins une fois ».
  try {
    const dj = await fetch(`${supabaseUrl}/rest/v1/support_tickets?subject=like.*${encodeURIComponent(intent.id)}*&select=id&limit=1`, { headers });
    const deja = dj.ok ? await dj.json().catch(() => null) : null;
    if (Array.isArray(deja) && deja.length) return "signale";
  } catch (e) {
    console.error(`[stripe-webhook] tickets illisibles pour ${intent.id} — on poursuit :`, e.message);
  }
  let ticket = false, panneTicket = false;
  if (client) {
    try {
      const t = await fetch(`${supabaseUrl}/rest/v1/support_tickets`, {
        method: "POST", headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ subject: `[Interne] Paiement sans candidature — ${montant} — ${intent.id}`,
          message: `Le paiement ${intent.id} a abouti, mais sa candidature n'existe plus : rien n'a été affecté. `
            + "Si l'application ne l'a pas rattaché à la prestation, le rembourser depuis Stripe.",
          user_id: client, status: "open" }),
      });
      ticket = t.ok;
      panneTicket = t.status >= 500;
      if (!t.ok) console.error(`[stripe-webhook] paiement ${intent.id} sans candidature — ticket NON créé (${t.status}).`);
    } catch (e) {
      panneTicket = true;
      console.error(`[stripe-webhook] paiement ${intent.id} sans candidature — ticket NON créé :`, e.message);
    }
  }
  const admin = process.env.ADMIN_EMAIL; // espaces significatifs : pas de nettoyage (CLAUDE.md 1.4)
  const parti = admin ? await sendEmail({ to: admin,
    subject: `⚠️ Paiement sans candidature — ${montant}`,
    html: `<p>Le paiement <strong>${esc(intent.id)}</strong> a abouti, mais sa candidature n'existe plus : rien n'a été affecté.</p>`
      + `<p>Prestation <strong>${esc(missionId)}</strong> : si l'application ne l'a pas rattaché, remboursez-le depuis Stripe.</p>` }) : false;
  if (!ticket && parti !== true) {
    // Ni ticket ni courriel. Panne passagère de la base : 500, Stripe réémettra.
    // Cause permanente (réglage absent, ticket refusé) : réémettre n'y changerait
    // rien et finirait par faire désactiver le webhook — on le journalise fort.
    // Sans client, aucun ticket n'est possible : le courriel est la seule trace,
    // et son échec peut être passager — Stripe réémet (relecture du 27/10/2026).
    // Passager seulement : `sendEmail` rend `undefined` sur une panne, `false`
    // sur un refus de Resend, `null` sans clé — ces deux derniers sont durables.
    // Réémettre sur une cause durable finirait par faire désactiver le webhook
    // (relecture du 28/10/2026).
    const courrielEnPanne = parti === undefined;
    const reemettre = panneTicket || (!client && Boolean(admin) && courrielEnPanne);
    console.error(`[stripe-webhook] ⚠️ paiement ${intent.id} sans candidature — ni ticket ni alerte${reemettre ? " : Stripe réémettra" : " : À TRAITER À LA MAIN"}.`);
    if (reemettre) return "illisible";
  }
  return "signale";
}

/**
 * Ce que le webhook écrit dans `profiles` quand un abonnement change d'état.
 *
 * La référence de l'abonnement (`stripe_subscription_id`) n'est effacée que
 * quand il est MORT (supprimé, ou statut `canceled` / `incomplete_expired`).
 * Elle l'était aussi sur un simple impayé (`past_due`, `unpaid`, `incomplete`),
 * que Stripe continue de relancer — et rien ne la rétablissait quand le paiement
 * finissait par aboutir (étude d'octobre 2026). Le profil restait abonné, sans
 * référence : supprimer son compte ne résiliait plus l'abonnement, qui
 * continuait d'être prélevé ; changer de formule en ouvrait un second ;
 * « Résilier » répondait « aucun abonnement ». Un abonnement redevenu actif
 * réinscrit désormais sa référence.
 *
 * @param {string} type   type de l'événement Stripe
 * @param {object} sub    l'abonnement
 * @param {string|null} plan  plan à appliquer s'il est actif
 */
export function ecritureAbonnement(type, sub, plan) {
  const actif = type === "customer.subscription.updated" && ["active", "trialing"].includes(sub?.status);
  if (actif) {
    const fin = sub?.current_period_end ? new Date(sub.current_period_end * 1000).toISOString().split("T")[0] : null;
    return {
      plan_abonnement: plan || "premium",
      subscription_end_date: fin,
      ...(sub?.id ? { stripe_subscription_id: sub.id } : {}),
    };
  }
  const mort = type === "customer.subscription.deleted" || ["canceled", "incomplete_expired"].includes(sub?.status);
  return {
    plan_abonnement: "free",
    subscription_end_date: null,
    ...(mort ? { stripe_subscription_id: null } : {}),
  };
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  const STRIPE_SECRET_KEY      = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
  const STRIPE_WEBHOOK_SECRET  = (process.env.STRIPE_WEBHOOK_SECRET || "").replace(/\s/g, "");
  const SUPABASE_URL           = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
  const SERVICE_ROLE_KEY       = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");

  if (!STRIPE_SECRET_KEY) return res.status(500).end();

  // STRIPE_WEBHOOK_SECRET est obligatoire en production — sans lui, n'importe qui peut forger des événements
  if (!STRIPE_WEBHOOK_SECRET) {
    console.error("[stripe-webhook] STRIPE_WEBHOOK_SECRET non configuré — webhook rejeté pour sécurité");
    return res.status(500).json({ error: "Webhook non configuré" });
  }

  const rawBody = await getRawBody(req);
  const sig     = req.headers["stripe-signature"];

  // Vérification signature — toujours obligatoire
  if (!sig) return res.status(400).json({ error: "Signature manquante" });
  try {
    const crypto = await import("crypto");
    const tsMatch = sig.match(/t=(\d+)/);
    const v1Matches = [...sig.matchAll(/v1=([a-f0-9]+)/g)].map(m => m[1]);
    const tsStr = tsMatch?.[1];
    if (!tsStr || !v1Matches.length) return res.status(400).json({ error: "Signature invalide" });
    if (Math.abs(Date.now() / 1000 - parseInt(tsStr, 10)) > 300) return res.status(400).json({ error: "Timestamp expiré" });
    const payload  = `${tsStr}.${rawBody.toString()}`;
    // Deux secrets possibles : celui du webhook historique (événements v1) et,
    // depuis le passage à Connect v2 (05/10/2026), celui de la destination
    // d'événements v2 — Stripe en signe chacune avec son propre secret.
    // `STRIPE_WEBHOOK_SECRET_V2` est facultatif : absent, seul le premier vaut.
    const secrets = [STRIPE_WEBHOOK_SECRET, (process.env.STRIPE_WEBHOOK_SECRET_V2 || "").replace(/\s/g, "")].filter(Boolean);
    const valid = secrets.some(secret => {
      const expectedBuf = Buffer.from(crypto.default.createHmac("sha256", secret).update(payload).digest("hex"), "hex");
      return v1Matches.some(v1 => {
        try { return expectedBuf.length === v1.length / 2 && crypto.default.timingSafeEqual(expectedBuf, Buffer.from(v1, "hex")); } catch { return false; }
      });
    });
    if (!valid) return res.status(400).json({ error: "Signature invalide" });
  } catch { return res.status(400).json({ error: "Erreur signature" }); }

  let event;
  try { event = JSON.parse(rawBody.toString()); }
  catch { return res.status(400).json({ error: "JSON invalide" }); }

  // ── Événements Connect v2 (« légers ») ───────────────────────────────
  // Ils ne portent que l'identifiant de l'objet concerné, pas son état : on
  // relit donc le compte chez Stripe, et l'on n'y croit rien d'autre. Toute
  // évolution d'un compte (capacité de virement, exigences) déclenche la
  // relecture — c'est l'équivalent v2 de `account.updated`.
  if (event?.object === "v2.core.event") {
    const compteId = event.related_object?.id;
    if (typeof event.type === "string" && event.type.startsWith("v2.core.account")
        && typeof compteId === "string" && compteId.startsWith("acct_") && SUPABASE_URL && SERVICE_ROLE_KEY) {
      const statut = await rafraichirStatutCompte({
        compteId, statutConnu: undefined, stripeKey: STRIPE_SECRET_KEY, supabaseUrl: SUPABASE_URL,
        headers: { "apikey": SERVICE_ROLE_KEY, "Authorization": `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json" },
      });
      console.log(`[stripe-webhook] ${event.type} → compte ${compteId} : ${statut || "état non relu"}`);
      // État non relu : 500, pour que Stripe renvoie l'événement plus tard.
      if (!statut) return res.status(500).json({ error: "Compte non relu" });
    }
    return res.status(200).json({ received: true });
  }

  if (event.type === "payment_intent.succeeded") {
    const intent = event.data.object;

    // ── Recharge wallet ───────────────────────────────────────────
    if (intent.metadata?.type === "wallet_topup") {
      const topupUserId = intent.metadata?.user_id;
      const topupAmount = Number(intent.metadata?.amount_euros) || (intent.amount / 100);
      if (topupUserId && topupAmount > 0 && SUPABASE_URL && SERVICE_ROLE_KEY) {
        const wHdrs = {
          "apikey":        SERVICE_ROLE_KEY,
          "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
          "Content-Type":  "application/json",
          "Prefer":        "return=minimal",
        };
        try {
          // Recharge idempotente et atomique. Stripe réémet l'événement tant qu'il
          // n'a pas reçu de 2xx : sur un dépassement de délai de la fonction, le
          // crédit étant déjà écrit, la recharge était rejouée et le solde crédité
          // deux fois. Le chemin des prestations disposait de ce contrôle, celui du
          // portefeuille sortait avant de l'atteindre.
          //
          // `crediter_portefeuille` enregistre la recharge et incrémente le solde
          // dans une seule transaction, la clé primaire du registre étant
          // l'identifiant du paiement : l'idempotence est garantie par la base.
          // Renvoie NULL si la recharge avait déjà été traitée.
          let newBal = null;
          const rpc = await fetch(`${SUPABASE_URL}/rest/v1/rpc/crediter_portefeuille`, {
            method: "POST",
            headers: { ...wHdrs, "Prefer": "return=representation" },
            body: JSON.stringify({ p_user_id: topupUserId, p_amount: topupAmount, p_payment_intent: intent.id }),
          });

          if (rpc.ok) {
            const soldeRpc = await rpc.json().catch(() => null);
            if (soldeRpc === null || soldeRpc === undefined) {
              console.log(`[wallet_topup] recharge ${intent.id} déjà traitée — ignorée.`);
              return res.status(200).json({ received: true });
            }
            newBal = Number(soldeRpc);
          } else if (rpc.status === 404) {
            // Migration 2026-07-30_argent_recharge_portefeuille_idempotente non
            // encore appliquée : on retombe sur l'ancien comportement pour ne pas
            // bloquer les recharges, en le signalant clairement.
            console.error("[wallet_topup] procédure crediter_portefeuille absente — "
              + "repli sur l'ancien crédit, NON protégé contre un double traitement. "
              + "Appliquer la migration 2026-07-30_argent_recharge_portefeuille_idempotente.sql.");
            const profR    = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${topupUserId}&select=prepaid_balance`, {
              headers: { ...wHdrs, "Prefer": "return=representation" },
            });
            const profData = await profR.json().catch(() => []);
            const current  = Number(Array.isArray(profData) && profData[0]?.prepaid_balance || 0);
            newBal = Math.round((current + topupAmount) * 100) / 100;
            const upd = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${topupUserId}`, {
              method: "PATCH", headers: wHdrs, body: JSON.stringify({ prepaid_balance: newBal }),
            });
            if (!upd.ok) {
              console.error("[stripe-webhook/wallet_topup] PATCH failed", upd.status);
              return res.status(500).json({ error: "Wallet update failed" });
            }
          } else {
            const txt = await rpc.text().catch(() => "");
            console.error(`[wallet_topup] crédit refusé (${rpc.status}) : ${txt}`);
            return res.status(500).json({ error: "Wallet update failed" });
          }
          await notifier({
              user_id: topupUserId, type: "cashback",
              title: "Wallet rechargé 💳",
              body: `${topupAmount.toFixed(2).replace(".", ",")} € ajoutés à votre wallet ALANE. Solde : ${newBal.toFixed(2).replace(".", ",")} €.`,
            }, SUPABASE_URL, wHdrs).catch(e => console.error("[wallet_topup] notification failed:", e));
          // Email de confirmation de recharge
          const RESEND_API_KEY_W = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
          const RESEND_FROM_W    = process.env.RESEND_FROM || "ALANE <no-reply@alane.fr>";
          if (RESEND_API_KEY_W) {
            try {
              const userR = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${topupUserId}`, {
                headers: { "apikey": SERVICE_ROLE_KEY, "Authorization": `Bearer ${SERVICE_ROLE_KEY}` },
              });
              if (userR.ok) {
                const uData = await userR.json();
                const userEmail = uData?.email;
                const prenom = uData?.user_metadata?.prenom || "";
                if (userEmail) {
                  await fetch("https://api.resend.com/emails", {
                    method: "POST",
                    headers: { "Authorization": `Bearer ${RESEND_API_KEY_W}`, "Content-Type": "application/json" },
                    body: resendBody({
                      from: RESEND_FROM_W,
                      to: userEmail,
                      subject: `Wallet rechargé — ${topupAmount.toFixed(2).replace(".", ",")} € disponibles sur ALANE`,
                      html: `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;background:#050E20;color:#fff;padding:32px;border-radius:16px"><h2 style="color:#F0B429;margin:0 0 8px">Wallet rechargé 💳</h2><p style="color:rgba(255,255,255,0.7);margin:0 0 20px">Bonjour${prenom ? " " + prenom : ""},</p><div style="background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.1);border-radius:12px;padding:16px 20px;margin:0 0 20px"><div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.08)"><span style="color:rgba(255,255,255,0.5)">Montant rechargé</span><strong>+${topupAmount.toFixed(2).replace(".", ",")} €</strong></div><div style="display:flex;justify-content:space-between;padding:6px 0"><span style="color:rgba(255,255,255,0.5)">Nouveau solde</span><strong style="color:#F0B429">${newBal.toFixed(2).replace(".", ",")} €</strong></div></div><p style="color:rgba(255,255,255,0.6);font-size:13px;line-height:1.6">Ces fonds seront utilisés automatiquement lors de votre prochain paiement de prestation, sans frais Stripe supplémentaires.</p><p style="color:rgba(255,255,255,0.3);font-size:12px;margin-top:24px">© ALANE — Cet email est envoyé automatiquement, merci de ne pas y répondre.</p></div>`,
                    }),
                  }).catch(e => console.error("[wallet_topup] email failed:", e));
                }
              }
            } catch (e) { console.error("[stripe-webhook] traitement de la recharge de portefeuille interrompu :", e.message); }
          }
        } catch (e) {
          console.error("[stripe-webhook/wallet_topup] error:", e);
          return res.status(500).json({ error: "Supabase unavailable" });
        }
      }
      return res.status(200).json({ received: true });
    }

    // Semaine suivante d'une série (api/_recurrence.js) : le serveur crée,
    // prélève ET affecte lui-même, dans le même appel. Ce chemin-ci passerait la
    // prestation en « assigned » sans que le prestataire ait accepté — et
    // `programmerOccurrenceSuivante` ne pourrait plus la lui proposer.
    if (intent.metadata?.type === "serie") {
      console.log(`[stripe-webhook] paiement de série ${intent.id} — traité par le serveur, ignoré ici.`);
      return res.status(200).json({ received: true });
    }

    const missionId     = intent.metadata?.mission;
    const candidatureId = intent.metadata?.candidature_id;
    const prestataireId = intent.metadata?.prestataire_id;
    if (missionId && SUPABASE_URL && SERVICE_ROLE_KEY) {
      const headers = {
        "apikey":        SERVICE_ROLE_KEY,
        "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
        "Content-Type":  "application/json",
        "Prefer":        "return=minimal",
      };

      // Vérification anti-fraude : le prestataireId du metadata doit correspondre à la candidature en DB
      if (candidatureId && prestataireId) {
        try {
          const candVerif = await fetch(`${SUPABASE_URL}/rest/v1/candidatures?id=eq.${candidatureId}&prestataire_id=eq.${prestataireId}&select=id`, { headers });
          // Une erreur de la base n'est pas une candidature introuvable : Stripe
          // réémettra (relecture du 24/10/2026).
          if (!candVerif.ok) {
            console.error(`[stripe-webhook] ${intent.id} : candidatures illisibles (${candVerif.status}) — Stripe réémettra.`);
            return res.status(500).json({ error: "Supabase unavailable" });
          }
          const candData = await candVerif.json().catch(() => null);
          if (!Array.isArray(candData)) return res.status(500).json({ error: "Supabase unavailable" });
          if (candData.length === 0) {
            // Candidature retirée entre la création du paiement et sa confirmation,
            // ou métadonnées fausses : rien n'est affecté. Le paiement n'est PAS
            // remboursé d'office — l'application peut le rattacher au même instant
            // (`assign_after_payment`), et un remboursement croisé laisserait une
            // prestation attribuée sur un paiement rendu (relecture du 24/10/2026).
            // L'équipe est prévenue et tranche.
            console.error(`[stripe-webhook] ${intent.id} : candidature ${candidatureId} introuvable pour ${prestataireId} — rien d'affecté, équipe prévenue.`);
            const issue = await signalerPaiementOrphelin(missionId, intent, SUPABASE_URL, headers);
            if (issue === "illisible") return res.status(500).json({ error: "Supabase unavailable" });
            return res.status(200).json({ received: true }); // Ne pas retenter — les metadata sont invalides
          }
        } catch(e) {
          console.error("[stripe-webhook] candidature verification error:", e.message);
          return res.status(500).json({ error: "Supabase unavailable" }); // Retenter
        }
      }

      // Idempotency : si ce PaymentIntent est déjà enregistré, ignorer silencieusement
      try {
        const idempotCheck = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${missionId}&stripe_payment_intent=eq.${intent.id}&select=id`, { headers });
        const idempotData = await idempotCheck.json().catch(() => []);
        if (Array.isArray(idempotData) && idempotData.length > 0) {
          console.log("[stripe-webhook] PaymentIntent already processed — skipping idempotent retry", intent.id);
          return res.status(200).json({ received: true });
        }
      } catch(e) {
        console.error("[stripe-webhook] idempotency check error:", e.message);
        return res.status(500).json({ error: "Supabase unavailable" });
      }

      // Le prestataire doit toujours avoir accès aux prestations au moment de
      // l'affectation.
      //
      // Ce chemin est parallèle à `assign_after_payment` de /api/missions, qui
      // vérifie `status=approved` et `missions_enabled`. Le webhook, lui, ne
      // vérifiait rien : entre la création du paiement et sa confirmation par
      // Stripe, l'administration peut avoir suspendu le compte ou retiré son
      // accès. La prestation lui était malgré tout attribuée.
      //
      // En cas de refus, on n'abandonne pas le paiement : la prestation est
      // marquée payée et repart en recherche de prestataire, comme après un
      // désistement. L'argent est encaissé, le client doit être servi.
      let prestataireRetenu = prestataireId;
      if (prestataireId) {
        try {
          const pv = await fetch(
            `${SUPABASE_URL}/rest/v1/profiles?id=eq.${prestataireId}&status=eq.approved&missions_enabled=is.true&select=id`,
            { headers: { ...headers, "Prefer": "return=representation" } }
          );
          const pvd = pv.ok ? await pv.json().catch(() => []) : [];
          if (!Array.isArray(pvd) || pvd.length === 0) {
            console.error(`[stripe-webhook] ${prestataireId} n'a plus accès aux prestations — `
              + `prestation ${missionId} payée mais remise en recherche.`);
            prestataireRetenu = null;
          }
        } catch (e) {
          // Indisponibilité de la base : on renvoie 500 pour que Stripe réémette,
          // plutôt que d'affecter sans avoir pu vérifier.
          console.error("[stripe-webhook] vérification du prestataire impossible :", e.message);
          return res.status(500).json({ error: "Supabase unavailable" });
        }
      }

      const patch = patchApresPaiement(intent.id, prestataireId, prestataireRetenu);
      if (!patch) {
        // Réservation ordinaire : le prestataire n'est pas dans le paiement (il est
        // rattaché par `assign_after_payment` ou `affecter_tiers`, qui relisent le
        // paiement chez Stripe). Ce chemin la passait en « assigned » SANS
        // prestataire, et l'affectation de l'application, arrivée ensuite, était
        // refusée (« déjà traitée ») : payée, attribuée à personne, et personne
        // prévenu. On laisse l'application faire.
        console.log(`[stripe-webhook] ${intent.id} : prestation ${missionId} sans prestataire dans le paiement — affectation laissée à l'application.`);
        return res.status(200).json({ received: true });
      }

      // Opération critique : si Supabase est down, retourner 500 → Stripe retentera
      let missionPatch;
      try {
        // Et seulement si aucun AUTRE paiement n'y est rattaché, comme `filtrePaiementLibre`
        // de missions.js : un second paiement écrasait le premier sur une prestation
        // « needs_replacement » ou « pending_acceptance », qui restait encaissé sans
        // jamais être rendu (relecture du 23/10/2026). Il part désormais en doublon.
        missionPatch = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${missionId}&status=not.in.(completed,closed,cancelled,refused,rejected,assigned)`
          + `&or=(stripe_payment_intent.is.null,stripe_payment_intent.eq.${encodeURIComponent(intent.id)})`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=representation" }, body: JSON.stringify(patch),
        });
      } catch (e) {
        console.error("stripe-webhook: Supabase down, Stripe will retry", e);
        return res.status(500).json({ error: "Supabase unavailable" });
      }
      if (!missionPatch.ok) {
        console.error("stripe-webhook: mission PATCH failed", missionPatch.status, await missionPatch.text());
        return res.status(500).json({ error: "Mission update failed" });
      }
      const patchedRows = await missionPatch.json().catch(() => []);
      if (!Array.isArray(patchedRows) || patchedRows.length === 0) {
        // Déjà traitée — par CE paiement (livraison répétée : rien à faire) ou
        // par un AUTRE (deux candidatures acceptées, deux onglets) : ce second
        // paiement n'est alors rattaché à rien, et l'argent restait encaissé
        // sans contrepartie (relecture du 04/10/2026). Il est remboursé.
        await rembourserDoublon(missionId, intent, SUPABASE_URL, headers, STRIPE_SECRET_KEY);
        return res.status(200).json({ received: true });
      }

      // Le paiement est confirmé : le cashback promis au tunnel est prélevé ici.
      // `assign_after_payment` fait le même appel sur le chemin applicatif ; le
      // drapeau `cashback_debite` rend le second sans effet, quel que soit
      // l'ordre d'arrivée. Un échec ne bloque jamais le webhook : Stripe
      // retenterait tout l'événement pour un avantage commercial.
      // Un paiement plus réduit que la réduction inscrite (préparé avant que la
      // case soit décochée) fait d'abord réaligner celle-ci : sans quoi rien
      // n'était débité (relecture du 30/12/2026).
      const aDebiter = await alignerReductionSurPaiement(patchedRows[0],
        intent.metadata?.cashback_applique, SUPABASE_URL, headers,
        // Ce que la carte a payé : la réduction ne couvre que le reste.
        Number(intent.amount_received || intent.amount || 0) / 100 || null);
      await debiterCashback(aDebiter, SUPABASE_URL, headers);

      // Prestataire écarté : le client doit savoir que sa prestation est payée
      // mais qu'on lui cherche quelqu'un d'autre. Sans ce message, il attend un
      // professionnel qui ne viendra pas.
      if (prestataireId && !prestataireRetenu) {
        const clientMission = patchedRows[0] || {};
        if (clientMission.client_id) {
          await notifier({
              user_id: clientMission.client_id, type: "mission", ref_id: missionId,
              title: "Recherche d'un autre professionnel 🔄",
              body: "Votre paiement est bien enregistré. Le professionnel pressenti n'est plus disponible : "
                  + "nous recherchons un remplaçant et vous préviendrons dès qu'il est trouvé.",
            }, SUPABASE_URL, headers).catch(e => console.error("[stripe-webhook] notification client échouée :", e.message));
        }
      }

      // Opérations secondaires : on ne bloque pas Stripe si elles échouent.
      // Elles n'ont de sens que si le prestataire a bien été retenu : accepter sa
      // candidature et lui annoncer « proposition acceptée » alors qu'il vient
      // d'être écarté serait un message faux.
      if (candidatureId && prestataireRetenu) {
        await fetch(`${SUPABASE_URL}/rest/v1/candidatures?id=eq.${candidatureId}`, {
          method: "PATCH", headers, body: JSON.stringify({ status: "accepted" }),
        }).catch(e => console.error("candidature accept failed:", e));
        await fetch(`${SUPABASE_URL}/rest/v1/candidatures?mission_id=eq.${missionId}&id=neq.${candidatureId}`, {
          method: "PATCH", headers, body: JSON.stringify({ status: "rejected" }),
        }).catch(e => console.error("candidature reject failed:", e));
        if (prestataireRetenu) {
          await notifier({ user_id: prestataireRetenu, type: "mission", title: "Proposition acceptée ✅", body: "Votre proposition a été acceptée et le paiement confirmé. Préparez-vous pour la prestation !"}, SUPABASE_URL, headers).catch(e => console.error("notification failed:", e));
        }
      }
    }
  }

  if (event.type === "checkout.session.completed") {
    const session        = event.data.object;
    const userId         = session.metadata?.user_id || session.client_reference_id;
    const plan           = session.metadata?.plan;
    const billing        = session.metadata?.billing || "monthly";
    const subscriptionId = session.subscription || null;
    const customerId     = session.customer     || null;

    if (userId && plan && SUPABASE_URL && SERVICE_ROLE_KEY) {
      const hdrs = {
        "apikey":        SERVICE_ROLE_KEY,
        "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
        "Content-Type":  "application/json",
      };

      // Use actual current_period_end from Stripe subscription rather than estimating
      let endDate = null;
      if (subscriptionId && STRIPE_SECRET_KEY) {
        try {
          const subR = await fetch(`https://api.stripe.com/v1/subscriptions/${subscriptionId}`, {
            headers: { "Authorization": `Bearer ${STRIPE_SECRET_KEY}` },
          });
          if (subR.ok) {
            const sub = await subR.json();
            if (sub.current_period_end) endDate = new Date(sub.current_period_end * 1000).toISOString();
          }
        } catch (e) { console.error("[stripe-webhook] période d'abonnement Stripe illisible — date de fin non mise à jour :", e.message); }
      }
      if (!endDate) {
        const daysToAdd = billing === "yearly" ? 365 : 30;
        endDate = new Date(Date.now() + daysToAdd * 86400000).toISOString();
      }

      let existingUser;
      try {
        // GET first to merge — PUT replaces entirely, so we must preserve existing metadata
        const getR = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${userId}`, { headers: hdrs });
        if (!getR.ok) {
          console.error("stripe-webhook: GET user failed before PUT, aborting to avoid metadata loss", getR.status);
          return res.status(500).json({ error: "User fetch failed" });
        }
        existingUser = await getR.json();
        const existingMeta = existingUser.user_metadata || {};
        const r = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${userId}`, {
          method: "PUT",
          headers: hdrs,
          body: JSON.stringify({ user_metadata: {
            ...existingMeta,
            plan_abonnement: plan,
            subscription_end_date: endDate,
            ...(customerId ? { stripe_customer_id: customerId } : {}),
          }}),
        });
        if (!r.ok) {
          console.error("stripe-webhook: user metadata update failed", r.status);
          return res.status(500).json({ error: "User update failed" });
        }
        // `profiles` est la SOURCE du plan : l'application ne lit jamais
        // user_metadata pour cela. Cette écriture était la seule des deux à ne
        // pas être vérifiée — et un `.catch()` n'attrape que les erreurs
        // réseau, pas un refus de PostgREST, qui résout normalement.
        //
        // L'abonné payait donc son abonnement et restait en plan gratuit, sans
        // que rien ne le signale. Répondre 500 fait réessayer Stripe, ce que le
        // bloc au-dessus fait déjà pour l'autre écriture.
        const rp = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}`, {
          method: "PATCH",
          headers: { ...hdrs, "Prefer": "return=representation" },
          body: JSON.stringify({ plan_abonnement: plan, subscription_end_date: endDate }),
        }).catch(e => { console.error("stripe-webhook: profiles PATCH failed", e.message); return null; });
        const lp = rp ? await rp.json().catch(() => []) : null;
        if (!rp || !rp.ok || !Array.isArray(lp) || lp.length === 0) {
          console.error(`stripe-webhook: plan ${plan} NON accordé à ${userId} (${rp?.status}) — abonnement payé sans effet.`);
          return res.status(500).json({ error: "Profile update failed" });
        }
      } catch (e) {
        console.error("stripe-webhook: Supabase down on checkout.session.completed", e);
        return res.status(500).json({ error: "Supabase unavailable" });
      }

      // Store subscription/customer IDs in profiles table for lifecycle tracking
      const profilePatch = {
        plan_abonnement: plan,
        subscription_end_date: endDate ? endDate.split("T")[0] : null,
        trial_exhausted: false,
        ...(subscriptionId ? { stripe_subscription_id: subscriptionId } : {}),
        ...(customerId     ? { stripe_customer_id: customerId }         : {}),
      };
      await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}`, {
        method: "PATCH",
        headers: { ...hdrs, "Prefer": "return=minimal" },
        body: JSON.stringify(profilePatch),
      }).catch(e => console.error("[checkout] profile patch failed:", e.message));

      // ── Récompense de parrainage ──────────────────────────────────
      //
      // C'est ici, et pas à l'inscription, qu'elle se joue : la plateforme promet
      // « 3 filleuls ABONNÉS = 1 mois offert », et c'est à cet instant qu'un filleul
      // devient abonné. Le code l'accordait autrefois dès trois simples créations de
      // compte — trois inscriptions suffisaient donc à obtenir un abonnement payant.
      await (async () => {
        try {
          const fRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}&select=referred_by`, { headers: hdrs });
          const parrainId = ((await fRes.json().catch(() => []))[0] || {}).referred_by;
          if (!parrainId) return;

          const pRes = await fetch(
            `${SUPABASE_URL}/rest/v1/profiles?id=eq.${parrainId}&select=plan_abonnement,subscription_end_date,referral_rewards_granted,stripe_customer_id,stripe_subscription_id`,
            { headers: hdrs }
          );
          const parrain = (await pRes.json().catch(() => []))[0];
          if (!parrain) return;
          if (parrain.referral_rewards_granted === undefined) {
            console.error("[parrainage] colonne referral_rewards_granted absente — récompense non accordée. "
              + "Appliquer la migration 2026-08-05_parrainage_recompenses.sql.");
            return;
          }

          // Filleuls réellement abonnés, recomptés depuis la source.
          const cRes = await fetch(
            `${SUPABASE_URL}/rest/v1/profiles?referred_by=eq.${parrainId}&plan_abonnement=neq.free&select=id`,
            { method: "HEAD", headers: { ...hdrs, "Prefer": "count=exact" } }
          );
          const abonnes = parseInt((cRes.headers.get("content-range") || "").split("/")[1], 10) || 0;
          const duesTotal = Math.floor(abonnes / PARRAINAGE_FILLEULS);
          const dejaAccordees = Number(parrain.referral_rewards_granted) || 0;
          if (duesTotal <= dejaAccordees) return;

          // ── Parrain déjà ABONNÉ : un avoir chez Stripe (décision d'Alexandre du 01/10/2026)
          //
          // On ne faisait qu'avancer `subscription_end_date` en base : Stripe
          // continuait de prélever le mois suivant, et le « mois offert » ne
          // l'était pas. L'avoir — un mois de son abonnement, au prix réellement
          // payé — vient en déduction de sa prochaine facture. La récompense est
          // d'abord RÉSERVÉE (écriture conditionnelle : deux livraisons du
          // webhook n'accordent pas deux mois), puis l'avoir est créé avec une
          // clé d'idempotence propre à cette récompense.
          let abonnePayant = !!(parrain.stripe_subscription_id && parrain.stripe_customer_id
            && parrain.plan_abonnement && parrain.plan_abonnement !== "free");
          // Le prix d'un mois est lu AVANT la réservation, par la règle commune
          // (remises et quantité comprises). Lu après, une panne ou une remise
          // illisible consommait la récompense sans rien payer (relecture du
          // 10/11/2026). Panne : rien n'est réservé, la récompense sera
          // recalculée à la prochaine livraison pour ce parrain. Prix nul
          // (remise à 100 %) ou abonnement disparu : pas d'avoir — le mois est
          // offert comme à un parrain non abonné, plus bas, comme le fait déjà
          // la récompense d'invitation.
          let prixMois = null;
          if (abonnePayant) {
            try { prixMois = await prixMensuelCentimes(parrain, STRIPE_SECRET_KEY); }
            catch (e) {
              // Rien ne repasse ici d'office : seul l'abonnement d'un AUTRE filleul
              // de ce parrain recalcule la récompense. Le journal le dit, pour
              // qu'elle ne se perde pas en silence (relecture du 11/11/2026).
              console.error(`[parrainage] prix de l'abonnement de ${parrainId} illisible (${e.message}) — rien réservé. `
                + `À FAIRE À LA MAIN si le problème persiste : ${duesTotal - dejaAccordees} mois offert(s) dû(s) ; créer l'avoir d'un mois dans Stripe `
                + `(Clients → le client ${parrain.stripe_customer_id} → Solde → Ajuster), puis passer referral_rewards_granted à ${duesTotal}.`);
              return;
            }
            if (!(prixMois > 0)) abonnePayant = false;
          }
          if (abonnePayant) {
            const reserve = await fetch(
              `${SUPABASE_URL}/rest/v1/profiles?id=eq.${parrainId}&referral_rewards_granted=eq.${dejaAccordees}`,
              { method: "PATCH", headers: { ...hdrs, "Prefer": "return=representation" },
                body: JSON.stringify({ referral_rewards_granted: duesTotal }) }
            );
            const reserveRows = await reserve.json().catch(() => []);
            // Refus de la base ≠ « déjà accordée » : seul un tableau vide veut dire
            // qu'une autre livraison est passée. Un refus était avalé sans trace,
            // et le mois offert perdu sans que personne le sache (relecture du
            // 02/10/2026, CLAUDE.md §1.2).
            if (!reserve.ok) {
              console.error(`[parrainage] réservation de la récompense refusée pour ${parrainId} (${reserve.status}) : `
                + `${JSON.stringify(reserveRows).slice(0, 200)} — mois offert NON accordé, à reprendre à la main.`);
              return;
            }
            if (!Array.isArray(reserveRows) || reserveRows.length === 0) return; // déjà accordée par une autre livraison
            const moisOfferts = duesTotal - dejaAccordees;
            let avoirCentimes = 0;
            try {
              // Le prix lu avant la réservation, par la règle commune (09-10/11/2026).
              avoirCentimes = prixMois * moisOfferts;
              const ar = await fetch(`https://api.stripe.com/v1/customers/${encodeURIComponent(parrain.stripe_customer_id)}/balance_transactions`, {
                method: "POST",
                headers: { "Authorization": `Bearer ${STRIPE_SECRET_KEY}`, "Content-Type": "application/x-www-form-urlencoded",
                  "Idempotency-Key": `parrainage-${parrainId}-${duesTotal}` },
                body: new URLSearchParams({ amount: String(-avoirCentimes), currency: "eur",
                  description: `Parrainage ALANE : ${moisOfferts} mois offert${moisOfferts > 1 ? "s" : ""}` }).toString(),
              });
              const ad = await ar.json().catch(() => ({}));
              if (!ar.ok || !ad?.id) throw new Error(ad?.error?.message || `avoir refusé (${ar.status})`);
            } catch (e) {
              console.error(`[parrainage] AVOIR NON CRÉÉ pour ${parrainId} (${moisOfferts} mois, client Stripe ${parrain.stripe_customer_id}) : ${e.message} `
                + "— récompense enregistrée : créer l'avoir à la main dans Stripe (Clients → le client → Solde → Ajuster).");
              return;
            }
            await notifier({
                user_id: parrainId, type: "system",
                title: "🎁 1 mois offert — parrainage",
                body: `Trois de vos filleuls sont désormais abonnés : un mois de votre abonnement vous est offert. `
                    + `Un avoir de ${euros(avoirCentimes / 100)} sera déduit de votre prochain prélèvement.`,
              }, SUPABASE_URL, hdrs).catch(e => console.error("[parrainage] notification non envoyée :", e?.message));
            console.log(`[parrainage] avoir de ${avoirCentimes} c pour ${parrainId} — ${abonnes} filleuls abonnés, ${duesTotal} récompense(s) au total`);
            return;
          }

          // Jamais de déclassement : un parrain déjà Elite conservait autrefois son
          // plan écrasé en « premium », avec une date de fin à trente jours — sa
          // souscription réelle s'en trouvait tronquée. On prolonge, on ne remplace.
          const finActuelle = parrain.subscription_end_date ? new Date(parrain.subscription_end_date).getTime() : 0;
          const base = Math.max(finActuelle, Date.now());
          const nouvelleFin = new Date(base + 30 * 86400000).toISOString();
          const planParrain = (parrain.plan_abonnement && parrain.plan_abonnement !== "free")
            ? parrain.plan_abonnement
            : "premium";

          // Conditionnelle : deux livraisons du webhook n'offrent pas deux mois.
          const maj = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${parrainId}&referral_rewards_granted=eq.${dejaAccordees}`, {
            method: "PATCH",
            headers: { ...hdrs, "Prefer": "return=representation" },
            body: JSON.stringify({
              plan_abonnement: planParrain,
              subscription_end_date: nouvelleFin.split("T")[0],
              referral_rewards_granted: duesTotal,
            }),
          });
          const majRows = await maj.json().catch(() => []);
          if (!maj.ok || !Array.isArray(majRows) || majRows.length === 0) {
            console.error(`[parrainage] récompense NON accordée à ${parrainId} : ${maj.status}`);
            return;
          }

          await notifier({
              user_id: parrainId, type: "system",
              title: "🎁 1 mois offert — parrainage",
              body: `Trois de vos filleuls sont désormais abonnés. Votre abonnement ${planParrain === "elite" ? "Elite" : "Premium"} est prolongé d'un mois, jusqu'au ${new Date(nouvelleFin).toLocaleDateString("fr-FR")}.`,
            }, SUPABASE_URL, hdrs).catch(e => console.error("[stripe-webhook] échec ignoré :", e?.message));
          console.log(`[parrainage] mois offert à ${parrainId} — ${abonnes} filleuls abonnés, ${duesTotal} récompense(s) au total`);
        } catch (e) {
          console.error("[parrainage] évaluation impossible :", e.message);
        }
      })();

      // Email de confirmation d'abonnement
      const RESEND_API_KEY = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
      const RESEND_FROM    = process.env.RESEND_FROM || "ALANE <no-reply@alane.fr>";
      const userEmail      = session.customer_details?.email || existingUser?.email;
      const userName       = existingUser?.user_metadata?.prenom || existingUser?.user_metadata?.name || "";
      const planLabel      = plan === "elite" ? "Elite" : "Premium";
      const billingLabel   = billing === "yearly" ? "annuel" : "mensuel";
      const endDateFr      = endDate ? new Date(endDate).toLocaleDateString("fr-FR", { day:"numeric", month:"long", year:"numeric" }) : "";
      if (RESEND_API_KEY && userEmail) {
        await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
          body: resendBody({
            from: RESEND_FROM,
            to: userEmail,
            subject: `✅ Votre abonnement ${planLabel} est activé — ALANE`,
            html: `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;background:#050E20;color:#fff;padding:32px;border-radius:16px">
  <h2 style="color:#F0B429;margin:0 0 8px">Abonnement ${planLabel} activé 🎉</h2>
  <p style="color:rgba(255,255,255,0.7);margin:0 0 24px">Bonjour${userName ? " " + userName : ""},</p>
  <p style="color:rgba(255,255,255,0.85);line-height:1.6">Votre abonnement <strong style="color:#F0B429">${planLabel} ${billingLabel}</strong> est maintenant actif sur ALANE.</p>
  <!-- Tableau, et non une mise en page flexbox : Gmail, Outlook et la plupart
       de messagerie ignorent la mise en page en flexbox. Les deux textes se
       collaient alors l'un à l'autre — « PlanElite », « Facturationmensuel » —
       sur le seul e-mail qui confirme un paiement récurrent. -->
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.1);border-radius:12px;margin:20px 0;border-collapse:separate">
    <tr>
      <td style="padding:10px 20px;border-bottom:1px solid rgba(255,255,255,0.08);color:rgba(255,255,255,0.5)">Plan</td>
      <td style="padding:10px 20px;border-bottom:1px solid rgba(255,255,255,0.08);text-align:right"><strong>${planLabel}</strong></td>
    </tr>
    <tr>
      <td style="padding:10px 20px;${endDateFr ? "border-bottom:1px solid rgba(255,255,255,0.08);" : ""}color:rgba(255,255,255,0.5)">Facturation</td>
      <td style="padding:10px 20px;${endDateFr ? "border-bottom:1px solid rgba(255,255,255,0.08);" : ""}text-align:right"><strong>${billingLabel}</strong></td>
    </tr>
    ${endDateFr ? `<tr>
      <td style="padding:10px 20px;color:rgba(255,255,255,0.5)">Renouvellement</td>
      <td style="padding:10px 20px;text-align:right"><strong>${endDateFr}</strong></td>
    </tr>` : ""}
  </table>
  <p style="color:rgba(255,255,255,0.5);font-size:13px;line-height:1.6">Vous pouvez gérer ou annuler votre abonnement à tout moment depuis votre espace prestataire → Abonnements.</p>
  <p style="color:rgba(255,255,255,0.3);font-size:12px;margin-top:24px">© ALANE — Cet email est envoyé automatiquement, merci de ne pas y répondre.</p>
</div>`,
          }),
        }).catch(e => console.error("[checkout] confirmation email failed:", e.message));
      }
    }
  }

  // ── Subscription lifecycle (auto-renewal + cancellation) ──────────────────
  if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
    const sub        = event.data.object;
    const customerId = sub.customer;
    const isActive   = event.type === "customer.subscription.updated" && ["active", "trialing"].includes(sub.status);
    const plan       = isActive ? (sub.metadata?.plan || null) : null;

    if (customerId && SUPABASE_URL && SERVICE_ROLE_KEY) {
      const hdrs = {
        "apikey":        SERVICE_ROLE_KEY,
        "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
        "Content-Type":  "application/json",
      };

      // Find user by stripe_customer_id stored in profiles
      let userId = null;
      // L'abonnement dont on parle est-il bien CELUI DU PROFIL ?
      //
      // Un même client Stripe peut porter plusieurs abonnements — c'est ce que
      // produisait le changement de formule avant le 24/08/2026, qui en créait
      // un second au lieu de modifier le premier. Le profil ne retient que le
      // dernier.
      //
      // Or ce bloc retrouvait le client par son seul identifiant Stripe et le
      // repassait en gratuit dès QU'UN de ses abonnements mourait. Un abonné
      // Elite était donc dégradé le jour où son vieil abonnement Premium était
      // enfin résilié — alors qu'il payait toujours.
      let abonnementDuProfil = null;
      try {
        const profR = await fetch(`${SUPABASE_URL}/rest/v1/profiles?stripe_customer_id=eq.${customerId}&select=id,stripe_subscription_id`, { headers: hdrs });
        if (profR.ok) {
          const profData = await profR.json().catch(() => []);
          userId = Array.isArray(profData) && profData[0]?.id || null;
          abonnementDuProfil = Array.isArray(profData) && profData[0]?.stripe_subscription_id || null;
        }
      } catch (e) { console.error("[stripe-webhook] compte introuvable pour ce client Stripe :", e.message); }

      if (!userId) {
        console.warn("[subscription] user not found for customer:", customerId);
        return res.status(200).json({ received: true });
      }

      // Un abonnement qui n'est PLUS celui du profil ne décide plus de rien.
      // Il ne s'agit pas d'ignorer l'événement en silence : on le dit, parce
      // qu'un abonnement fantôme encore facturé est un problème en soi.
      if (abonnementDuProfil && sub.id && sub.id !== abonnementDuProfil) {
        console.warn(`[subscription] ${event.type} sur ${sub.id}, qui n'est pas l'abonnement `
          + `courant de ${userId} (${abonnementDuProfil}) — ignoré. `
          + "Si cet abonnement est encore facturé, il faut le résilier dans Stripe.");
        return res.status(200).json({ received: true, ignore: "abonnement non courant" });
      }

      // Fetch existing plan as fallback when subscription metadata has no plan set
      let existingPlan = null;
      try {
        const epR = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}&select=plan_abonnement`, { headers: hdrs });
        if (epR.ok) {
          const epData = await epR.json().catch(() => []);
          existingPlan = Array.isArray(epData) && epData[0]?.plan_abonnement || null;
        }
      } catch (e) { console.error("[stripe-webhook] plan d'abonnement existant illisible :", e.message); }

      if (isActive) {
        const effectivePlan = plan || existingPlan || "premium";
        const endDate = sub.current_period_end ? new Date(sub.current_period_end * 1000).toISOString() : null;

        // Update user_metadata
        try {
          const getR = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${userId}`, { headers: hdrs });
          if (getR.ok) {
            const u = await getR.json();
            const meta = u.user_metadata || {};
            await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${userId}`, {
              method: "PUT", headers: hdrs,
              body: JSON.stringify({ user_metadata: { ...meta, plan_abonnement: effectivePlan, subscription_end_date: endDate } }),
            });
          }
        } catch (e) { console.error("[sub.updated] metadata update failed:", e.message); }

        // Même vérification que ci-dessus : c'est `profiles` que lit
        // l'application, et un refus silencieux laisserait l'abonné sur son
        // ancien plan.
        const ru = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}`, {
          method: "PATCH",
          headers: { ...hdrs, "Prefer": "return=representation" },
          body: JSON.stringify(ecritureAbonnement(event.type, sub, effectivePlan)),
        }).catch(e => { console.error("[sub.updated] profile patch failed:", e.message); return null; });
        const lu = ru ? await ru.json().catch(() => []) : null;
        if (!ru || !ru.ok || !Array.isArray(lu) || lu.length === 0) {
          console.error(`[sub.updated] plan ${effectivePlan} NON appliqué à ${userId} (${ru?.status}).`);
          return res.status(500).json({ error: "Profile update failed" });
        }

      } else {
        // Retour au gratuit : abonnement résilié, OU paiement en échec (past_due,
        // unpaid, incomplete) — tout de suite, sans attendre la fin des nouvelles
        // tentatives de Stripe (décision d'Alexandre du 30/09/2026). Dès qu'un
        // paiement aboutit, l'abonnement redevient « active » et la formule revient.
        try {
          const getR = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${userId}`, { headers: hdrs });
          if (getR.ok) {
            const u = await getR.json();
            const meta = u.user_metadata || {};
            await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${userId}`, {
              method: "PUT", headers: hdrs,
              body: JSON.stringify({ user_metadata: { ...meta, plan_abonnement: "free", subscription_end_date: null } }),
            });
          }
        } catch (e) { console.error("[sub.deleted] metadata downgrade failed:", e.message); }

        // Le sens inverse compte autant : un abonnement résilié qui reste
        // « premium » en base offre un quota que plus personne ne paie.
        const rd = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}`, {
          method: "PATCH",
          headers: { ...hdrs, "Prefer": "return=representation" },
          body: JSON.stringify(ecritureAbonnement(event.type, sub, null)),
        }).catch(e => { console.error("[sub.deleted] profile downgrade failed:", e.message); return null; });
        const ld = rd ? await rd.json().catch(() => []) : null;
        if (!rd || !rd.ok || !Array.isArray(ld) || ld.length === 0) {
          console.error(`[sub.deleted] retour au plan gratuit NON appliqué à ${userId} (${rd?.status}).`);
          return res.status(500).json({ error: "Profile downgrade failed" });
        }
      }
    }
  }

  // ── Paiement échoué : remettre la mission en open pour qu'elle reste bookable ──
  if (event.type === "payment_intent.payment_failed") {
    const intent    = event.data.object;
    const missionId = intent.metadata?.mission;
    if (missionId && SUPABASE_URL && SERVICE_ROLE_KEY) {
      const headers = {
        "apikey":        SERVICE_ROLE_KEY,
        "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
        "Content-Type":  "application/json",
        "Prefer":        "return=minimal",
      };
      // Un paiement refusé remettait la prestation en « open ». Or « open » alimente
      // la place de marché : la réservation d'un client dont la carte vient d'être
      // refusée était donc diffusée à tous les prestataires du secteur, alors qu'il
      // avait choisi quelqu'un de précis et n'avait rien payé. C'est précisément ce
      // que le tunnel évite en créant la prestation en « pending_acceptance ».
      //
      // La prestation reste donc en attente : le client peut relancer son paiement
      // depuis le même écran. Si rien n'aboutit, cron-abandon l'annule au bout de
      // deux heures — il vise exactement ces lignes (pending_acceptance, sans
      // prestataire ni paiement).
      // Seulement si le paiement refusé est CELUI de la prestation : un refus
      // arrivé en retard, après un second paiement réussi, effaçait ce paiement
      // et le prestataire d'une prestation déjà payée — que le nettoyage des
      // réservations abandonnées annulait ensuite (relecture du 29/09/2026).
      await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${missionId}&status=eq.pending_acceptance&stripe_payment_intent=eq.${encodeURIComponent(intent.id)}`, {
        method: "PATCH", headers,
        body: JSON.stringify({ prestataire_id: null, stripe_payment_intent: null }),
      }).catch(e => console.error("[payment_failed] nettoyage de la prestation échoué :", e.message));

      // Notifier le client
      try {
        const mRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${missionId}&select=client_id,metier,titre`, { headers });
        const mData = await mRes.json().catch(() => []);
        const m = Array.isArray(mData) && mData[0];
        if (m?.client_id) {
          const label = m.titre || m.metier || "la prestation";
          await notifier({
              user_id: m.client_id, type: "mission",
              title: "Paiement échoué ⚠️",
              body: `Le paiement pour « ${label} » a échoué. Veuillez réessayer depuis l'application.`,
            }, SUPABASE_URL, headers).catch(e => console.error("[stripe-webhook] échec ignoré :", e?.message));
        }
      } catch (e) { console.error("[stripe-webhook] notification d'échec de paiement non envoyée :", e.message); }
      console.log("[payment_intent.payment_failed] mission remise en open:", missionId);
    }
  }

  // ── Paiement de renouvellement échoué : avertir le prestataire ──
  if (event.type === "invoice.payment_failed") {
    const invoice    = event.data.object;
    const customerId = invoice.customer;
    if (customerId && SUPABASE_URL && SERVICE_ROLE_KEY) {
      const hdrs = {
        "apikey":        SERVICE_ROLE_KEY,
        "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
        "Content-Type":  "application/json",
      };
      let userId = null;
      try {
        const profR = await fetch(`${SUPABASE_URL}/rest/v1/profiles?stripe_customer_id=eq.${customerId}&select=id`, { headers: hdrs });
        if (profR.ok) {
          const profData = await profR.json().catch(() => []);
          userId = Array.isArray(profData) && profData[0]?.id || null;
        }
      } catch (e) { console.error("[stripe-webhook] compte introuvable pour ce client Stripe :", e.message); }
      if (userId) {
        await notifier({
            user_id: userId,
            type: "system",
            title: "⚠️ Paiement de renouvellement échoué",
            // Décision d'Alexandre du 30/09/2026 : la formule payante est
            // suspendue tant que le paiement n'aboutit pas, et revient d'elle-même
            // dès qu'il aboutit (customer.subscription.updated, ci-dessus). Le
            // message annonçait « pour conserver votre accès » un accès déjà retiré.
            body: "Le renouvellement de votre abonnement ALANE a échoué : vous êtes repassé en formule gratuite. Mettez à jour votre moyen de paiement dans votre espace ; votre formule reviendra automatiquement dès que le paiement aboutira.",
          }, SUPABASE_URL, hdrs).catch(e => console.error("[stripe-webhook] échec ignoré :", e?.message));
        console.warn(`[invoice.payment_failed] Renewal failed for user ${userId} — customer ${customerId}`);
      }
    }
  }

  // ── Chargeback (dispute) : alerter l'admin immédiatement ──
  if (event.type === "charge.dispute.created") {
    const dispute   = event.data.object;
    const chargeId  = dispute.charge;
    const amount    = (dispute.amount / 100).toFixed(2) + " €";
    const reason    = dispute.reason || "inconnu";
    const RESEND_API_KEY = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
    const RESEND_FROM    = process.env.RESEND_FROM || "ALANE <no-reply@alane.fr>";
    const ADMIN_EMAIL    = process.env.ADMIN_EMAIL;

    // Un rejet de paiement bancaire ne laissait de trace nulle part si l'email
    // d'alerte ne partait pas : ni ticket, ni prestation marquée, un simple
    // console.warn. C'est pourtant le seul événement où de l'argent déjà encaissé
    // repart, et où le prestataire risque d'être payé pour une prestation dont le
    // règlement a été repris par la banque du client.
    //
    // La prestation concernée est retrouvée par l'identifiant du paiement, et un
    // ticket de support est ouvert : le backoffice devient la trace de secours
    // quand l'email échoue ou n'est pas configuré.
    let missionLitige = null;
    if (dispute.payment_intent && SUPABASE_URL && SERVICE_ROLE_KEY) {
      try {
        const hdrsD = { "apikey": SERVICE_ROLE_KEY, "Authorization": `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json" };
        const mRes = await fetch(
          // Le paiement de la réservation, ou celui d'une prolongation : une contestation
          // d'heures supplémentaires ne retrouvait aucune prestation, et le versement,
          // qui les inclut, partait quand même (relecture du 23/10/2026).
          `${SUPABASE_URL}/rest/v1/missions?or=(stripe_payment_intent.eq.${encodeURIComponent(dispute.payment_intent)},extra_hours_payment_intent.eq.${encodeURIComponent(dispute.payment_intent)})&select=id,client_id,prestataire_id,metier,sector,date,montant_total,status,payout_status,payout_amount,payout_hold_reason,payout_hold_until&limit=1`,
          { headers: hdrsD }
        );
        missionLitige = (await mRes.json().catch(() => []))[0] || null;

        // ── Le versement du prestataire est retenu (décision d'Alexandre du
        // 30/09/2026, CGPS art. 7.4 : « une opposition bancaire ou une procédure
        // de rétrofacturation »). Sans cela, une contestation arrivée pendant les
        // 48 h laissait partir le virement : la banque reprenait l'argent au
        // client, et ALANE avait déjà payé le prestataire. Écriture
        // conditionnelle : seul un versement pas encore parti est retenu.
        // Quatre-vingt-dix jours au plus, notifié au prestataire avec son motif —
        // les deux conditions de l'article. Levée depuis le back-office si la
        // contestation est gagnée.
        if (missionLitige?.id && ["pending", "failed"].includes(missionLitige.payout_status)) {
          const maintenant = new Date();
          const jusqua = new Date(maintenant.getTime() + 90 * 86400000);
          const rr = await fetch(
            `${SUPABASE_URL}/rest/v1/missions?id=eq.${missionLitige.id}&payout_status=in.(pending,failed)`,
            { method: "PATCH", headers: { ...hdrsD, "Prefer": "return=representation" },
              body: JSON.stringify({ payout_status: "held", payout_hold_reason: "opposition_bancaire",
                payout_hold_at: maintenant.toISOString(), payout_hold_until: jusqua.toISOString() }) }
          );
          const retenu = rr.ok ? await rr.json().catch(() => []) : [];
          if (Array.isArray(retenu) && retenu.length) {
            missionLitige.retenu = true;
            if (missionLitige.prestataire_id) {
              const finLe = jusqua.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });
              await notifier({ user_id: missionLitige.prestataire_id, type: "system",
                title: "Versement suspendu",
                body: `Le versement de ${euros(missionLitige.payout_amount)} pour « ${missionLitige.metier || missionLitige.sector || "votre prestation"} » du ${missionLitige.date || "?"} est suspendu : `
                  + "le client a formé une opposition bancaire sur son paiement (CGPS art. 7.4). "
                  + `La retenue prend fin au plus tard le ${finLe}, et plus tôt si l'opposition est rejetée. `
                  + "Vous pouvez la contester à direction@alane.fr.",
              }, SUPABASE_URL, hdrsD).catch(e => console.error("[dispute] notification de retenue non envoyée :", e.message));
            }
          } else {
            console.error(`[dispute] versement de ${missionLitige.id} NON retenu (${rr.status}) — à retenir à la main depuis le back-office.`);
          }
        } else if (missionLitige?.id && missionLitige.payout_status === "held" && missionLitige.payout_hold_reason !== "opposition_bancaire") {
          // ── Versement DÉJÀ retenu pour un autre motif (réclamation…) ─────
          // Rien n'était inscrit : la levée de cette autre retenue, ou son
          // terme, laissait partir le virement pendant la contestation — la
          // banque reprenait l'argent au client, et ALANE avait payé le
          // prestataire (relecture du 18/11/2026). L'opposition bancaire prend
          // le pas : motif remplacé, terme porté au plus tard des deux. Le motif
          // précédent est rappelé dans le ticket ci-dessous.
          const maintenant = new Date();
          const quatreVingtDix = new Date(maintenant.getTime() + 90 * 86400000);
          const avant = Date.parse(missionLitige.payout_hold_until || "");
          const jusqua = Number.isFinite(avant) && avant > quatreVingtDix.getTime() ? new Date(avant) : quatreVingtDix;
          // L'ancienne retenue est TRACÉE avant d'être remplacée : une opposition
          // gagnée la rétablit, au lieu de libérer un versement que son motif
          // (fraude, créance…) retenait toujours (relecture du 19/11/2026).
          const trace = await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, {
            method: "POST", headers: { ...hdrsD, "Prefer": "return=minimal" },
            body: JSON.stringify({ action: "retenue_convertie_opposition", target_id: missionLitige.id,
              reason: missionLitige.payout_hold_reason || null,
              // `conversion_at` = le `payout_hold_at` que la conversion écrit : la
              // trace ne rétablit QUE cette retenue-là, jamais une plus récente
              // (relecture du 20/11/2026 — une trace ancienne rétablissait un motif
              // levé depuis, ou survivait à une conversion échouée).
              details: { motif_precedent: missionLitige.payout_hold_reason || null, terme_precedent: missionLitige.payout_hold_until || null, opposition: dispute.id || null, conversion_at: maintenant.toISOString() } }),
          }).catch(e => ({ ok: false, status: e.message }));
          if (!trace.ok) {
            // Sans trace, une opposition gagnée lèverait tout : la retenue d'origine
            // reste telle quelle, et l'équipe est prévenue par le ticket ci-dessous.
            console.error(`[dispute] ancienne retenue de ${missionLitige.id} NON tracée (${trace.status}) — non convertie : à convertir à la main.`);
            missionLitige.conversionImpossible = true;
          } else {
            // Conditionnée à la retenue LUE : une retenue changée entre-temps au
            // back-office n'est pas écrasée.
            const rh = await fetch(
              `${SUPABASE_URL}/rest/v1/missions?id=eq.${missionLitige.id}&payout_status=eq.held`
                + (missionLitige.payout_hold_reason ? `&payout_hold_reason=eq.${encodeURIComponent(missionLitige.payout_hold_reason)}` : "&payout_hold_reason=is.null"),
              { method: "PATCH", headers: { ...hdrsD, "Prefer": "return=representation" },
                body: JSON.stringify({ payout_hold_reason: "opposition_bancaire", payout_hold_at: maintenant.toISOString(), payout_hold_until: jusqua.toISOString() }) }
            );
            const repris = rh.ok ? await rh.json().catch(() => []) : [];
            if (Array.isArray(repris) && repris.length) {
              missionLitige.retenu = true;
              missionLitige.retenuePrecedente = missionLitige.payout_hold_reason || "inconnue";
              // Prévenu, avec le nouveau motif et le nouveau terme (CGPS 7.4).
              if (missionLitige.prestataire_id) {
                const finLe = jusqua.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });
                await notifier({ user_id: missionLitige.prestataire_id, type: "system",
                  title: "Versement suspendu",
                  body: `Le versement de ${euros(missionLitige.payout_amount)} pour « ${missionLitige.metier || missionLitige.sector || "votre prestation"} » du ${missionLitige.date || "?"}, déjà retenu, l'est désormais aussi parce que `
                    + "le client a formé une opposition bancaire sur son paiement (CGPS art. 7.4). "
                    + `Cette retenue prend fin au plus tard le ${finLe}. Vous pouvez la contester à direction@alane.fr.`,
                }, SUPABASE_URL, hdrsD).catch(e => console.error("[dispute] notification de retenue non envoyée :", e.message));
              }
            } else {
              // Déjà convertie (Stripe livre parfois deux fois le même événement,
              // en parallèle) : pas d'alerte « à faire à la main » sur une
              // retenue correcte (relecture du 20/11/2026).
              const rl = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${missionLitige.id}&select=payout_status,payout_hold_reason`, { headers: hdrsD }).catch(() => null);
              const relu = rl?.ok ? (await rl.json().catch(() => []))[0] : null;
              if (relu?.payout_status === "held" && relu?.payout_hold_reason === "opposition_bancaire") {
                missionLitige.retenu = true;
                missionLitige.retenuePrecedente = missionLitige.payout_hold_reason || "inconnue";
              } else {
                console.error(`[dispute] retenue de ${missionLitige.id} NON convertie en opposition bancaire (${rh.status}) — à faire à la main depuis le back-office.`);
                missionLitige.conversionImpossible = true;
              }
            }
          }
        } else if (missionLitige?.id && !missionLitige.payout_status) {
          // ── Contestation AVANT la clôture (décision d'Alexandre du 01/10/2026)
          //
          // Il n'y a pas encore de versement à retenir : il n'existe qu'à la
          // clôture. La retenue est donc INSCRITE maintenant (motif, date,
          // terme), et c'est le traitement des versements — seul endroit d'où
          // part un virement — qui la fait jouer au moment d'émettre, quelle
          // que soit la façon dont la prestation a été clôturée. Sans cela, la
          // banque reprenait l'argent au client et ALANE avait payé le
          // prestataire.
          const maintenant = new Date();
          const jusqua = new Date(maintenant.getTime() + 90 * 86400000);
          const ra = await fetch(
            `${SUPABASE_URL}/rest/v1/missions?id=eq.${missionLitige.id}&payout_status=is.null`,
            { method: "PATCH", headers: { ...hdrsD, "Prefer": "return=representation" },
              body: JSON.stringify({ payout_hold_reason: "opposition_bancaire",
                payout_hold_at: maintenant.toISOString(), payout_hold_until: jusqua.toISOString() }) }
          );
          const inscrite = ra.ok ? await ra.json().catch(() => []) : [];
          if (Array.isArray(inscrite) && inscrite.length) missionLitige.retenueInscrite = true;
          else console.error(`[dispute] retenue NON inscrite sur ${missionLitige.id} (${ra.status}) — à retenir à la main à la clôture.`);
        }

        if (missionLitige?.client_id) {
          const ticket = await fetch(`${SUPABASE_URL}/rest/v1/support_tickets`, {
            method: "POST",
            headers: { ...hdrsD, "Prefer": "return=minimal" },
            body: JSON.stringify({
              subject: `Rejet bancaire — ${amount} — prestation ${missionLitige.id}`,
              message: `Contestation Stripe reçue (motif : ${reason}).\n`
                + `Prestation : ${missionLitige.metier || missionLitige.sector || "?"} du ${missionLitige.date || "?"}, `
                + `statut ${missionLitige.status}, montant ${missionLitige.montant_total != null ? euros(missionLitige.montant_total) : "?"}.\n`
                + `Prestataire : ${missionLitige.prestataire_id || "aucun"}.\n`
                + (missionLitige.retenuePrecedente ? `Le versement était déjà retenu (motif : ${missionLitige.retenuePrecedente}) : la retenue porte désormais sur l'opposition bancaire. Si l'opposition est gagnée, l'ancien motif est rétabli automatiquement.\n` : "")
                + (missionLitige.conversionImpossible ? `⚠️ Le versement était déjà retenu pour un autre motif, et la retenue n'a PAS pu être convertie en opposition bancaire : à faire à la main depuis le back-office.\n` : "")
                + `Répondre depuis le tableau de bord Stripe dans les délais impartis.`,
              user_id: missionLitige.client_id,
              status: "open",
            }),
          });
          if (!ticket.ok) {
            const txt = await ticket.text().catch(() => "");
            console.error(`[dispute] ticket non créé pour ${dispute.id} : ${ticket.status} ${txt}`);
          }
        }
      } catch (e) {
        console.error("[dispute] rattachement à la prestation impossible :", e.message);
      }
    }

    if (!ADMIN_EMAIL) {
      console.error(`[dispute] ADMIN_EMAIL non configurée — aucune alerte envoyée pour le rejet ${dispute.id} `
        + `(${amount}, motif ${reason}, prestation ${missionLitige?.id || "non identifiée"}).`);
    }
    if (!RESEND_API_KEY) {
      console.error(`[dispute] RESEND_API_KEY absente — aucune alerte envoyée pour le rejet ${dispute.id}.`);
    }

    if (RESEND_API_KEY && ADMIN_EMAIL) {
      await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: resendBody({
          from: RESEND_FROM,
          to: ADMIN_EMAIL,
          subject: `🚨 [CHARGEBACK] Dispute Stripe — ${amount}`,
          html: `<div style="font-family:sans-serif;max-width:520px;margin:auto;padding:24px;background:#f4f4f7;border-radius:12px">
            <h2 style="color:#c0392b">🚨 Chargeback Stripe</h2>
            <p>Un client a contesté un paiement. Répondez dans les délais Stripe (généralement 7 jours).</p>
            <table style="width:100%;font-size:14px;border-collapse:collapse">
              <tr><td style="padding:6px 0;color:#666">Montant disputé</td><td style="font-weight:700;color:#c0392b">${amount}</td></tr>
              <tr><td style="padding:6px 0;color:#666">Charge ID</td><td style="font-size:12px">${chargeId || "—"}</td></tr>
              <tr><td style="padding:6px 0;color:#666">Raison</td><td style="font-weight:700">${reason}</td></tr>
              <tr><td style="padding:6px 0;color:#666">Statut</td><td>${dispute.status || "—"}</td></tr>
              <tr><td style="padding:6px 0;color:#666">Prestation</td><td style="font-size:12px">${missionLitige ? `${missionLitige.id} — ${missionLitige.metier || missionLitige.sector || ""} du ${missionLitige.date || "?"} (${missionLitige.status})` : "non identifiée"}</td></tr>
              <tr><td style="padding:6px 0;color:#666">Prestataire</td><td style="font-size:12px">${missionLitige?.prestataire_id || "—"}</td></tr>
              <tr><td style="padding:6px 0;color:#666">Versement</td><td style="font-weight:700">${!missionLitige ? "—"
                : missionLitige.retenuePrecedente ? `Déjà retenu (motif : ${esc(missionLitige.retenuePrecedente)}), désormais pour l'opposition bancaire. Si elle est gagnée, l'ancien motif est rétabli AUTOMATIQUEMENT : ne PAS lever la retenue à la main dans Versements — l'ancien motif serait perdu`
                : missionLitige.retenu ? "Retenu automatiquement (90 jours au plus) — à lever dans Versements si la contestation est gagnée"
                : missionLitige.payout_status === "transferred" ? "⚠️ DÉJÀ VERSÉ au prestataire"
                : missionLitige.payout_status ? `« ${missionLitige.payout_status} » — non retenu, à vérifier`
                : missionLitige.retenueInscrite ? "Pas encore programmé : sera retenu automatiquement à la clôture (90 jours au plus)"
                : "⚠️ Pas encore programmé, et la retenue n'a pas pu être inscrite : à retenir à la main à la clôture"}</td></tr>
            </table>
            <p style="margin-top:16px"><a href="https://dashboard.stripe.com/disputes/${dispute.id}" style="color:#7C6FE0;font-weight:700">Gérer dans Stripe Dashboard →</a></p>
          </div>`,
        }),
      }).catch(e => console.error("[dispute] email admin failed:", e.message));
    }
    console.warn("[charge.dispute.created] chargeback détecté:", dispute.id, amount, reason);
  }

  // ── Issue de l'opposition (relecture du 23/10/2026) ──
  //
  // La retenue posée à `charge.dispute.created` tombait d'office au bout de 90
  // jours, quelle que soit l'issue : une opposition PERDUE — la banque a repris
  // l'argent au client — laissait ensuite partir le versement, payé par ALANE.
  // CGPS art. 7.4 : en cas d'opposition bancaire, la retenue « se prolonge
  // jusqu'à l'issue de celle-ci ».
  //   - gagnée (`won`, `warning_closed`) : la retenue est levée, le versement
  //     repart au prochain traitement ;
  //   - perdue (`lost`) : la retenue perd son terme (`payout_hold_until` vidé),
  //     plus rien ne la lève seul ; le back-office décide (« Lever la retenue »,
  //     ou recouvrement selon l'article 9B), et l'administrateur est prévenu.
  if (event.type === "charge.dispute.closed") {
    const dispute = event.data.object;
    const pi = dispute.payment_intent;
    const gagnee = ["won", "warning_closed"].includes(dispute.status);
    const perdue = dispute.status === "lost";
    if (pi && (gagnee || perdue) && SUPABASE_URL && SERVICE_ROLE_KEY) {
      const hdrsC = { "apikey": SERVICE_ROLE_KEY, "Authorization": `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json", "Prefer": "return=representation" };
      const piEnc = encodeURIComponent(pi);
      // Versement pas encore parti : vide (retenue inscrite avant la clôture),
      // en attente (dans les 48 h), retenu ou en échec. Un filtre unique
      // `payout_status=not.in.(…)` écartait le vide — en SQL, NULL NOT IN (…) n'est
      // pas vrai — et une retenue inscrite avant la clôture n'était jamais touchée
      // (relecture du 24/10/2026).
      const PAS_PARTI = "payout_status.is.null,payout_status.in.(held,pending,failed)";
      // Ligne à mettre à jour : celle lue, dans l'état lu (relecture du 25/10/2026) —
      // un passage en « retenu » par le traitement des versements entre la lecture
      // et l'écriture laissait sinon un versement retenu sans motif ni terme.
      const cibleLue = (m) => `${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}&payout_hold_reason=eq.opposition_bancaire`
        + (m.payout_status ? `&payout_status=eq.${m.payout_status}` : "&payout_status=is.null");
      let lignes = [];
      try {
        const lr = await fetch(`${SUPABASE_URL}/rest/v1/missions?and=(or(stripe_payment_intent.eq.${piEnc},extra_hours_payment_intent.eq.${piEnc}),or(${PAS_PARTI}))`
          + "&payout_hold_reason=eq.opposition_bancaire&select=id,prestataire_id,payout_status,payout_hold_at,payout_amount,metier,sector,date,stripe_payment_intent,extra_hours_payment_intent", { headers: hdrsC });
        const lus = lr.ok ? await lr.json().catch(() => null) : null;
        if (!Array.isArray(lus)) {
          console.error(`[dispute.closed] ${dispute.id} (${dispute.status}) : prestations illisibles (${lr.status}) — Stripe réémettra.`);
          return res.status(500).json({ error: "Lecture des retenues impossible" });
        }
        for (const m of lus) {
          if (perdue) {
            // Perdue : la retenue garde son motif et perd son terme.
            const rp = await fetch(cibleLue(m), { method: "PATCH", headers: hdrsC, body: JSON.stringify({ payout_hold_until: null }) });
            const ecrites = rp.ok ? await rp.json().catch(() => null) : null;
            if (!Array.isArray(ecrites) || !ecrites.length) throw new Error(`retenue de ${m.id} non mise à jour (${rp.status}) — état changé entre-temps`);
            lignes.push(m);
            continue;
          }
          // Gagnée : la retenue tombe — sauf si l'AUTRE paiement de la prestation
          // (réservation ou prolongation) fait encore l'objet d'une opposition
          // ouverte : la retenue couvre la prestation entière.
          // Les AUTRES oppositions de la prestation : celles de l'autre paiement, et
          // celles de ce même paiement (plusieurs charges, plusieurs oppositions) —
          // seule l'opposition qui vient d'être gagnée était écartée (relecture du 26/10/2026).
          const autre = [m.stripe_payment_intent, m.extra_hours_payment_intent].find(x => x && x !== pi);
          const ici = await oppositionBloquante(pi, STRIPE_SECRET_KEY, dispute.id);
          const ailleurs = ici === false && autre ? await oppositionBloquante(autre, STRIPE_SECRET_KEY) : false;
          if (ici === null || ailleurs === null) throw new Error(`oppositions de ${m.id} illisibles — rien n'est tranché`);
          const bloque = ici || ailleurs;
          if (bloque) {
            // La retenue reste, et SANS TERME : son terme de 90 jours, posé par la
            // première opposition, pouvait échoir pendant que l'autre restait
            // ouverte — et le versement partait (CGPS 7.4 : jusqu'à l'issue).
            const rm = await fetch(cibleLue(m), { method: "PATCH", headers: hdrsC, body: JSON.stringify({ payout_hold_until: null }) });
            const ecritesM = rm.ok ? await rm.json().catch(() => null) : null;
            if (!Array.isArray(ecritesM) || !ecritesM.length) throw new Error(`retenue de ${m.id} non prolongée (${rm.status}) — état changé entre-temps`);
            if (ici === "refus" || ailleurs === "refus") {
              // Stripe refuse durablement la lecture des oppositions (clé absente ou
              // révoquée) : la retenue est maintenue par prudence, mais rien ne la
              // lèvera seul. Seul le journal le disait — l'équipe est prévenue
              // (relecture du 29/10/2026).
              console.error(`[dispute.closed] ${dispute.id} gagnée, oppositions illisibles chez Stripe : retenue maintenue sans terme sur ${m.id}.`);
              const admin = process.env.ADMIN_EMAIL; // espaces significatifs : pas de nettoyage (CLAUDE.md 1.4)
              const parti = admin ? await sendEmail({ to: admin,
                subject: "⚠️ Opposition gagnée, retenue maintenue : vérifier la clé Stripe",
                html: `<p>L'opposition <strong>${esc(dispute.id)}</strong> a été gagnée, mais Stripe a refusé la lecture des autres oppositions du paiement : `
                  + `la retenue de la prestation <strong>${esc(m.id)}</strong> est maintenue, sans terme.</p>`
                  + "<p>Vérifier <code>STRIPE_SECRET_KEY</code> dans Vercel, puis lever la retenue depuis le back-office si aucune autre opposition n'est ouverte.</p>" }) : false;
              if (parti !== true) console.error(`[dispute.closed] ${dispute.id} : alerte « retenue maintenue » NON envoyée.`);
            } else {
              console.error(`[dispute.closed] ${dispute.id} gagnée, mais une autre opposition est encore ouverte ou perdue : retenue maintenue sans terme sur ${m.id}.`);
            }
            continue;
          }
          // Une retenue CONVERTIE (elle existait avant l'opposition, pour un autre
          // motif) retrouve son motif et son terme : l'opposition gagnée ne tranche
          // pas ce motif-là (relecture du 19/11/2026).
          const tr = await fetch(`${SUPABASE_URL}/rest/v1/bo_logs?action=eq.retenue_convertie_opposition&target_id=eq.${m.id}&select=details,created_at&order=created_at.desc&limit=20`, { headers: hdrsC });
          const traces = tr.ok ? await tr.json().catch(() => null) : null;
          if (!Array.isArray(traces)) throw new Error(`trace de conversion de ${m.id} illisible (${tr.status}) — rien n'est levé`);
          // La trace de CETTE retenue : même instant que son `payout_hold_at`.
          const memeInstant = (a, b) => Number.isFinite(Date.parse(a || "")) && Date.parse(a) === Date.parse(b || "");
          // Traces du 19/11/2026, écrites avant `conversion_at`, dans le même
          // passage que la conversion — à quelques secondes de son
          // `payout_hold_at` (relecture du 21/11/2026). L'écart se compte dans
          // les deux sens : `payout_hold_at` est l'heure du serveur, lue AVANT la
          // trace, et `created_at` celle de la base, à l'insertion — la trace
          // est donc presque toujours postérieure (relecture du 22/11/2026 : la
          // condition « avant » ne correspondait jamais).
          const proche = (t) => {
            const c = Date.parse(t?.created_at || ""), h = Date.parse(m.payout_hold_at || "");
            return Number.isFinite(c) && Number.isFinite(h) && Math.abs(h - c) <= 30000;
          };
          const avant = m.payout_status === "held"
            ? (traces.find(t => memeInstant(t?.details?.conversion_at, m.payout_hold_at))
              || traces.find(t => !t?.details?.conversion_at && proche(t)))?.details || null
            : null;
          if (avant?.motif_precedent) {
            const termeAvant = Date.parse(avant.terme_precedent || "");
            const rr = await fetch(cibleLue(m), { method: "PATCH", headers: hdrsC,
              body: JSON.stringify({ payout_hold_reason: avant.motif_precedent, payout_hold_at: new Date().toISOString(),
                payout_hold_until: Number.isFinite(termeAvant) ? new Date(termeAvant).toISOString() : null }) });
            const retablie = rr.ok ? await rr.json().catch(() => null) : null;
            if (!Array.isArray(retablie) || !retablie.length) throw new Error(`retenue d'origine de ${m.id} non rétablie (${rr.status}) — état changé entre-temps`);
            m.retablie = avant.motif_precedent;
            lignes.push(m);
            // Prévenu : motif et terme changent encore (CGPS 7.4).
            if (m.prestataire_id) {
              const fin = Number.isFinite(termeAvant)
                ? ` Elle prend fin au plus tard le ${new Date(termeAvant).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" })}.` : "";
              await notifier({ user_id: m.prestataire_id, type: "system", title: "Versement toujours suspendu",
                body: `L'opposition bancaire du client a été rejetée. Le versement de ${euros(m.payout_amount)} pour « ${m.metier || m.sector || "votre prestation"} » du ${m.date || "?"} reste suspendu pour le motif qui le retenait auparavant.${fin} `
                  + "Vous pouvez la contester à direction@alane.fr." },
              SUPABASE_URL, hdrsC).catch(e => console.error("[dispute.closed] notification non envoyée :", e.message));
            }
            continue;
          }
          const levee = { payout_hold_reason: null, payout_hold_at: null, payout_hold_until: null };
          const rl = await fetch(cibleLue(m), { method: "PATCH", headers: hdrsC,
            body: JSON.stringify(m.payout_status === "held" ? { ...levee, payout_status: "pending" } : levee) });
          const ecrites = rl.ok ? await rl.json().catch(() => null) : null;
          if (!Array.isArray(ecrites) || !ecrites.length) throw new Error(`retenue de ${m.id} non levée (${rl.status}) — état changé entre-temps`);
          lignes.push(m);
          // Prévenu tout de suite : si une prestation suivante échoue, Stripe
          // réémet, et celle-ci, déjà levée, ne serait plus relue.
          if (m.prestataire_id) {
            await notifier({ user_id: m.prestataire_id, type: "system", title: "Retenue levée ✅",
              body: "L'opposition bancaire formée par le client a été rejetée : votre versement est de nouveau programmé." },
            SUPABASE_URL, hdrsC).catch(e => console.error("[dispute.closed] notification non envoyée :", e.message));
          }
        }
      } catch (e) {
        console.error(`[dispute.closed] ${dispute.id} : retenue NON mise à jour —`, e.message, "— Stripe réémettra.");
        return res.status(500).json({ error: "Mise à jour de la retenue impossible" });
      }
      for (const m of lignes) {
        console.error(`[dispute.closed] ${dispute.id} ${dispute.status} : prestation ${m.id} — ${m.retablie ? `retenue d'origine (${m.retablie}) rétablie` : gagnee ? "retenue levée" : "retenue maintenue sans terme"}.`);
      }
      if (perdue) {
        const admin = process.env.ADMIN_EMAIL; // espaces significatifs : pas de nettoyage (CLAUDE.md 1.4)
        if (admin) {
          const parti = await sendEmail({ to: admin,
            subject: `⚠️ Opposition perdue — ${euros((dispute.amount || 0) / 100)}`,
            html: `<p>L'opposition bancaire <strong>${dispute.id}</strong> est perdue : la banque a repris ${euros((dispute.amount || 0) / 100)} au client.</p>`
              + `<p>${lignes.length ? `Le versement de ${lignes.length} prestation(s) reste retenu, sans terme : c'est au back-office de décider (« Lever la retenue » ou recouvrement, CGPS art. 9B).` : "Aucune retenue en cours sur la prestation : le versement est peut-être déjà parti — à vérifier."}</p>` });
          if (parti !== true) console.error(`[dispute.closed] ${dispute.id} perdue — alerte NON envoyée.`);
        } else {
          console.error(`[dispute.closed] ${dispute.id} perdue — ADMIN_EMAIL absente, alerte non envoyée.`);
        }
      }
    }
    return res.status(200).json({ received: true });
  }

  if (event.type === "account.updated") {
    const account = event.data.object;
    if (account.payouts_enabled && SUPABASE_URL && SERVICE_ROLE_KEY) {
      const hdrs2 = {
        "apikey": SERVICE_ROLE_KEY,
        "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
        "Prefer": "return=minimal",
      };
      await fetch(`${SUPABASE_URL}/rest/v1/profiles?stripe_account_id=eq.${account.id}`, {
        method: "PATCH", headers: hdrs2,
        body: JSON.stringify({ stripe_account_status: "enabled" }),
      }).catch(e => console.error("profile status update failed:", e));

      // Les virements en attente ne sont plus émis ici.
      //
      // Ce chemin recalculait le montant de son côté — un troisième calcul, à côté
      // de celui de la clôture et de celui du cron. Il émettait surtout le virement
      // sans regarder `payout_due_at` : un prestataire qui activait son compte
      // Stripe pendant la fenêtre de contestation de 48 h était payé aussitôt, ce
      // qui vidait la protection que cette fenêtre donne au client.
      //
      // Le cron des versements repasse toutes les deux heures et reprend seul les
      // prestations restées en attente. L'activation du compte n'a donc plus rien
      // à déclencher : au pire, le prestataire attend deux heures de plus.
    }
  }

  return res.status(200).json({ received: true });
}
