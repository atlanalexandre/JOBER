// Avoirs : la correction d'une facture déjà émise quand la prestation est
// remboursée (revue du 23/12/2026). Une facture numérotée ne se modifie pas ;
// sans avoir, le client remboursé gardait une facture du montant entier.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { prefixeAvoir, partFinalePrestataire, avoirDu, numeroAvoirSuivant, assurerAvoir } from "../../../api/_avoirs.js";
import { blocAvoir } from "../../../api/invoice.js";

const M = "11111111-1111-4111-8111-111111111111";
const PRESTA = "44444444-4444-4444-8444-444444444444";
const FAC = "FAC-444444444444-000003";
const json = (v, status = 200) => Promise.resolve(new Response(JSON.stringify(v), { status }));

describe("règles", () => {
  it("une série d'avoirs par prestataire, distincte des factures", () => {
    const p = prefixeAvoir(PRESTA);
    expect(p).toBe("AV-444444444444-");
    expect(numeroAvoirSuivant(p, [])).toBe("AV-444444444444-000001");
    expect(numeroAvoirSuivant(p, ["AV-444444444444-000004", FAC, "AV-999999999999-000010"])).toBe("AV-444444444444-000005");
    expect(prefixeAvoir(null)).toBe(null);
  });

  it("part finale : 0 si remboursée, le versement après un litige, rien à corriger sinon", () => {
    expect(partFinalePrestataire({ status: "closed" })).toBe(0);
    expect(partFinalePrestataire({ status: "cancelled" })).toBe(0);
    expect(partFinalePrestataire({ status: "completed", resolution_executee_cause: "decision_bo", payout_amount: 20 })).toBe(20);
    // Une prestation ordinaire n'est jamais « corrigée ».
    expect(partFinalePrestataire({ status: "completed", payout_amount: 51.99 })).toBe(null);
    expect(partFinalePrestataire({ status: "assigned" })).toBe(null);
  });

  it("montant dû : facturé − touché − déjà annulé, jamais négatif", () => {
    expect(avoirDu({ factureHt: 52, partFinale: 0 })).toBe(52);
    expect(avoirDu({ factureHt: 52, partFinale: 20 })).toBe(32);
    expect(avoirDu({ factureHt: 52, partFinale: 20, dejaAvoirHt: 32 })).toBe(0);
    expect(avoirDu({ factureHt: 52, partFinale: 80 })).toBe(0);
    expect(avoirDu({ factureHt: 0, partFinale: 0 })).toBe(0);
  });
});

