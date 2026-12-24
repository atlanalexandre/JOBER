// Reprise du cashback gagné sur une prestation remboursée — serveur uniquement
// (importe les e-mails et les notifications : ne pas importer depuis src/).
import { euros } from "./_email.js";
import { notifier } from "./_push.js";

// ═══════════════════════════════════════════════════════════════════════════
// Le cashback GAGNÉ sur une prestation ensuite remboursée
// ═══════════════════════════════════════════════════════════════════════════
//
// POURQUOI
//
// Le cashback est crédité à la validation, calculé sur la part du prestataire.
// Si la prestation est ensuite remboursée — litige tranché pour le client,
// remboursement par le back-office —, le client gardait ce cashback : un
// avantage calculé sur une somme qui lui est rendue. L'article 5B.1 des CGPS
// le calcule pourtant « sur le montant net des prestations validées ».
// (Revue « vraie vie » du 24/12/2026, règle fixée par le propriétaire du
// projet : reprise proportionnelle, jamais au-delà du solde.)
//
// COMMENT
//
// `missions.cashback_gagne` retient ce qui a été crédité (`noterCashbackGagne`,
// aux trois points de validation). Au remboursement, `reprendreCashbackGagne`
// en reprend la même proportion que ce qui est rendu, en DÉBITANT le solde,
// sans jamais le rendre négatif : un cashback déjà dépensé n'est pas réclamé.
//
// La colonne vient d'une migration (2026-12-24_missions_cashback_gagne.sql).
// Absente, les deux fonctions ne font rien et le disent dans le journal : le
// code peut partir avant le SQL sans rien casser.
// ═══════════════════════════════════════════════════════════════════════════

/** La colonne `cashback_gagne` manque-t-elle (migration pas encore passée) ? */
function colonneAbsente(statut, texte) {
  return statut === 400 && /cashback_gagne/.test(texte || "");
}

/**
 * Retient le cashback crédité au client pour cette prestation.
 * Ne lève jamais : le crédit a eu lieu, la validation aussi.
 */
