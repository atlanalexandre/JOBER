// ═══════════════════════════════════════════════════════════════════════════
// La page d'accueil explique ALANE AVANT la création du compte (02/11/2026)
// ═══════════════════════════════════════════════════════════════════════════
//
// Retour d'un visiteur, transmis par Alexandre : « pas assez d'explications —
// qui sommes-nous ? pourquoi nous choisir ? Si tu comprends pas, tu crées
// pas. » L'accueil tenait en un écran : un titre, trois pastilles, un bouton.
// Le didacticiel existait, mais APRÈS le choix du rôle et de l'inscription.
//
// RÈGLE DE CE FICHIER : chaque phrase est VRAIE AUJOURD'HUI, et vérifiable
// dans le code ou les CGPS. Une promesse commerciale qui ne correspond pas au
// service est une pratique trompeuse (code de la consommation, art. L121-2),
// et c'est la première chose qu'un client déçu produirait. Les chiffres sont
// lus dans les constantes, jamais recopiés :
//   • pièces vérifiées      → DOCS_REQUIS (api/_documents.js) et les titres
//                             exigés métier par métier (api/_qualifications.js) ;
//   • 48 h de contestation  → CGPS art. 17.1, DELAI_CONTESTATION_MS (api/_temps.js) ;
//   • remboursement si personne n'accepte, frais compris → CGPS art. 8.2 bis ;
//   • cashback              → CASHBACK_TIERS (src/constants/plans.js).
// ═══════════════════════════════════════════════════════════════════════════

import { useState, useEffect } from "react";
import { C, font, r } from "../constants/colors.js";
import { CASHBACK_TIERS } from "../constants/plans.js";
import { QUALIFICATIONS_OBLIGATOIRES, METIERS, SECTORS } from "../constants/data.js";
import { defilerVers } from "../lib/defiler.js";
import { EXEMPLES_SECTEURS } from "../constants/accueil.js";

const pourcent = (x) => `${(x * 100).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} %`;
const TAUX_MIN = Math.min(...CASHBACK_TIERS.map(t => t.rate));
const TAUX_MAX = Math.max(...CASHBACK_TIERS.map(t => t.rate));
const NB_METIERS_REGLEMENTES = Object.keys(QUALIFICATIONS_OBLIGATOIRES).length;
const NB_METIERS_TOTAL = new Set(Object.values(METIERS).flat()).size;
const NB_SECTEURS = SECTORS.length;

const Titre = ({ sur, children, large }) => (
  <div style={{ marginBottom: large ? 24 : 18 }}>
    {sur && <div style={{ color:C.accentGold, fontSize:12, fontWeight:700, letterSpacing:1, textTransform:"uppercase", marginBottom:6 }}>{sur}</div>}
    <h2 style={{ color:C.text, fontSize: large ? 32 : 24, fontWeight:800, margin:0, lineHeight:1.2, fontFamily:font.display }}>{children}</h2>
  </div>
);

const Carte = ({ icone, titre, children }) => (
  <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", display:"flex", gap:14, alignItems:"flex-start" }}>
    <div style={{ width:40, height:40, borderRadius:12, background:`${C.violet}22`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, flexShrink:0 }}>{icone}</div>
    <div>
      <div style={{ color:C.text, fontWeight:700, fontSize:15, marginBottom:4 }}>{titre}</div>
      <div style={{ color:C.textSub, fontSize:13, lineHeight:1.6 }}>{children}</div>
    </div>
  </div>
);

const Bouton = ({ onClick, children, secondaire, large }) => (
  <button onClick={onClick} style={{
    width: large ? "auto" : "100%", minWidth: large ? 280 : undefined, border: secondaire ? `1px solid ${C.violet}` : "none", cursor:"pointer",
    background: secondaire ? "transparent" : `linear-gradient(135deg, ${C.violet}, ${C.violetLight})`,
    color: secondaire ? C.violetLight : "#fff", fontWeight:700, fontSize:15, padding:"15px", borderRadius:r + 4,
  }}>{children}</button>
);

