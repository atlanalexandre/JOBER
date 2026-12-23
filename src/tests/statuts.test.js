// Le vocabulaire des états d'une prestation.
//
// Ces libellés sont ce que le client lit. Ils ne décrivent pas l'état interne :
// `completed` et `closed` sont deux états distincts en base, une seule et même
// chose pour lui — la prestation a eu lieu.
import { describe, it, expect } from "vitest";
import { libelleStatut, couleurStatut, ONGLETS_PRESTATIONS, periodePrestation } from "../lib/statuts.js";

const LE_20_AOUT = new Date("2026-08-20T12:00:00Z").getTime();
const passee = { status:"assigned", date:"2026-08-19", heure_debut:"08:00", hours:1 };
const avenir = { status:"assigned", date:"2026-08-25", heure_debut:"08:00", hours:1 };

describe("libelleStatut", () => {
  it("signale « À valider » quand la prestation est finie et non validée", () => {
    // Le seul état où une action est demandée au client, et où son inaction
    // retient le versement du prestataire.
    expect(libelleStatut(passee, LE_20_AOUT)).toBe("À valider");
  });

  it("ne le signale plus une fois le client passé", () => {
    expect(libelleStatut({ ...passee, validation_client: true }, LE_20_AOUT)).toBe("Confirmée");
  });

  it("ne le signale pas sur une prestation à venir", () => {
    expect(libelleStatut(avenir, LE_20_AOUT)).toBe("Confirmée");
  });

  it("dit « Terminée » pour completed ET closed", () => {
    // Deux états en base, une seule réalité pour le client.
    expect(libelleStatut({ status:"completed" }, LE_20_AOUT)).toBe("Terminée");
    expect(libelleStatut({ status:"closed" },    LE_20_AOUT)).toBe("Terminée");
  });

  it("remplace le jargon par ce que vit le client", () => {
    expect(libelleStatut({ status:"open" }, LE_20_AOUT)).toBe("Recherche en cours");
    expect(libelleStatut({ status:"needs_replacement" }, LE_20_AOUT)).toBe("Remplaçant recherché");
    expect(libelleStatut({ status:"disputed" }, LE_20_AOUT)).toBe("Litige en cours");
  });

  it("rend l'état brut plutôt qu'un libellé inventé", () => {
    // Mieux vaut un mot étrange qu'un mot rassurant et faux.
    expect(libelleStatut({ status:"etat_inconnu" }, LE_20_AOUT)).toBe("etat_inconnu");
    expect(libelleStatut({}, LE_20_AOUT)).toBe("—");
  });

  it("suit le pointage réel plutôt que l'horaire prévu", () => {
    const demarreeTard = {
      status:"assigned", date:"2026-08-20", heure_debut:"08:00", hours:1,
      started_at: new Date("2026-08-20T11:30:00Z").toISOString(),
    };
    // Prévue de 8 h à 9 h, réellement démarrée à 11 h 30 : à 12 h elle tourne
    // encore. La juger terminée sur l'horaire prévu serait faux.
    expect(libelleStatut(demarreeTard, LE_20_AOUT)).toBe("Confirmée");
  });
});

describe("couleurStatut", () => {
  it("met en évidence le seul état qui demande une action", () => {
    const C = { accentGold:"#F0B429", success:"#10D98F", violet:"#7C6FE0" };
    expect(couleurStatut(passee, C, LE_20_AOUT)).toBe("#F0B429");
    expect(couleurStatut({ status:"completed" }, C, LE_20_AOUT)).toBe("#10D98F");
  });
});

describe("ONGLETS_PRESTATIONS", () => {
  it("garde des identifiants alignés sur les statuts filtrés", () => {
    // Les onglets filtrent sur `m.status` : renommer un libellé ne doit jamais
    // changer l'identifiant, sous peine d'un onglet qui ne montre plus rien.
    expect(ONGLETS_PRESTATIONS.map(o => o.id))
      .toEqual(["all", "open", "assigned", "completed"]);
  });

  it("ne contient que des filtres d'état", () => {
    // « Prestataires » y figurait, alors qu'il n'est pas un état : c'est un
    // carnet d'adresses, qui ne filtre rien et poussait les vrais onglets hors
    // de l'écran. Il vit désormais dans l'en-tête.
    expect(ONGLETS_PRESTATIONS.map(o => o.id)).not.toContain("prestataires");
  });
});

describe("periodePrestation (liste du back-office)", () => {
  it("affiche la période d'une commande sur plusieurs jours", () => {
    // Seul le premier jour s'affichait (relevé le 08/10/2026).
    expect(periodePrestation({ date:"2026-10-08", date_debut:"2026-10-08 00:00:00+00", date_fin:"2026-10-10 00:00:00+00" }))
      .toBe("du 08/10/2026 au 10/10/2026");
  });

  it("n'affiche qu'un jour quand début et fin coïncident", () => {
    expect(periodePrestation({ date_debut:"2026-10-08T00:00:00+00:00", date_fin:"2026-10-08T00:00:00+00:00" })).toBe("08/10/2026");
  });

  it("montre la date corrigée par le back-office, qui ne modifie que `date`", () => {
    expect(periodePrestation({ date:"2026-10-12", date_debut:"2026-10-10 00:00:00+00", date_fin:"2026-10-10 00:00:00+00" }))
      .toBe("12/10/2026");
  });

  it("se rabat sur `date` pour une commande sans période", () => {
    expect(periodePrestation({ date:"2026-10-08" })).toBe("08/10/2026");
    expect(periodePrestation({})).toBe("—");
  });
});

// Revue du 23/12/2026 : « À valider » dès le deuxième jour d'une série.
describe("série en cours", () => {
  it("reste « Confirmée » tant que le dernier jour n'est pas fini, même démarrée le premier", () => {
    const serie = { status: "assigned", date: "2026-12-22", date_debut: "2026-12-22T00:00:00+00:00", date_fin: "2026-12-27 00:00:00+00",
      heure_debut: "08:00", hours: 6, started_at: "2026-12-22T07:00:00Z" };
    expect(libelleStatut(serie, Date.parse("2026-12-23T12:00:00Z"))).toBe("Confirmée");
    expect(libelleStatut(serie, Date.parse("2026-12-28T12:00:00Z"))).toBe("À valider");
  });
});