export async function noterCashbackGagne(missionId, montant, supabaseUrl, headers, contexte = "cashback") {
  const m = Math.round(Number(montant) * 100) / 100;
  if (!missionId || !(m > 0)) return false;
  try {
    const r = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${encodeURIComponent(missionId)}`, {
      method: "PATCH",
      headers: { ...headers, "Content-Type": "application/json", "Prefer": "return=minimal" },
      body: JSON.stringify({ cashback_gagne: m }),
    });
    if (r.ok) return true;
    const txt = await r.text().catch(() => "");
    if (colonneAbsente(r.status, txt)) {
      console.warn(`[${contexte}] cashback_gagne absente (migration à passer) — ${m.toFixed(2)} € non retenus sur ${missionId}.`);
    } else {
      console.error(`[${contexte}] cashback gagné de ${m.toFixed(2)} € non retenu sur ${missionId} (${r.status}) :`, txt.slice(0, 200),
        "— il ne pourra pas être repris si la prestation est remboursée.");
    }
    return false;
  } catch (e) {
    console.error(`[${contexte}] cashback gagné non retenu sur ${missionId} :`, e.message);
    return false;
  }
}

/**
 * Montant à reprendre : la part du cashback gagné qui correspond à ce qui est
 * rendu au client. `garde` est la fraction qui reste acquise au prestataire
 * (0 = tout est remboursé, 1 = rien ne l'est). Pure, testée.
 */
export function cashbackAReprendre(gagne, garde = 0) {
  const g = Number(gagne);
  if (!(g > 0)) return 0;
  const f = Number.isFinite(Number(garde)) ? Math.min(1, Math.max(0, Number(garde))) : 0;
  return Math.round(g * (1 - f) * 100) / 100;
}

/** Nouveau solde après reprise : jamais négatif. Pure, testée. */
export function soldeApresReprise(solde, montant) {
  const s = Math.max(0, Number(solde) || 0);
  return Math.round(Math.max(0, s - Math.max(0, Number(montant) || 0)) * 100) / 100;
}

/**
 * Reprend sur le solde du client le cashback gagné sur une prestation
 * remboursée, dans la proportion de ce qui est rendu, sans jamais rendre le
 * solde négatif. Ne lève jamais : le remboursement est déjà parti.
 *
 * @param garde  fraction du prix qui reste acquise (litige partiel), 0 sinon
 */
export async function reprendreCashbackGagne(missionId, { supabaseUrl, headers, garde = 0, contexte = "cashback/reprise" } = {}) {
  const h = { ...headers, "Content-Type": "application/json" };
  try {
    const r = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${encodeURIComponent(missionId)}&select=client_id,cashback_gagne`, { headers: h });
    if (!r.ok) {
      const txt = await r.text().catch(() => "");
      if (colonneAbsente(r.status, txt)) {
        console.warn(`[${contexte}] cashback_gagne absente (migration à passer) — rien repris sur ${missionId}.`);
        return { repris: 0 };
      }
      console.error(`[${contexte}] cashback gagné illisible sur ${missionId} (${r.status}) — rien repris :`, txt.slice(0, 200));
      return { repris: 0 };
    }
    const m = (await r.json().catch(() => []))[0];
    const gagne = Math.round(Number(m?.cashback_gagne || 0) * 100) / 100;
    const montant = cashbackAReprendre(gagne, garde);
    if (!m?.client_id || !(montant > 0)) return { repris: 0 };

    // 1. On PREND la reprise sur la prestation, avant de toucher au solde :
    //    l'écriture est conditionnée à la valeur lue, et ne réussit qu'une
    //    fois — deux chemins de remboursement simultanés ne reprennent pas deux fois.
    const reste = Math.round((gagne - montant) * 100) / 100;
    const pris = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${encodeURIComponent(missionId)}&cashback_gagne=eq.${gagne}`, {
      method: "PATCH", headers: { ...h, "Prefer": "return=representation" },
      body: JSON.stringify({ cashback_gagne: reste }),
    });
    const lignes = await pris.json().catch(() => null);
    if (!pris.ok || !Array.isArray(lignes)) {
      console.error(`[${contexte}] reprise du cashback non engagée sur ${missionId} (${pris.status}) — rien repris.`);
      return { repris: 0 };
    }
    if (!lignes.length) return { repris: 0 }; // déjà reprise par un autre chemin

    // 2. Le débit du solde, conditionné au solde lu (un crédit simultané ne
    //    doit pas être écrasé). Deux essais ; jamais en dessous de zéro.
    for (let essai = 0; essai < 2; essai++) {
      const p = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${m.client_id}&select=cashback_balance`, { headers: h });
      const fiche = p.ok ? (await p.json().catch(() => []))[0] : null;
      if (!fiche) break;
      const avant = fiche.cashback_balance;
      const apres = soldeApresReprise(avant, montant);
      const debite = Math.round((Math.max(0, Number(avant) || 0) - apres) * 100) / 100;
      if (!(debite > 0)) {
        console.log(`[${contexte}] cashback de ${montant.toFixed(2)} € à reprendre sur ${missionId}, solde déjà à 0 — rien débité.`);
        return { repris: 0, solde: 0 };
      }
      const filtre = avant === null || avant === undefined ? "cashback_balance=is.null" : `cashback_balance=eq.${avant}`;
      const w = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${m.client_id}&${filtre}`, {
        method: "PATCH", headers: { ...h, "Prefer": "return=representation" },
        body: JSON.stringify({ cashback_balance: apres }),
      });
      const ecrit = await w.json().catch(() => null);
      if (w.ok && Array.isArray(ecrit) && ecrit.length) {
        console.log(`[${contexte}] ${debite.toFixed(2)} € de cashback repris au client de ${missionId} (solde ${apres.toFixed(2)} €).`);
        // Le client voit son solde baisser : il doit savoir pourquoi.
        await notifier({ user_id: m.client_id, type: "system", title: "Cashback ajusté",
          body: `Votre prestation ayant été remboursée, le cashback qu'elle vous avait rapporté est retiré : −${euros(debite)}. Solde : ${euros(apres)}.` },
        supabaseUrl, headers).catch(e => console.error(`[${contexte}] avis de reprise non envoyé :`, e?.message));
        return { repris: debite, solde: apres };
      }
    }
    // Le solde n'a pas pu être débité : la prestation ne porte plus ce
    // cashback, l'équipe le reprend à la main.
    console.error(`[${contexte}] ⚠️ ${montant.toFixed(2)} € de cashback à reprendre au client de ${missionId}, débit non écrit : `
      + "à ajuster à la main (back-office, Ajuster le cashback).");
    return { repris: 0 };
  } catch (e) {
    console.error(`[${contexte}] reprise du cashback impossible sur ${missionId} :`, e.message);
    return { repris: 0 };
  }
}
