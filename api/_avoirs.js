// Les avoirs : la correction d'une facture déjà émise (revue du 23/12/2026).
//
// Une facture numérotée ne disparaît jamais et ne se modifie pas (la table
// `factures_archives` le refuse) : si la prestation est ensuite remboursée en
// tout ou en partie, c'est un AVOIR qui la corrige. Rien ne le produisait : un
// client remboursé à l'issue d'un litige gardait une facture valable pour le
// montant entier, et le prestataire un chiffre d'affaires qu'il n'avait pas
// touché.
//
// Règles :
//   • l'avoir est établi, comme la facture, au nom du prestataire par son
//     mandataire de facturation (art. 289, I-2 du CGI) ;
//   • il a sa propre série, continue, par prestataire : `AV-{code}-000001` —
//     des séries distinctes sont admises si chacune est chronologique et
//     continue ;
//   • il rappelle le numéro et la date de la facture qu'il corrige ;
//   • son montant est ce qui a été facturé MOINS ce que le prestataire touche
//     finalement, moins les avoirs déjà émis : un remboursement partiel donne
//     un avoir partiel, et un second passage n'en crée pas un second ;
//   • il est archivé dans `factures_archives`, montants NÉGATIFS, pour que la
//     somme d'une prestation y donne directement le chiffre d'affaires net ;
//   • les frais de service d'ALANE n'y figurent pas : ils ne sont pas sur la
//     facture du prestataire (voir IMMATRICULATION.md pour leur propre facture).

const arrondi = (x) => Math.round(Number(x) * 100) / 100;

/** Le préfixe de la série d'avoirs d'un prestataire, sur le modèle des factures. */
export function prefixeAvoir(prestataireId) {
  const code = String(prestataireId || "").replace(/-/g, "").slice(0, 12).toUpperCase();
  return /^[0-9A-F]{12}$/.test(code) ? `AV-${code}-` : null;
}

/**
 * Ce que le prestataire touche finalement sur une prestation facturée, ou
 * null quand aucun avoir n'est à envisager.
 *   • `closed` / `cancelled` : la prestation a été remboursée et son versement
 *     annulé → 0 ;
 *   • `completed` après un litige dénoué : ce qui lui est versé
 *     (`payout_amount`) — le reliquat s'il y a eu remboursement.
 * Toute autre prestation garde sa facture telle quelle : une prestation
 * ordinaire n'est jamais « corrigée » par un écart d'arrondi.
 */
export function partFinalePrestataire(m) {
  if (!m) return null;
  // `cancelled` ne porte un numéro de facture que si la prestation avait été
  // réalisée avant d'être annulée par le back-office : même effet.
  if (m.status === "closed" || m.status === "cancelled") return 0;
  // Tout litige dénoué, et pas seulement sur proposition : le back-office peut
  // trancher directement. Tranché en faveur du prestataire, `payout_amount` est
  // sa part entière et l'avoir dû est nul.
  if (m.status === "completed" && m.resolution_executee_cause) {
    const p = Number(m.payout_amount);
    return Number.isFinite(p) && p > 0 ? arrondi(p) : 0;
  }
  return null;
}

/**
 * Le hors-taxe restant à annuler, en euros (≥ 0).
 * @param factureHt   HT de la facture archivée
 * @param partFinale  ce que le prestataire touche finalement (HT : il est payé de sa part)
 * @param dejaAvoirHt HT déjà annulé par des avoirs précédents (positif)
 */
export function avoirDu({ factureHt, partFinale, dejaAvoirHt = 0 }) {
  const ht = arrondi(factureHt);
  if (!(ht > 0)) return 0;
  const finale = Math.min(ht, Math.max(0, arrondi(partFinale)));
  const du = arrondi(ht - finale - Math.max(0, arrondi(dejaAvoirHt)));
  return du >= 0.01 ? du : 0;
}

/** Le numéro qui suit le plus grand avoir déjà émis dans la série. */
export function numeroAvoirSuivant(prefixe, emis) {
  let max = 0;
  for (const n of emis || []) {
    const s = String(n || "");
    if (!s.startsWith(prefixe)) continue;
    const v = Number(s.slice(prefixe.length));
    if (Number.isInteger(v) && v > max) max = v;
  }
  return `${prefixe}${String(max + 1).padStart(6, "0")}`;
}

/** Les avoirs déjà émis sur une prestation, du plus ancien au plus récent. */
export async function lireAvoirs(missionId, supabaseUrl, headers) {
  const r = await fetch(
    `${supabaseUrl}/rest/v1/factures_archives?mission_id=eq.${encodeURIComponent(missionId)}`
      + `&numero=like.AV-*&select=numero,emise_le,montant_ht,montant_tva,montant_ttc,contenu&order=numero.asc`,
    { headers });
  if (!r.ok) throw new Error(`avoirs illisibles (${r.status})`);
  const d = await r.json().catch(() => null);
  if (!Array.isArray(d)) throw new Error("avoirs illisibles (réponse invalide)");
  return d;
}

/**
 * Émet l'avoir dû sur une prestation facturée, s'il en manque un.
 * Sûr à rappeler : il relit les avoirs existants et ne crée que la
 * différence. Deux appels simultanés tirent le même numéro ; le second est
 * refusé par la clé de l'archive, relit, et ne trouve plus rien à émettre.
 *
 * @returns {{statut: string, numero?: string, ht?: number}}
 *   statut : "sans_objet" | "a_jour" | "emis" | "facture_non_archivee" | "erreur"
 */
