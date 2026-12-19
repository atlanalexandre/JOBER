export const CP_COORDS = {
  "75":[ 48.8566,  2.3522], "92":[ 48.8924,  2.2540], "93":[ 48.9156,  2.4825],
  "94":[ 48.7847,  2.4697], "91":[ 48.6325,  2.4427], "95":[ 49.0379,  2.0769],
  "77":[ 48.8400,  2.9713], "78":[ 48.8017,  1.9670], "69":[ 45.7640,  4.8357],
  "13":[ 43.2965,  5.3698], "33":[ 44.8378, -0.5792], "31":[ 43.6047,  1.4442],
  "59":[ 50.6292,  3.0573], "67":[ 48.5734,  7.7521], "44":[ 47.2184, -1.5536],
  "06":[ 43.7102,  7.2620], "34":[ 43.6119,  3.8772], "76":[ 49.4432,  1.0993],
  "38":[ 45.1885,  5.7245], "35":[ 48.1173, -1.6778],
};

export function cpToCoords(cp) {
  const dept = (cp||"").slice(0,2);
  return CP_COORDS[dept] || null;
}

// `genMissionCode` vivait ici : un code à quatre chiffres que le prestataire et
// le client étaient censés comparer au pointage. Supprimé le 11/09/2026, avec
// l'écran qui s'en servait.
//
// Il n'a jamais rien prouvé. Le code se calcule à partir de l'identifiant du
// prestataire et de la date du jour : le prestataire le génère seul, sans
// jamais voir le client. Et l'écran qui le demandait était injoignable — aucune
// navigation n'y menait, et sa validation n'écrivait qu'une clé de navigateur,
// sans le moindre appel serveur.
//
// La vérification d'identité passe désormais par la photo validée par ALANE et
// par le bouton de refus, à l'arrivée du prestataire (voir DOCUMENTATION.md §4).

export const SECTORS = [
  { id:"proprete",     label:"Propreté",        icon:"🧹", color:"#4FC3F7", bg:"#E3F7FF", count:15, banner:"🏢", marge:0.20 },
  { id:"logistique",   label:"Logistique",      icon:"📦", color:"#81C784", bg:"#E8F5E9", count:24, banner:"🏭", marge:0.18 },
  { id:"hotellerie",   label:"Hôtellerie",      icon:"🏨", color:"#FFB74D", bg:"#FFF3E0", count:22, banner:"🏨", marge:0.20 },
  { id:"restauration", label:"Restauration",    icon:"🍽️", color:"#F06292", bg:"#FCE4EC", count:29, banner:"🍴", marge:0.25 },
  { id:"commercial",   label:"Commercial",      icon:"💼", color:"#BA68C8", bg:"#F3E5F5", count:23, banner:"📊", marge:0.22 },
  { id:"distribution", label:"Grande Distrib.", icon:"🛒", color:"#4DB6AC", bg:"#E0F2F1", count:26, banner:"🏬", marge:0.18 },
  { id:"divers",       label:"Divers",          icon:"✨", color:"#7986CB", bg:"#E8EAF6", count:22, banner:"🎯", marge:0.20 },
];

