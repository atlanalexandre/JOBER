// ═══════════════════════════════════════════════════════════════════════════
// Échéance d'un abonnement prestataire
// ═══════════════════════════════════════════════════════════════════════════
//
// POURQUOI
//
// Le plan se lit dans `profiles.plan_abonnement` ; `user_metadata` n'en est
// qu'une copie. La DATE DE FIN, elle, était lue dans la copie :
//
//   - la remise à zéro mensuelle rétrogradait `user_metadata` et laissait
//     `profiles` en Premium, puis EFFAÇAIT la date de fin — seule trace de
//     l'expiration. L'abonné gardait son quota Premium sans payer (constaté
//     le 24/09/2026 par le scénario de recette e2e/11) ;
//   - la prolongation offerte par le parrainage n'est écrite que dans
//     `profiles` : lue dans la copie, la date restait l'ancienne, et le
//     contrôle du quota rétrogradait un parrain qu'on venait de prolonger.
//
// La date de fin se lit donc dans `profiles.subscription_end_date`, comme le
// plan. Le webhook Stripe y écrit la fin de la période payée à chaque
// renouvellement.
// ═══════════════════════════════════════════════════════════════════════════

import { dateDuJourFr } from "./_temps.js";

/**
 * L'abonnement payant de ce profil est-il échu ?
 *
 * La date de fin est un JOUR (fin de la période payée). L'abonnement vaut
 * jusqu'à la fin de ce jour, heure de Paris : il est échu à partir du
 * lendemain. Sans date de fin (plan accordé sans échéance), il n'expire pas.
 *
 * @param {{plan_abonnement?:string, subscription_end_date?:string|null}} profil
 * @param {number} nowMs
 */
export function abonnementEchu(profil, nowMs = Date.now()) {
  const plan = profil?.plan_abonnement || "free";
  if (plan === "free") return false;
  const fin = String(profil?.subscription_end_date || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fin)) return false;
  return fin < dateDuJourFr(nowMs);
}

/**
 * Rétrograde un compte en gratuit, dans `profiles` (qui fait foi) ET dans la
 * copie `user_metadata`. Renvoie true si `profiles` a bien été écrit.
 */
