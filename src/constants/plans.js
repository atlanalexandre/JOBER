export const IS_LAUNCH = true;
export const isLaunchPhase = () => IS_LAUNCH;

export const FRAIS_MER = { single:4.90, range:2.90, urgent:9.90 };

// Ce que chaque plan apporte RÉELLEMENT.
//
// Trois mentions ont été retirées le 17/08/2026 : « Prestations urgentes (tarif
// majoré de 30%) », vendue comme un avantage Premium et Elite et comme un manque
// du plan gratuit.
//
// Elle était fausse deux fois. Aucun filtre par plan n'existe — le plan gratuit
// accède aux prestations urgentes exactement pareil, vérifié dans le tunnel de
// réservation comme dans `candidatsPourMission` — et la majoration n'est pas de
// 30 % mais du montant fixe de `platform_settings.urgency_surcharge`, 2 € HT par
// heure par défaut.
//
// Vendre une caractéristique substantielle inexacte est une pratique commerciale
// trompeuse (article L121-2 du Code de la consommation). Décision du 17/08/2026 :
// l'urgence reste ouverte à tous, et l'abonnement se vend sur ce qu'il change
// vraiment — le quota mensuel, le badge, et le classement dans les résultats.
export const ABONNEMENTS_PRESTA = [
  // `missions` n'est qu'un repli d'affichage : la limite opposable vient de
  // /api/missions (`limite_mensuelle`), qui applique plan_limits et l'offre de
  // lancement. Elle valait 10 ici alors que le plan gratuit en accorde 2 hors
  // lancement — l'écran annonçait « 2/10 » à un prestataire déjà bloqué.
  { id:"free",    label:"Gratuit", price:0,  color:"#8B8FA8", icon:"🆓", missions:2,  popular:false,
    features:["2 jours de prestation/mois","Profil visible par les clients"],
    locked:["Badge ✓ Certifié — les clients te font davantage confiance","Priorité dans les résultats de recherche"],
    note:"🎁 Offre de lancement : 8 jours de prestation/mois offerts aux 100 premiers prestataires validés." },
  { id:"premium", label:"Premium", price:29.99, color:"#7C6FE0", icon:"💎", missions:8, popular:true,
    features:["8 jours de prestation/mois","Badge ✓ Certifié affiché sur ton profil — visible par tous les clients"],
    locked:["Badge 👑 Elite et mise en avant en tête des résultats"] },
  { id:"elite",   label:"Elite",   price:79.99, color:"#F0B429", icon:"👑", missions:999, popular:false,
    features:["Prestations illimitées","Badge 👑 Elite affiché sur ton profil","Classés en tête des résultats, devant les autres formules"],
    locked:[],
    note:"Entre membres Elite, l'ordre dépend de la note moyenne et des avis clients." },
];

// Le prix d'une formule, formaté, depuis la seule liste qui fasse foi.
//
// Quatre écrans l'écrivaient en dur : « Premium 29€ » alors qu'il est à 29,99,
// et « Elite 59€ » alors qu'il est à 79,99. Annoncer moins cher que ce qui sera
// prélevé, c'est une pratique commerciale trompeuse (art. L121-2 du Code de la
// consommation) — et c'est le genre d'écart qu'on ne découvre que dans une
// réclamation.
//
// Le back-office peut par ailleurs surcharger ces prix (`platform_settings`) :
// un montant recopié dans un libellé ne suivra jamais ce réglage. Quand le prix
// surchargé est disponible à l'écran, c'est lui qu'il faut afficher ; sinon
// cette fonction donne la valeur de référence.
export const prixPlan = (id) => {
  const p = ABONNEMENTS_PRESTA.find(x => x.id === id);
  if (!p) return "";
  return p.price === 0 ? "Gratuit" : `${p.price.toFixed(2).replace(".", ",")} €`;
};

export const prixClient = (tarifNet) => tarifNet;
export const tarifInterim = (t) => Math.round(t * 2.2 * 100) / 100;
export const economiePct  = (t) => Math.round(((tarifInterim(t) - t) / tarifInterim(t)) * 100);
export const formatE = (v) => v.toFixed(2).replace(".", ",") + " €/h";

// Un MONTANT, pas un taux horaire.
//
// Le simulateur de charges affichait « Prestation 4h — 39,00 €/h » : le total
// de quatre heures, présenté comme un tarif horaire. Et « Net après charges
// 9,75 €/h/h », parce que `formatE` porte déjà le « /h » et qu'on le rajoutait.
// Deux unités fausses sur le même encart, à l'écran que voit tout prestataire
// qui s'inscrit.
// Tout montant affiché passe par ici : « 20,20 € », jamais « 20.2 € ». Accepte
// un nombre ou un texte numérique (colonnes numeric lues de la base) ; ce qui
// n'est pas un nombre s'affiche « — » plutôt que « NaN € ».
export const formatMontant = (v) => {
  const n = Number(v);
  return Number.isFinite(v === null || v === "" ? NaN : n) ? n.toFixed(2).replace(".", ",") + " €" : "—";
};

// L'abonnement annuel vaut le prix mensuel moins 20 %, sur douze mois — règle
// confirmée le 25/09/2026. Premium : 29,99 € × 12 × 0,8 = 287,90 € par an, soit
// 23,99 € par mois. L'écran affichait Math.round(29,99 × 0,8) = « 24 € »/mois,
// sans dire que l'abonnement se paie à l'année.
export const REMISE_ANNUELLE = 0.2;
export const prixAnnuel = (mensuel) => Math.round(Number(mensuel) * 12 * (1 - REMISE_ANNUELLE) * 100) / 100;