// Fourchettes tarifaires nettes par métier (ce que le prestataire encaisse)
// Le client voit toujours prixClient(tarifNet, sector)
// ═══════════════════════════════════════════════════════════════════════════
// LE CATALOGUE N'EXCLUT AUCUN MÉTIER — L'ARTICLE 4.1 DES CGPS EXCLUT DES
// MODALITÉS D'EXÉCUTION
// ═══════════════════════════════════════════════════════════════════════════
//
// L'article 4.1 interdisait nommément « opérateur de production,
// manutentionnaire, préparateur de commandes, cariste, conditionneur » — que ce
// fichier proposait pourtant. Les conditions générales interdisaient donc ce que
// la plateforme vendait, et personne ne s'en était aperçu.
//
// L'article a été réécrit le 21/08/2026 : ce qui est exclu, ce sont les
// modalités qui font une mise à disposition de personnel (intégration à une
// équipe du client, poste permanent, cadences imposées, fourniture de
// main-d'œuvre sans travail déterminé), et non l'intitulé du métier. C'est le
// critère que retient le juge, et une liste de noms de métiers n'aurait de toute
// façon rien empêché : elle laisse passer une mise à disposition déguisée sous
// un autre nom et interdit des prestations régulières.
//
// Conséquence pour ce fichier : ajouter un métier ne pose pas de question de
// principe. Ce qui doit rester vrai, c'est qu'une prestation ait un OBJET
// DÉTERMINÉ et une DURÉE DÉFINIE, ce que garantit le parcours de commande.
//
// Deux familles restent volontairement absentes, pour des raisons qui ne
// tiennent pas au droit du travail :
//   • le bâtiment (électricien, plombier, couvreur) — garantie décennale, non
//     couverte par la RC Pro demandée à l'inscription ;
//   • les professions de santé réglementées (aide-soignant, auxiliaire de
//     puériculture) — diplôme d'État que la plateforme ne vérifie pas.
// ═══════════════════════════════════════════════════════════════════════════
// ── LES CODES ROME ─────────────────────────────────────────────────────────
//
// Chaque métier porte un champ `rome` : le code de la nomenclature ROME de
// France Travail correspondant à sa famille. Il n'existait jusqu'au 21/08/2026
// que sept commentaires, un par secteur, et deux d'entre eux désignaient des
// familles qui n'existent pas (« D1507-D1513 » : la famille D15 s'arrête à
// D1509 ; « G1401-G1502 » pour l'hôtellerie, dont les métiers relèvent de G15
// et G17).
//
// À QUOI IL SERT, ET À QUOI IL NE SERT PAS
//
// C'est un rattachement DOCUMENTAIRE : il situe le métier dans la nomenclature
// publique, ce qui aide à rapprocher une prestation d'une convention
// collective ou d'un référentiel de qualification. Aucun traitement de
// l'application ne le lit — ni le tarif, ni l'affectation, ni la facturation.
//
// CE QU'IL FAUT SAVOIR AVANT DE S'EN SERVIR AILLEURS
//
// Ces codes ont été établis d'après la nomenclature ROME, mais ils N'ONT PAS
// été confrontés au référentiel officiel de France Travail : l'environnement
// de développement n'a pas accès à data.gouv.fr. Avant tout usage ayant une
// portée juridique ou contractuelle, les vérifier sur
// https://france-competences.fr ou l'API ROME de France Travail.
//
// Seize métiers portent `rome: null` : leur rattachement ne pouvait pas être
// établi sans ambiguïté (un « conseiller de vente » générique, par exemple,
// relève d'une famille D12 différente selon le produit vendu). `null` est un
// aveu d'ignorance assumé — un code approximatif serait pire, parce qu'il
// aurait l'air juste.
//
// EN AJOUTANT UN MÉTIER : renseigner `rome`, ou `rome: null` si le
// rattachement est douteux. Un test vérifie que le champ est présent.
// ───────────────────────────────────────────────────────────────────────────
export const METIERS_TARIFS = {
  // ROME : K22 (propreté), J1301 (milieu de santé), K2303 (espaces urbains), A1203 (espaces verts)
  proprete:{
    "Agent de propreté":                    { min:11.5, max:13.5, default:12, rome:"K2204" },
    "Agent de propreté et d'hygiène":       { min:11.5, max:13.5, default:12, rome:"K2204" },
    "Agent d'entretien des bureaux":        { min:11.5, max:13,   default:12, rome:"K2204" },
    "Agent de nettoyage industriel":        { min:12,   max:15,   default:13, rome:"K2204" },
    "Agent multiservice":                   { min:11.5, max:14,   default:12, rome:"K2204" },
    "Technicien de surface":                { min:13,   max:16,   default:14, rome:"K2204" },
    "Laveur de vitres":                     { min:13,   max:16,   default:14, rome:"K2202" },
    "Nettoyeur haute pression":             { min:13,   max:16,   default:14, rome:"K2204" },
    "Opérateur de machines de nettoyage":   { min:12,   max:15,   default:13, rome:"K2204" },
    "Opérateur de nettoyage spécialisé":    { min:14,   max:18,   default:15, rome:"K2204" },
    "Agent de désinfection":                { min:12,   max:15,   default:13, rome:"K2204" },
    "Chef d'équipe propreté":               { min:14,   max:17,   default:15, rome:"K2203" },
    "Chef de chantier propreté":            { min:16,   max:21,   default:18, rome:"K2203" },
    "Responsable de site propreté":         { min:17,   max:23,   default:19, rome:"K2203" },
    "Responsable qualité propreté":         { min:18,   max:25,   default:21, rome:"K2203" },
    // Ajoutés le 21/08/2026 — le catalogue s'arrêtait au nettoyage de bureaux,
    // alors que l'essentiel du marché de la propreté est ailleurs : santé,
    // agroalimentaire, remise en état, travail en hauteur.
    "Agent de bionettoyage (milieu de santé)": { min:13, max:17,   default:14, rome:"J1301" },
    "Agent de service hospitalier (ASH)":   { min:12,   max:15,   default:13, rome:"J1301" },
    "Agent de propreté en EHPAD":           { min:12,   max:15.5, default:13, rome:"J1301" },
    "Agent de propreté en agroalimentaire": { min:12.5, max:16,   default:13.5, rome:"K2204" },
    "Agent de remise en état après sinistre": { min:14, max:19,   default:16, rome:"K2204" },
    "Agent de propreté urbaine":            { min:12,   max:15,   default:13, rome:"K2303" },
    "Agent de collecte des déchets":        { min:12,   max:15,   default:13, rome:"K2303" },
    "Laveur de vitres en hauteur (cordiste)": { min:18, max:28,   default:22, rome:"K2202" },
    "Agent de blanchisserie / Repasseur":   { min:11.5, max:14,   default:12, rome:"K2201" },
    "Agent d'entretien d'espaces verts":    { min:12,   max:15.5, default:13, rome:"A1203" },
  },
  // ROME : N11 (manutention, magasinage, conduite d'engins), N12 (transit, douane), N13 (exploitation)
  logistique:{
    "Manutentionnaire":                     { min:11.5, max:13,   default:11.8, rome:"N1105" },
    "Préparateur de commandes":             { min:11.5, max:13.5, default:12, rome:"N1103" },
    "Préparateur de commandes vocales":     { min:12,   max:14,   default:12.5, rome:"N1103" },
    "Préparateur de commandes click&collect":{ min:12,  max:14,   default:12.5, rome:"N1103" },
    "Agent de quai":                        { min:11.5, max:14,   default:12, rome:"N1105" },
    "Opérateur de tri":                     { min:11.5, max:13,   default:12, rome:"N1105" },
    "Opérateur de réception":               { min:12,   max:14,   default:12.5, rome:"N1103" },
    "Agent d'expédition":                   { min:12,   max:15,   default:13, rome:"N1103" },
    "Réceptionnaire marchandises":          { min:12,   max:15,   default:13, rome:"N1103" },
    "Magasinier":                           { min:12,   max:15,   default:13, rome:"N1103" },
    "Cariste CACES 1":                      { min:13,   max:16,   default:14, rome:"N1101" },
    "Cariste CACES 3":                      { min:14,   max:17,   default:15, rome:"N1101" },
    "Cariste CACES 5":                      { min:14,   max:18,   default:15.5, rome:"N1101" },
    "Opérateur logistique":                 { min:12,   max:15,   default:13, rome:"N1303" },
    "Gestionnaire de stocks":               { min:14,   max:19,   default:16, rome:"N1303" },
    "Agent de fret":                        { min:13,   max:17,   default:14.5, rome:"N1201" },
    "Coordinateur logistique":              { min:16,   max:22,   default:18, rome:"N1303" },
    "Chef d'équipe logistique":             { min:17,   max:24,   default:19, rome:"N1303" },
    "Responsable logistique":               { min:18,   max:26,   default:21, rome:"N1301" },
    "Conditionneur / Opérateur de conditionnement": { min:11.5, max:13, default:11.8, rome:"H3301" },
    "Chargeur / Déchargeur":                { min:11.5, max:13,   default:12, rome:"N1105" },
    "Cariste CACES 2":                      { min:13,   max:16,   default:14, rome:"N1101" },
    "Dispatcher logistique":                { min:15,   max:21,   default:17, rome:"N1303" },
    "Agent de transit":                     { min:14,   max:19,   default:16, rome:"N1202" },
    // Ajoutés le 21/08/2026.
    "Approvisionneur":                      { min:14,   max:19,   default:16, rome:null },
    "Contrôleur qualité logistique":        { min:14,   max:19,   default:16, rome:null },
    "Inventoriste logistique":              { min:12,   max:15,   default:13, rome:"N1103" },
    "Opérateur retours / SAV logistique":   { min:12.5, max:16,   default:13.5, rome:"N1103" },
    "Planificateur transport":              { min:16,   max:22,   default:18, rome:"N1301" },
    "Déclarant en douane":                  { min:17,   max:25,   default:20, rome:"N1202" },
    "Responsable d'entrepôt":               { min:19,   max:28,   default:22, rome:"N1302" },
  },
  // ROME : G15 (étages), G17 (réception, hall, conciergerie), G1402 (direction)
  hotellerie:{
    "Équipier polyvalent hôtellerie":       { min:11.5, max:14,   default:12, rome:"G1502" },
    "Femme/Valet de chambre":               { min:11.5, max:14,   default:12.5, rome:"G1501" },
    "Liftier":                              { min:12,   max:14,   default:12.5, rome:"G1702" },
    "Bagagiste / Portier":                  { min:12,   max:15,   default:13, rome:"G1702" },
    "Voiturier":                            { min:12,   max:15,   default:13, rome:"G1702" },
    "Standardiste hôtelier":                { min:12,   max:15,   default:13, rome:"G1703" },
    "Agent d'accueil hôtelier":             { min:12,   max:15,   default:13, rome:"G1703" },
    "Agent de réservation":                 { min:13,   max:16,   default:14, rome:"G1703" },
    "Réceptionniste":                       { min:12,   max:15,   default:13, rome:"G1703" },
    "Réceptionniste bilingue":              { min:13,   max:17,   default:14.5, rome:"G1703" },
    "Veilleur de nuit":                     { min:13,   max:16,   default:14, rome:"G1703" },
    "Night Auditor":                        { min:14,   max:18,   default:16, rome:"G1703" },
    "Concierge d'hôtel":                    { min:14,   max:18,   default:15, rome:"G1701" },
    "Gouvernant(e) d'étage":                { min:14,   max:18,   default:15.5, rome:"G1503" },
    "Responsable des étages":               { min:16,   max:21,   default:18, rome:"G1503" },
    "Gouvernant(e) général(e)":             { min:18,   max:24,   default:20, rome:"G1503" },
    "Lingère / Employé(e) de lingerie":     { min:11.5, max:14,   default:12, rome:"G1501" },
    "Équipier petit-déjeuner":              { min:11.5, max:14,   default:12, rome:"G1502" },
    "Chasseur / Groom":                     { min:11.5, max:14,   default:12.5, rome:"G1702" },
    "Chef de réception":                    { min:17,   max:23,   default:19, rome:"G1703" },
    "Responsable hébergement":              { min:19,   max:27,   default:22, rome:null },
    "Directeur d'hôtel":                    { min:25,   max:40,   default:30, rome:"G1402" },
    "Spa praticien / Esthéticien":          { min:13,   max:18,   default:15, rome:"D1208" },
    "Majordome":                            { min:18,   max:28,   default:22, rome:null },
    "Runner hôtelier":                      { min:11.5, max:13,   default:12, rome:"G1502" },
    "Animateur club enfants":               { min:12,   max:15,   default:13, rome:"G1202" },
  },
  // ROME : G16 (cuisine, plonge), G18 (salle, bar), D11 (métiers de bouche)
  restauration:{
    "Runner":                               { min:11.5, max:13,   default:12, rome:"G1603" },
    "Plongeur":                             { min:11.5, max:13,   default:11.8, rome:"G1605" },
    "Équipier restauration rapide":         { min:11.5, max:13,   default:11.8, rome:"G1603" },
    "Vendeur en restauration":              { min:11.5, max:13.5, default:12, rome:"G1603" },
    "Hôte(sse) d'accueil restaurant":       { min:12,   max:14,   default:12.5, rome:"G1803" },
    "Serveur(se)":                          { min:11.5, max:14,   default:12, rome:"G1803" },
    "Barman / Barmaid":                     { min:12,   max:16,   default:13, rome:"G1801" },
    "Barista":                              { min:12,   max:15,   default:13, rome:"G1801" },
    "Commis de cuisine":                    { min:12,   max:14,   default:12.5, rome:"G1602" },
    "Cuisinier":                            { min:13,   max:17,   default:14.5, rome:"G1602" },
    "Pizzaïolo":                            { min:13,   max:18,   default:15, rome:"G1604" },
    "Rôtisseur":                            { min:13,   max:17,   default:14.5, rome:"G1602" },
    "Traiteur":                             { min:14,   max:20,   default:16, rome:"D1103" },
    "Sushi man":                            { min:14,   max:20,   default:16, rome:"G1602" },
    "Chef de rang":                         { min:13,   max:17,   default:14.5, rome:"G1803" },
    "Chef de partie":                       { min:15,   max:21,   default:17, rome:"G1602" },
    "Pâtissier":                            { min:14,   max:20,   default:16.5, rome:"D1104" },
    "Sommelier":                            { min:16,   max:23,   default:19, rome:null },
    "Responsable de salle":                 { min:16,   max:22,   default:18, rome:"G1802" },
    "Second de cuisine":                    { min:17,   max:24,   default:20, rome:"G1601" },
    "Maître d'hôtel":                       { min:17,   max:24,   default:19, rome:"G1802" },
    "Chef de cuisine":                      { min:20,   max:35,   default:25, rome:"G1601" },
    "Responsable restauration collective":  { min:18,   max:27,   default:22, rome:null },
    "Directeur de restaurant":              { min:22,   max:35,   default:27, rome:"G1402" },
    "Commis pâtissier":                     { min:12,   max:15,   default:13, rome:"D1104" },
    "Glacier":                              { min:13,   max:17,   default:14.5, rome:"D1104" },
    "Poissonnier-écailler":                 { min:14,   max:20,   default:16, rome:"D1105" },
    "Cuisinier de collectivité":            { min:13,   max:17,   default:14.5, rome:"G1602" },
    "Agent de restauration scolaire":       { min:11.5, max:13.5, default:12, rome:"G1603" },
    // Ajoutés le 21/08/2026.
    "Employé de cafétéria":                 { min:11.5, max:13.5, default:12, rome:"G1603" },
    "Serveur banquet / extra":              { min:12,   max:16,   default:13.5, rome:"G1803" },
    "Crêpier":                              { min:13,   max:17,   default:14.5, rome:"G1604" },
    "Grillardin":                           { min:13,   max:17,   default:14.5, rome:"G1602" },
    "Boulanger":                            { min:13,   max:18,   default:15, rome:"D1102" },
    "Chocolatier":                          { min:14,   max:20,   default:16, rome:"D1104" },
    "Chef pâtissier":                       { min:18,   max:28,   default:22, rome:"D1104" },
    "Chef sommelier / Caviste":             { min:18,   max:26,   default:21, rome:null },
    "Assistant maître d'hôtel":             { min:15,   max:20,   default:17, rome:"G1802" },
    "Responsable de production culinaire":  { min:18,   max:26,   default:21, rome:"G1601" },
    "Chef gérant en restauration collective": { min:17, max:25,   default:20, rome:null },
  },
  // ROME : D14 (relation commerciale, télévente), D1501 (animation de vente), M1705 (marketing)
  commercial:{
    "Conseiller de vente":                  { min:12,   max:16,   default:13.5, rome:null },
    "Télévendeur":                          { min:12,   max:15,   default:13, rome:"D1408" },
    "Téléconseiller":                       { min:12,   max:15,   default:13, rome:"D1408" },
    "Commercial sédentaire":                { min:13,   max:17,   default:14.5, rome:"D1402" },
    "Animateur commercial":                 { min:13,   max:17,   default:14.5, rome:"D1501" },
    "Promoteur des ventes (PLV)":           { min:13,   max:18,   default:15, rome:"D1501" },
    "Prospecteur commercial":               { min:13,   max:18,   default:14.5, rome:"D1403" },
    "Commercial terrain":                   { min:13,   max:19,   default:15, rome:"D1402" },
    "Attaché commercial":                   { min:14,   max:20,   default:16, rome:"D1402" },
    "Agent commercial":                     { min:13,   max:19,   default:15, rome:"D1402" },
    "Chargé de clientèle":                  { min:14,   max:19,   default:16, rome:"D1403" },
    "Chargé de développement commercial":   { min:16,   max:24,   default:19, rome:"D1402" },
    "Négociateur commercial":               { min:15,   max:23,   default:18, rome:"D1402" },
    "Responsable de secteur":               { min:18,   max:28,   default:22, rome:"D1406" },
    "Business developer":                   { min:18,   max:30,   default:23, rome:"D1402" },
    "Ingénieur commercial":                 { min:20,   max:35,   default:26, rome:"D1407" },
    "Responsable comptes clés":             { min:22,   max:35,   default:27, rome:"D1402" },
    "Manager commercial":                   { min:20,   max:30,   default:24, rome:"D1406" },
    "VRP (Voyageur Représentant Placier)":  { min:14,   max:22,   default:17, rome:"D1402" },
    "Technico-commercial":                  { min:16,   max:26,   default:20, rome:"D1407" },
    "Chef des ventes":                      { min:22,   max:35,   default:27, rome:"D1406" },
    "Délégué commercial":                   { min:14,   max:21,   default:17, rome:"D1402" },
    "Chargé d'affaires":                    { min:18,   max:30,   default:23, rome:"D1402" },
    // Ajoutés le 21/08/2026.
    "Assistant commercial":                 { min:13,   max:17,   default:14.5, rome:"D1401" },
    "Conseiller clientèle particuliers":    { min:14,   max:19,   default:16, rome:"D1403" },
    "Conseiller clientèle professionnels":  { min:16,   max:24,   default:19, rome:"D1402" },
    "Démonstrateur / Animateur de stand":   { min:12,   max:16,   default:13.5, rome:"D1501" },
    "Merchandiser terrain":                 { min:13,   max:17,   default:14.5, rome:"D1501" },
    "Chargé de recouvrement":               { min:14,   max:19,   default:16, rome:null },
    "Chargé de marketing opérationnel":     { min:16,   max:24,   default:19, rome:"M1705" },
    "Chef de secteur GMS":                  { min:18,   max:27,   default:21, rome:"D1406" },
    "Responsable e-commerce":               { min:18,   max:28,   default:22, rome:null },
  },
  // ROME : D15 (caisse, rayon, direction de magasin), D11 (métiers de bouche), D12 (vente spécialisée)
  distribution:{
    "Hôte(sse) de caisse":                  { min:11.5, max:13,   default:11.8, rome:"D1505" },
    "Caissier(ère) principal(e)":           { min:12,   max:14,   default:12.5, rome:"D1508" },
    "Employé de rayon":                     { min:11.5, max:13.5, default:12, rome:"D1507" },
    "Employé de drive":                     { min:11.5, max:13.5, default:12, rome:"D1507" },
    "Préparateur drive":                    { min:12,   max:14,   default:12.5, rome:"D1507" },
    "Inventoriste":                         { min:11.5, max:14,   default:12, rome:"D1507" },
    "Livreur courses à domicile":           { min:12,   max:15,   default:13, rome:"N4105" },
    "Merchandiser":                         { min:12,   max:15,   default:13, rome:"D1501" },
    "Hôte(sse) d'accueil magasin":          { min:12,   max:14,   default:12.5, rome:"M1601" },
    "Boulanger en GMS":                     { min:13,   max:17,   default:14.5, rome:"D1102" },
    "Charcutier-traiteur":                  { min:13,   max:18,   default:15, rome:"D1103" },
    "Fromager en GMS":                      { min:13,   max:17,   default:14.5, rome:"D1106" },
    "Poissonnier en GMS":                   { min:13,   max:18,   default:15, rome:"D1105" },
    "Boucher en GMS":                       { min:14,   max:19,   default:16, rome:"D1101" },
    "Vendeur en prêt-à-porter":             { min:12,   max:15,   default:13, rome:"D1214" },
    "Vendeur en bricolage":                 { min:12,   max:16,   default:13.5, rome:"D1212" },
    "Vendeur en électroménager":            { min:13,   max:17,   default:14.5, rome:"D1212" },
    "Chef de rayon alimentaire":            { min:15,   max:21,   default:17, rome:"D1502" },
    "Chef de rayon non-alimentaire":        { min:15,   max:21,   default:17, rome:"D1503" },
    "Responsable de secteur GMS":           { min:17,   max:24,   default:20, rome:"D1509" },
    "Responsable adjoint magasin":          { min:16,   max:23,   default:19, rome:"D1504" },
    "Directeur de magasin":                 { min:22,   max:35,   default:27, rome:"D1504" },
    "Conseiller jardinerie":                { min:12,   max:16,   default:13.5, rome:"D1209" },
    "Fleuriste en GMS":                     { min:12,   max:16,   default:13.5, rome:"D1209" },
    "Vendeur en parfumerie":                { min:12,   max:16,   default:13.5, rome:null },
    "Vendeur en sport":                     { min:12,   max:16,   default:13.5, rome:"D1211" },
    // Ajoutés le 21/08/2026.
    "Employé libre-service":                { min:11.5, max:13.5, default:12, rome:"D1507" },
    "Réassortisseur":                       { min:11.5, max:13.5, default:12, rome:"D1507" },
    "Chef de caisse":                       { min:14,   max:19,   default:16, rome:"D1508" },
    "Hôte(sse) service client / SAV":       { min:12.5, max:16,   default:13.5, rome:"D1408" },
    "Employé de station-service":           { min:11.5, max:14,   default:12.5, rome:null },
    "Vendeur en boulangerie-pâtisserie":    { min:12,   max:15,   default:13, rome:"D1106" },
    "Vendeur en librairie / papeterie":     { min:12,   max:15,   default:13, rome:null },
    "Vendeur en téléphonie":                { min:12,   max:16,   default:13.5, rome:"D1212" },
    "Vendeur en optique":                   { min:13,   max:18,   default:15, rome:"J1405" },
    "Agent de prévention des pertes (magasin)": { min:13, max:17, default:14.5, rome:"K2503" },
  },
  // ROME : K25 (sécurité, gardiennage), K13 (services à la personne), M16 (accueil, secrétariat),
  //        N41 (conduite), G12 (animation, sport), E12/L15 (image, régie), E1108 (traduction)
  divers:{
    "Employé polyvalent":                   { min:11.5, max:13.5, default:12, rome:null },
    "Aide à domicile":                      { min:11.5, max:14,   default:12, rome:"K1304" },
    "Coursier / Livreur":                   { min:12,   max:15,   default:13, rome:"N4105" },
    "Facteur":                              { min:12,   max:14,   default:12.5, rome:"N4105" },
    "Chauffeur livreur":                    { min:12,   max:16,   default:13.5, rome:"N4105" },
    "Hôte(sse) d'accueil":                 { min:12,   max:15,   default:12.5, rome:"M1601" },
    "Hôte(sse) d'événement":               { min:12,   max:15,   default:13, rome:"M1601" },
    "Animateur(trice) événementiel(le)":    { min:12,   max:16,   default:13.5, rome:"G1202" },
    "Agent de sécurité":                    { min:12,   max:16,   default:13.5, rome:"K2503" },
    "Agent de sûreté":                      { min:13,   max:17,   default:14.5, rome:"K2503" },
    "Gardien d'immeuble":                   { min:12,   max:15,   default:13, rome:"K2501" },
    "Standardiste":                         { min:12,   max:15,   default:13, rome:"M1601" },
    "Agent d'accueil":                      { min:12,   max:15,   default:12.5, rome:"M1601" },
    "Auxiliaire de vie":                    { min:12,   max:16,   default:13.5, rome:"K1302" },
    "Assistant(e) administratif(ve)":       { min:13,   max:17,   default:14, rome:"M1607" },
    "Secrétaire":                           { min:13,   max:17,   default:14.5, rome:"M1607" },
    "Chauffeur VTC":                        { min:14,   max:20,   default:16, rome:"N4102" },
    "Téléconseiller":                       { min:12,   max:15,   default:13, rome:"D1408" },
    "Éducateur sportif / Coach":            { min:14,   max:22,   default:17, rome:"G1204" },
    // Distingué du coach le 02/11/2026 (demande d'Alexandre) : le coach
    // travaille pour un particulier, une salle de sport ou une entreprise ;
    // l'intervenant sportif, pour un établissement scolaire, et l'école
    // primaire exige en plus un agrément de l'Éducation nationale.
    "Intervenant sportif en milieu scolaire": { min:15, max:25,   default:19, rome:"G1204" },
    "Agent de médiation":                   { min:13,   max:18,   default:15, rome:"K1204" },
    "Photographe événementiel":             { min:16,   max:28,   default:21, rome:"E1201" },
    "Technicien son / lumière":             { min:15,   max:25,   default:19, rome:"L1508" },
    // Ajoutés le 21/08/2026. Volontairement écartés : les métiers du bâtiment
    // (électricien, plombier, couvreur), qui relèvent de la garantie décennale
    // et d'assurances que la RC Pro demandée à l'inscription ne couvre pas, et
    // les professions de santé réglementées (aide-soignant, auxiliaire de
    // puériculture), dont l'exercice suppose un diplôme d'État que la
    // plateforme ne vérifie pas.
    "Agent de sécurité incendie SSIAP 1":   { min:13.5, max:17,   default:15, rome:"K2503" },
    "Agent de sécurité incendie SSIAP 2":   { min:16,   max:21,   default:18, rome:"K2503" },
    "Agent cynophile de sécurité":          { min:15,   max:20,   default:17, rome:"K2503" },
    "Maître-nageur sauveteur (BNSSA)":      { min:14,   max:20,   default:16, rome:"G1204" },
    "Animateur périscolaire (BAFA)":        { min:12,   max:15,   default:13, rome:"G1202" },
    "Chauffeur poids lourd (permis C)":     { min:14,   max:19,   default:16, rome:"N4101" },
    "Chauffeur de bus / autocar":           { min:14,   max:19,   default:16, rome:"N4103" },
    "Déménageur":                           { min:12.5, max:16,   default:13.5, rome:"N1102" },
    "Jardinier / Paysagiste":               { min:13,   max:18,   default:15, rome:"A1203" },
    "Agent d'entretien du bâtiment":        { min:14,   max:19,   default:16, rome:"I1203" },
    "Régisseur événementiel":               { min:17,   max:26,   default:21, rome:"L1509" },
    "Hôte(sse) bilingue salon":             { min:13,   max:17,   default:14.5, rome:"M1601" },
    "Community manager":                    { min:16,   max:26,   default:20, rome:null },
    "Interprète / Traducteur":              { min:20,   max:35,   default:26, rome:"E1108" },
    // Enseignement et formation — ajoutés le 03/09/2026.
    //
    // « Professeur » ne renvoyait aucun résultat, ni « enseignant », ni
    // « formateur », ni « soutien scolaire ». C'est pourtant l'une des
    // activités les plus exercées en micro-entreprise.
    //
    // Ce qui est proposé ici, ce sont des COURS et des FORMATIONS vendus comme
    // prestation de services — pas un poste d'enseignant. Le poste d'enseignant
    // d'un établissement scolaire relève de l'Éducation nationale et ne se
    // commande pas à l'heure sur une plateforme. Seule exception, décidée le
    // 02/11/2026 : l'INTERVENANT sportif extérieur, que les établissements
    // font venir pour des séances (« Intervenant sportif en milieu scolaire »).
    //
    // Une réserve à connaître : la FORMATION PROFESSIONNELLE CONTINUE (celle
    // financée par un OPCO, un employeur ou le CPF) suppose un numéro de
    // déclaration d'activité obtenu auprès de la DREETS. Un formateur qui n'en
    // a pas peut former, mais pas facturer au titre de la formation
    // professionnelle. La plateforme ne vérifie pas ce numéro : c'est au
    // prestataire de s'y conformer, comme pour tout agrément.
    "Professeur particulier / Soutien scolaire": { min:18, max:32, default:22, rome:"K2107" },
    "Professeur de langues":                { min:18,   max:34,   default:24, rome:"K2107" },
    "Professeur de musique":                { min:18,   max:35,   default:25, rome:"K2105" },
    "Formateur professionnel":              { min:22,   max:45,   default:30, rome:"K2111" },
    "Formateur bureautique / informatique": { min:22,   max:45,   default:30, rome:"K2111" },
    // Coiffure à domicile — ajouté le 11/09/2026. « Coiffeur » ne renvoyait
    // aucun résultat, alors que la coiffure à domicile est l'une des activités
    // les plus répandues en micro-entreprise.
    //
    // Deux réserves à connaître, qui tiennent au métier et non à la plateforme :
    //
    //   • la coiffure est une activité RÉGLEMENTÉE (loi du 23 mai 1946) :
    //     l'exercice suppose un CAP coiffure, ou un BP, ou trois ans de
    //     pratique professionnelle. La plateforme ne vérifie pas ce diplôme —
    //     comme elle ne vérifie ni le SSIAP ni le BAFA. C'est au prestataire de
    //     s'y conformer, et le document « Diplômes & certifications » de
    //     `DOCS_REQUIS` est l'endroit prévu pour le produire ;
    //   • ce qui est proposé est une prestation À DOMICILE ou en événement.
    //     Tenir un poste dans un salon relèverait d'une mise à disposition de
    //     personnel, exclue par l'article 4.1 des CGPS.
    // Fourchette relevée en septembre 2026 sur le marché de la coiffure à
    // domicile : coupe femme 20 à 45 € (médiane 31 €), coupe + brushing autour
    // de 37 €, coupe homme 18 à 45 €. Une prestation de ce type occupe à peu
    // près l'heure, déplacement compris — d'où une fourchette horaire proche
    // des prix à la prestation. Paris tire vers le haut, la province vers le bas.
    "Coiffeur(se) à domicile":              { min:25,   max:45,   default:35, rome:"D1202" },
    // Bien-être, danse et ongles — ajoutés le 02/11/2026 (demande d'Alexandre :
    // « distinguer les métiers au plus près, chacun avec le titre qui lui
    // correspond »). Chaque libellé est séparé là où LA RÈGLE change :
    //
    //   • modelage et ongles sont des soins esthétiques (loi n° 96-603, art. 16,
    //     modelages de confort ajoutés en 2005) : CAP ou 3 ans de pratique.
    //     Le massage THÉRAPEUTIQUE est réservé aux masseurs-kinésithérapeutes ;
    //     le libellé dit « bien-être » pour que personne ne s'y trompe ;
    //   • la danse classique, jazz et contemporaine exige le diplôme d'État
    //     (code de l'éducation, art. L362-1) — les autres styles non : d'où
    //     deux métiers ;
    //   • le Pilates est une activité physique, donc la carte d'éducateur
    //     sportif ; le yoga, dont le statut n'est pas tranché, porte une note.
    // Tarifs relevés sur le marché des indépendants à domicile, à l'heure.
    "Praticien(ne) en modelage bien-être":  { min:25,   max:50,   default:35, rome:"D1208" },
    "Prothésiste ongulaire / Manucure":     { min:20,   max:40,   default:28, rome:"D1208" },
    "Professeur de danse classique, jazz ou contemporaine": { min:20, max:40, default:28, rome:"K2105" },
    "Professeur de danse (autres styles)":  { min:18,   max:38,   default:25, rome:"K2105" },
    "Professeur de Pilates":                { min:20,   max:45,   default:30, rome:"G1204" },
    "Professeur de yoga":                   { min:20,   max:45,   default:30, rome:"G1204" },
    // Garde d'animaux — ajouté le 06/11/2026 (demande d'Alexandre). AU DOMICILE
    // DU PROPRIÉTAIRE seulement : promenade, visite, nourrir, garder chez lui.
    // Héberger l'animal chez soi (« pension ») est une autre activité,
    // réglementée — déclaration en préfecture, ACACED, locaux conformes (code
    // rural, art. L214-6-1) — que la plateforme ne propose pas : le libellé le
    // dit, et la note aussi. Tarif : une simple valeur de départ, que le
    // prestataire change librement.
    "Garde d'animaux / Promeneur de chiens (chez le propriétaire)": { min:12, max:16, default:13, rome:"A1501" },
    // Ajoutés le 09/11/2026 (décision d'Alexandre, sur l'étude du 06/11) :
    //   • la garde d'enfants, en DEUX métiers, là où la règle change : de
    //     3 ans et plus sans agrément ; de moins de 3 ans avec l'agrément
    //     « services à la personne » (code du travail, art. L7232-1). Chez
    //     les parents seulement : garder chez soi est le métier d'assistante
    //     maternelle (agrément de la PMI), que la plateforme ne propose pas ;
    //   • les petits travaux (« homme toutes mains ») : ni électricité, ni
    //     plomberie, ni gaz, ni bâtiment — la garantie décennale et la
    //     qualification du bâtiment restent hors de la plateforme ;
    //   • l'assistance informatique à domicile, sans diplôme ;
    //   • le maquillage, soin esthétique (loi n° 96-603, art. 16) : CAP
    //     esthétique ou 3 ans de pratique, comme l'esthéticienne.
    // Tarifs : une valeur de départ, que le prestataire change librement.
    "Garde d'enfants de 3 ans et plus / Baby-sitting (chez les parents)": { min:12, max:16, default:13, rome:"K1303" },
    "Garde d'enfants de moins de 3 ans (agrément)": { min:13, max:18, default:14.5, rome:"K1303" },
    "Petits travaux de bricolage (montage de meubles, fixations)": { min:18, max:35, default:25, rome:"I1203" },
    "Assistance informatique à domicile": { min:20, max:40, default:28, rome:"I1401" },
    "Maquilleur(se) (mariage, événement)": { min:25, max:50, default:35, rome:"D1208" },
  },
};