// ── L'application en images (demande d'Alexandre du 05/12/2026) ──
//
// Un retour sur la page d'accueil : « il faut que la présentation soit plus
// conviviale, photos, vidéos… ». La page ne montrait aucune image : rien du
// produit, rien des métiers. Les trois étapes s'illustrent désormais par de
// VRAIS écrans de l'application, capturés en recette sur une réservation
// fictive (prestataire « Sam R. », adresse factice) et recadrés pour n'y
// laisser aucun chiffre de la recette : afficher sur le site public le nombre
// de prestataires de la base de test serait une allégation trompeuse. Les
// images vivent dans public/accueil/ ; l'animation défile seule, sauf pour
// qui a demandé à son système de réduire les animations.
const ETAPES = [
  { n:"1", titre:"Décrivez votre besoin", texte:"Le métier, la date, l'horaire et l'adresse. Choisissez un prestataire, ou laissez la demande à ceux qui sont disponibles près de chez vous.",
    image:"/accueil/etape-1-besoin.jpg", legende:"La durée et le prix total, avant même de continuer" },
  { n:"2", titre:"Voyez le prix, puis payez", texte:"Le prix total s'affiche avant de payer. Votre argent est bloqué : il n'est versé au prestataire qu'après la prestation.",
    image:"/accueil/etape-2-prix.jpg", legende:"Le récapitulatif : tarif, frais de service, total" },
  { n:"3", titre:"Le prestataire intervient", texte:"Vous suivez son arrivée, validez la fin de la prestation, et recevez votre facture.",
    image:"/accueil/etape-3-suivi.jpg", legende:"La prestation confirmée, suivie depuis votre espace" },
];
const DUREE_ETAPE_MS = 4000;

function animationsReduites() {
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
  catch { return false; } // navigateur ancien : on anime, comme avant
}

function DemoApplication({ large }) {
  const [active, setActive] = useState(0);
  const [pause, setPause] = useState(false);
  useEffect(() => {
    if (pause || animationsReduites()) return undefined;
    const t = setInterval(() => setActive(a => (a + 1) % ETAPES.length), DUREE_ETAPE_MS);
    return () => clearInterval(t);
  }, [pause]);
  const choisir = (i) => { setActive(i); setPause(true); };

  const telephone = (
    <div style={{ display:"flex", flexDirection:"column", alignItems:"center" }}>
      <div aria-label="Aperçu de l'application ALANE" role="img" style={{
        width: large ? 300 : 260, borderRadius:38, padding:"14px 10px", background:"#05080F",
        border:"2px solid rgba(255,255,255,0.14)", boxShadow:`0 30px 70px rgba(0,0,0,0.45), 0 0 60px ${C.violet}33`,
      }}>
        <div style={{ width:70, height:6, borderRadius:6, background:"rgba(255,255,255,0.12)", margin:"0 auto 12px" }} />
        <div style={{ position:"relative", borderRadius:24, overflow:"hidden", background:"#0A1628", aspectRatio:"390 / 470" }}>
          {ETAPES.map((e, i) => (
            <img key={e.image} src={e.image} alt={e.legende} loading="lazy" decoding="async" style={{
              position:"absolute", inset:0, width:"100%", height:"100%", objectFit:"contain", objectPosition:"center top",
              opacity: i === active ? 1 : 0, transform: i === active ? "translateY(0)" : "translateY(12px)",
              transition:"opacity 0.6s ease, transform 0.6s ease",
            }} />
          ))}
        </div>
      </div>
      <div aria-live="polite" style={{ color:C.textSub, fontSize:13, marginTop:14, textAlign:"center", minHeight:20 }}>{ETAPES[active].legende}</div>
    </div>
  );

  const liste = (
    <div style={{ display:"grid", gap: large ? 12 : 10 }}>
      {ETAPES.map((e, i) => (
        <button key={e.n} onClick={() => choisir(i)} aria-pressed={i === active} style={{
          display:"flex", gap:14, alignItems:"flex-start", padding:"14px 16px", textAlign:"left", cursor:"pointer",
          background: i === active ? `${C.violet}1F` : "rgba(255,255,255,0.03)",
          border:`1px solid ${i === active ? C.violet + "88" : "transparent"}`, borderRadius:r, transition:"all 0.4s ease",
        }}>
          <div style={{ width:30, height:30, borderRadius:"50%", background: i === active ? C.violet : `${C.violet}55`, color:"#fff", fontWeight:800, display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0 }}>{e.n}</div>
          <div>
            <div style={{ color:C.text, fontWeight:700, fontSize:15 }}>{e.titre}</div>
            <div style={{ color:C.textSub, fontSize:13, lineHeight:1.6, marginTop:2 }}>{e.texte}</div>
          </div>
        </button>
      ))}
    </div>
  );

  return large
    ? <div style={{ display:"grid", gridTemplateColumns:"1.2fr 1fr", gap:48, alignItems:"center" }}>{liste}{telephone}</div>
    : <div style={{ display:"grid", gap:24 }}>{telephone}{liste}</div>;
}