export const CASHBACK_TIERS = [
  { id:"standard", min:0,  max:2,  rate:0.005,  label:"Standard", icon:"🥉", color:"#8B8FA8" },
  { id:"silver",   min:3,  max:5,  rate:0.0075, label:"Silver",   icon:"🥈", color:"#C0C0C0" },
  { id:"gold",     min:6,  max:9,  rate:0.01,   label:"Gold",     icon:"🥇", color:"#F0B429" },
  { id:"platinum", min:10, max:999, rate:0.015,  label:"Platinum", icon:"💎", color:"#A89DF5" },
];
export const getCashbackTier = (missions) => CASHBACK_TIERS.slice().reverse().find(t => missions >= t.min) || CASHBACK_TIERS[0];

// Le taux d'un palier, tel qu'il s'affiche.
//
// Six écrans faisaient `(tier.rate * 100).toFixed(0)`, qui arrondit à l'entier :
// trois paliers sur quatre étaient donc annoncés FAUX, et toujours en trop.
//
//     Standard  0,5 %  → affiché « 1 % »   (le double)
//     Silver   0,75 %  → affiché « 1 % »
//     Gold        1 %  → affiché « 1 % »   (le seul juste)
//     Platinum  1,5 %  → affiché « 2 % »
//
// Un client qui lit « 1 % » et touche 0,50 € pour 100 € dépensés a été trompé
// sur une promesse commerciale chiffrée (art. L121-2 du Code de la
// consommation). Le montant versé, lui, a toujours été exact : c'est
// l'affichage qui mentait.
export const tauxCashback = (tier) => {
  const pct = (Number(tier?.rate) || 0) * 100;
  // Pas de décimale inutile : « 1 % » et non « 1,0 % ».
  return (Number.isInteger(pct) ? String(pct) : pct.toFixed(2).replace(/0+$/, "").replace(".", ",")) + " %";
};
export const calcCashback = (amount, missions) => amount * getCashbackTier(missions).rate;

// Les paliers réellement appliqués par le serveur (`platform_settings.cashback_rates`).
// Ils remplacent EN PLACE seuils et taux de `CASHBACK_TIERS` — libellés, icônes
// et couleurs restent ceux du code —, de sorte que `getCashbackTier`,
// `calcCashback` et `tauxCashback` affichent ce qui sera crédité. Un palier
// inconnu du code est ignoré. Rend true si la grille a changé.
export function appliquerPaliersCashback(paliers) {
  if (!Array.isArray(paliers) || !paliers.length) return false;
  let change = false;
  for (const t of CASHBACK_TIERS) {
    const p = paliers.find(x => x?.id === t.id);
    if (!p) continue;
    for (const k of ["min", "max", "rate"]) {
      const v = Number(p[k]);
      if (Number.isFinite(v) && v !== t[k]) { t[k] = v; change = true; }
    }
  }
  CASHBACK_TIERS.sort((a, b) => a.min - b.min);
  return change;
}

// ── Cotisations sociales d'un micro-entrepreneur (simulateurs du prestataire) ──
//
// Taux 2026, relevés sur urssaf.fr le 19/12/2026 : 21,2 % pour les prestations
// de services commerciales ou artisanales (BIC), 25,6 % pour les activités
// libérales (BNC, hors Cipav). Avec l'ACRE, la réduction est de 25 % pour une
// activité commencée depuis le 1er juillet 2026 (décret n° 2026-69) : 15,9 % et
// 19,2 %. Les simulateurs affichaient 22 % partout — ou 12,3 % (le taux de la
// VENTE de marchandises) présenté comme celui des services — et une ACRE à 50 %.
// Une seule table ici : les trois simulateurs la lisent.
export const TAUX_COTISATIONS = {
  services: { plein: 0.212, acre: 0.159, libelle: "Commerciale ou artisanale" },
  liberal:  { plein: 0.256, acre: 0.192, libelle: "Libérale" },
};

// Le régime dépend de la façon dont le prestataire a déclaré son activité à
// l'URSSAF, pas seulement du métier : on propose celui du métier, il peut le
// changer. Enseignement, formation, traduction et coaching sportif relèvent en
// général du libéral ; le reste du catalogue, des services.
const METIERS_LIBERAUX = /^(Professeur|Formateur|Interprète|Éducateur sportif)/;
export const regimeDuMetier = (metier) => METIERS_LIBERAUX.test(String(metier || "")) ? "liberal" : "services";
export const tauxCotisations = (regime, acre = false) =>
  (TAUX_COTISATIONS[regime] || TAUX_COTISATIONS.services)[acre ? "acre" : "plein"];
export const pourcentage = (t) => `${(Math.round(t * 1000) / 10).toString().replace(".", ",")} %`;
// ── Prix « TTC » pour les particuliers, « HT » pour les professionnels ──
//
// Ce que le client paie est EXACTEMENT le montant affiché : aucune TVA n'est
// ajoutée à la réservation. Pour un particulier, c'est donc le prix final,
// toutes taxes comprises — et le droit de la consommation impose de le lui
// présenter ainsi. Les écrans disaient « HT » à tout le monde, avec « TVA 20 %
// selon votre statut fiscal », comme si une taxe pouvait s'ajouter (avis du
// 19/12/2026). Un visiteur sans compte est traité en particulier.
let comptePro = false;
export const definirTypeCompte = (type) => { comptePro = type === "professionnel" || type === "entreprise"; };
export const mentionTaxe = () => (comptePro ? "HT" : "TTC");