// ═══════════════════════════════════════════════════════════════════════════
// Chercher un métier écrit en écriture inclusive
// ═══════════════════════════════════════════════════════════════════════════
//
// Vingt métiers portent une terminaison entre parenthèses : « Gouvernant(e)
// d'étage », « Hôte(sse) de caisse », « Serveur(se) », « Caissier(ère)
// principal(e) », « Animateur(trice) événementiel(le) »…
//
// Une recherche par `includes` sur le libellé brut ne trouve alors NI l'une ni
// l'autre des deux formes réellement tapées :
//
//   « gouvernante »  → 0 résultat   (le libellé contient « gouvernant(e) »)
//   « hotesse »      → 0 résultat
//   « serveuse »     → 0 résultat
//
// C'est-à-dire, très exactement, la façon dont ces métiers se nomment le plus
// souvent. Constaté le 28/08/2026 en cherchant pourquoi « gouvernante »
// paraissait absente du catalogue : elle y était depuis toujours, illisible.
//
// `motsCherchables` produit donc un texte de recherche qui contient les DEUX
// formes, sans accents, et `correspondRecherche` compare terme à terme — de
// sorte que « gouvernante etage » comme « gouvernant d'étage » aboutissent.

// Terminaisons féminines des noms de métier, ramenées au masculin.
//
// Les parenthèses ne règlent que les libellés qui en portent. Restent tous les
// autres, écrits au masculin seul : « Vendeur en restauration », « Coiffeur »,
// « Chauffeur livreur ». Une femme qui tape « vendeuse » ne trouvait rien.
//
// Le repliement s'applique des DEUX côtés — au libellé comme à la recherche —
// si bien qu'il ne peut pas créer d'écart : il rapproche, il n'invente pas.
const TERMINAISONS_FEMININES = [
  [/ienne$/, "ien"],    // esthéticienne → esthéticien (06/11/2026 : ne trouvait rien)
  [/trice$/, "teur"],   // animatrice  → animateur
  [/euse$/,  "eur"],    // vendeuse    → vendeur
  [/eure$/,  "eur"],    // professeure → professeur
  [/iere$/,  "ier"],    // caissiere   → caissier
  [/ere$/,   "er"],     // lingere     → linger
  [/ive$/,   "if"],     // administrative → administratif — « -ive » seulement :
                        // « -ve » repliait « cave » en « caf » (la cafétéria),
                        // « gouve » en « gouf » (08/11/2026)
];

