// Adresse de facturation proposée au client (demande d'Alexandre du 21/12/2026).
//
// Depuis l'inscription en deux étapes (19/12/2026), le client ne donne plus son
// adresse à l'inscription : son profil reste vide. Sa facture, qui doit porter son
// adresse (art. 242 nonies A, annexe II au CGI), reprenait alors celle de la
// prestation — sans code postal, que `missions` ne conserve pas. Après sa première
// réservation, l'accueil lui propose donc d'enregistrer son adresse dans son profil,
// pré-remplie avec celle de sa réservation.

/**
 * Ce qu'il faut proposer, ou `null` s'il n'y a rien à proposer :
 *   - le profil a déjà une rue : rien ;
 *   - aucune réservation payée : rien (la proposition vient APRÈS la première) ;
 *   - sinon, l'adresse de la réservation payée la plus récente qui n'est pas chez un
 *     tiers (CGPS art. 10B : c'est l'adresse du client du client, pas la sienne).
 *     Si toutes le sont, la carte s'affiche vide, à remplir.
 * `missions` : les réservations du client, les plus récentes d'abord.
 */
export function adresseAProposer(profil, missions) {
  if (String(profil?.adresse || "").trim()) return null;
  const payees = (missions || []).filter(m => m?.stripe_payment_intent);
  if (!payees.length) return null;
  const chezLui = payees.find(m => {
    const d = m.tiers_declaration;
    return String(m.adresse || "").trim() && !(d && d.lieu !== "etablissement_propre");
  });
  return {
    adresse: String(chezLui?.adresse || "").trim(),
    codePostal: String(profil?.code_postal || "").trim(),
    ville: String(chezLui?.ville || profil?.ville || "").trim(),
  };
}

/** Une adresse complète : une rue, un code postal français à cinq chiffres, une ville. */
export function adresseComplete({ adresse, codePostal, ville }) {
  return !!String(adresse || "").trim() && /^\d{5}$/.test(String(codePostal || "").trim()) && !!String(ville || "").trim();
}
