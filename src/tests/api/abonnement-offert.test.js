// Offrir un abonnement depuis le back-office (14/12/2026) : une formule payante
// ET une date de fin. Le « forçage » existant donnait un plan à vie, sans
// prévenir le prestataire ; et la date de fin saisie dans « Modifier profil »
// n'allait que dans les métadonnées, où l'échéance n'est pas lue.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { ajouterMois, finAbonnementOffert, abonnementEchu } from "../../../api/_abonnement.js";
import { champsModifierProfil } from "../../../api/bo-action.js";

const MIDI_14_DEC = Date.parse("2026-12-14T11:00:00Z");
const presta = (x = {}) => ({ role: "prestataire", plan_abonnement: "free", subscription_end_date: null, stripe_subscription_id: null, ...x });

describe("ajouterMois", () => {
  it("garde le jour, ou le dernier jour du mois visé", () => {
    expect(ajouterMois("2026-12-14", 1)).toBe("2027-01-14");
    expect(ajouterMois("2027-01-31", 1)).toBe("2027-02-28");
    expect(ajouterMois("2027-08-31", 6)).toBe("2028-02-29");
    expect(ajouterMois("2026-12-14", 12)).toBe("2027-12-14");
  });
});

describe("finAbonnementOffert", () => {
  it("part d'aujourd'hui, heure de Paris", () => {
    expect(finAbonnementOffert(presta(), "premium", 3, MIDI_14_DEC)).toEqual({ fin: "2027-03-14", prolonge: false });
    // 23 h 30 à Paris le 31/12 : c'est déjà le 31, pas le 30 (UTC).
    expect(finAbonnementOffert(presta(), "elite", 1, Date.parse("2026-12-31T22:30:00Z")).fin).toBe("2027-01-31");
  });
  it("la même formule encore en cours est prolongée à partir de sa fin", () => {
    const r = finAbonnementOffert(presta({ plan_abonnement: "premium", subscription_end_date: "2027-01-10" }), "premium", 1, MIDI_14_DEC);
    expect(r).toEqual({ fin: "2027-02-10", prolonge: true });
  });
  it("une formule différente, ou échue, repart d'aujourd'hui", () => {
    expect(finAbonnementOffert(presta({ plan_abonnement: "premium", subscription_end_date: "2027-01-10" }), "elite", 1, MIDI_14_DEC).fin).toBe("2027-01-14");
    expect(finAbonnementOffert(presta({ plan_abonnement: "premium", subscription_end_date: "2026-12-01" }), "premium", 1, MIDI_14_DEC).fin).toBe("2027-01-14");
  });
  it("refuse un prestataire déjà abonné chez Stripe : il serait prélevé quand même", () => {
    expect(finAbonnementOffert(presta({ plan_abonnement: "premium", stripe_subscription_id: "sub_1" }), "premium", 1, MIDI_14_DEC).erreur).toMatch(/Stripe/);
  });
  it("ne raccourcit jamais une autre formule encore en cours (relecture du 16/12/2026)", () => {
    // Elite jusqu'au 30/06 : Premium 1 mois lui retirait cinq mois et demi.
    const elite = presta({ plan_abonnement: "elite", subscription_end_date: "2027-06-30T00:00:00+00:00" });
    expect(finAbonnementOffert(elite, "premium", 1, MIDI_14_DEC).erreur).toMatch(/30 juin 2027.*retirerait/);
    // Et Elite un mois sur un Premium valable jusqu'au 30/06 : raccourci, refusé.
    const premiumLong = presta({ plan_abonnement: "premium", subscription_end_date: "2027-06-30" });
    expect(finAbonnementOffert(premiumLong, "elite", 1, MIDI_14_DEC).erreur).toMatch(/30 juin 2027.*raccourcirait/);
    // La même formule se prolonge ; Premium sur un Elite en cours, même plus long, est refusé
    // (relecture du 17/12/2026 : Premium douze mois retirait Elite dès le jour même).
    expect(finAbonnementOffert(elite, "premium", 12, MIDI_14_DEC).erreur).toMatch(/Elite jusqu'au 30 juin 2027.*retirerait/);
    expect(finAbonnementOffert(elite, "elite", 1, MIDI_14_DEC)).toEqual({ fin: "2027-07-30", prolonge: true });
    // Passer de Premium à Elite plus long reste possible : c'est une montée en gamme.
    const premium = presta({ plan_abonnement: "premium", subscription_end_date: "2027-02-01" });
    expect(finAbonnementOffert(premium, "elite", 3, MIDI_14_DEC).fin).toBe("2027-03-14");
    // Un Elite échu peut recevoir Premium.
    expect(finAbonnementOffert(presta({ plan_abonnement: "elite", subscription_end_date: "2026-12-01" }), "premium", 1, MIDI_14_DEC).fin).toBe("2027-01-14");
  });
  it("refuse un plan payant sans date de fin : on lui poserait une échéance", () => {
    expect(finAbonnementOffert(presta({ plan_abonnement: "elite" }), "premium", 1, MIDI_14_DEC).erreur).toMatch(/sans date de fin/);
  });
  it("refuse un client, une formule ou une durée inconnues", () => {
    expect(finAbonnementOffert({ role: "client" }, "premium", 1).erreur).toMatch(/prestataires/);
    expect(finAbonnementOffert(presta(), "free", 1).erreur).toMatch(/Formule/);
    expect(finAbonnementOffert(presta(), "premium", 2).erreur).toMatch(/Durée/);
    expect(finAbonnementOffert(undefined, "premium", 1).erreur).toBeTruthy();
  });
  it("l'abonnement offert vaut jusqu'à la fin du dernier jour, puis il est échu", () => {
    const { fin } = finAbonnementOffert(presta(), "premium", 1, MIDI_14_DEC);
    const profil = { plan_abonnement: "premium", subscription_end_date: fin };
    expect(abonnementEchu(profil, Date.parse("2027-01-14T21:00:00Z"))).toBe(false);
    expect(abonnementEchu(profil, Date.parse("2027-01-14T23:30:00Z"))).toBe(true);
  });
});

describe("Modifier profil : la date de fin va dans profiles", () => {
  it("écrite dans profiles ET les métadonnées", () => {
    const r = champsModifierProfil({ subscription_end_date: "2027-03-01" });
    expect(r.profil.subscription_end_date).toBe("2027-03-01");
    expect(r.meta.subscription_end_date).toBe("2027-03-01");
  });
  it("vide : effacée ; mal formée : refusée", () => {
    expect(champsModifierProfil({ subscription_end_date: "" }).profil.subscription_end_date).toBe(null);
    expect(champsModifierProfil({ subscription_end_date: "01/03/2027" }).erreur).toMatch(/Date de fin/);
  });
});

describe("l'action du back-office", () => {
  const src = readFileSync(new URL("../../../api/bo-action.js", import.meta.url), "utf8");
  const bloc = src.slice(src.indexOf('action === "offrir_abonnement"'), src.indexOf('action === "stats"'));
  it("passe par la règle commune, vérifie son écriture et prévient le prestataire", () => {
    expect(bloc).toMatch(/finAbonnementOffert\(/);
    expect(bloc).toMatch(/Prefer": "return=representation"/);
    expect(bloc).toMatch(/lignes\.length === 0/);
    expect(bloc).toMatch(/notifier\(/);
    expect(bloc).toMatch(/sendEmail\(/);
    expect(bloc).toMatch(/L'équipe ALANE/);
  });
  it("n'écrit que sur le profil tel qu'il a été lu : ni paiement Stripe ni autre offre écrasés", () => {
    expect(bloc).toMatch(/stripe_subscription_id=is\.null/);
    expect(bloc).toMatch(/egal\("plan_abonnement", profil\.plan_abonnement\)/);
    expect(bloc).toMatch(/egal\("subscription_end_date", profil\.subscription_end_date\)/);
    expect(bloc).toMatch(/status\(409\)/);
  });
});