const replierGenre = (mot) => {
  for (const [motif, remplacement] of TERMINAISONS_FEMININES) {
    if (motif.test(mot)) return mot.replace(motif, remplacement);
  }
  return mot;
};

/**
 * Minuscules, sans accent, ponctuation ramenée à des espaces, terminaisons
 * féminines repliées au masculin.
 */
export function normaliserTexte(t) {
  return normaliserSansGenre(t).split(" ").filter(Boolean).map(replierGenre).join(" ");
}

/** Comme normaliserTexte, sans replier les terminaisons féminines. */
function normaliserSansGenre(t) {
  return String(t || "")
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Le texte sur lequel chercher un libellé : toutes ses formes plausibles.
 *
 * La terminaison entre parenthèses ne s'ajoute pas toujours au radical, elle
 * en remplace parfois la fin :
 *
 *   Gouvernant(e)   → Gouvernant + e        = Gouvernante     (ajout)
 *   Hôte(sse)       → Hôte + sse            = Hôtesse         (ajout)
 *   Serveur(se)     → Serveu | r + se       = Serveuse        (remplace 1)
 *   Caissier(ère)   → Caissi | er + ère     = Caissière       (remplace 1)
 *   Animateur(trice)→ Anima | teur + trice  = Animatrice      (remplace 4)
 *
 * Aucune règle simple ne les couvre toutes. On produit donc l'ajout ET les
 * remplacements des une à quatre dernières lettres : les formes inexistantes
 * ainsi générées ne gênent personne, elles ne font qu'allonger le texte de
 * recherche — alors qu'une forme manquante rend un métier introuvable.
 */
export function motsCherchables(libelle, normaliser = normaliserTexte) {
  const brut = String(libelle || "");
  if (!brut.includes("(")) return normaliser(brut);

  // Chaque parenthèse est développée indépendamment, sur la base du libellé
  // débarrassé de toutes les autres : un libellé en portant deux — « Caissier
  // (ère) principal(e) » — donne ainsi les deux mots féminins.
  const sansToutes = brut.replace(/\([^)]*\)/g, "");
  // Le libellé brut n'y figure pas : « Animateur(trice) » y laissait traîner
  // le morceau « trice », et « tri » trouvait l'animateur (07/11/2026).
  const formes = new Set([sansToutes]);

  const parentheses = brut.match(/\(([^)]*)\)/g) || [];
  for (const p of parentheses) {
    const contenu = p.slice(1, -1);
    if (!contenu) continue;
    const avant = brut.slice(0, brut.indexOf(p)).replace(/\([^)]*\)/g, "");
    const apres = brut.slice(brut.indexOf(p) + p.length).replace(/\([^)]*\)/g, "");
    for (let coupe = 0; coupe <= 4; coupe++) {
      // Jamais tout le radical : « Hôte(sse) » aurait donné la forme
      // « sse de caisse », et « sse » trouvait tous les hôtes (08/11/2026).
      if (coupe >= avant.trim().length) break;
      formes.add(avant.slice(0, avant.length - coupe) + contenu + apres);
    }
  }
  return [...new Set([...formes].map(normaliser))].filter(Boolean).join(" ");
}