// ── Des visages dès le haut de la page (05/12/2026) ──
// Une grande photo qui change seule toutes les 3 secondes, avec le secteur et
// un métier écrits dessus (proposition B choisie par Alexandre ; la mosaïque
// de trois petites photos faisait « bricolé » et coupait les têtes). Sous le
// bouton à droite sur ordinateur, sous le bouton sur téléphone — pour que « Commencer »
// reste dans le premier écran. Arrêtée pour qui réduit les animations ; un
// point sous la photo permet de choisir.
// Les photos les plus naturelles d'abord ; le serveur et l'agent de sécurité,
// trop « photo de catalogue » en grand, n'y figurent pas — ils restent dans
// les vignettes des secteurs (décision d'Alexandre du 06/12/2026).
const ORDRE_CARROUSEL = ["hotellerie", "proprete", "distribution", "logistique", "commercial"];
const DUREE_PHOTO_MS = 3000;
// Le métier écrit sur la photo est celui qu'elle MONTRE : « Hôte(sse) de
// caisse » s'affichait sur l'employée qui met des produits en rayon.
const METIER_PHOTO = { distribution:"Employé de rayon" };

export function CarrouselAccueil({ large }) {
  const [active, setActive] = useState(0);
  const [pause, setPause] = useState(false);
  useEffect(() => {
    if (pause || animationsReduites()) return undefined;
    const t = setInterval(() => setActive(a => (a + 1) % ORDRE_CARROUSEL.length), DUREE_PHOTO_MS);
    return () => clearInterval(t);
  }, [pause]);
  const id = ORDRE_CARROUSEL[active];
  const nom = LIBELLES_SECTEURS[id] || SECTORS.find(x => x.id === id)?.label;
  const metier = METIER_PHOTO[id] || (EXEMPLES_SECTEURS[id] || [])[0];
  return (
    <div style={{ marginBottom: large ? 20 : 24, maxWidth: large ? undefined : 560, marginLeft:"auto", marginRight:"auto" }}>
      <div role="img" aria-label={`${nom}${metier ? ` : ${metier}` : ""}`} style={{
        position:"relative", overflow:"hidden", borderRadius:r + 8, aspectRatio: large ? "16 / 9" : "4 / 3",
        border:"1px solid rgba(255,255,255,0.12)", background:"#0A1628", boxShadow:"0 20px 50px rgba(0,0,0,0.35)",
      }}>
        {ORDRE_CARROUSEL.map((k, i) => (
          <div key={k} aria-hidden="true" style={{
            position:"absolute", inset:0, background:`url(${PHOTOS_SECTEURS[k].src}) ${PHOTOS_SECTEURS[k].pos}/cover`,
            opacity: i === active ? 1 : 0, transition:"opacity 0.7s ease",
          }} />
        ))}
        <div style={{ position:"absolute", left:12, bottom:12, background:"rgba(5,14,32,0.68)", color:C.text, fontSize:12.5, fontWeight:700, padding:"5px 11px", borderRadius:20 }}>
          {nom}{metier ? ` · ${metier}` : ""}
        </div>
      </div>
      <div style={{ display:"flex", gap:6, justifyContent:"center", marginTop:10 }}>
        {ORDRE_CARROUSEL.map((k, i) => (
          <button key={k} onClick={() => { setActive(i); setPause(true); }} aria-label={`Voir : ${LIBELLES_SECTEURS[k] || SECTORS.find(x => x.id === k)?.label}`} style={{
            width: i === active ? 20 : 7, height:7, borderRadius:4, border:"none", padding:0, cursor:"pointer",
            background: i === active ? C.text : "rgba(255,255,255,0.3)", transition:"all 0.3s ease",
          }} />
        ))}
      </div>
    </div>
  );
}