export async function assurerAvoir(mission, { supabaseUrl, headers, motif, contexte = "avoir", partFinale: partImposee }) {
  const m = mission || {};
  if (!m.invoice_number) return { statut: "sans_objet" };
  // `partFinale` est imposée par le dénouement d'un litige, qui la connaît :
  // la prestation n'y porte pas toujours `resolution_proposee` (arbitrage direct).
  const partFinale = Number.isFinite(partImposee) ? partImposee : partFinalePrestataire(m);
  if (partFinale === null) return { statut: "sans_objet" };
  const prefixe = prefixeAvoir(m.prestataire_id);
  if (!prefixe) {
    console.error(`[${contexte}] avoir impossible sur ${m.id} : prestataire non identifié.`);
    return { statut: "erreur" };
  }
  try {
    const fr = await fetch(
      `${supabaseUrl}/rest/v1/factures_archives?numero=eq.${encodeURIComponent(m.invoice_number)}`
        + "&select=numero,emise_le,montant_ht,montant_tva,montant_ttc,contenu&limit=1",
      { headers });
    if (!fr.ok) throw new Error(`facture illisible (${fr.status})`);
    const facture = (await fr.json().catch(() => []))[0];
    if (!facture) {
      // La facture n'a pas encore d'archive (numérotée avant sa mise en place) :
      // elle sera archivée au prochain affichage, qui rappelle cette fonction.
      console.error(`[${contexte}] facture ${m.invoice_number} non archivée — avoir de ${m.id} émis au prochain affichage.`);
      return { statut: "facture_non_archivee" };
    }
    const factureHt = Number(facture.montant_ht);
    const tauxTva = Number(facture.contenu?.montants?.taux_tva) || 0;

    for (let essai = 0; essai < 5; essai++) {
      const avoirs = await lireAvoirs(m.id, supabaseUrl, headers);
      const dejaAvoirHt = avoirs.reduce((s, a) => s + Math.abs(Number(a.montant_ht) || 0), 0);
      const ht = avoirDu({ factureHt, partFinale, dejaAvoirHt });
      // Part relue sur la prestation (et non imposée par le litige) : un écart
      // de quelques centimes est un arrondi entre deux calculs, pas un
      // remboursement.
      if (!Number.isFinite(partImposee) && partFinale > 0 && ht < 0.05) return { statut: "a_jour" };
      if (!ht) return { statut: "a_jour" };
      const tva = arrondi(ht * tauxTva);
      const neg = (x) => (x ? -x : 0); // jamais « -0 »
      const ttc = arrondi(ht + tva);

      const lr = await fetch(
        `${supabaseUrl}/rest/v1/factures_archives?numero=like.${encodeURIComponent(`${prefixe}*`)}&select=numero&order=numero.desc&limit=1`,
        { headers });
      if (!lr.ok) throw new Error(`série d'avoirs illisible (${lr.status})`);
      const numero = numeroAvoirSuivant(prefixe, (await lr.json().catch(() => [])).map(x => x.numero));
      const maintenant = new Date().toISOString();
      const total = arrondi(factureHt) - ht <= 0.005;
      const ins = await fetch(`${supabaseUrl}/rest/v1/factures_archives`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json", "Prefer": "return=minimal" },
        body: JSON.stringify({
          numero,
          mission_id: m.id,
          emise_le: maintenant,
          montant_ht: neg(ht),
          montant_tva: neg(tva),
          montant_ttc: neg(ttc),
          contenu: {
            version: 1,
            type: "avoir",
            emise_le: maintenant,
            facture: { numero: facture.numero, emise_le: facture.emise_le || facture.contenu?.emise_le || null },
            motif: motif || (total ? "Remboursement intégral de la prestation" : "Remboursement partiel de la prestation"),
            total,
            client: facture.contenu?.client || null,
            prestataire: facture.contenu?.prestataire || null,
            prestation: facture.contenu?.prestation || null,
            montants: { ht: neg(ht), tva: neg(tva), ttc: neg(ttc), taux_tva: tauxTva },
          },
        }),
      });
      if (ins.status === 409) { await new Promise(r => setTimeout(r, 50 * (essai + 1))); continue; }
      if (!ins.ok) throw new Error(`avoir non archivé (${ins.status}) : ${(await ins.text().catch(() => "")).slice(0, 200)}`);
      console.log(`[${contexte}] avoir ${numero} émis sur ${facture.numero} (${m.id}) : −${ht.toFixed(2)} € HT.`);
      return { statut: "emis", numero, ht };
    }
    throw new Error("numéro d'avoir indisponible après cinq essais");
  } catch (e) {
    console.error(`[${contexte}] avoir de ${m.id} non émis :`, e.message);
    return { statut: "erreur" };
  }
}

/**
 * Après un remboursement : relit la prestation, puis émet l'avoir s'il est dû.
 * Les appelants ne lisent pas tous `invoice_number`, `prestataire_id` ni le
 * statut final : la relecture évite d'en dépendre. Ne lève jamais : le
 * remboursement est déjà parti, et l'avoir se rattrape au prochain affichage
 * de la facture.
 */
export async function avoirApresRemboursement(missionId, { supabaseUrl, headers, motif, contexte = "avoir", partFinale }) {
  try {
    const r = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${encodeURIComponent(missionId)}&select=*`, { headers });
    if (!r.ok) throw new Error(`prestation illisible (${r.status})`);
    const m = (await r.json().catch(() => []))[0];
    if (!m) return { statut: "sans_objet" };
    return await assurerAvoir(m, { supabaseUrl, headers, motif, contexte, partFinale });
  } catch (e) {
    console.error(`[${contexte}] avoir de ${missionId} non vérifié — il sera émis au prochain affichage de la facture :`, e.message);
    return { statut: "erreur" };
  }
}