// ── Les mots que les gens tapent, et qui ne sont pas ceux du catalogue ─────
//
// L'écriture inclusive réglée, il reste un écart plus banal : l'appellation
// courante n'est pas toujours le libellé officiel. « Femme de ménage » — le
// terme le plus employé du premier secteur de la plateforme — ne renvoyait
// AUCUN résultat, pas plus qu'« enseignant » ou « vigile ».
//
// Ces alias ne sont pas des à-peu-près : chacun désigne le même métier que le
// libellé auquel il est rattaché. On rapproche, on n'élargit pas. Un mot dont
// le métier n'existe pas au catalogue — « plombier », « serrurier » — reste
// volontairement sans résultat : mieux vaut ne rien trouver que d'être envoyé
// vers autre chose.
const ALIAS_METIERS = {
  "Agent de propreté":        ["femme de ménage", "homme de ménage", "ménage", "nettoyage"],
  "Agent d'entretien des bureaux": ["femme de ménage bureaux", "ménage bureaux"],
  "Agent de sécurité":        ["vigile", "videur"],
  "Professeur particulier / Soutien scolaire": ["enseignant", "instituteur", "cours particuliers", "prof", "maths", "mathematiques", "aide aux devoirs"],
  // « coiffeuse » est déjà trouvé par la normalisation des terminaisons
  // (euse → eur). « coiffure » et « barbier », non : ce sont pourtant les mots
  // que les gens tapent. On rapproche, on n'élargit pas — « esthéticienne » et
  // « manucure » mènent à leur propre métier, jamais au coiffeur ;
  // « maquilleuse », absente du catalogue, reste sans résultat.
  "Coiffeur(se) à domicile":  ["coiffure", "barbier", "coiffeur a domicile"],
  // Le sport, en deux métiers distincts (02/11/2026) : l'école d'un côté, le
  // particulier, la salle et l'entreprise de l'autre.
  "Intervenant sportif en milieu scolaire": ["prof de sport", "professeur de sport", "professeur d'eps", "prof d'eps", "eps", "sport scolaire"],
  "Éducateur sportif / Coach": ["coach sportif", "preparateur physique", "personal trainer", "salle de sport"],
  // Bien-être, danse (02/11/2026). « massage » mène au modelage bien-être, pas
  // à un kinésithérapeute, que le catalogue n'a pas — et le libellé le dit.
  "Praticien(ne) en modelage bien-être": ["masseur", "massage", "modelage"],
  "Prothésiste ongulaire / Manucure": ["ongles", "pose d'ongles", "onglerie", "manucure a domicile"],
  "Professeur de danse (autres styles)": ["hip hop", "salsa", "bachata", "danse orientale", "danse de salon", "kizomba", "zumba"],
  "Professeur de Pilates": ["pilate"],
  // Relevés le 06/11/2026 : des mots courants qui ne trouvaient rien, alors
  // que le métier existe. « Surveillant » n'est pas repris seul : il désigne
  // d'abord le surveillant d'école, que le catalogue n'a pas.
  "Agent cynophile de sécurité": ["maitre chien"],
  "Aide à domicile": ["aide menagere"],
  "Auxiliaire de vie": ["garde malade"],
  "Professeur de langues": ["anglais", "espagnol", "allemand", "italien", "cours de langue"],
  "Professeur de musique": ["piano", "guitare", "violon", "solfege", "batterie"],
  "Inventoriste": ["inventaire"],
  "Inventoriste logistique": ["inventaire"],
  "Employé de rayon": ["mise en rayon"],
  "Déménageur": ["demenagement"],
  "Agent de blanchisserie / Repasseur": ["repassage"],
  "Agent de médiation": ["mediateur"],
  "Maître-nageur sauveteur (BNSSA)": ["baignade"],
  "Agent de restauration scolaire": ["cantine", "dame de cantine"],
  "Télévendeur": ["telemarketing", "teleprospection"],
  // 09/11/2026. « nounou » et « baby-sitter » mènent aux deux gardes
  // d'enfants : c'est l'âge de l'enfant qui sépare les deux métiers.
  "Garde d'enfants de 3 ans et plus / Baby-sitting (chez les parents)": ["baby sitter", "babysitter", "baby sitting", "babysitting", "nounou", "garde d'enfant", "garde d'enfants", "sortie d'ecole"],
  "Garde d'enfants de moins de 3 ans (agrément)": ["nounou", "garde d'enfant", "garde d'enfants", "garde de bebe", "baby sitter", "babysitter"],
  "Petits travaux de bricolage (montage de meubles, fixations)": ["bricolage", "bricoleur", "homme toutes mains", "homme a tout faire", "montage de meubles", "petits travaux"],
  "Assistance informatique à domicile": ["depannage informatique", "aide informatique", "informatique a domicile"],
  "Maquilleur(se) (mariage, événement)": ["maquillage", "maquillage mariee", "make up"],
  "Garde d'animaux / Promeneur de chiens (chez le propriétaire)": ["dog sitter", "dogsitter", "pet sitter", "petsitter", "garde de chien", "garde de chat", "garde d'animaux", "promeneur", "promenade de chien", "chat sitter"],
};

// Un mot tapé doit commencer un mot du libellé : « chat » trouvait la danse
// par « baChATa », « sport » le planificateur par « tranSPORT », « ménage »
// le déménageur et l'électroménager (06/11/2026). La saisie en cours
// (« gouv », « prép ») marche toujours, puisqu'elle commence un mot.
// Seule exception, un mot long, qui peut se trouver au cœur d'un mot composé
// sans risque de hasard : « conseiller » → téléconseiller, « nettoyage » →
// bionettoyage, « scolaire » → périscolaire.
const MOT_INTERIEUR_MIN = 7;
//
// Et un mot en cours de frappe se compare AUSSI tel quel, sans repliement du
// féminin : « gouve » devenait « gouf » (règle -ve → -f), « serve » « serf »,
// « praticienn » ne trouvait plus rien — la liste se vidait au milieu de
// « gouvernante » (relecture du 07/11/2026).