// ── Les secteurs en vignettes (05/12/2026) ──
// Chaque secteur avec quelques-uns de ses métiers, lus dans METIERS : on y
// reconnaît le sien d'un coup d'œil. Aucune disponibilité n'y est annoncée —
// les secteurs ouvrent par étapes. Une photo pourra s'ajouter par secteur
// (PHOTOS_SECTEURS, fichiers dans public/accueil/) : sans elle, la vignette
// garde la couleur et l'icône du secteur.
// Libellés de la page d'accueil. « Divers » et « Commercial » ne disaient rien
// au visiteur (avis du 05/12/2026) : on nomme ce qu'on y trouve. L'application
// garde ses libellés courts (SECTORS), seule la vitrine change.
const LIBELLES_SECTEURS = { distribution:"Grande distribution", commercial:"Commerce et vente", divers:"Sécurité, accueil et services" };

// Photos d'illustration (05/12/2026) : générées par IA à la demande
// d'Alexandre, sans marque ni texte lisible, recadrées en 800 × 600 et
// allégées. La mention « Images d'illustration » a été retirée à la demande
// d'Alexandre (05/12/2026). Le cadre suit les proportions de la photo
// (aspect-ratio) au lieu d'une hauteur fixe : sur une largeur intermédiaire,
// une hauteur fixe étirait la vignette et coupait les têtes. La position
// garde le visage dans le cadre.
const PHOTOS_SECTEURS = {
  proprete:     { src:"/accueil/secteur-proprete.jpg",     pos:"52% 40%" },
  logistique:   { src:"/accueil/secteur-logistique.jpg",   pos:"50% 35%" },
  hotellerie:   { src:"/accueil/secteur-hotellerie.jpg",   pos:"60% 25%" },
  restauration: { src:"/accueil/secteur-restauration.jpg", pos:"58% 20%" },
  commercial:   { src:"/accueil/secteur-commercial.jpg",   pos:"55% 28%" },
  distribution: { src:"/accueil/secteur-distribution.jpg", pos:"60% 30%" },
  divers:       { src:"/accueil/secteur-divers.jpg",       pos:"45% 25%" },
};

function Secteurs({ large }) {
  return (
    <div style={{ display:"grid", gap: large ? 14 : 10, gridTemplateColumns: large ? "repeat(4, minmax(0, 1fr))" : "repeat(2, minmax(0, 1fr))" }}>
      {SECTORS.map(s => {
        const photo = PHOTOS_SECTEURS[s.id];
        const metiers = (EXEMPLES_SECTEURS[s.id] || []).filter(m => (METIERS[s.id] || []).includes(m));
        const titre = <div style={{ color:C.text, fontWeight:800, fontSize: large ? 17 : 15, marginBottom:4 }}>{LIBELLES_SECTEURS[s.id] || s.label}</div>;
        const exemples = <div style={{ color:C.textSub, fontSize:12, lineHeight:1.5 }}>{metiers.join(" · ")}</div>;
        // Avec photo : l'image en haut, le texte dessous sur fond sombre. Posé
        // sur la photo, le texte recouvrait les personnes et se lisait mal sur
        // téléphone (rendu du 05/12/2026).
        if (photo) return (
          <div key={s.id} style={{ overflow:"hidden", borderRadius:r + 4, border:`1px solid ${s.color}55`, background:"rgba(255,255,255,0.04)", display:"flex", flexDirection:"column" }}>
            <div role="img" aria-label={LIBELLES_SECTEURS[s.id] || s.label} style={{
              aspectRatio:"4 / 3", background:`url(${photo.src}) ${photo.pos}/cover`, borderBottom:`3px solid ${s.color}`,
            }} />
            <div style={{ padding: large ? "14px 16px 16px" : "10px 12px 12px" }}>{titre}{exemples}</div>
          </div>
        );
        return (
          <div key={s.id} style={{
            position:"relative", overflow:"hidden", borderRadius:r + 4, minHeight: large ? 170 : 150,
            border:`1px solid ${s.color}55`,
            background:`linear-gradient(150deg, ${s.color}33, ${s.color}0D 55%, rgba(255,255,255,0.02))`,
            padding: large ? "18px 18px 16px" : "14px 14px 12px", display:"flex", flexDirection:"column", justifyContent:"space-between",
          }}>
            <div aria-hidden="true" style={{ position:"absolute", right:-6, top:-8, fontSize: large ? 64 : 52, opacity:0.22 }}>{s.banner}</div>
            <div style={{ fontSize: large ? 30 : 26 }} aria-hidden="true">{s.icon}</div>
            <div>{titre}{exemples}</div>
          </div>
        );
      })}
    </div>
  );
}

