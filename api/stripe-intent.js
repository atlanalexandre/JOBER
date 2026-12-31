import crypto from "crypto";
import { verifyUser, refuserCompteBloque } from "./_auth.js";
import { lireFraisService, lireFraisServiceEtat, verifierMontant, messageIncoherence, ERREUR_MONTANT } from "./_montant.js";
import { secteurOuvert, messageSecteurFerme } from "./_secteurs.js";
import { prixHeuresSupp, joursFactures } from "./_heures_supp.js";
import { nombreDeJours } from "./_cloture.js";
import { reductionCashback } from "./_cashback.js";
import { appUrl } from "./_url.js";
import { messageErreurStripe } from "./_stripe_erreur.js";
import { paiementDejaAbouti } from "./_paiement.js";

/** Empreinte courte et stable des paramètres d'un PaymentIntent (clé d'idempotence). */
export function empreinteParametres(params) {
  const trie = Object.keys(params).sort().map(k => `${k}=${params[k]}`).join("&");
  return crypto.createHash("sha256").update(trie).digest("hex").slice(0, 24);
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  const STRIPE_SECRET_KEY = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
  if (!STRIPE_SECRET_KEY) return res.status(500).json({ error: "Stripe non configuré" });
  if (STRIPE_SECRET_KEY.startsWith("pk_")) {
    return res.status(500).json({ error: "Configuration Stripe incorrecte : STRIPE_SECRET_KEY doit être la clé secrète (sk_test_... ou sk_live_...), pas la clé publique (pk_...). Corrigez dans Vercel → Settings → Environment Variables → STRIPE_SECRET_KEY." });
  }

  const stripeHeaders = {
    "Authorization": `Bearer ${STRIPE_SECRET_KEY}`,
    "Content-Type": "application/x-www-form-urlencoded",
  };

  const { action, amount: clientAmount, description, metadata = {}, paymentMethodId, mission_id: intentMissionId } = req.body || {};
  const currency = "eur"; // toujours EUR — ne jamais accepter depuis le client

  // `customerId` était lu depuis le corps de la requête. Il ne l'est plus nulle
  // part : l'identifiant client Stripe se lit dans `profiles`, jamais dans ce que
  // le navigateur envoie. Voir clientStripeDuCompte() ci-dessous.

  // ── Identifiant client Stripe du compte appelant ──────────────────────────
  //
  // Un seul endroit, une seule règle : on lit `profiles.stripe_customer_id`, on
  // en crée un s'il n'existe pas, et on le persiste. Rien ne vient du client.
  //
  // Deux défauts se corrigent ici en même temps.
  //
  // 1. La carte enregistrée ne fonctionnait pas. `setup_card` créait bien un
  //    client Stripe, mais ne l'écrivait nulle part côté serveur : le navigateur
  //    le rangeait dans `user_metadata`. Or la création du PaymentIntent ne
  //    l'acceptait que s'il correspondait à `profiles.stripe_customer_id`, qui
  //    n'est renseigné que par le webhook d'abonnement. Pour tout client non
  //    abonné, la comparaison échouait, le PaymentIntent partait sans `customer`,
  //    et Stripe refusait la confirmation : un moyen de paiement rattaché à un
  //    client ne peut servir qu'avec ce client. La carte enregistrée était donc
  //    inutilisable pour quiconque n'avait pas d'abonnement.
  //
  // 2. `setup_card` acceptait un `customerId` venu du navigateur. Tant que rien
  //    n'était persisté, le dégât se limitait à rattacher sa propre carte au
  //    client Stripe d'un tiers. À partir du moment où l'on persiste, le même
  //    chemin permettrait de s'attribuer le client Stripe d'autrui puis de
  //    débiter sa carte enregistrée. Le paramètre est donc simplement ignoré.
  async function clientStripeDuCompte(caller, supabaseUrl, serviceRole) {
    const hdrs = {
      "apikey": serviceRole,
      "Authorization": `Bearer ${serviceRole}`,
      "Content-Type": "application/json",
    };
    const pr = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${caller.id}&select=stripe_customer_id`, { headers: hdrs });
    const pd = pr.ok ? await pr.json().catch(() => []) : [];
    const existant = Array.isArray(pd) && pd[0]?.stripe_customer_id;
    if (existant) return existant;

    // Un client Stripe a pu être créé pour ce compte sans que son identifiant
    // soit enregistré (écriture refusée, plus bas). La clé d'idempotence ne
    // protège que 24 heures : au-delà, on en créait un second, et la carte
    // mémorisée sur le premier n'était plus utilisable (relecture du 18/12/2026).
    // On le cherche donc d'abord par son `metadata[supabase_id]`. Une recherche
    // illisible ne bloque pas : on retombe sur la création, comme avant.
    let retrouve = null;
    try {
      const q = encodeURIComponent(`metadata['supabase_id']:'${caller.id}'`);
      const sr = await fetch(`https://api.stripe.com/v1/customers/search?query=${q}&limit=1`, { headers: stripeHeaders });
      const sd = await sr.json().catch(() => null);
      if (sr.ok && Array.isArray(sd?.data)) retrouve = sd.data[0]?.id || null;
      else console.error(`[stripe-intent] recherche du client Stripe de ${caller.id} refusée (${sr.status}) — création.`);
    } catch (e) {
      console.error(`[stripe-intent] recherche du client Stripe de ${caller.id} impossible :`, e.message);
    }

    const cr = retrouve ? null : await fetch("https://api.stripe.com/v1/customers", {
      method: "POST",
      headers: { ...stripeHeaders, "Idempotency-Key": `cus-${caller.id}` },
      body: new URLSearchParams({ email: caller.email || "", "metadata[supabase_id]": caller.id }),
    });
    const customer = retrouve ? { id: retrouve } : await cr.json();
    if (customer.error) throw new Error(customer.error.message);

    const patch = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${caller.id}`, {
      method: "PATCH",
      headers: { ...hdrs, "Prefer": "return=minimal" },
      body: JSON.stringify({ stripe_customer_id: customer.id }),
    });
    if (!patch.ok) {
      // Sans persistance, la carte enregistrée redeviendrait inutilisable au
      // paiement suivant. On le signale plutôt que de laisser le défaut revenir.
      console.error(`[stripe-intent] stripe_customer_id non persisté pour ${caller.id} (${patch.status})`);
    }
    return customer.id;
  }

  // ── Enregistrer une carte (SetupIntent) ───────────────────────────
  if (action === "setup_card") {
    const SUPABASE_URL = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
    const SERVICE_ROLE = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
    const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE);
    if (!caller) return res.status(401).json({ error: "Non authentifié" });
    if (await refuserCompteBloque(res, caller, SUPABASE_URL, SERVICE_ROLE)) return;

    try {
      const customerId = await clientStripeDuCompte(caller, SUPABASE_URL, SERVICE_ROLE);
      const sir = await fetch("https://api.stripe.com/v1/setup_intents", {
        method: "POST",
        headers: stripeHeaders,
        body: new URLSearchParams({ customer: customerId, "payment_method_types[]": "card" }),
      });
      const si = await sir.json();
      if (si.error) return res.status(400).json({ error: messageErreurStripe(si.error, "stripe-intent/carte") });
      return res.status(200).json({ clientSecret: si.client_secret, customerId });
    } catch (e) {
      console.error(`[setup_card] enregistrement de carte impossible pour ${caller.id} :`, e.message);
      return res.status(500).json({ error: "La carte n'a pas pu être enregistrée. Réessayez." });
    }
  }

  // ── Récupérer les détails d'un PaymentMethod ──────────────────────
  if (action === "get_pm") {
    const SUPABASE_URL_PM = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
    const SERVICE_ROLE_PM = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
    const callerPm = await verifyUser(req, SUPABASE_URL_PM, SERVICE_ROLE_PM);
    if (!callerPm) return res.status(401).json({ error: "Non authentifié" });
    const { pmId } = req.body || {};
    // Format vérifié : l'identifiant entre dans l'adresse d'un appel Stripe
    // fait avec la clé secrète (relecture du 30/09/2026).
    if (!pmId || !/^pm_[A-Za-z0-9]+$/.test(String(pmId))) return res.status(400).json({ error: "pmId invalide" });
    try {
      const r = await fetch(`https://api.stripe.com/v1/payment_methods/${pmId}`, { headers: stripeHeaders });
      const pm = await r.json();
      if (pm.error) return res.status(400).json({ error: messageErreurStripe(pm.error, "stripe-intent/moyen-de-paiement") });

      // L'appelant était authentifié, mais rien ne vérifiait que le moyen de
      // paiement lui appartenait : n'importe quel compte connecté pouvait lire
      // la marque et les quatre derniers chiffres de la carte d'un autre, à
      // condition d'en connaître l'identifiant. On compare au client Stripe du
      // compte, lu dans `profiles` et jamais dans la requête.
      const hdrsOwn = { "apikey": SERVICE_ROLE_PM, "Authorization": `Bearer ${SERVICE_ROLE_PM}` };
      const prOwn = await fetch(`${SUPABASE_URL_PM}/rest/v1/profiles?id=eq.${callerPm.id}&select=stripe_customer_id`, { headers: hdrsOwn });
      const pdOwn = prOwn.ok ? await prOwn.json().catch(() => []) : [];
      const monClient = Array.isArray(pdOwn) && pdOwn[0]?.stripe_customer_id;
      if (!pm.customer || !monClient || pm.customer !== monClient) {
        console.error(`[get_pm] ${callerPm.id} a demandé ${pmId}, rattaché à ${pm.customer || "aucun client"}`);
        return res.status(403).json({ error: "Ce moyen de paiement n'est pas rattaché à votre compte" });
      }

      return res.status(200).json({ brand: pm.card?.brand || "card", last4: pm.card?.last4 || "••••" });
    } catch (e) {
      console.error("[get_pm] erreur :", e.message);
      return res.status(500).json({ error: "Erreur récupération carte" });
    }
  }

  // ── La carte utilisée pour la commande d'origine ──────────────────
  //
  // POURQUOI
  //
  // Le paiement d'une prolongation redemandait le numéro de carte, alors que le
  // client venait de régler la même prestation quelques minutes plus tôt. Lui
  // faire ressaisir seize chiffres pour dix-sept euros est le meilleur moyen de
  // perdre la vente — et c'est incompréhensible pour lui : de son point de vue,
  // c'est la même commande.
  //
  // LA CONTRAINTE STRIPE
  //
  // Une carte saisie pour un paiement n'est PAS conservée. Stripe ne la rattache
  // au client que si on le lui demande explicitement, ce que le tunnel principal
  // ne fait pas — délibérément : conserver une coordonnée bancaire sans l'accord
  // exprès du client n'est pas acceptable.
  //
  // Une carte déjà utilisée sur un paiement SANS rattachement ne peut plus
  // jamais resservir, et Stripe refuse même de la rattacher après coup :
  //
  //   « The provided PaymentMethod was previously used with a PaymentIntent
  //     without Customer attachment [...] It may not be used again. »
  //
  // Rattacher au moment du second paiement — ce que cette action tentait
  // d'abord — est donc impossible, et le client se prenait le message de Stripe
  // en anglais après avoir cliqué. La carte n'est proposée que si elle est DÉJÀ
  // rattachée à son compte, c'est-à-dire s'il a coché « mémoriser ma carte » à
  // la commande. Sinon on ne propose rien, et il la saisit : mieux vaut une
  // saisie qu'une promesse que Stripe refusera.
  if (action === "carte_prestation") {
    const SUPABASE_URL_CP = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
    const SERVICE_ROLE_CP = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
    const callerCp = await verifyUser(req, SUPABASE_URL_CP, SERVICE_ROLE_CP);
    if (!callerCp) return res.status(401).json({ error: "Non authentifié" });
    const { mission_id: cpMission } = req.body || {};
    if (!cpMission || !/^[0-9a-f-]{36}$/i.test(cpMission)) {
      return res.status(400).json({ error: "mission_id invalide" });
    }

    const hdrsCp = { "apikey": SERVICE_ROLE_CP, "Authorization": `Bearer ${SERVICE_ROLE_CP}`, "Content-Type": "application/json" };
    try {
      const mr = await fetch(
        `${SUPABASE_URL_CP}/rest/v1/missions?id=eq.${cpMission}&select=id,client_id,stripe_payment_intent`,
        { headers: hdrsCp }
      );
      const md = await mr.json().catch(() => []);
      const mCp = Array.isArray(md) && md[0];
      if (!mCp) return res.status(404).json({ error: "Prestation introuvable" });
      // La carte d'une prestation ne se lit que par son client.
      if (mCp.client_id !== callerCp.id) return res.status(403).json({ error: "Accès interdit" });
      if (!mCp.stripe_payment_intent || String(mCp.stripe_payment_intent).startsWith("wallet_")) {
        return res.status(200).json({ carte: null });
      }

      const pir = await fetch(`https://api.stripe.com/v1/payment_intents/${mCp.stripe_payment_intent}`, { headers: stripeHeaders });
      const pi = await pir.json();
      const pmId = pi?.payment_method;
      if (!pmId) return res.status(200).json({ carte: null });

      const pmr = await fetch(`https://api.stripe.com/v1/payment_methods/${pmId}`, { headers: stripeHeaders });
      const pm = await pmr.json();
      if (pm.error || pm.type !== "card") return res.status(200).json({ carte: null });

      // Réutilisable seulement si elle est rattachée AU COMPTE DE L'APPELANT.
      // Le client Stripe est lu dans `profiles`, jamais dans la requête.
      const prCp = await fetch(`${SUPABASE_URL_CP}/rest/v1/profiles?id=eq.${callerCp.id}&select=stripe_customer_id`, { headers: hdrsCp });
      const pdCp = prCp.ok ? await prCp.json().catch(() => []) : [];
      const monClientCp = Array.isArray(pdCp) && pdCp[0]?.stripe_customer_id;
      if (!pm.customer || !monClientCp || pm.customer !== monClientCp) {
        return res.status(200).json({ carte: null });
      }

      return res.status(200).json({
        carte: { pmId, brand: pm.card?.brand || "card", last4: pm.card?.last4 || "••••" },
      });
    } catch (e) {
      // Ne jamais bloquer un paiement pour un confort d'affichage : sans carte
      // proposée, le client saisit la sienne comme avant.
      console.error("[carte_prestation] lecture impossible :", e.message);
      return res.status(200).json({ carte: null });
    }
  }

  // ── Supprimer la carte enregistrée ────────────────────────────────
  //
  // « Supprimer ma carte » n'effaçait que l'affichage, côté navigateur : le moyen
  // de paiement restait attaché au client Stripe. L'utilisateur croyait avoir
  // supprimé une donnée bancaire qui était toujours conservée.
  if (action === "detach_pm") {
    const SUPABASE_URL_DT = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
    const SERVICE_ROLE_DT = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
    const callerDt = await verifyUser(req, SUPABASE_URL_DT, SERVICE_ROLE_DT);
    if (!callerDt) return res.status(401).json({ error: "Non authentifié" });
    const { pmId: pmToDetach } = req.body || {};
    if (!pmToDetach || !/^pm_[A-Za-z0-9]+$/.test(String(pmToDetach))) return res.status(400).json({ error: "pmId invalide" });
    try {
      const r = await fetch(`https://api.stripe.com/v1/payment_methods/${pmToDetach}`, { headers: stripeHeaders });
      const pm = await r.json();
      if (pm.error) return res.status(400).json({ error: messageErreurStripe(pm.error, "stripe-intent/moyen-de-paiement") });

      // Même contrôle d'appartenance que get_pm : on ne détache que sa propre carte.
      const hdrsDt = { "apikey": SERVICE_ROLE_DT, "Authorization": `Bearer ${SERVICE_ROLE_DT}` };
      const prDt = await fetch(`${SUPABASE_URL_DT}/rest/v1/profiles?id=eq.${callerDt.id}&select=stripe_customer_id`, { headers: hdrsDt });
      const pdDt = prDt.ok ? await prDt.json().catch(() => []) : [];
      const monClientDt = Array.isArray(pdDt) && pdDt[0]?.stripe_customer_id;
      if (!pm.customer || !monClientDt || pm.customer !== monClientDt) {
        console.error(`[detach_pm] ${callerDt.id} a tenté de détacher ${pmToDetach}, rattaché à ${pm.customer || "aucun client"}`);
        return res.status(403).json({ error: "Ce moyen de paiement n'est pas rattaché à votre compte" });
      }

      const dr = await fetch(`https://api.stripe.com/v1/payment_methods/${pmToDetach}/detach`, {
        method: "POST", headers: stripeHeaders,
      });
      const detached = await dr.json();
      if (detached.error) {
        console.error(`[detach_pm] Stripe a refusé le détachement de ${pmToDetach} :`, detached.error.message);
        return res.status(400).json({ error: "La carte n'a pas pu être supprimée. Réessayez ou écrivez à direction@alane.fr." });
      }
      return res.status(200).json({ ok: true });
    } catch (e) {
      console.error("[detach_pm] erreur :", e.message);
      return res.status(500).json({ error: "Erreur lors de la suppression de la carte" });
    }
  }

  // ── Portail de facturation Stripe (gérer / annuler abonnement) ───────────
  if (action === "billing_portal") {
    const SUPABASE_URL_BP = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
    const SERVICE_ROLE_BP = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
    const callerBp = await verifyUser(req, SUPABASE_URL_BP, SERVICE_ROLE_BP);
    if (!callerBp) return res.status(401).json({ error: "Non authentifié" });
    try {
      const hdrs = { "apikey": SERVICE_ROLE_BP, "Authorization": `Bearer ${SERVICE_ROLE_BP}` };
      const profR = await fetch(`${SUPABASE_URL_BP}/rest/v1/profiles?id=eq.${callerBp.id}&select=stripe_customer_id`, { headers: hdrs });
      const profData = profR.ok ? await profR.json().catch(() => []) : [];
      const customerId = Array.isArray(profData) && profData[0]?.stripe_customer_id || null;
      if (!customerId) return res.status(400).json({ error: "Aucun abonnement Stripe trouvé" });
      // L'adresse de retour est celle d'ALANE, jamais l'en-tête Origin ou
      // Referer, que l'appelant choisit (relecture du 18/12/2026).
      const origin = appUrl();
      const portalR = await fetch("https://api.stripe.com/v1/billing_portal/sessions", {
        method: "POST",
        headers: { "Authorization": `Bearer ${STRIPE_SECRET_KEY}`, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ customer: customerId, return_url: `${origin}/` }).toString(),
      });
      const portal = await portalR.json();
      if (portal.error) return res.status(400).json({ error: messageErreurStripe(portal.error, "stripe-intent/portail") });
      return res.status(200).json({ url: portal.url });
    } catch (e) {
      console.error("billing_portal error:", e);
      return res.status(500).json({ error: "Erreur portail Stripe" });
    }
  }

  // ── Créer un PaymentIntent ────────────────────────────────────────
  const SUPABASE_URL_PI = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
  const SERVICE_ROLE_PI = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
  const callerPi = await verifyUser(req, SUPABASE_URL_PI, SERVICE_ROLE_PI);
  if (!callerPi) return res.status(401).json({ error: "Non authentifié" });
  if (description !== undefined && (typeof description !== "string" || description.length > 500)) return res.status(400).json({ error: "La description ne doit pas dépasser 500 caractères" });

  // mission_id obligatoire — le montant est toujours calculé depuis la DB, jamais depuis le client
  if (!intentMissionId || !/^[0-9a-f-]{36}$/i.test(intentMissionId)) {
    return res.status(400).json({ error: "mission_id requis et doit être un UUID valide" });
  }

  const hdrsPI = { "apikey": SERVICE_ROLE_PI, "Authorization": `Bearer ${SERVICE_ROLE_PI}`, "Content-Type": "application/json" };
  const mRes = await fetch(`${SUPABASE_URL_PI}/rest/v1/missions?id=eq.${intentMissionId}&select=id,client_id,prestataire_id,tarif_horaire,hours,montant_total,status,date_debut,date_fin,sector,extra_hours_requested,extra_hours_status,extra_hours_tarif,extra_hours_appliquees,extra_hours_jours,extra_hours_portee,heures_ajoutees_total,stripe_payment_intent`, { headers: hdrsPI });
  const mData = await mRes.json();
  const mission = Array.isArray(mData) && mData[0];
  if (!mission) return res.status(404).json({ error: "Prestation introuvable" });
  if (mission.client_id !== callerPi.id) return res.status(403).json({ error: "Accès interdit — vous n'êtes pas le client de cette prestation" });
  // Les deux contrôles qui suivent gardent une RÉSERVATION. Un complément
  // d'heures est autre chose : il porte sur une prestation déjà attribuée, déjà
  // commencée, et dont le prestataire vient de chiffrer la prolongation.
  //
  // Les lui appliquer les rendait tous deux faux. Le statut `assigned` était
  // rejeté comme « ni ouverte ni en attente d'attribution », et un secteur fermé
  // entre-temps aurait empêché de payer un travail déjà en cours — ALANE aurait
  // alors reçu une heure de travail sans que le prestataire soit payé.
  //
  // Le complément a ses propres gardes, plus bas : prestation attribuée, et
  // proposition du prestataire en attente de règlement.
  const estComplement = req.body?.mode === "supplement";
  // Compte suspendu ou refusé : plus de nouvelle réservation. Le complément
  // reste payable — il règle des heures déjà travaillées.
  if (!estComplement && await refuserCompteBloque(res, callerPi, SUPABASE_URL_PI, SERVICE_ROLE_PI)) return;

  if (!estComplement && !["open", "pending_acceptance"].includes(mission.status)) {
    return res.status(400).json({ error: "Un paiement ne peut être créé que pour une prestation ouverte ou en attente d'attribution" });
  }
  // Une réservation DÉJÀ payée n'en accepte pas un second. `stripe_payment_intent`
  // n'est écrit qu'après un paiement réussi (affectation ou webhook) : présent,
  // il prouve que le client a déjà réglé. En revenant sur l'écran de paiement, il
  // pouvait payer une seconde fois ; le webhook du second paiement écrasait alors
  // la trace du premier, qui n'était plus jamais remboursé, et passait la
  // prestation « acceptée » sans que le prestataire ait répondu (relecture du
  // 04/10/2026). Le complément d'heures, lui, est un paiement distinct.
  //
  // L'état réel est demandé à Stripe : un paiement resté inabouti (carte
  // refusée, abandonné) ne doit pas empêcher un nouvel essai.
  if (!estComplement && mission.stripe_payment_intent) {
    const piExistant = String(mission.stripe_payment_intent);
    let dejaPayee = piExistant.startsWith("wallet_");
    if (!dejaPayee) {
      try {
        const er = await fetch(`https://api.stripe.com/v1/payment_intents/${encodeURIComponent(piExistant)}`, { headers: stripeHeaders });
        const ed = await er.json().catch(() => null);
        if (!er.ok) {
          // Introuvable chez Stripe : il ne prouve aucun paiement, on laisse payer.
          if (er.status !== 404) throw new Error(`lecture du paiement existant refusée (${er.status})`);
        } else {
          dejaPayee = ["succeeded", "processing", "requires_capture"].includes(ed?.status);
        }
      } catch (e) {
        console.error(`[stripe-intent] paiement existant ${piExistant} illisible pour ${intentMissionId} :`, e.message);
        return res.status(503).json({ error: "Vérification du paiement impossible pour le moment. Réessayez dans un instant." });
      }
    }
    if (dejaPayee) {
      return res.status(409).json({ code: "deja_payee", error: "Cette réservation est déjà payée. Retrouvez-la dans vos prestations." });
    }
  }
  // Un paiement peut avoir ABOUTI sans être encore rattaché : c'est l'affectation,
  // juste après, qui le rattache. Perdue (réseau, application fermée), le client
  // qui revenait payer en changeant une option recevait un second paiement, et le
  // premier n'était plus jamais rendu (étude du 13/10/2026, `e2e/74`). On le
  // cherche chez Stripe ; trouvé, il est rendu au tunnel, qui achève l'affectation
  // avec lui au lieu de faire payer une seconde fois.
  if (!estComplement && !mission.stripe_payment_intent) {
    let clientStripe = null;
    try { clientStripe = await clientStripeDuCompte(callerPi, SUPABASE_URL_PI, SERVICE_ROLE_PI); }
    catch (e) { console.error(`[stripe-intent] client Stripe indisponible pour ${callerPi.id} :`, e.message); }
    let abouti;
    try {
      abouti = await paiementDejaAbouti({ missionId: intentMissionId, clientId: callerPi.id, customerId: clientStripe, cle: STRIPE_SECRET_KEY });
    } catch (e) {
      console.error(`[stripe-intent] paiements de ${intentMissionId} illisibles :`, e.message);
      return res.status(503).json({ error: "Vérification du paiement impossible pour le moment. Réessayez dans un instant." });
    }
    if (abouti) {
      console.error(`[stripe-intent] ${intentMissionId} : paiement ${abouti} déjà abouti, non rattaché — rendu au tunnel au lieu d'un second paiement.`);
      return res.status(409).json({ code: "deja_payee", intentId: abouti, error: "Votre paiement pour cette réservation a déjà été reçu. Nous finalisons la réservation." });
    }
  }
  // Le secteur doit être ouvert AVANT que le moindre euro ne bouge.
  //
  // Il ne l'était vérifié qu'après, dans `assign_after_payment`. Un client
  // réservait dans un secteur fermé, était débité, puis recevait « ce secteur
  // n'est pas encore ouvert à la réservation » : l'argent parti, la prestation
  // sans prestataire, et personne de prévenu côté prestataire. Constaté en
  // production le 16/08/2026.
  //
  // Refuser ici ne coûte rien au client : il n'a pas encore payé.
  if (!estComplement && !await secteurOuvert(mission.sector, SUPABASE_URL_PI, hdrsPI)) {
    console.error(`[stripe-intent] paiement refusé — secteur ${mission.sector} fermé (prestation ${intentMissionId})`);
    return res.status(400).json({ error: messageSecteurFerme(mission.sector) });
  }

  // ── Complément d'heures supplémentaires ───────────────────────────────
  //
  // Le montant est calculé ICI, depuis la proposition enregistrée en base —
  // jamais depuis ce que le navigateur annonce. Le client ne choisit pas ce
  // qu'il paie : il paie ce que le prestataire a chiffré.
  if (estComplement) {
    // Le garde de statut propre au complément : on ne prolonge que ce qui est
    // en cours. Une prestation close, annulée ou en litige ne se rallonge pas.
    if (mission.status !== "assigned") {
      return res.status(409).json({ error: "Cette prestation n'est plus en cours : la prolongation ne peut plus être réglée." });
    }
    if (mission.extra_hours_status !== "accepte_presta") {
      return res.status(409).json({ error: "Aucune prolongation en attente de paiement sur cette prestation." });
    }
    // Le client Stripe d'abord : la recherche des paiements antérieurs en a besoin.
    let clientSupp = null;
    try { clientSupp = await clientStripeDuCompte(callerPi, SUPABASE_URL_PI, SERVICE_ROLE_PI); }
    catch (e) { console.error(`[supplement] client Stripe indisponible pour ${callerPi.id} :`, e.message); }

    // Cette prolongation est-elle DÉJÀ payée ? Une confirmation échouée après
    // le paiement (panne passagère) laisse la prolongation « à régler » jusqu'à
    // ce que le rattrapage l'applique ; un nouvel appui sur « Régler », avec une
    // autre carte ou plus de 24 h après, créait un second paiement — la clé
    // d'idempotence ne couvre que des paramètres identiques (relecture du
    // 31/10/2026). Le repère `deja_appliquees` désigne la prolongation en cours.
    // Deux lectures, comme `paiementDejaAbouti` (`_paiement.js`) : la liste des
    // paiements du client, à jour tout de suite, et la recherche par prestation,
    // qui retrouve un paiement fait sans client Stripe mais peut avoir une
    // minute de retard — seule, elle laissait passer un second paiement fait
    // dans la foulée (relecture du 01/11/2026). Illisibles : on ne fait pas
    // payer à l'aveugle.
    {
      const repere = String(Math.round((Number(mission.extra_hours_appliquees || 0)
        + Number(mission.heures_ajoutees_total || 0)) * 100) / 100);
      const lire = async (url) => {
        const r = await fetch(url, { headers: stripeHeaders });
        const d = await r.json().catch(() => null);
        if (!r.ok || !Array.isArray(d?.data)) throw new Error(`lecture Stripe refusée (${r.status})`);
        return d.data;
      };
      let dejaPayee;
      try {
        const q = encodeURIComponent(`metadata['mission']:'${intentMissionId}' AND metadata['type']:'heures_supp' AND status:'succeeded'`);
        const [parRecherche, parClient] = await Promise.all([
          lire(`https://api.stripe.com/v1/payment_intents/search?query=${q}&limit=100&expand[]=data.latest_charge`),
          clientSupp ? lire(`https://api.stripe.com/v1/payment_intents?customer=${encodeURIComponent(clientSupp)}&limit=100&expand[]=data.latest_charge`) : [],
        ]);
        // Un paiement déjà APPLIQUÉ a fait avancer le compteur : son repère ne
        // correspond plus. Seul un paiement abouti pour CETTE prolongation, et
        // pas remboursé, bloque.
        dejaPayee = [...parRecherche, ...parClient].find(p => p.status === "succeeded"
          && p.metadata?.type === "heures_supp" && String(p.metadata?.mission || "") === String(intentMissionId)
          && p.metadata?.deja_appliquees === repere
          && !p.latest_charge?.refunded && !(Number(p.latest_charge?.amount_refunded || 0) > 0));
      } catch (e) {
        console.error(`[supplement] paiements antérieurs illisibles pour ${intentMissionId} :`, e.message);
        return res.status(502).json({ error: "Le paiement n'a pas pu être préparé. Réessayez dans un instant." });
      }
      if (dejaPayee) {
        console.error(`[supplement] ${intentMissionId} : prolongation déjà payée (${dejaPayee.id}) — second paiement refusé.`);
        // Sans promettre une application automatique : un paiement refusé à la
        // confirmation (montant, refus durable) attend une décision de l'équipe.
        return res.status(409).json({ error: "Cette prolongation est déjà payée : inutile de payer à nouveau. "
          + "Elle sera appliquée dès que possible ; en cas de question, direction@alane.fr." });
      }
    }

    // Les frais du complément sont lus comme à la confirmation
    // (`appliquerHeuresSupp`) : illisibles, on ne fait pas payer sur des valeurs
    // par défaut que la confirmation refuserait ensuite, au client qui a payé
    // (relecture du 30/10/2026). Rien n'est encore débité ici.
    const { frais: fraisS, etat: etatFraisS } = await lireFraisServiceEtat(SUPABASE_URL_PI, hdrsPI);
    if (!fraisS && etatFraisS === "refus") {
      // Refus DURABLE du réglage (droit ou colonne changés par une migration) :
      // plus aucune prolongation ne peut être payée, et seul le journal le disait
      // (relecture du 01/11/2026). Un ticket interne, un seul tant qu'il est ouvert.
      try {
        const sujet = "[Interne] Réglage frais_service illisible — prolongations bloquées";
        const dj = await fetch(`${SUPABASE_URL_PI}/rest/v1/support_tickets?subject=eq.${encodeURIComponent(sujet)}&status=eq.open&select=id&limit=1`, { headers: hdrsPI });
        const deja = dj.ok ? await dj.json().catch(() => null) : null;
        if (Array.isArray(deja) && !deja.length) {
          const t = await fetch(`${SUPABASE_URL_PI}/rest/v1/support_tickets`, { method: "POST", headers: { ...hdrsPI, "Prefer": "return=minimal" },
            body: JSON.stringify({ subject: sujet, user_id: callerPi.id, status: "open",
              message: "La lecture de platform_settings.frais_service est refusée par la base (erreur 4xx) : aucune prolongation ne peut être payée. Vérifier la dernière migration (droits, colonnes)." }) });
          if (!t.ok) console.error(`[supplement] ticket « frais_service illisible » NON créé (${t.status}).`);
        } else if (!Array.isArray(deja)) {
          // La vérification du ticket existant a échoué : ne rien faire en
          // silence (CLAUDE.md 1.2, relecture du 02/11/2026).
          console.error(`[supplement] ⚠️ frais_service refusé ET tickets illisibles (${dj.status}) — prolongations bloquées, personne n'est prévenu.`);
        }
      } catch (e) {
        console.error("[supplement] ticket « frais_service illisible » NON créé :", e.message);
      }
      return res.status(503).json({ error: "Le paiement des prolongations est momentanément indisponible. Notre équipe est prévenue." });
    }
    if (!fraisS) return res.status(502).json({ error: "Le paiement n'a pas pu être préparé. Réessayez dans un instant." });
    // Les journées couvertes, figées à la demande (06/10/2026).
    const devisS = prixHeuresSupp(mission.extra_hours_requested, mission.extra_hours_tarif, joursFactures(mission, nombreDeJours(mission)), fraisS);
    if (!(devisS.total > 0)) {
      return res.status(400).json({ error: "Montant de la prolongation incalculable." });
    }

    const paramsS = {
      amount: String(devisS.centimes),
      currency,
      "payment_method_types[]": "card",
      // `metadata[mission]` est relu par `confirmer_heures_supp` : c'est lui qui
      // garantit qu'un paiement ne peut pas servir pour une autre prestation.
      "metadata[mission]":     intentMissionId,
      "metadata[client]":      callerPi.id || "",
      "metadata[type]":        "heures_supp",
      "metadata[heures]":      String(mission.extra_hours_requested || ""),
      // Les heures DÉJÀ ajoutées au moment de ce paiement. Une fois cette
      // prolongation appliquée, elles changent : ce paiement ne peut plus servir
      // à en régler une autre (relecture du 01/10/2026).
      // Même repère que `confirmer_heures_supp` : heures ajoutées par journée
      // comprises (06/10/2026).
      "metadata[deja_appliquees]": String(Math.round((Number(mission.extra_hours_appliquees || 0)
        + Number(mission.heures_ajoutees_total || 0)) * 100) / 100),
      description: mission.extra_hours_portee === "commande"
        ? `Modification de commande — +${mission.extra_hours_requested} h × ${mission.extra_hours_jours} jour(s)`
        : `Prestation supplémentaire — ${mission.extra_hours_requested} h`,
    };
    if (clientSupp) paramsS.customer = clientSupp;

    // Le client a choisi une carte déjà rattachée à son compte. On revérifie ce
    // rattachement ici : un identifiant reçu du navigateur ne prouve rien, et
    // une carte non rattachée ferait échouer la confirmation chez Stripe avec un
    // message en anglais, après le clic.
    //
    // On ne tente PAS de la rattacher à cet instant : une carte déjà passée sur
    // un paiement sans rattachement est définitivement inutilisable, Stripe
    // refusant aussi bien sa réutilisation que son rattachement tardif.
    // `stripe_payment_intent` n'était pas lu par la requête ci-dessus : ce
    // contrôle ne s'exécutait jamais, et le client recevait l'erreur anglaise de
    // Stripe au lieu de ce message (relecture du 29/09/2026).
    const pmDemande = req.body?.payment_method_id;
    // Reçu du navigateur et placé dans une adresse appelée avec la clé secrète :
    // le même contrôle de format que get_pm et detach_pm (relecture du
    // 30/09/2026), qu'il manquait ici — « ../customers/cus_X » faisait lire à
    // ALANE une autre ressource Stripe (relecture du 11/11/2026).
    if (pmDemande && !/^pm_[A-Za-z0-9]+$/.test(String(pmDemande))) return res.status(400).json({ error: "Carte invalide. Saisissez-la à nouveau." });
    if (pmDemande && mission.stripe_payment_intent) {
      try {
        const pmR = await fetch(`https://api.stripe.com/v1/payment_methods/${encodeURIComponent(pmDemande)}`, { headers: stripeHeaders });
        const pmD = await pmR.json();
        if (!clientSupp || pmD?.customer !== clientSupp) {
          console.error(`[supplement] carte ${pmDemande} non rattachée à ${clientSupp || "aucun client"} — saisie manuelle requise`);
          return res.status(400).json({ error: "Cette carte ne peut pas être réutilisée. Saisissez-la à nouveau." });
        }
      } catch (e) {
        console.error("[supplement] vérification de la carte impossible :", e.message);
        return res.status(502).json({ error: "La carte n'a pas pu être vérifiée. Réessayez." });
      }
    }

    try {
      const rs = await fetch("https://api.stripe.com/v1/payment_intents", {
        method: "POST",
        // Le montant fait partie de la clé : une prolongation rechiffrée ne
        // doit pas réutiliser le PaymentIntent de la précédente.
        headers: { ...stripeHeaders, "Idempotency-Key": `supp2-${intentMissionId}-${callerPi.id}-${empreinteParametres(paramsS)}` },
        body: new URLSearchParams(paramsS),
      });
      const intentS = await rs.json();
      if (intentS.error) {
        return res.status(400).json({ error: messageErreurStripe(intentS.error, `supplement/${intentMissionId}`) });
      }
      return res.status(200).json({
        clientSecret: intentS.client_secret,
        intentId: intentS.id,
        amount: devisS.total,
        detail: devisS,
      });
    } catch (e) {
      console.error(`[supplement] création du paiement impossible pour ${intentMissionId} :`, e.message);
      return res.status(502).json({ error: "Le paiement n'a pas pu être préparé. Réessayez." });
    }
  }

  const computed = mission.montant_total
    ? Number(mission.montant_total)
    : Number(mission.tarif_horaire || 0) * Number(mission.hours || 0);
  if (!computed || computed <= 0) return res.status(400).json({ error: "Montant de la prestation invalide ou non défini" });

  // Cohérence du montant à encaisser.
  //
  // Le commentaire ci-dessus affirmait que « le montant est toujours calculé depuis
  // la base, jamais depuis le client ». C'était faux dans les faits : la ligne
  // `missions` est insérée par le navigateur du client, et le déclencheur
  // `missions_field_tamper_guard` ne protège que les UPDATE — jamais les INSERT.
  // Un client pouvait donc créer sa prestation avec montant_total = 1 €, payer 1 €,
  // puis se faire affecter un prestataire à 200 €. Le prestataire était la victime :
  // c'est ce montant qui détermine sa rémunération.
  //
  // Le montant est vérifié par sa décomposition, sans reproduire toute la grille
  // tarifaire du tunnel de réservation : ce qui reste après la part horaire doit
  // être l'un des trois frais de service légitimes. Toute autre valeur signifie que
  // le total a été fabriqué.
  // La règle vit dans _montant.js, partagée avec le paiement par portefeuille :
  // deux chemins d'encaissement doivent appliquer le même contrôle.
  {
    const frais = await lireFraisService(SUPABASE_URL_PI, hdrsPI);
    const v = verifierMontant(mission, computed, frais);
    if (!v.ok) {
      console.error("[stripe-intent] " + messageIncoherence(intentMissionId, computed, v));
      return res.status(400).json({ error: ERREUR_MONTANT });
    }
  }
  // ── Le cashback en réduction ──────────────────────────────────────────
  //
  // Le contrôle de cohérence ci-dessus porte sur le PRIX de la prestation, pas
  // sur ce qui est prélevé : la réduction s'applique après lui, sinon elle
  // ferait apparaître des frais de service négatifs et le paiement serait
  // refusé.
  //
  // Le solde est lu ici, en service role, et jamais reçu du navigateur. Il
  // n'est PAS débité : ce sera fait à la confirmation du paiement, pour qu'un
  // panier abandonné ne coûte rien au client (voir `api/_cashback.js`).
  //
  // Les deux colonnes sont lues À PART, jamais dans le select qui cherche la
  // prestation. PostgREST refuse TOUTE une requête qui mentionne une colonne
  // inexistante (erreur 42703), pas seulement la colonne fautive : les inclure
  // dans le select principal transformait une migration en attente en
  // « Prestation introuvable » au moment de payer. Un avantage commercial ne
  // doit jamais pouvoir bloquer un encaissement.
  let reduction = 0;
  let cashbackDisponible = false;
  try {
    const cbCols = await fetch(
      `${SUPABASE_URL_PI}/rest/v1/missions?id=eq.${intentMissionId}&select=cashback_applique,cashback_debite`,
      { headers: hdrsPI }
    );
    const colD = await cbCols.json().catch(() => null);
    if (!cbCols.ok || !Array.isArray(colD) || !colD[0]) {
      console.error("[stripe-intent] colonnes de cashback illisibles — la migration "
        + "2026-08-17_cashback_en_reduction.sql n'est probablement pas appliquée. "
        + "Réduction désactivée, le client paie le prix plein.");
    } else {
      cashbackDisponible = true;
      mission.cashback_applique = colD[0].cashback_applique;
      mission.cashback_debite   = colD[0].cashback_debite;
    }
  } catch (e) {
    console.error("[stripe-intent] lecture des colonnes de cashback impossible :", e.message);
  }

  try {
    if (!cashbackDisponible) throw new Error("colonnes indisponibles");
    const cbR = await fetch(
      `${SUPABASE_URL_PI}/rest/v1/profiles?id=eq.${callerPi.id}&select=cashback_balance`,
      { headers: hdrsPI }
    );
    const cbD = await cbR.json().catch(() => []);
    const solde = Number(Array.isArray(cbD) && cbD[0]?.cashback_balance || 0);
    // Le client CHOISIT d'utiliser son cashback (décision d'Alexandre du
    // 28/09/2026) : sans son accord exprès, il continue de s'accumuler. La
    // case vient du navigateur, et c'est sans risque : elle ne peut que
    // renoncer à une réduction, dont le montant reste calculé ici, sur le
    // solde lu en base.
    reduction = req.body?.utiliser_cashback === true ? reductionCashback(solde, computed) : 0;
  } catch (e) {
    // Un cashback illisible ne bloque pas un encaissement : le client paie le
    // prix plein et son solde reste intact. L'inverse — refuser la réservation
    // — perdrait une commande pour un avantage commercial.
    // `reduction` vaut déjà 0 : le client paie le prix plein.
    console.error(`[stripe-intent] cashback illisible pour ${callerPi.id} :`, e.message);
  }

  // La réduction retenue est inscrite sur la prestation AVANT la création du
  // PaymentIntent : c'est elle qui bornera le remboursement, et elle doit être
  // connue même si la réponse Stripe se perd en chemin.
  //
  // Une prestation dont le cashback a déjà été débité ne reçoit pas de nouvelle
  // réduction : le paiement a abouti, il n'y a rien à recalculer.
  if (!cashbackDisponible) {
    reduction = 0;
  } else if (mission.cashback_debite) {
    reduction = Number(mission.cashback_applique || 0);
  } else if (reduction !== Number(mission.cashback_applique || 0)) {
    const upCb = await fetch(`${SUPABASE_URL_PI}/rest/v1/missions?id=eq.${intentMissionId}`, {
      method: "PATCH",
      headers: { ...hdrsPI, "Prefer": "return=minimal" },
      body: JSON.stringify({ cashback_applique: reduction }),
    });
    // Écriture qui décide d'un montant encaissé : son résultat se vérifie.
    // Sans elle, la carte serait débitée du montant réduit alors que la
    // prestation porterait zéro — et le remboursement dépasserait le prélevé.
    if (!upCb.ok) {
      const txt = await upCb.text().catch(() => "");
      console.error(`[stripe-intent] réduction non enregistrée sur ${intentMissionId} :`, txt.slice(0, 200));
      // On prélève selon ce qui est ENREGISTRÉ, pas selon 0 : c'est la valeur
      // enregistrée que débitera la confirmation et que borneront les
      // remboursements. Avec la case « Utiliser mon cashback », décocher après
      // avoir coché est un cas ordinaire : retomber à 0 aurait débité la carte
      // du prix plein ET le cashback (relecture du 28/09/2026).
      reduction = Number(mission.cashback_applique || 0);
    }
  }

  const amount = Math.round((computed - reduction) * 100) / 100;
  const missionMetaId = intentMissionId;

  // prestataire_id lu depuis la DB, jamais depuis le body client
  const prestataire_id_db = mission.prestataire_id || "";

  // Récupérer la candidature acceptée pour la lier au paiement
  let candidatureId = "";
  if (prestataire_id_db) {
    try {
      const cRes = await fetch(
        `${SUPABASE_URL_PI}/rest/v1/candidatures?mission_id=eq.${intentMissionId}&prestataire_id=eq.${prestataire_id_db}&status=eq.pending&select=id&limit=1`,
        { headers: hdrsPI }
      );
      const cData = await cRes.json().catch(() => []);
      if (Array.isArray(cData) && cData[0]) candidatureId = cData[0].id;
    } catch (e) { console.error("[stripe-intent] candidature liée à la prestation introuvable :", e.message); }
  }

  if (amount < 1) return res.status(400).json({ error: "Montant invalide (min 1€)" });
  if (amount > 50000) return res.status(400).json({ error: "Montant invalide (max 50 000€)" });

  // Client Stripe du compte appelant, lu — et créé si besoin — côté serveur.
  //
  // Le PaymentIntent doit toujours porter le `customer` : sans lui, Stripe refuse
  // toute confirmation avec un moyen de paiement enregistré, puisqu'un moyen de
  // paiement rattaché à un client ne peut servir qu'avec ce client.
  //
  // L'échec n'interrompt pas le paiement : une carte saisie à la main fonctionne
  // sans `customer`. On journalise, la carte enregistrée sera seulement inopérante
  // pour cette tentative.
  let validatedCustomerId = null;
  try {
    validatedCustomerId = await clientStripeDuCompte(callerPi, SUPABASE_URL_PI, SERVICE_ROLE_PI);
  } catch (e) {
    console.error(`[stripe-intent] client Stripe indisponible pour ${callerPi.id} :`, e.message);
  }

  try {
    const params = {
      amount: String(Math.round(amount * 100)),
      currency,
      "payment_method_types[]": "card",
      "metadata[mission]":        missionMetaId,
      "metadata[client]":         callerPi.id || "",
      "metadata[prestataire_id]": prestataire_id_db,
      "metadata[candidature_id]": candidatureId,
      // La réduction de CE paiement : la prestation, elle, ne garde que la
      // dernière préparée. Le webhook s'y fie si le client confirme un paiement
      // préparé avant d'avoir décoché la case (relecture du 31/12/2026).
      "metadata[cashback_applique]": String(reduction),
    };
    if (validatedCustomerId) params.customer = validatedCustomerId;

    // « Mémoriser ma carte », coché par le client dans le tunnel.
    //
    // `setup_future_usage` demande à Stripe de RATTACHER la carte au client une
    // fois le paiement réussi — sans quoi elle n'est conservée nulle part et le
    // paiement suivant la redemande. La case est décochée par défaut, et ce
    // paramètre n'est posé que si elle est cochée : conserver une coordonnée
    // bancaire sans demande expresse n'est pas acceptable.
    //
    // Sans `customer`, Stripe n'a personne à qui rattacher la carte. On
    // n'envoie donc pas le paramètre plutôt que de laisser Stripe refuser tout
    // le paiement pour une commodité.
    if (req.body?.memoriser === true && validatedCustomerId) {
      params.setup_future_usage = "off_session";
    }

    // Série hebdomadaire : chaque semaine suivante est prélevée sur la carte de
    // la première (api/_recurrence.js). La carte doit donc être rattachée au
    // client, quoi qu'ait envoyé le navigateur ; le client y a consenti
    // expressément au tunnel. Lu en base, à part : une colonne manquante ne doit
    // jamais bloquer un encaissement.
    try {
      const rr = await fetch(`${SUPABASE_URL_PI}/rest/v1/missions?id=eq.${intentMissionId}&select=recurrence`, { headers: hdrsPI });
      const rec = rr.ok ? (await rr.json().catch(() => []))[0]?.recurrence : null;
      if (rec) {
        if (!validatedCustomerId) {
          console.error(`[stripe-intent] série ${intentMissionId} sans client Stripe — la carte ne peut pas être enregistrée.`);
          return res.status(400).json({ error: "La réservation chaque semaine demande d'enregistrer votre carte, ce qui est impossible pour le moment. Réservez une seule prestation, ou réessayez." });
        }
        if (!req.body?.payment_method_id) params.setup_future_usage = "off_session";
        params["metadata[serie]"] = rec;
      }
    } catch (e) {
      console.error(`[stripe-intent] récurrence de ${intentMissionId} illisible :`, e.message);
    }

    const r = await fetch("https://api.stripe.com/v1/payment_intents", {
      method: "POST",
      // La clé d'idempotence protège du double-clic : deux envois identiques
      // rendent le même PaymentIntent au lieu d'en créer deux.
      //
      // Le montant en fait désormais partie. Sans lui, une seconde tentative avec
      // un montant différent réutilisait la clé, et Stripe répondait par une
      // erreur d'idempotence — affichée telle quelle, en anglais, à l'utilisateur.
      //
      // Le préfixe `pi2` marque le passage au PaymentIntent avec `customer` : les
      // clés `pi-` émises dans les vingt-quatre heures précédant le déploiement
      // portent des paramètres différents et auraient provoqué la même erreur.
      //
      // L'empreinte de TOUS les paramètres en fait désormais partie (relecture
      // du 30/09/2026). Avec le seul montant, un client dont la carte avait été
      // refusée et qui cochait ensuite « mémoriser ma carte » renvoyait la même
      // clé avec d'autres paramètres : Stripe refusait, et il ne pouvait plus
      // payer cette prestation avant le lendemain. Deux envois identiques — le
      // double clic — partagent toujours la même clé.
      headers: { ...stripeHeaders, "Idempotency-Key": `pi3-${missionMetaId}-${callerPi.id}-${empreinteParametres(params)}` },
      body: new URLSearchParams(params),
    });
    const intent = await r.json();
    if (intent.error) return res.status(400).json({ error: messageErreurStripe(intent.error, `stripe-intent/paiement/${missionMetaId}`) });
    return res.status(200).json({
      clientSecret: intent.client_secret,
      intentId: intent.id,
      // Rendus au tunnel pour qu'il affiche ce que le client règle réellement.
      // Le navigateur ne les CHOISIT pas : il les constate.
      prix: computed,
      reductionCashback: reduction,
      montantPaye: amount,
    });
  } catch (e) {
    console.error("stripe-intent error:", e);
    return res.status(500).json({ error: "Erreur Stripe" });
  }
}