/**
 * Le libellé répond-il à cette recherche ? Chaque mot tapé doit COMMENCER un
 * mot du libellé ou d'un alias (sauf un mot d'au moins MOT_INTERIEUR_MIN
 * lettres, qui peut se trouver au cœur d'un mot composé), dans n'importe quel
 * ordre — « etage gouvernante » fonctionne. Chaque mot est essayé replié au
 * masculin et tel quel. Une recherche vide accepte tout : c'est à l'appelant
 * de ne pas filtrer.
 */
// Le texte de recherche d'un libellé ne dépend que du libellé : calculé une
// fois, et non à chaque frappe pour chacun des métiers (08/11/2026).
const FOINS = new Map();
function foinDe(libelle) {
  if (!FOINS.has(libelle)) {
    const aliasListe = ALIAS_METIERS[libelle] || [];
    FOINS.set(libelle, ` ${[motsCherchables(libelle), motsCherchables(libelle, normaliserSansGenre),
      ...aliasListe.map(normaliserTexte), ...aliasListe.map(normaliserSansGenre)].filter(Boolean).join(" ")}`);
  }
  return FOINS.get(libelle);
}

export function correspondRecherche(libelle, recherche) {
  const bruts = normaliserSansGenre(recherche).split(" ").filter(Boolean);
  if (bruts.length === 0) return true;
  const foin = foinDe(libelle);
  const trouve = (t) => foin.includes(` ${t}`) || (t.length >= MOT_INTERIEUR_MIN && foin.includes(t));
  // `b + "e"` : le féminin à une lettre de sa fin — « esthéticienn »,
  // « vendeus » — se replie déjà sur le masculin. Pas pour « -ive » : « liv »
  // serait devenu « lif » et aurait trouvé le liftier.
  const fini = (b) => { const f = `${b}e`, p = replierGenre(f); return p !== f && !f.endsWith("ive") ? p : null; };
  return bruts.every(b => trouve(b) || trouve(replierGenre(b)) || (fini(b) !== null && trouve(fini(b))));
}


/**
 * Les métiers d'un prestataire — TOUS ses métiers.
 *
 * `secteur` et `metier`, au premier niveau du profil, ne sont que la PREMIÈRE
 * entrée de `metiers_list` (voir `auth.jsx`). Filtrer ou compter dessus fait
 * disparaître un prestataire dont le métier cherché est le deuxième — or il en
 * déclare couramment trois ou quatre. Un cariste qui fait aussi de la propreté
 * était invisible dans la propreté : une réservation perdue, sans trace.
 *
 * Les entrées de `metiers_list` portent `sector`, en anglais, tandis que le
 * champ de premier niveau s'appelle `secteur` : les deux sont acceptées.
 */
export function metiersDuProfil(p) {
  const liste = Array.isArray(p?.metiers_list) ? p.metiers_list : [];
  const entrees = liste
    .map(m => (typeof m === "string"
      ? { secteur: null, metier: m }
      : { secteur: m?.sector || m?.secteur || null, metier: m?.metier || null }))
    .filter(e => e.secteur || e.metier);
  // Profils antérieurs à `metiers_list` : on retombe sur les champs uniques.
  if (entrees.length === 0) {
    const secteur = p?.secteur || p?.sector || null;
    const metier  = p?.metier  || p?.jobTitle || null;
    if (secteur || metier) entrees.push({ secteur, metier });
  }
  return entrees;
}

/**
 * Les taux horaires NETS d'un prestataire (ce qu'il encaisse), pour le secteur
 * et le métier filtrés — « tous » par défaut (back-office, 14/12/2026).
 *
 * Chaque entrée de `metiers_list` porte son propre `tarifNet` : une femme de
 * chambre à 13 €/h peut être aussi plongeuse à 11 €/h. Filtrer sur
 * `tarif_net` seul, qui n'est que celui du premier métier, ferait sortir ou
 * entrer quelqu'un sur le prix d'un autre métier. `tarif_net` ne sert que pour
 * le métier principal absent de la liste (profils anciens).
 */
export function tarifsDuProfil(p, { secteur = "all", metier = "all" } = {}) {
  const brute = Array.isArray(p?.metiers_list) ? p.metiers_list : [];
  // Un libellé en texte (profils anciens, `metiersDuProfil` les lit aussi) est
  // une entrée sans taux propre : il garde son rang, et `tarif_net` lui revient
  // s'il est le premier — les écarter vidait le filtre pour ces profils
  // (relecture du 19/12/2026).
  const entrees = brute
    .map((m, rang) => typeof m === "string"
      ? { rang, secteur: null, metier: m, tarif: NaN }
      : (m && typeof m === "object"
        ? { rang, secteur: m.sector || m.secteur || null, metier: m.metier || null, tarif: Number(m.tarifNet ?? m.tarif_net) }
        : null))
    .filter(Boolean);
  const principal = p?.metier || p?.jobTitle || null;
  // `tarif_net` est le taux du PREMIER métier de la liste : celui que
  // facturent l'attribution et la liste des clients, que l'écran du dossier
  // recopie depuis `metiers_list[0]` et que modifie « Modifier profil » au
  // back-office — sans toucher `metiers_list`. Lire `tarifNet` filtrait sur un
  // taux périmé après une correction (relecture du 16/12/2026). Et ce n'est
  // pas forcément le taux de `metier` : le dossier ne met à jour que `secteur`
  // et `tarif_net`, `metier` garde le choix de l'inscription (relecture du 17/12/2026 ;
  // le dossier le met à jour depuis le 18/12/2026). Le premier de la liste BRUTE :
  // un libellé en texte en tête n'a pas de taux, `tarif_net` ne passe pas au suivant.
  const tarifPrincipal = Number(p?.tarif_net);
  if (entrees.length > 0) {
    const premier = entrees.find(e => e.rang === 0);
    if (premier && Number.isFinite(tarifPrincipal) && tarifPrincipal > 0) premier.tarif = tarifPrincipal;
  } else if (principal || p?.secteur) {
    entrees.push({ secteur: p?.secteur || p?.sector || null, metier: principal, tarif: tarifPrincipal });
  }
  return entrees
    .filter(e => (secteur === "all" || e.secteur === secteur) && (metier === "all" || e.metier === metier))
    .map(e => e.tarif)
    .filter(t => Number.isFinite(t) && t > 0);
}

