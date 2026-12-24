// ════════════════════════════════════════════════════════════════════════════
// Absence d'une journée sur une prestation de plusieurs jours (23/12/2026)
// ════════════════════════════════════════════════════════════════════════════
//
// POURQUOI
//
// Une série de plusieurs jours ne vérifiait la présence du prestataire que le
// premier jour. Absent un mercredi, rien ne le constatait : la journée était
// facturée au client, versée au prestataire et portée sur la facture. Le
// prestataire ne pouvait pas déclarer son absence (« la série a commencé :
// écrivez à direction@alane.fr »), et le client n'avait que l'interruption, qui
// compte comme faites les heures écoulées depuis le début de la journée.
//
// CE QUI EST FAIT
//
// Une journée déclarée absente — par le prestataire, ou signalée par le client
// le jour même — est entièrement rendue au client : son prix ET sa part des
// frais de service (l'absence n'est pas de son fait, comme l'annulation par le
// prestataire, CGPS art. 8.2). Elle n'est ni versée, ni facturée, ni comptée au
// quota du prestataire.
//
// Le mécanisme réutilise celui de la journée écourtée : les heures de la journée
// vont dans `heures_perdues`, que la clôture déduit du versement et la facture
// de son montant. Les frais rendus diminuent `montant_total`, comme le fait déjà
// le remboursement des heures ajoutées : la clôture lit les frais comme
// `montant_total − part prévue`. Chaque journée est inscrite dans
// `missions.jours_absents` (jsonb) : c'est ce qui empêche de la rendre deux fois.
//
// LIMITES (volontaires)
//
// - Seulement une série DÉMARRÉE, et pas son premier jour. Avant le début, une
//   absence se règle par le remplacement ou l'annulation, qui existent déjà ;
//   et les annulations d'avant le début calculent leur remboursement sur le
//   montant d'origine : y ajouter une journée déjà rendue la rembourserait deux
//   fois.
// - Le client ne signale que la journée du jour, passé le même délai que pour
//   une absence au premier jour (`seuilAbsenceMin`).
// - Pas encore de remplacement pour une seule journée.

/** Journées déclarées absentes, normalisées : [{ jour, par, prix, frais, ajouts, le }]. */
export function joursAbsents(m) {
  const brut = Array.isArray(m?.jours_absents) ? m.jours_absents : [];
  const vus = new Set();
  const liste = [];
  for (const e of brut) {
    const jour = String(e?.jour || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(jour) || vus.has(jour)) continue;
    vus.add(jour);
    liste.push({ jour, par: e.par === "client" ? "client" : "prestataire",
      prix: Math.max(0, Number(e.prix) || 0), frais: Math.max(0, Number(e.frais) || 0),
      ajouts: Math.max(0, Number(e.ajouts) || 0), le: e.le || null });
  }
  return liste.sort((a, b) => a.jour.localeCompare(b.jour));
}

/** La journée est-elle déjà déclarée absente ? */
export function estAbsent(m, jour) {
  return joursAbsents(m).some(e => e.jour === jour);
}

/** Jours comptés au quota du prestataire : les jours de la prestation, moins ses absences. */
export function joursAuQuota(m, nombreDeJours) {
  return Math.max(0, (Number(nombreDeJours) || 0) - joursAbsents(m).length);
}

/**
 * Délai après l'heure de début au-delà duquel le client peut signaler l'absence
 * du jour. Même formule que l'annulation sans frais pour un prestataire absent
 * au premier jour (`seuilAnnulationRetardMin`, client-screens.jsx) : le quart de
 * la durée, entre 20 et 60 minutes.
 */
export function seuilAbsenceMin(heures) {
  const dureeMin = Math.max(1, Number(heures) || 1) * 60;
  return Math.min(60, Math.max(20, Math.round(dureeMin * 0.25)));
}

/**
 * Ce que rend une journée absente : le prix de ses heures, et sa part des frais.
 *
 * Les frais d'une série valent une part fixe par jour plus un pourcentage du
 * prix (CGPS art. 6.2) ; toutes les journées ayant la même durée, la part d'une
 * journée est le total des frais divisé par le nombre de jours. Le total est
 * reconstitué — frais encore retenus + frais déjà rendus pour d'autres absences —
 * pour que la deuxième absence rende autant que la première.
 *
 * `fraisRetenus` : les frais que retient encore la clôture (`montantsDeCloture`).
 */