export async function retrograderEnGratuit(userId, supabaseUrl, headers, contexte) {
  const r = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${userId}`, {
    method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
    body: JSON.stringify({ plan_abonnement: "free", subscription_end_date: null }),
  }).catch(e => { console.error(`[${contexte}] rétrogradation de ${userId} impossible :`, e.message); return null; });
  if (!r || !r.ok) {
    console.error(`[${contexte}] rétrogradation de ${userId} refusée (${r?.status}) — le plan payant reste actif.`);
    return false;
  }
  // La copie : utile à l'affichage, jamais à la décision. Son échec se journalise.
  await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
    method: "PUT", headers,
    body: JSON.stringify({ user_metadata: { plan_abonnement: "free", subscription_end_date: null } }),
  }).catch(e => console.error(`[${contexte}] copie user_metadata de ${userId} non mise à jour :`, e.message));
  return true;
}

// ═══════════════════════════════════════════════════════════════════════════
// Abonnement offert depuis le back-office (14/12/2026)
// ═══════════════════════════════════════════════════════════════════════════
//
// Le back-office savait « forcer » un plan, mais SANS date de fin : un mois
// offert devenait un abonnement à vie, et le prestataire n'en était pas
// prévenu. Offrir, c'est un plan payant ET une échéance — après laquelle les
// contrôles de quota et la remise à zéro mensuelle le rendent au gratuit
// (`abonnementEchu`, plus haut). Aucun prélèvement : Stripe n'est pas touché.

export const DUREES_OFFERTES = [1, 3, 6, 12];

/** Ajoute `mois` mois à un jour « AAAA-MM-JJ », en restant dans le mois visé (31/01 + 1 → 28/02). */
export function ajouterMois(jour, mois) {
  const [a, m, j] = jour.split("-").map(Number);
  const cible = new Date(Date.UTC(a, m - 1 + mois, 1));
  const dernier = new Date(Date.UTC(cible.getUTCFullYear(), cible.getUTCMonth() + 1, 0)).getUTCDate();
  cible.setUTCDate(Math.min(j, dernier));
  return cible.toISOString().slice(0, 10);
}

/**
 * Date de fin d'un abonnement offert, ou la raison du refus.
 *
 * - Un prestataire déjà abonné chez Stripe est refusé : il paie, et le
 *   renouvellement réécrirait la date de fin offerte.
 * - Un plan payant SANS date de fin (forcé à la main) est refusé aussi :
 *   offrir lui poserait une échéance qu'il n'avait pas.
 * - La même formule encore en cours est PROLONGÉE à partir de sa fin ; sinon
 *   l'offre part d'aujourd'hui (heure de Paris).
 * - Une AUTRE formule encore en cours n'est jamais raccourcie : offrir Premium
 *   un mois à un Elite valable six mois lui retirait cinq mois (relecture du
 *   16/12/2026). Refusé si la nouvelle fin tombe avant l'actuelle.
 * - Un Elite encore en cours n'est jamais rétrogradé en Premium, quelle que
 *   soit la durée : Premium douze mois lui retirait Elite dès le jour même,
 *   annoncé comme un cadeau (relecture du 17/12/2026). Offrir Elite le prolonge.
 *
 * @param {{role?:string, plan_abonnement?:string, subscription_end_date?:string|null, stripe_subscription_id?:string|null}} profil
 * @returns {{fin:string, prolonge:boolean} | {erreur:string}}
 */
export function finAbonnementOffert(profil, plan, mois, nowMs = Date.now()) {
  if (!["premium", "elite"].includes(plan)) return { erreur: "Formule inconnue : Premium ou Elite." };
  if (!DUREES_OFFERTES.includes(Number(mois))) return { erreur: "Durée inconnue : 1, 3, 6 ou 12 mois." };
  if (!profil || profil.role !== "prestataire") return { erreur: "Seuls les prestataires ont un abonnement." };
  if (profil.stripe_subscription_id) {
    return { erreur: "Ce prestataire a un abonnement Stripe enregistré : s'il est actif, il continuerait d'être prélevé, et son renouvellement effacerait l'offre. Vérifiez-le dans Stripe et résiliez-le d'abord si besoin. Rien n'a été offert." };
  }
  const actuel = profil.plan_abonnement || "free";
  const finActuelle = String(profil.subscription_end_date || "").slice(0, 10);
  const aUneFin = /^\d{4}-\d{2}-\d{2}$/.test(finActuelle);
  if (actuel !== "free" && !aUneFin) {
    return { erreur: `Ce prestataire a déjà la formule ${actuel === "elite" ? "Elite" : "Premium"}, sans date de fin. Rien n'a été offert.` };
  }
  const aujourdhui = dateDuJourFr(nowMs);
  const prolonge = actuel === plan && aUneFin && finActuelle >= aujourdhui;
  const fin = ajouterMois(prolonge ? finActuelle : aujourdhui, Number(mois));
  const nom = (f) => f === "elite" ? "Elite" : "Premium";
  const date = () => new Date(`${finActuelle}T12:00:00Z`).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });
  const enCours = aUneFin && finActuelle >= aujourdhui;
  if (actuel === "elite" && plan === "premium" && enCours) {
    return { erreur: `Ce prestataire a la formule Elite jusqu'au ${date()} : offrir Premium la lui retirerait dès aujourd'hui. Offrez Elite pour la prolonger, ou utilisez « Forcer le plan ». Rien n'a été offert.` };
  }
  if (actuel !== "free" && actuel !== plan && aUneFin && fin < finActuelle) {
    return { erreur: `Ce prestataire a déjà la formule ${nom(actuel)} jusqu'au ${date()} : offrir ${nom(plan)} la remplacerait dès aujourd'hui et la raccourcirait. Choisissez une durée plus longue, la formule ${nom(actuel)}, ou « Forcer le plan ». Rien n'a été offert.` };
  }
  return { fin, prolonge };
}