const QUESTIONS = [
  ["Qui sont les prestataires ?",
    "Des indépendants — auto-entrepreneurs pour la plupart — inscrits à leur compte. ALANE ne les emploie pas : elle vérifie leurs pièces, les met en relation avec vous et sécurise le paiement."],
  ["Combien ça coûte ?",
    "Le tarif horaire fixé par le prestataire, multiplié par la durée, plus les frais de service d'ALANE. Le total est affiché avant tout paiement, et rien ne s'y ajoute."],
  ["Et si personne n'est disponible ?",
    "Si aucun prestataire n'accepte votre demande, vous êtes intégralement remboursé, frais de service compris."],
  ["Particulier ou entreprise ?",
    "Les deux. Un particulier réserve pour chez lui ; une entreprise pour ses locaux, avec un contrat-cadre et des factures à son nom."],
];

// Les deux portes d'entrée, sous le bouton « Commencer » (demande d'Alexandre
// du 09/11/2026) : chacun va droit au texte qui le concerne, au lieu de
// parcourir toute la page. Les ancres sont les sections ci-dessous.
const ANCRE_CLIENTS = "pour-les-clients";
const ANCRE_INDEPENDANTS = "pour-les-independants";

export function CasesRoles({ large = false }) {
  const cases = [
    { ancre: ANCRE_CLIENTS, icone: "🔎", titre: "Vous cherchez un prestataire ?", sous: "Particulier ou entreprise", lien: "Comment ça marche" },
    { ancre: ANCRE_INDEPENDANTS, icone: "🧰", titre: "Vous êtes indépendant ?", sous: "Trouvez des clients", lien: "Vos avantages" },
  ];
  return (
    <div style={{ display:"grid", gridTemplateColumns:"repeat(2, minmax(0, 1fr))", gap: large ? 12 : 10, marginTop:16 }}>
      {cases.map(c => (
        <a key={c.ancre} href={`#${c.ancre}`} onClick={(e) => { e.preventDefault(); defilerVers(c.ancre); }}
          style={{ display:"block", textDecoration:"none", background:"rgba(255,255,255,0.05)", border:`1px solid ${C.border}`,
            borderRadius:r + 2, padding: large ? "16px 16px" : "13px 12px", textAlign:"left" }}>
          <div style={{ fontSize: large ? 24 : 22, lineHeight:1, marginBottom:8 }}>{c.icone}</div>
          <div style={{ color:C.text, fontWeight:800, fontSize: large ? 15 : 13.5, lineHeight:1.3 }}>{c.titre}</div>
          <div style={{ color:C.textSub, fontSize: large ? 12.5 : 11.5, marginTop:3 }}>{c.sous}</div>
          <div style={{ color:C.violetLight, fontSize: large ? 13 : 12, fontWeight:700, marginTop:8 }}>{c.lien} ↓</div>
        </a>
      ))}
    </div>
  );
}