export function montantsAbsence(m, { jours, fraisRetenus }) {
  const heures = Math.max(0, Number(m?.hours) || 0);
  const tarif = Math.max(0, Number(m?.tarif_horaire) || 0);
  const prix = Math.round(heures * tarif * 100) / 100;
  const dejaRendus = joursAbsents(m).reduce((t, e) => t + e.frais, 0);
  const fraisInitiaux = Math.max(0, (Number(fraisRetenus) || 0) + dejaRendus);
  const frais = jours > 0 ? Math.round((fraisInitiaux / jours) * 100) / 100 : 0;
  return { heures, prix, frais: Math.min(frais, Math.max(0, Number(fraisRetenus) || 0)) };
}

/**
 * Peut-on déclarer `jour` absent ? Renvoie `null` si oui, sinon le message à afficher.
 * `role` : "prestataire" ou "client". `maintenant` en ms, `debutDuJourMs` l'heure de
 * début prévue de `jour` (heure de Paris), `aujourdHui` la date du jour à Paris.
 */
export function refusAbsence(m, { role, jour, aujourdHui, joursDeLaSerie, maintenant, debutDuJourMs, dejaEcourtee }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(jour || ""))) return "Journée invalide.";
  if (m?.status !== "assigned") return "Cette prestation n'est pas en cours.";
  if (!Array.isArray(joursDeLaSerie) || joursDeLaSerie.length < 2) {
    return "Une journée non assurée se signale sur une prestation de plusieurs jours. Pour une seule journée, utilisez l'annulation.";
  }
  if (!m?.started_at) {
    return "La série n'a pas encore commencé : proposez un remplaçant ou annulez la prestation.";
  }
  if (!joursDeLaSerie.includes(jour)) return "Cette journée ne fait pas partie de la prestation.";
  if (jour === joursDeLaSerie[0]) return "Le premier jour a déjà commencé : il ne peut plus être signalé comme non assuré.";
  if (jour < aujourdHui) return "Cette journée est passée : pour la contester, écrivez à direction@alane.fr.";
  if (estAbsent(m, jour)) return "Cette journée est déjà signalée comme non assurée.";
  if (dejaEcourtee) return "Cette journée a déjà été écourtée : elle ne peut plus être signalée comme non assurée.";
  if (role === "client") {
    if (jour !== aujourdHui) return "Vous ne pouvez signaler que la journée en cours.";
    const seuil = seuilAbsenceMin(m.hours);
    if (debutDuJourMs === null || maintenant < debutDuJourMs + seuil * 60000) {
      return `Vous pourrez signaler la journée ${seuil} minutes après l'heure de début prévue.`;
    }
    // Pendant le créneau du jour seulement, et jamais une fois la fin
    // confirmée par le prestataire : sans ces bornes, le client pouvait se
    // faire rembourser, le soir, une journée entièrement faite (relecture du
    // 24/12/2026). Après le créneau, c'est un litige.
    if (m.validation_prestataire) return "Le prestataire a confirmé la fin de la prestation : pour la contester, signalez un problème.";
    const finDuJour = debutDuJourMs + Math.max(1, Number(m.hours) || 1) * 3600000;
    if (maintenant >= finDuJour) return "La journée est terminée : pour la contester, signalez un problème depuis la prestation.";
  }
  return null;
}

/**
 * Les journées absentes d'une prestation, lues à part. Les chemins de clôture
 * lisent des colonnes nommées : y ajouter `jours_absents` ferait refuser TOUTE
 * leur lecture tant que la migration n'est pas passée (une colonne inconnue fait
 * échouer la requête entière). Lue séparément, une colonne absente donne une
 * liste vide — l'ancien comportement —, et toute autre erreur est journalisée.
 */
export async function lireJoursAbsents(missionId, supabaseUrl, headers, contexte) {
  try {
    const r = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${missionId}&select=jours_absents`, { headers });
    if (!r.ok) {
      const t = await r.text().catch(() => "");
      if (!/jours_absents/.test(t)) console.error(`[${contexte}] journées absentes de ${missionId} illisibles (${r.status}) — comptées comme faites.`);
      return [];
    }
    const d = await r.json().catch(() => null);
    return Array.isArray(d) && d[0] && Array.isArray(d[0].jours_absents) ? d[0].jours_absents : [];
  } catch (e) {
    console.error(`[${contexte}] journées absentes de ${missionId} illisibles — comptées comme faites :`, e.message);
    return [];
  }
}