/** Lit un montant saisi (« 12,5 », « 14 », vide) : un nombre, ou null si vide ou illisible. */
export function lireMontantSaisi(v) {
  const t = String(v ?? "").trim().replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/**
 * Le prestataire a-t-il, pour le secteur et le métier filtrés, un taux horaire
 * net compris entre `min` et `max` (bornes incluses, chacune facultative) ?
 * Sans borne, tout le monde passe ; avec une borne, un compte sans taux pour
 * ce métier — un client, notamment — ne passe pas.
 */
export function tarifDansFourchette(p, min, max, filtres = {}) {
  const bas = lireMontantSaisi(min), haut = lireMontantSaisi(max);
  if (bas === null && haut === null) return true;
  return tarifsDuProfil(p, filtres).some(t => (bas === null || t >= bas) && (haut === null || t <= haut));
}

/** Regrouper « Paris », « paris » et « PARIS » sous une seule entrée. */
export function cleVille(v) { return normaliserTexte(v); }

export const METIERS = Object.fromEntries(
  Object.entries(METIERS_TARIFS).map(([k,v]) => [k, Object.keys(v)])
);

// tarifNet = ce que le prestataire encaisse
// hourlyRate = prix affiché au CLIENT (tarifNet × (1+marge)) — jamais montré au prestataire

// ═══════════════════════════════════════════════════════════════════════════
// LES FAUX PARCOURS PROFESSIONNELS ONT ÉTÉ SUPPRIMÉS — 24/08/2026
// ═══════════════════════════════════════════════════════════════════════════
//
// `CV_DATA` contenait treize parcours entièrement inventés — « Thomas Saumur,
// Cariste Polyvalent chez Amazon Logistique France 2021-2025 », « Agent
// Logistique chez DHL Supply Chain », « Préparateur de commandes chez Carrefour
// Supply » — attribués à des personnes nommées, chez des entreprises réelles,
// avec des périodes et des responsabilités précises.
//
// Ils ne s'affichaient plus : la table était indexée par des identifiants
// NUMÉRIQUES (1, 61…) alors que les prestataires portent des UUID, si bien que
// `CV_DATA[p.id]` valait toujours `undefined`. Du code mort, donc — mais du
// code mort qui fabriquait des références professionnelles vérifiables et
// fausses, à un clic d'une remise en service accidentelle.
//
// Sur une plateforme dont l'argument est « profils vérifiés », c'est
// exactement ce qu'il ne faut pas avoir dans le dépôt.
//
// Les parcours réels vivent dans `profiles.cv`, renseigné par le prestataire
// lui-même. Les écrans lisent désormais `p.cv` et rien d'autre : sans parcours
// saisi, ils n'en affichent aucun.

// Les qualifications obligatoires vivent dans `api/_qualifications.js` : le
// back-office refuse d'ouvrir l'accès aux prestations sans le justificatif, et
// cette règle-là s'applique côté serveur. Une copie ici aurait divergé.
export { QUALIFICATIONS_OBLIGATOIRES, qualificationRequise, qualificationsPour, NOTES_METIERS, noteMetier, casierExige } from "../../api/_qualifications.js";

// `DOCS_REQUIS` et `docsRequisPour()` vivent dans `api/_documents.js` : le
// serveur en a besoin pour dire, dans le courriel de validation, exactement ce
// qu'il attend — et pour refuser d'ouvrir l'accès sans. Une copie ici aurait
// divergé, et les libellés y étaient déjà en double.
export { DOCS_REQUIS, docsRequisPour } from "../../api/_documents.js";

export const DOCS_REQUIS_CLIENT_PRO = [
  { id:"kbis",      label:"Extrait KBIS / Sirene",                icon:"🏢", required:true, info:"Justificatif d'existence légale de votre société" },
  { id:"rib",       label:"RIB de l'entreprise",                  icon:"🏦", required:true, info:"Coordonnées bancaires de la société pour la facturation" },
  { id:"cni",       label:"CNI / Passeport du gérant",            icon:"🪪", required:true, info:"Pièce d'identité en cours de validité du représentant légal" },
  { id:"tva",       label:"Attestation TVA intracommunautaire",   icon:"📋", required:true, info:"Numéro de TVA intracommunautaire de la société (si applicable)" },
];

export const JOURS=["Lundi","Mardi","Mercredi","Jeudi","Vendredi","Samedi","Dimanche"];
export const PLAGES=["Matin (6h-13h)","Après-midi (13h-20h)","Soir/Nuit (20h-6h)"];
export const NIVEAUX=["Débutant","Confirmé","Expert"];

// ═══════════════════════════════════════════════════════════════════════════
// Niveau et expérience : par MÉTIER, pas par personne
// ═══════════════════════════════════════════════════════════════════════════
//
// L'inscription demandait « votre niveau général » et « vos années
// d'expérience » une seule fois, pour tout le compte — alors qu'un prestataire
// déclare plusieurs métiers. Quelqu'un qui a huit ans comme agent de propreté
// et six mois comme employé de rayon devait choisir un chiffre pour les deux :
// soit il se sous-vend sur son vrai métier, soit il surestime l'autre. Dans les
// deux cas le client lit une information fausse, et c'est sur cette
// information qu'il choisit.
//
// Le niveau et l'expérience sont donc portés par chaque entrée de
// `metiers_list`. Les champs globaux `niveau` et `experience_ans` restent en
// base — le catalogue, le profil public et le back-office les lisent — mais ils
// sont désormais DÉRIVÉS et non plus saisis : le plus haut niveau et la plus
// longue expérience déclarés. Une valeur dérivée ne peut pas contredire le
// détail dont elle est tirée.

/** Le plus élevé des niveaux déclarés. « Confirmé » à défaut de tout. */
export function niveauGlobal(metiersList) {
  const rang = (n) => Math.max(0, NIVEAUX.indexOf(n));
  const liste = Array.isArray(metiersList) ? metiersList : [];
  if (liste.length === 0) return "Confirmé";
  return liste.reduce((meilleur, m) => (rang(m?.niveau) > rang(meilleur) ? m.niveau : meilleur), NIVEAUX[0]);
}

/** La plus longue expérience déclarée, en années. */
export function experienceGlobale(metiersList) {
  const liste = Array.isArray(metiersList) ? metiersList : [];
  return liste.reduce((max, m) => Math.max(max, Number(m?.experienceAns) || 0), 0);
}
export const LANGUES_LIST=["Français","Anglais","Espagnol","Arabe","Portugais","Allemand","Italien","Mandarin"];

export const COMPETENCES_PAR_SECTEUR = {
  proprete:    ["Nettoyage bureaux","Nettoyage industriel","Désinfection","Lavage vitres","Sols spéciaux","Monobrosse","Autolaveuse","Karcher haute pression","HACCP","Tri sélectif","Produits chimiques","EPI","ISO 9001","QHSE","Audit propreté"],
  logistique:  ["CACES 1","CACES 3","CACES 5","CACES R489","Prépa commandes","Commandes vocales","Gestion de stock","WMS","SAP WM","Scan code-barres","Palettisation","Réception/Expédition","Contrôle qualité","EDI","Inventaire tournant"],
  hotellerie:  ["Opera PMS","Fidelio","Check-in/out","Réservations","Conciergerie","Accueil VIP","Service buffet","Gestion réclamations","Yield management","Upselling","Revenue management","Protocole hôtelier","Langues étrangères","Room service","Facturation"],
  restauration:["Service en salle","Prise de commande","HACCP","Cuisine française","Cuisine italienne","Cuisine asiatique","Cuissons","Pâtisserie","Sommellerie","Cocktails","Latte art","Caisse","Accueil clientèle","Gestion de cave","Découpe de viande"],
  commercial:  ["Prospection B2B","Prospection B2C","CRM","Salesforce","HubSpot","Closing","Négociation","Upselling","Cross-selling","Cold calling","LinkedIn","Phoning","Account management","Gestion portefeuille","Reporting"],
  distribution:["Encaissement","Mise en rayon","Gestion DLC/DDM","Facing","PLV","Inventaire","Gestion de rayon","Réception livraisons","Boucherie","Boulangerie","Poissonnerie","Fromage","Charcuterie","SAV","Click & Collect"],
  divers:      ["CQP APS","Surveillance vidéo","Contrôle accès","Ronde de sécurité","Permis B","VTC","Animation événements","Bureautique","Word/Excel","Standard téléphonique","Accueil physique","Aide à la personne","Conduite accompagnée","Livraison","BAFA"],
};

export const COMPETENCES_PAR_METIER = {
  // ── Propreté ──
  "Agent de propreté":                    ["Nettoyage bureaux","Désinfection","Produits d'entretien","EPI","Tri sélectif","Aspiration","Lavage sols","Protocole hygiène","HACCP"],
  "Agent de propreté et d'hygiène":       ["Désinfection","HACCP","Produits biocides","EPI","Nettoyage sanitaires","Traçabilité hygiène","Protocole ISO"],
  "Agent d'entretien des bureaux":        ["Nettoyage bureaux","Aspiration","Lavage sols","Dépoussiérage","Vidage poubelles","Respect des espaces de travail"],
  "Agent de nettoyage industriel":        ["Nettoyage industriel","Monobrosse","Autolaveuse","Produits chimiques","EPI","QHSE","Sécurité machines"],
  "Agent multiservice":                   ["Nettoyage","Petite maintenance","Manutention légère","Accueil","Polyvalence","Entretien espaces verts"],
  "Technicien de surface":                ["Monobrosse","Autolaveuse","Sols spéciaux","Moquette","Cristallisation","Vitrification","Cire"],
  "Laveur de vitres":                     ["Lavage vitres","Perche télescopique","Nacelle","PEMP","Sécurité en hauteur","Karcher","Raclette pro"],
  "Nettoyeur haute pression":             ["Karcher haute pression","Dégraissage","Toiture","Façades","Gouttières","EPI","Eau chaude"],
  "Opérateur de machines de nettoyage":   ["Autolaveuse","Monobrosse","Balayeuse","Aspiro-brosseur","CACES optionnel","Maintenance 1er niveau"],
  "Chef d'équipe propreté":               ["Management équipe","Plannings","Contrôle qualité","Formation agents","Commande produits","QHSE","Reporting"],
  "Chef de chantier propreté":            ["Gestion de chantier","Multi-sites","QHSE","Audit propreté","ISO 9001","Management","Appels d'offres"],
  // ── Logistique ──
  "Manutentionnaire":                     ["Manutention manuelle","Charges lourdes","Palettisation","Filmage palette","Scan","EPI","Sécurité entrepôt"],
  "Préparateur de commandes":             ["Prépa commandes","Scan code-barres","Commandes vocales","Palettisation","Gestion de stock","WMS","Inventaire"],
  "Préparateur de commandes vocales":     ["Commandes vocales","Scan","Palettisation","WMS","Inventaire tournant","Gestion emplacements"],
  "Agent de quai":                        ["Réception/Expédition","Contrôle BL","Filmage","Transpalette","CACES 1","Chargement/Déchargement"],
  "Cariste CACES 1":                      ["CACES 1","Prépa commandes","Scan","Palettisation","Gestion de stock","Filmage palette","Entrepôt grande hauteur"],
  "Cariste CACES 3":                      ["CACES 3","Magasinage","Chargement/Déchargement","WMS","Gestion emplacements","SAP WM"],
  "Cariste CACES 5":                      ["CACES 5","Grande hauteur","Gestion stocks spécialisés","CACES R489","Entrepôt froid"],
  "Gestionnaire de stocks":               ["WMS","SAP WM","EDI","Inventaire tournant","Gestion entrées/sorties","Réapprovisionnement","Reporting stocks"],
  "Coordinateur logistique":              ["Coordination flux","Transport","EDI","SAP","Gestion fournisseurs","KPIs logistique","Excel avancé"],
  "Chef d'équipe logistique":             ["Management équipe","Plannings","Sécurité entrepôt","KPIs","WMS","Formation caristes","Reporting"],
  // ── Hôtellerie ──
  "Femme/Valet de chambre":               ["Nettoyage de chambre","Protocole de chambre","Literie","Gestion du chariot","Produits d'entretien hôteliers","Contrôle minibar","Rapport de ronde","Courtoisie client"],
  "Équipier polyvalent hôtellerie":       ["Polyvalence","Service chambre","Nettoyage","Manutention","Accueil ponctuel","Communication équipe"],
  "Bagagiste / Portier":                  ["Bagagerie","Accueil client","Protocole luxe","Service voiturier","Communication radio","Discrétion VIP"],
  "Voiturier":                            ["Conduite véhicules","Permis B","Stationnement","Protocole accueil","Discrétion","Service haut de gamme"],
  "Standardiste hôtelier":               ["Standard téléphonique","Opera PMS","Réservations","Filtrage d'appels","Langues étrangères","Gestion messagerie"],
  "Agent d'accueil hôtelier":            ["Accueil client","Check-in/out","Opera PMS","Langues étrangères","Facturation","Gestion réclamations"],
  "Réceptionniste":                       ["Check-in/out","Opera PMS","Fidelio","Facturation","Réservations","Gestion réclamations","Langues étrangères","Encaissement"],
  "Réceptionniste bilingue":              ["Check-in/out","Opera PMS","Fidelio","Anglais courant","Seconde langue","Facturation","Protocole luxe"],
  "Veilleur de nuit":                     ["Clôture de nuit","Night audit","Rapport de nuit","Gestion des urgences","Sécurité hôtel","Facturation","Check-in tardif"],
  "Night Auditor":                        ["Night audit","Clôture comptable","Opera PMS","Reporting direction","Gestion des urgences","Soldes de caisse"],
  "Concierge d'hôtel":                    ["Conciergerie","Réservations restaurants","Transferts VIP","Réseau prestataires","Langues étrangères","Protocole luxe","Bagagerie"],
  "Gouvernant(e) d'étage":               ["Management équipe","Contrôle qualité chambre","Plannings","Commande produits","Formation femmes de chambre","Protocole hôtelier"],
  "Responsable des étages":              ["Management","Audit qualité","Plannings multi-équipes","Gestion fournitures","QHSE","Recrutement"],
  "Chef de réception":                    ["Management réception","Opera PMS","Yield management","Formation équipe","Gestion plaintes","Reporting direction"],
  "Spa praticien / Esthéticien":         ["Soins corps","Soins visage","Massage","Épilation","Protocoles spa","Produits professionnels","Relation client premium"],
  "Animateur club enfants":              ["Animation enfants","BAFA","Jeux pédagogiques","Sécurité mineurs","Activités créatives","Communication parents"],
  // ── Restauration ──
  "Runner":                               ["Service en salle","Transport assiettes","Communication brigade","Dressage","Rapidité","Service à table"],
  "Plongeur":                             ["Plonge","Nettoyage cuisine","HACCP","Rangement vaisselle","Aide cuisine","EPI"],
  "Serveur(se)":                          ["Service en salle","Prise de commande","HACCP","Encaissement","Accueil clientèle","Upselling","Travail en brigade"],
  "Barman / Barmaid":                     ["Cocktails","Mixologie","Vins","Gestion bar","Caisse","Accueil client","Mise en place bar"],
  "Barista":                              ["Latte art","Espresso","Gestion machine","Café de spécialité","Accueil client","Mise en place"],
  "Commis de cuisine":                    ["Préparations préliminaires","Mise en place","HACCP","Aide chef de partie","Fiches techniques","Cuissons de base"],
  "Cuisinier":                            ["Cuissons","HACCP","Fiches techniques","Cuisine française","Travail en brigade","Gestion des déchets","Mise en place"],
  "Chef de partie":                       ["Management poste","Cuissons maîtrisées","HACCP","Fiches techniques","Gestion des stocks de poste","Formation commis"],
  "Pâtissier":                            ["Pâtisserie","Viennoiserie","Décoration","Entremets","Chocolaterie","Fiches techniques","HACCP"],
  "Pizzaïolo":                            ["Pétrissage","Cuisson four à bois","Étalage","Garnitures","HACCP","Gestion des stocks","Service rapide"],
  "Chef de cuisine":                      ["Management brigade","Création de cartes","Gestion des coûts","HACCP","Formation équipe","Commandes fournisseurs"],
  "Maître d'hôtel":                       ["Management salle","Protocole service","Vins et accords","Formation équipe","Gestion réservations","Relation clients VIP"],
  "Sommelier":                            ["Œnologie","Accords mets/vins","Gestion de cave","Service du vin","Conseil client","Commandes fournisseurs"],
  // ── Commercial ──
  "Conseiller de vente":                  ["Accueil client","Techniques de vente","Upselling","Caisse","Gestion stock rayon","Fidélisation","Connaissance produits"],
  "Télévendeur":                          ["Phoning","Argumentaire","CRM","Gestion objections","Closing téléphonique","Reporting","Quota"],
  "Commercial terrain":                   ["Prospection B2B","Closing","Négociation","CRM","Gestion portefeuille","Reporting","Permis B","Déplacements"],
  "Chargé de clientèle":                  ["Relation client","CRM","Gestion de compte","Upselling","Cross-selling","Reporting","SAV"],
  "Business developer":                   ["Prospection","Partenariats","Négociation","Closing","LinkedIn","Salesforce","HubSpot","Stratégie commerciale"],
  "Technico-commercial":                  ["Connaissance technique produit","Argumentation technique","Chiffrage","Devis","Closing","CRM","Démonstration"],
  // ── Distribution ──
  "Hôte(sse) de caisse":                 ["Encaissement","Accueil client","Gestion coffre","Programme fidélité","SAV caisse","Rapidité d'exécution"],
  "Employé libre-service":                ["Mise en rayon","Gestion DLC/DDM","Facing","Réception livraisons","Inventaire","PLV","Rotation des stocks"],
  "Responsable rayon":                    ["Gestion de rayon","Management équipe","Commandes","Inventaire","Objectifs CA","Formation employés","PLV"],
  "Boucher":                              ["Découpe de viande","Désossage","Ficelage","Respect chaîne du froid","Hygiène alimentaire","Relation client","Étiquetage"],
  "Boulanger":                            ["Pétrissage","Fermentation","Cuisson","Viennoiserie","HACCP","Gestion stocks","Normes sanitaires"],
  "Poissonnier-écailler":                 ["Découpe poisson","Écaillage","Levage de filets","Respect chaîne du froid","Connaissance produits marée","Traçabilité"],
  // ── Divers ──
  "Agent de sécurité":                    ["CQP APS","Surveillance vidéo","Contrôle accès","Ronde de sécurité","Gestion de crise","Main courante","SST"],
  "Hôte(sse) d'accueil":                 ["Accueil physique","Standard téléphonique","Orientation visiteurs","Gestion badges","Tenue professionnelle","Langues étrangères"],
  "Animateur événementiel":              ["Animation","Prise de parole","Gestion foule","Microphone","Dynamisme","Gestion du temps","BAFA"],
  "Garde d'enfants de 3 ans et plus / Baby-sitting (chez les parents)": ["Sortie d'école","Aide aux devoirs","Préparation du repas","Bain et coucher","Jeux et activités","Garde du soir","Mercredis et vacances"],
  "Garde d'enfants de moins de 3 ans (agrément)": ["Agrément SAP","Soins du nourrisson","Préparation des biberons","Change","Éveil","Sécurité domestique","Gestes de premiers secours"],
  "Petits travaux de bricolage (montage de meubles, fixations)": ["Montage de meubles","Fixations murales","Pose d'étagères","Changement d'ampoules","Petites réparations","Rideaux et tringles"],
  "Assistance informatique à domicile": ["Installation d'ordinateur","Box et Wi-Fi","Imprimante","Smartphone et tablette","Sauvegarde","Accompagnement des seniors"],
  "Maquilleur(se) (mariage, événement)": ["Maquillage mariée","Maquillage événementiel","Essai maquillage","Hygiène du matériel","Matériel personnel"],
  "Garde d'animaux / Promeneur de chiens (chez le propriétaire)": ["Promenade de chiens","Visites à domicile","Nourrir et abreuver","Garde de chats","Garde de chiens","Administration de médicaments prescrits","Nettoyage de litière","Arrosage et relève du courrier","Compte rendu au propriétaire"],
  "Coiffeur(se) à domicile":              ["CAP coiffure","Coupe homme","Coupe femme","Coupe enfant","Coloration","Mèches / balayage","Brushing","Coiffure de mariée","Barbe et rasage","Soins capillaires","Matériel personnel","Hygiène du matériel"],
  "Chauffeur VTC":                        ["Permis B","Carte VTC","Connaissance Paris","Discrétion","Anglais de base","Application VTC","Véhicule haut de gamme"],
};

export const PROVIDERS_CACHE_TTL = 3 * 60 * 1000; // 3 min

// ── LEAFLET MAP ───────────────────────────────────────────────────
export const FR_CITY_COORDS = {
  "paris":[48.8566,2.3522],"lyon":[45.7640,4.8357],"marseille":[43.2965,5.3698],
  "toulouse":[43.6047,1.4442],"nice":[43.7102,7.2620],"nantes":[47.2184,-1.5536],
  "montpellier":[43.6119,3.8772],"strasbourg":[48.5734,7.7521],"bordeaux":[44.8378,-0.5792],
  "lille":[50.6292,3.0573],"rennes":[48.1173,-1.6778],"reims":[49.2583,4.0317],
  "toulon":[43.1242,5.9280],"saint-etienne":[45.4397,4.3872],"grenoble":[45.1885,5.7245],
  "dijon":[47.3220,5.0415],"angers":[47.4784,-0.5632],"nimes":[43.8367,4.3601],
  "villeurbanne":[45.7676,4.8796],"le mans":[48.0061,0.1996],"aix-en-provence":[43.5297,5.4474],
  "clermont-ferrand":[45.7772,3.0870],"brest":[48.3905,-4.4860],"tours":[47.3941,0.6848],
  "amiens":[49.8941,2.2958],"limoges":[45.8315,1.2578],"metz":[49.1193,6.1757],"nancy":[48.6921,6.1844],
};

// « Comment avez-vous connu ALANE ? » — question facultative des deux
// inscriptions (01/10/2026). Sans elle, impossible de savoir quel canal amène
// quels prestataires : la propreté dominait les inscriptions sans qu'on puisse
// dire pourquoi. La valeur (l'identifiant, quelques caractères) est rangée dans
// `user_metadata.connu_par` — une valeur courte, comme l'exige CLAUDE.md §1.1.
// Ajouter une entrée ne pose aucun problème ; en RENOMMER une fausserait les
// comptes déjà faits : garder l'identifiant, changer seulement le libellé.
export const SOURCES_CONNAISSANCE = [
  { id:"proche",          label:"Un proche, un collègue" },
  { id:"reseaux_sociaux", label:"Réseaux sociaux (TikTok, Instagram, Facebook…)" },
  { id:"recherche",       label:"Recherche sur Internet" },
  { id:"publicite",       label:"Une publicité" },
  { id:"formation",       label:"École, centre de formation" },
  { id:"evenement",       label:"Salon, événement" },
  { id:"contact_alane",   label:"Contacté par ALANE" },
  { id:"autre",           label:"Autre" },
];
export const LIBELLE_CONNAISSANCE = Object.fromEntries(SOURCES_CONNAISSANCE.map(s => [s.id, s.label]));

export const SECTOR_LABELS = { proprete:"Propreté", logistique:"Logistique", hotellerie:"Hôtellerie", restauration:"Restauration", commercial:"Commercial", distribution:"Grande Distrib.", divers:"Divers" };