export function SectionsAccueil({ onCommencer, onFaq, onContact, large = false }) {
  const [ouverte, setOuverte] = useState(null);
  const section = { padding: large ? "72px 0 0" : "40px 0 0" };
  // Sur ordinateur, les cartes se rangent en grille au lieu de s'empiler.
  const grille = (colonnes, gap) => ({ display:"grid", gap, gridTemplateColumns: large ? `repeat(${colonnes}, minmax(0, 1fr))` : undefined });

  return (
    <div id="decouvrir" style={{ position:"relative", zIndex:1, paddingBottom:24 }}>
      {/* ── Ce qui fait la différence (02/11/2026) ──
          Demande d'Alexandre : « pourquoi moi et pas quelqu'un d'autre ? ».
          Quatre engagements que peu d'intermédiaires prennent ENSEMBLE, et que
          l'application tient réellement : aucune commission sur le tarif du
          prestataire (les frais de service sont payés par le client), le
          remboursement intégral si personne n'accepte (CGPS 8.2 bis), le
          titre exigé métier par métier (api/_qualifications.js), et un seul
          endroit pour les particuliers comme pour les entreprises. Aucun
          concurrent n'est nommé ni décrit : une comparaison doit être
          objective et vérifiable (code de la consommation, art. L122-1). */}
      <section style={{ ...section, paddingTop:8 }}>
        <div style={{ background:`linear-gradient(135deg, ${C.accentGold}1F, ${C.violet}1A)`, border:`1px solid ${C.accentGold}55`, borderRadius:r + 6, padding: large ? "36px 40px" : "22px 18px" }}>
          <Titre large={large} sur="Ce qui fait la différence">Pourquoi ALANE, et pas un autre ?</Titre>
          <div style={grille(2, large ? 28 : 14)}>
            {[
              ["🤝", "L'indépendant garde 100 % de son tarif",
                "Aucune commission n'est prélevée sur son travail : il est payé au juste prix, et c'est ce qui fait les prestataires motivés. Vous payez son tarif et nos frais de service, affichés à part."],
              ["🛡️", "Personne n'accepte ? Vous ne payez rien",
                "Si aucun prestataire n'accepte votre demande, vous êtes remboursé intégralement, frais de service compris. Et votre argent n'est versé qu'après la prestation."],
              ["🎓", "Le bon diplôme, vérifié avant la première prestation",
                `Pour les ${NB_METIERS_REGLEMENTES} métiers réglementés, pas de carte professionnelle ou de diplôme, pas de prestation : nous l'exigeons métier par métier.`],
              ["🏠", "Un seul endroit, pour chez vous comme pour votre entreprise",
                `${NB_METIERS_TOTAL} métiers dans ${NB_SECTEURS} secteurs — du ménage à la sécurité, de la cuisine au coaching sportif — avec contrat et factures en règle.`],
            ].map(([icone, titre, texte]) => (
              <div key={titre} style={{ display:"flex", gap:12, alignItems:"flex-start" }}>
                <div style={{ fontSize:24, lineHeight:1.2, flexShrink:0 }}>{icone}</div>
                <div>
                  <div style={{ color:C.text, fontWeight:800, fontSize:15.5, lineHeight:1.3 }}>{titre}</div>
                  <div style={{ color:C.textSub, fontSize:13, lineHeight:1.6, marginTop:3 }}>{texte}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Comment ça marche ── (arrivée de la case « Vous cherchez un prestataire ? ») */}
      <section id={ANCRE_CLIENTS} style={section}>
        <Titre large={large} sur="Comment ça marche">Un prestataire en trois étapes</Titre>
        <DemoApplication large={large} />
      </section>

      {/* ── Les secteurs ── */}
      <section style={section}>
        <Titre large={large} sur={`${NB_SECTEURS} secteurs, ${NB_METIERS_TOTAL} métiers`}>Du ménage à la logistique, de l'hôtel au magasin</Titre>
        <Secteurs large={large} />
      </section>

      {/* ── Pourquoi nous choisir ── */}
      <section style={section}>
        <Titre large={large} sur="Pourquoi ALANE">Pourquoi nous choisir ?</Titre>
        <div style={grille(3, large ? 16 : 10)}>
          <Carte icone="✅" titre="Des prestataires vérifiés, un par un">
            Avant d'être proposé, chaque prestataire fournit son immatriculation, son attestation Urssaf, son assurance
            responsabilité civile professionnelle et sa pièce d'identité, contrôlées par notre équipe. Pour les {NB_METIERS_REGLEMENTES} métiers
            réglementés — sécurité, conduite, coiffure, sport… — nous exigeons aussi le diplôme ou la carte professionnelle.
          </Carte>
          <Carte icone="💶" titre="Prix total affiché avant paiement">
            Le tarif du prestataire et nos frais de service sont affichés avant le paiement. Aucun supplément caché.
          </Carte>
          <Carte icone="🔒" titre="Votre argent est protégé">
            Il est bloqué jusqu'à la prestation, et vous avez 48 h après pour signaler un problème. Personne n'accepte votre
            demande ? Vous êtes remboursé intégralement, frais compris.
          </Carte>
          <Carte icone="⚖️" titre="Un cadre clair pour les entreprises">
            Contrat de prestation, factures automatiques, attestations Urssaf vérifiées : vous faites appel à un indépendant
            dans les règles.
          </Carte>
          <Carte icone="💰" titre="Du cashback sur chaque prestation">
            De {pourcent(TAUX_MIN)} à {pourcent(TAUX_MAX)} du montant, crédités après chaque prestation et déduits de vos réservations suivantes.
          </Carte>
        </div>
      </section>

      {/* ── Pour les indépendants ── (arrivée de la case « Vous êtes indépendant ? ») */}
      <section id={ANCRE_INDEPENDANTS} style={section}>
        <Titre large={large} sur="Vous êtes indépendant ?">Trouvez des clients, gardez votre liberté</Titre>
        <div style={{ ...grille(2, large ? 16 : 10), marginBottom: large ? 24 : 16 }}>
          <Carte icone="🎯" titre="Vous fixez votre tarif">ALANE ne prélève rien sur votre tarif horaire : ses frais de service sont payés par le client.</Carte>
          <Carte icone="🗓️" titre="Vous choisissez vos prestations">Vous acceptez ou refusez librement, sans justification et sans pénalité.</Carte>
          <Carte icone="🏦" titre="Un paiement garanti">Le client paie à la réservation ; vous êtes payé par virement après la prestation. Vos factures sont établies pour vous.</Carte>
          <Carte icone="🆓" titre="Une formule gratuite">Inscrivez-vous sans frais, et passez à une formule supérieure seulement si vous en avez besoin.</Carte>
        </div>
        <Bouton secondaire large={large} onClick={onCommencer}>Je propose mes services</Bouton>
      </section>

      {/* ── Qui sommes-nous ── */}
      <section style={section}>
        <Titre large={large} sur="Qui sommes-nous ?">Une plateforme française, pensée pour les deux côtés</Titre>
        <div style={{ color:C.textSub, fontSize: large ? 16 : 14, lineHeight:1.75, maxWidth: large ? 760 : undefined }}>
          <p style={{ margin:"0 0 12px" }}>
            ALANE est née d'un constat simple : trouver un indépendant fiable, au bon moment, prend trop de temps — et
            un indépendant sérieux a du mal à se faire connaître.
          </p>
          <p style={{ margin:0 }}>
            Nous vérifions chaque prestataire, nous affichons le prix total avant le paiement et nous protégeons le paiement jusqu'au bout.
            Notre conviction : un indépendant bien payé et un client bien protégé, c'est une relation qui dure.
          </p>
        </div>
      </section>

      {/* ── Questions fréquentes ── */}
      <section style={section}>
        <Titre large={large} sur="Questions fréquentes">Vous vous demandez peut-être…</Titre>
        <div style={{ ...grille(2, large ? 12 : 8), alignItems:"start", marginBottom:12 }}>
          {QUESTIONS.map(([q, rep], i) => (
            <div key={q} style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:r }}>
              <button onClick={() => setOuverte(ouverte === i ? null : i)} aria-expanded={ouverte === i}
                style={{ width:"100%", background:"none", border:"none", color:C.text, fontWeight:700, fontSize:14, padding:"14px 16px", textAlign:"left", cursor:"pointer", display:"flex", justifyContent:"space-between", gap:10 }}>
                {q}<span style={{ color:C.textMuted }}>{ouverte === i ? "▴" : "▾"}</span>
              </button>
              {ouverte === i && <div style={{ color:C.textSub, fontSize:13, lineHeight:1.6, padding:"0 16px 14px" }}>{rep}</div>}
            </div>
          ))}
        </div>
        <button onClick={onFaq} style={{ background:"none", border:"none", color:C.violetLight, fontSize:13, fontWeight:700, cursor:"pointer", padding:0 }}>
          Toutes les questions →
        </button>
      </section>

      {/* ── Appel final ── */}
      <section style={{ ...section, textAlign:"center" }}>
        <Titre large={large}>Prêt à essayer ?</Titre>
        <Bouton large={large} onClick={onCommencer}>Commencer →</Bouton>
        <p style={{ color:C.textMuted, fontSize:12, marginTop:12 }}>Inscription gratuite · Sans engagement</p>
        <button onClick={onContact} style={{ background:"none", border:"none", color:C.textSub, fontSize:13, cursor:"pointer", textDecoration:"underline" }}>
          Une question ? Écrivez-nous
        </button>
      </section>
    </div>
  );
}