describe("émission", () => {
  afterEach(() => vi.unstubAllGlobals());

  function simuler({ avoirsExistants = [], collision = 0, archive = true } = {}) {
    const ecrits = [];
    let refus = collision;
    let existants = [...avoirsExistants];
    vi.stubGlobal("fetch", vi.fn((url, o = {}) => {
      const u = decodeURIComponent(String(url));
      if (u.includes(`factures_archives?numero=eq.${FAC}`)) {
        return json(archive ? [{ numero: FAC, emise_le: "2026-11-11T10:00:00Z", montant_ht: 52, montant_tva: 0, montant_ttc: 52,
          contenu: { emise_le: "2026-11-11T10:00:00Z", client: { nom: "Cléa Client" }, prestataire: { nom: "Léa Presta", siret: "73282932000074" },
            prestation: { metier: "Femme/Valet de chambre", date: "2026-11-10" }, montants: { taux_tva: 0 } } }] : []);
      }
      if (u.includes(`factures_archives?mission_id=eq.${M}`)) return json(existants);
      if (u.includes("factures_archives?numero=like.AV-444444444444-*")) return json(existants.map(a => ({ numero: a.numero })).reverse());
      if (u.endsWith("/factures_archives") && o.method === "POST") {
        if (refus > 0) {
          refus--;
          // Un autre appel a émis le même numéro, pour le même montant.
          existants.push({ numero: "AV-444444444444-000001", montant_ht: -52 });
          return json({ code: "23505" }, 409);
        }
        const corps = JSON.parse(String(o.body));
        ecrits.push(corps);
        existants.push(corps);
        return json(null, 201);
      }
      return json([]);
    }));
    return ecrits;
  }
  const opts = { supabaseUrl: "https://b.test", headers: {} };
  const mission = (x = {}) => ({ id: M, prestataire_id: PRESTA, invoice_number: FAC, status: "closed", ...x });

  it("prestation facturée puis remboursée en entier : un avoir total, montants négatifs, facture citée", async () => {
    const ecrits = simuler();
    const r = await assurerAvoir(mission(), opts);
    expect(r).toMatchObject({ statut: "emis", numero: "AV-444444444444-000001", ht: 52 });
    expect(ecrits).toHaveLength(1);
    expect(ecrits[0]).toMatchObject({ mission_id: M, montant_ht: -52, montant_tva: 0, montant_ttc: -52 });
    expect(ecrits[0].contenu).toMatchObject({ type: "avoir", total: true, facture: { numero: FAC, emise_le: "2026-11-11T10:00:00Z" } });
    expect(ecrits[0].contenu.prestataire.nom).toBe("Léa Presta");
  });

  it("litige remboursé en partie : l'avoir ne couvre que ce que le prestataire ne touche pas", async () => {
    const ecrits = simuler();
    const r = await assurerAvoir(mission({ status: "completed" }), { ...opts, partFinale: 20 });
    expect(r.ht).toBe(32);
    expect(ecrits[0].contenu.total).toBe(false);
  });

  it("rappelé : aucun second avoir", async () => {
    const ecrits = simuler({ avoirsExistants: [{ numero: "AV-444444444444-000001", montant_ht: -52 }] });
    expect((await assurerAvoir(mission(), opts)).statut).toBe("a_jour");
    expect(ecrits).toHaveLength(0);
  });

  it("deux appels simultanés : le second, refusé sur le numéro, relit et n'émet rien", async () => {
    const ecrits = simuler({ collision: 1 });
    expect((await assurerAvoir(mission(), opts)).statut).toBe("a_jour");
    expect(ecrits).toHaveLength(0);
  });

  it("sans facture, ou prestation ordinaire : rien", async () => {
    const ecrits = simuler();
    expect((await assurerAvoir(mission({ invoice_number: null }), opts)).statut).toBe("sans_objet");
    expect((await assurerAvoir(mission({ status: "completed" }), opts)).statut).toBe("sans_objet");
    expect(ecrits).toHaveLength(0);
  });

  it("écart d'arrondi relu sur la prestation : pas d'avoir de quelques centimes", async () => {
    const ecrits = simuler();
    const r = await assurerAvoir(mission({ status: "completed", resolution_executee_cause: "decision_bo", payout_amount: 51.98 }), opts);
    expect(r.statut).toBe("a_jour");
    expect(ecrits).toHaveLength(0);
  });

  it("facture pas encore archivée : remis au prochain affichage, sans erreur", async () => {
    simuler({ archive: false });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await assurerAvoir(mission(), opts)).statut).toBe("facture_non_archivee");
  });
});

describe("rendu et branchements", () => {
  it("l'avoir affiche son numéro, la facture corrigée et un montant négatif", () => {
    const html = blocAvoir({ numero: "AV-444444444444-000001", emise_le: "2026-12-23T10:00:00Z", montant_ht: -32, montant_tva: 0, montant_ttc: -32,
      contenu: { motif: "Litige : remboursement partiel de la prestation", total: false, facture: { numero: FAC, emise_le: "2026-11-11T10:00:00Z" },
        prestataire: { nom: "Léa Presta" }, client: { nom: "Cléa Client" } } });
    expect(html).toContain("AV-444444444444-000001");
    expect(html).toContain(`Avoir sur la facture ${FAC} du 11 novembre 2026`);
    expect(html).toContain("−32,00 €");
    expect(html).toContain("annule partiellement");
    expect(html).toContain("art. 289, I-2 du CGI");
  });

  it("chaque remboursement d'une prestation facturée passe par l'avoir", () => {
    const lire = (f) => readFileSync(new URL(`../../../api/${f}`, import.meta.url), "utf8");
    expect(lire("_resolution.js")).toMatch(/avoirApresRemboursement\(mission\.id/);
    expect(lire("bo-action.js")).toContain('contexte: "bo/manual_refund/avoir"');
    expect(lire("bo-action.js")).toContain('contexte: "bo/cancel_mission/avoir"');
    expect(lire("stripe-refund.js")).toContain('contexte: "stripe-refund/avoir"');
    expect(lire("invoice.js")).toMatch(/await assurerAvoir\(/);
  });
});
