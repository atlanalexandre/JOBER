# JOBER / ALANE — Documentation du projet

Documentation de référence : à quoi sert le projet, comment il est construit, et comment
les données circulent. Les **règles de travail** (ce que Claude doit faire ou ne pas faire)
sont dans [CLAUDE.md](CLAUDE.md).

> **Source de vérité** : c'est la base Supabase elle-même. Les fichiers `.sql` à la racine
> sont d'anciens brouillons divergents, ils ne font pas autorité.

---

## 1. Le produit en deux phrases

ALANE est une place de marché qui met en relation des **clients** (entreprises ayant un besoin
ponctuel) et des **prestataires** indépendants (auto-entrepreneurs) dans la propreté, la
logistique, la restauration, l'hôtellerie et le commerce.

Le client publie ou commande une prestation, un prestataire l'accepte, la réalise, puis les
deux valident. Le paiement passe par Stripe, la plateforme prend une commission, et le client
cumule du cashback.

---

## 2. Architecture

| Brique | Technologie |
|---|---|
| Interface | React 19 + Vite, application monopage, styles en ligne |
| Base de données & authentification | Supabase (PostgreSQL + RLS) |
| Fichiers | Supabase Storage, bucket `Documents` (privé) |
| Fonctions serveur | Vercel Functions, dossier `/api` |
| Paiement | Stripe |
| Emails | Resend · SMS et emails de relance : Brevo |
| Hébergement | Vercel — `www.alane.fr`, backoffice sur `admin.alane.fr` |

**Ce n'est pas du Next.js**, malgré le dossier `/api`. C'est du React pur côté navigateur,
plus des fonctions serverless Vercel à côté. Il n'y a pas de rendu serveur.

### Organisation des fichiers

```
src/
  App.jsx                    ~1500 l. — état global, navigation, gardes d'accès
  lib/
    supabase.js              client Supabase
    routes.js                correspondance écran ↔ URL
  components/
    auth.jsx                 connexion + inscription (client et prestataire)
    client-screens.jsx       ~8000 l. — tout l'espace client
    presta-screens.jsx       ~3300 l. — tout l'espace prestataire
    backoffice.jsx           ~3100 l. — administration
    payment.jsx              tunnel de paiement Stripe
    ui.jsx                   composants partagés (boutons, badges, modales)
  constants/
    data.js                  secteurs, métiers, tarifs, codes ROME, documents requis
                             (226 métiers, 7 secteurs, 210 codes ROME renseignés)
    plans.js                 abonnements, frais, paliers de cashback
    colors.js                charte graphique
api/                         21 fonctions serverless et 45 modules partagés (préfixe _)
```

Les fichiers d'écrans sont volumineux (8000 lignes pour l'espace client). C'est un choix
historique : **on ne le refond pas sans demande explicite**.

---

## 3. Les deux espaces

### Client
Cherche un prestataire dans le catalogue ou publie une demande, réserve, paie, suit la
prestation en direct (géolocalisation), valide, note. Cumule un cashback progressif.

Le **portefeuille prépayé est fermé depuis le 16/08/2026** (avis prudentiel, CGPS art. 5B.3) :
plus de rechargement, plus de paiement depuis le solde. Les soldes constitués restent
remboursables — aucun n'existait à la fermeture. Le cashback, lui, **se dépense en réduction du
paiement par carte** depuis le 17/08/2026 (§5 « Le cashback s'impute en réduction ») — **au
choix du client** depuis le 28/09/2026 : une case « Utiliser mon cashback », décochée par
défaut, au paiement. Cochée, tout le solde est déduit en laissant au moins 1 € à la carte ;
décochée, il continue de s'accumuler. Ce paragraphe
annonçait encore le contraire jusqu'au 28/09/2026, et plusieurs écrans parlaient d'un « wallet »
fermé, avec un minimum de 10 € qui n'existait nulle part — corrigés le même jour. L'écran
« Cashback » (`/cashback`) le répétait encore jusqu'au 13/10/2026, avec un crédit « 24 h après
validation » et une expiration « à 6 mois » qui n'existent pas, et un historique dont chaque ligne
était recalculée (prix frais compris, taux du palier du jour) et marquée « disponible » même
dépensée : il dit désormais ce qui est sûr — cashback crédité à la validation, sans montant par
ligne, le serveur ne le conservant pas par prestation.

### Prestataire
Dépose ses documents, attend la validation par l'administration, reçoit des propositions,
accepte ou refuse dans un délai imparti, pointe son arrivée, valide la fin. Peut souscrire un
abonnement pour dépasser le quota gratuit de prestations mensuelles.

### Backoffice
Sur `admin.alane.fr`, protégé par mot de passe et éventuellement par filtrage d'adresses IP.
Valide les comptes, consulte les documents, gère les litiges, les remboursements et les
réglages de la plateforme.

---

## 4. La base de données

### Tables principales

**`profiles`** — le compte applicatif, un par utilisateur, avec le même identifiant que dans
Supabase Auth.
Champs clés : `role` (`client` ou `prestataire`), `status` (`pending`, `approved`, `rejected`,
`suspended`), `missions_enabled` (accès aux prestations accordé par l'administration),
`plan_abonnement`, `cashback_balance`, `prepaid_balance`, `avatar_url`, `cv`.
« Invitez vos clients » (migration `2026-11-02_invitation_clients.sql` — **en attente**, à passer
par Alexandre) : sur la fiche du **client invité**, `invitation_recompensee_at` (récompense versée,
une seule fois), `invitation_mission_id`, `invitation_frais_offerts` (euros crédités en cashback),
`invitation_mois_offert` (le prestataire a-t-il eu son mois — sert au plafond). Écrites par le
serveur seul ; le navigateur n'a aucun droit sur elles. Voir §6 « Parrainage ».
Garantie « mois sans proposition » (migration `2026-11-04_garantie_mois_sans_proposition.sql` —
passée en recette puis en production et vérifiée le 04/11/2026) : `garantie_mois_offert_at` et `garantie_mois_offert_mois` sur la fiche du
prestataire, et la table **`propositions_recues`** (`prestataire_id`, `mission_id`, `canal` :
`directe` | `diffusion`, `created_at`) — le registre de chaque prestation proposée, écrit par le
serveur seul (RLS sans policy, aucun droit au navigateur). Les notifications ne pouvaient pas servir
de preuve : le prestataire peut modifier les siennes, titre et type compris. Et la table
**`garantie_releves`** (`prestataire_id`, `jour`, `disponible`, `raison` ; une ligne par abonné et
par jour, clé unique `(prestataire_id, jour)`, écrite par le serveur seul — migration
`2026-11-05_garantie_releve_quotidien.sql`, passée en recette puis en production le 05/11/2026) :
le relevé du matin qui prouve que l'abonné était disponible tout le mois.

**`references_experience`** (décision d'Alexandre du 09/11/2026 — migration
`2026-11-09_references_experience.sql`, passée en recette puis en production et vérifiée le 09/11/2026) : les
références d'expérience que le prestataire cite (`siret`, `entreprise` — le nom lu dans SIRENE,
jamais celui qu'il tape —, `metier`, `annee_debut`/`annee_fin`, `contact_nom`, `contact_email`),
l'empreinte sha-256 du jeton envoyé par e-mail (`jeton_hash`), le `statut` (`en_attente` |
`confirmee` | `refusee` | `expiree`), l'`alerte` anti-fraude, la `reponse` (jsonb) et les dates.
RLS : le prestataire **lit** ses lignes, **sans** `reponse`, `alerte` ni `jeton_hash` (droits par
colonne) ; **aucune écriture** au navigateur. Supprimée avec le compte (cascade).
La politique de confidentialité (écran Documents légaux, article **9 bis**, version du 9 novembre
2026) et l'article 14 des CGPS décrivent ce traitement : finalité, intérêt légitime, information
de la personne citée par le premier e-mail (article 14 du RGPD : ses données ne viennent pas
d'elle), conservation jusqu'à la suppression du compte du prestataire, droits à `rgpd@alane.fr`.

**Le CV est obligatoire, et vit dans `profiles.cv`** (29/09/2026, décision d'Alexandre). Il
était facultatif et rangé dans `user_metadata.cv`, donc dans le jeton de connexion (CLAUDE.md
§1.1) : un CV imposé à tous, avec ses descriptions libres, n'avait rien à y faire. La migration
`2026-09-29_cv_hors_du_jeton.sql` a recopié les CV existants ; l'écran de profil écrit
`profiles.cv` (vérifié), puis retire l'ancienne copie du jeton. Les lecteurs (`/api/prestataires`,
back-office) lisent `profiles.cv`, avec repli sur `user_metadata.cv` pour les comptes pas encore
réenregistrés. Les règles vivent dans [`api/_cv.js`](api/_cv.js) :

- **exigé** pour ouvrir l'accès aux prestations (`enable_missions` répond 409 sinon) : un
  titre, une accroche, au moins une expérience **ou** une formation ;
- **averti, sans bloquer** : un métier déclaré dont aucune expérience ne porte trace
  (`metiersSansExperience()`, rapprochement de mots). Affiché au prestataire dans son éditeur
  et au back-office à côté du bouton d'activation, **jamais au client** : un débutant peut être
  sérieux ;
- longueurs bornées (`CV_LIMITES`), 12 Ko au plus en base (`profiles_cv_taille_check`).

Éprouvé par `e2e/23`. Les prestataires déjà activés sans CV ne sont pas suspendus.

**Niveau et expérience se déclarent par MÉTIER** (31/08/2026). Chaque entrée de
`user_metadata.metiers_list` porte son `niveau` et son `experienceAns`. Les champs globaux
`niveau` et `experience_ans` existent toujours — le catalogue, le profil public et le
back-office les lisent — mais ils sont **dérivés** (`niveauGlobal()`, `experienceGlobale()` de
`src/constants/data.js`) et ne sont plus saisis nulle part : le plus haut niveau et la plus
longue expérience déclarés. Ils étaient auparavant demandés une seule fois pour tout le
compte, si bien qu'un prestataire ayant huit ans sur un métier et six mois sur un autre en
annonçait nécessairement un de faux. Une valeur dérivée ne peut pas contredire le détail dont
elle est tirée.

**Le back-office trie les prestataires par secteur, métier et ville** (22/09/2026). L'onglet
« Validation des comptes » ne proposait que le statut, le rôle et une recherche libre sur
l'identité. Retrouver « les caristes de Lyon » supposait de faire défiler toute la liste.

Trois listes déroulantes s'ajoutent, **alimentées par les comptes réellement présents** — un
secteur sans personne dedans ne s'affiche pas, et chaque entrée porte son effectif. Elles
n'apparaissent pas quand la vue est restreinte aux clients, pour qui ces champs sont vides.

Deux pièges les gouvernent, et ils valent pour tout code qui lira des métiers :

- **`profiles.secteur` et `profiles.metier` ne sont que la PREMIÈRE entrée de
  `metiers_list`.** Filtrer dessus fait disparaître un prestataire dont le métier cherché est
  le deuxième — or il en déclare couramment trois. Le helper `metiersDuProfil()`
  (`src/components/backoffice.jsx`) rend la liste complète, retombe sur les champs uniques
  pour les profils antérieurs, et accepte `sector` comme `secteur` : les entrées de
  `metiers_list` portent l'orthographe anglaise, le champ de premier niveau la française.
- **La recherche libre sur un libellé métier passe par `correspondRecherche()`**, jamais par
  un `includes` (voir CLAUDE.md §4) : « gouvernante » ne se trouve pas dans « Gouvernant(e)
  d'étage », et « femme de ménage » ne se trouve nulle part sans `ALIAS_METIERS`. La recherche
  reste littérale sur l'identité, les coordonnées, la ville et le code postal.
  Depuis le 06/11/2026, **chaque mot tapé doit commencer un mot du métier** (ou d'un alias) :
  « chat » trouvait la danse par « baCHATa », « sport » le planificateur par « tranSPORT »,
  « ménage » le déménageur et l'électroménager. La saisie en cours (« gouv », « prép ») marche
  toujours. Seule exception, un mot d'au moins 7 lettres peut se trouver au cœur d'un mot
  composé (« conseiller » → téléconseiller, « nettoyage » → bionettoyage). La terminaison
  « -ienne » est ramenée à « -ien » (« esthéticienne »), et une quinzaine d'alias ont été
  ajoutés pour des mots courants qui ne trouvaient rien (« aide ménagère », « maître-chien »,
  « prof de maths », « cantine », « repassage »…). Le 07/11/2026, la saisie en cours a été réparée :
  chaque mot est aussi comparé tel quel, sans repliement du féminin, si bien que la liste ne se vide
  plus au milieu de « gouvernante », « serveuse » ou « praticienne » ; et les morceaux de parenthèse
  seuls (« trice » d'« Animateur(trice) », « sse » d'« Hôte(sse) ») ne trouvent plus rien par hasard. Le
  08/11/2026, le repliement « -ve → -f » est limité à « -ive → -if » (« administrative ») : « cave »
  trouvait la cafétéria ; et le texte de recherche de chaque libellé est calculé une seule fois.

Les villes sont regroupées par `normaliserTexte()` : « Paris », « paris » et « PARIS » ne font
qu'une entrée.

**Côté client, un prestataire apparaît dans TOUS ses secteurs** (22/09/2026). Le catalogue et
l'écran de secteur rangeaient les prestataires sur `p.sector` et `p.jobTitle`, c'est-à-dire sur
le premier métier déclaré : **un cariste qui fait aussi de la propreté était invisible dans la
propreté**, alors qu'il s'y était inscrit. Une réservation perdue, et sans trace.

`useProviders()` expose désormais `metiers`, la liste complète normalisée par
`metiersDuProfil()`. Trois prédicats s'appuient dessus dans `client-screens.jsx` :
`exerceSecteur()`, `exerceMetier()` et `metierDansSecteur()` — ce dernier affiche sur la fiche
le métier **du secteur consulté**, et non le premier déclaré, qui peut relever d'un tout autre
secteur.

**Une erreur du serveur ne vide plus le catalogue** (recette du 07/10/2026). `useProviders()`
lisait le corps d'une réponse en erreur (`{ error }`) comme « aucun prestataire » et le gardait en
mémoire pour toute la vie de la page : un seul échec passager, et chaque secteur affichait
« 0 prestataire » jusqu'au rechargement, sans un mot dans la console. La lecture passe par
`lireJsonAvecReprise()` (`src/lib/lecture.js`) : deux nouveaux essais, une erreur n'est jamais
rendue comme un résultat, et l'échec final est journalisé sans être mis en cache. Depuis le
08/10/2026, le client en est **prévenu** par un message (le catalogue affichait sinon
« 0 prestataire » comme une plateforme vide), et seules une coupure réseau ou une erreur 5xx sont
réessayées : un 4xx ne changera pas au second essai. Exceptions depuis le 09/10/2026 : 408
(délai) et 429 (limite de débit), passagers, sont réessayés, comme une réponse 200 au corps
tronqué.

**La recette se nettoie chaque nuit** (08/10/2026). Chaque recette crée des dizaines de comptes de
test : le 08/10/2026, il y en avait 5 593, la tâche planifiée mettait 104 s et des scénarios
échouaient sur des délais dépassés. Après un premier nettoyage (2 840 comptes de plus de sept
jours retirés), elle met 60 s. Une tâche pg_cron **de la base de recette seulement**
(`recette-nettoyage-comptes-test`, 3 h UTC) appelle `recette_nettoyer_comptes_test()`, qui
supprime les comptes au motif des scénarios créés il y a plus de sept jours, avec leurs prestations
et messages (`migrations/RECETTE_SEULEMENT_2026-10-08_nettoyage_comptes_test.sql`). Elle n'existe
pas en production. La session Claude Code ne lance pas elle-même ces suppressions : son garde-fou
refuse les suppressions massives.

**Le catalogue est gardé 30 secondes par le réseau de Vercel** (08/10/2026,
`Cache-Control: public, s-maxage=30, stale-while-revalidate=120`). Chaque calcul relit tous les
comptes de la plateforme, clients compris, pour lire les métadonnées des prestataires : 3 à 4 s
d'attente en recette (5 600 comptes), qui croissent avec chaque inscrit. Seule la réponse complète
est gardée, jamais un catalogue dégradé : depuis le 09/10/2026, une lecture de secours (avis,
prestations réalisées, comptes) marque la réponse incomplète (`degrade`), qui part alors sans
en-tête de cache — elle était auparavant servie à tous pendant deux minutes. Depuis le
10/10/2026, c'est aussi le cas quand les justificatifs sont illisibles (tous les métiers
réglementés sont alors retirés, par prudence) ou qu'une photo n'a pas pu être lue ou signée
(`photosVerifiees()` le signale par `incomplete`). Un fichier que le stockage déclare absent (refus
explicite, durable) n'entre pas dans ce cas depuis le 12/10/2026 : il est journalisé et le
prestataire reste sans photo, sinon le catalogue perdait son cache tant que la donnée n'était pas
réparée. Un prestataire activé apparaît au plus 30 s plus tard
(2 min au pire). Les scénarios qui créent un prestataire puis le cherchent demandent une version
fraîche (`/api/prestataires?frais=…`). Sur le réseau, la réponse est compressée (88 Ko pour 3,5 Mo
de données en recette).

Le comptage par secteur, le comptage par métier et le filtre « métier » suivent la même règle.
Un **filtre par ville** s'ajoute aux filtres de l'écran de secteur, alimenté par les villes où
ce secteur a réellement des prestataires ; il n'apparaît qu'à partir de deux villes. La
recherche de `SearchFiltersScreen` couvre aussi tous les métiers, ainsi que la ville et le code
postal — en comparaison littérale normalisée pour ces deux derniers, qui n'ont pas de
terminaison inclusive.

**Fermer un secteur ne ferme que celui-là** (22/09/2026). `/api/prestataires` filtrait sur
`user_metadata.secteur`, c'est-à-dire le premier métier déclaré : fermer la propreté faisait
disparaître du **catalogue entier** un prestataire inscrit en propreté puis en logistique —
logistique ouverte comprise. Le même champ servait au comptage, si bien qu'un prestataire
polyvalent ne comptait que pour un secteur et retardait l'ouverture automatique des autres.

`secteursDuProfil()` (`api/_secteurs.js`) rend désormais **tous** les secteurs déclarés. Elle
sert aux quatre endroits qui lisaient le champ unique :

| Endroit | Ce qui était raté |
|---|---|
| `etatSecteursAvecCache` | l'effectif d'un secteur second n'était jamais compté |
| `/api/prestataires` | un secteur fermé masquait le prestataire partout |
| `missions.js` — affectation | le test du métier passait, celui du secteur échouait, pour le même métier |
| `missions.js` — diffusion urgente et relance | aucune offre pour un secteur second |

Un prestataire reste visible **dès qu'un de ses secteurs est ouvert**, et sa `metiers_list` est
alors **ramenée aux seuls secteurs ouverts** : sans cette coupe, le catalogue l'afficherait sous
un secteur fermé, puisqu'il range les prestataires d'après cette liste. `secteur` et `metier`,
qui servent de repli à plusieurs écrans, sont réalignés sur le premier métier encore visible.

> **Conséquence à connaître** : un prestataire compte maintenant dans chacun de ses secteurs.
> Les effectifs montent, et un secteur peut franchir le seuil d'ouverture automatique plus tôt
> qu'avant. C'est la bonne sémantique — il y est réellement disponible — mais le chiffre affiché
> au back-office change sans que personne ne se soit inscrit.

**Réserver sur plusieurs jours ne fonctionnait pas** (constaté le 06/10/2026). L'écran
propose « Plage de dates » et fait payer toutes les journées, mais ne transmettait que la date
de début : la prestation était enregistrée sur UNE journée, sans `date_debut` ni `date_fin`. Le
serveur, qui revérifie le montant (`verifierMontant()`), ne voyait qu'un jour pour le prix de
plusieurs et **refusait le paiement** (400, « Le montant de cette prestation ne correspond pas à
son tarif »). Aucune réservation sur plusieurs jours n'a donc pu aboutir avant cette date : tout
ce qui suit sur les séries n'avait été éprouvé que sur des prestations créées par les scénarios.
L'écran transmet désormais `dateFin`, et `App.jsx` écrit `date` (premier jour), `date_debut` et
`date_fin`. Éprouvé par `e2e/71`, par l'écran.

**Un prestataire ne peut pas être réservé deux fois au même moment — journée par journée**
(06/10/2026). Le contrôle de conflit (`checkPrestaireConflict`, `api/missions.js`) ne comparait
que la **date du premier jour** : une série du lundi au mercredi ne voyait pas la prestation déjà
acceptée le mardi, et une prestation le mardi ne voyait pas la série en cours. Il passe désormais
par `conflitDeCreneau()` (`api/_creneaux.js`) : deux prestations sont en conflit si elles ont une
journée en commun et que leurs horaires se chevauchent ce jour-là. Les sept appels (acceptation
dans l'application et par e-mail, reprise, remplacement, réaffectation, paiement) en profitent.

**Et l'écran demande au serveur** (action `verifier_creneau`, avant le contrat et le paiement).
Il interrogeait la base lui-même ; or la règle de lecture de `missions` ne montre au client que
ses propres prestations : un prestataire réservé par un autre client paraissait toujours libre, et
le conflit n'apparaissait qu'à l'acceptation, le client déjà débité. La réponse ne dit que
« libre » ou le jour pris. Si le contrôle est indisponible, la réservation n'est pas bloquée : le
prestataire reste libre de refuser, et le refus rembourse. Éprouvé par `e2e/72`.

Deux compléments (relecture du 07/10/2026). Les plages comparées (`plagesParJour()`) comptent les
**heures ajoutées** à une journée, et un créneau qui **passe minuit** occupe aussi le lendemain
(22 h + 8 h jusqu'à 6 h) : la lecture couvre donc la veille et le lendemain de la période.
Le jour annoncé au client est celui du chevauchement réel
(`premierJourEnConflit()`), lendemain compris pour un créneau de nuit, et le dernier jour retient
aussi le cumul `heures_ajoutees_dernier_jour` (08/10/2026). `verifier_creneau` est **réservé aux clients** : ouvert à tout compte, il laissait un concurrent
reconstituer, jour par jour, l'agenda d'un prestataire.

**Les jours et créneaux déclarés sont contrôlés sur chaque journée** (06/10/2026). L'écran de
réservation vérifiait « pas le dimanche » ou « le matin seulement » sur le premier jour de la
période : une plage passant par un dimanche était acceptée chez un prestataire qui ne travaille
pas ce jour-là. `premiereIndisponibilite()` (`api/_creneaux.js`) parcourt toutes les journées et
le message nomme la première refusée. Une liste de jours vide, ou un jour sans créneau, ne
restreint rien — règle inchangée. Contrôle d'écran seulement : ce sont des disponibilités
déclarées, le prestataire reste libre d'accepter ou de refuser.

**Interrompre une prestation en cours n'arrête que la JOURNÉE EN COURS** (07/09/2026). Sur une
prestation récurrente, `hours` est un nombre d'heures **par jour** et `date_debut` / `date_fin`
bornent la période. Le client qui rentre plus tôt un mercredi n'annulait pas seulement son
après-midi : toute la prestation s'arrêtait, jeudi et vendredi compris, sans qu'il l'ait
demandé. Et le prestataire y perdait ses lundi et mardi déjà travaillés, `elapsedHours` partant
de la première date et se trouvant plafonné aux heures d'une seule journée.

L'écran d'interruption propose donc deux issues, la moins destructrice par défaut :

| Choix | Ce qui se passe |
|---|---|
| **Garder les journées suivantes** (défaut) | La prestation reste `assigned` et reprend le lendemain. Seules les heures non faites du jour sont enregistrées dans `missions.heures_perdues`, et remboursées. Aucun versement n'est programmé : le solde se fait à la clôture normale. |
| **Arrêter toute la prestation** | La prestation passe `completed`, les journées restantes s'ajoutent à `heures_perdues`, `montant_total` est ramené au net dû, et le versement du prestataire est programmé à échéance +48 h. |

Sur une prestation d'une seule date — de très loin le cas courant — les deux reviennent au
même, et le choix n'est pas proposé.

**`missions.report_demande`** (jsonb, vide par défaut) et **`missions.reports_faits`** (entier,
`0` par défaut), migration `2026-12-23_missions_report_date.sql`, écrites par le serveur seulement :
la demande de report de date en attente de réponse du prestataire, et le nombre de reports acceptés
(un seul). Voir §6 « Report de date par le client ».

**`missions.jours_absents`** (jsonb, `NOT NULL DEFAULT '[]'`, migration
`2026-12-23_missions_jours_absents.sql`, écrite par le serveur seulement) : les journées d'une
série déclarées absentes, une entrée `{ jour, par, prix, frais, ajouts, le }` par journée. Voir
§6 « Absence d'une journée ». Lue à part (`lireJoursAbsents()`, `api/_absences.js`) par les
chemins de clôture, qui nomment leurs colonnes : avant la migration, elle donne une liste vide.

**`missions.heures_perdues`** (numeric, `NOT NULL DEFAULT 0`, `CHECK >= 0`, non modifiable
depuis le navigateur) porte les heures convenues comme non effectuées, **cumulées sur toute la
prestation**. `montantsDeCloture()` (`api/_cloture.js`) les déduit de la part du prestataire —
sur le **montant** et non sur les heures, puisque `heures_perdues` est un total tandis que
`hours` s'entend par jour : les soustraire l'une de l'autre retirerait la perte autant de fois
qu'il y a de jours. Elle vaut 0 sur toute prestation jamais interrompue. La déduction se fait
au **tarif de base** (`tarif_horaire`), même sur une prestation prolongée à un autre tarif :
c'est le tarif auquel l'interruption rembourse le client, et la déduction doit égaler le
remboursement (choix documenté à la relecture du 18/12/2026 ; valoriser les heures perdues au
tarif des heures supplémentaires demanderait de garder le détail par journée).

**Encore faut-il la lire.** Jusqu'au 29/09/2026, la validation par le client (`complete`), la
validation automatique, « Valider de force », les écrans de versement du back-office et le
dénouement des litiges ne demandaient pas `heures_perdues` à la base : `montantsDeCloture()`
recevait donc 0, et le prestataire était payé pour des heures déjà remboursées au client.
`src/tests/api/cloture-heures-perdues.test.js` refuse désormais toute lecture qui alimente
`montantsDeCloture()` sans cette colonne.

**Pas de clôture sans paiement.** La validation par le client et « Valider de force » refusent
une prestation sans paiement enregistré ; la validation automatique ne le vérifiait pas, et
programmait le virement au prestataire — plus le cashback du client — sur une prestation
qu'aucun client n'avait réglée (affectation manuelle d'une demande non payée). Elle la laisse
désormais `assigned` et le journalise à chaque passage (relecture du 04/10/2026, `e2e/64`).

Le jour en cours est déterminé par `dateDuJourFr()` (`api/_temps.js`) et non par
`toISOString()` : Vercel tourne en UTC, et entre minuit et 2 h du matin en France la date UTC
est encore celle de la veille — une interruption à 0 h 30 aurait compté une journée de plus
comme accomplie, donc payée.

**Une prestation arrêtée en cours est `completed`, pas `cancelled`** (03/09/2026). Le
versement automatique ne relève que les prestations `completed` : tant qu'une interruption
passait en `cancelled`, elle sortait du circuit et le prestataire dépendait d'un virement fait
à la main. Une prestation arrêtée **est** terminée — plus tôt que prévu, pour les heures
faites. `cancellation_reason` en garde la raison, `actual_hours` les heures dues.

Les **frais de service restent acquis** à ALANE, comme à toute autre clôture : ils rémunèrent
la mise en relation, pas les heures (`api/_cloture.js`). Le remboursement se calculait
auparavant « payé − heures faites × tarif », ce qui les rendait intégralement au client — et
faisait perdre à ALANE la commission Stripe, jamais restituée sur un remboursement.

**Le client vérifie l'identité du prestataire à son arrivée** (11/09/2026). Rien ne le lui
permettait. L'écran de suivi — celui qu'on ouvre pendant la prestation — n'affichait qu'un
émoji ; la notification d'arrivée ne nommait même pas le prestataire (« Votre prestataire est
arrivé(e) pour "Ménage" ») ; et aucune action ne disait « ce n'est pas la bonne personne ». Les
seuls recours étaient l'annulation ordinaire, **frais de service retenus alors que le client
n'y est pour rien**, ou le litige — dont le bouton n'apparaît qu'APRÈS la prestation, donc une
fois la personne entrée au domicile.

Le pointage d'arrivée était déclaratif pour le serveur : le téléphone pointait tout seul à
moins de 150 m de l'adresse, mais un bouton de secours permettait de pointer de n'importe où,
et rien ne distinguait les deux cas. Un prestataire qui envoyait quelqu'un d'autre à sa place
n'était arrêté par rien.

**Depuis le 29/09/2026, le serveur vérifie la position, sans bloquer** (décision d'Alexandre).
`checkin_mission` reçoit la position du téléphone, la compare **une fois** à l'adresse
(`api/_localisation.js`), et ne garde qu'un constat et une distance, **jamais les coordonnées**.
Aucun suivi continu : l'article 10C.3 des CGPS exclut tout contrôle des horaires. Le pointage
n'est jamais refusé pour sa position, parce qu'un GPS en immeuble peut se tromper de plusieurs
centaines de mètres. Le constat est montré au client (notification d'arrivée, carte « Est-ce
bien la bonne personne ? ») et au back-office (liste des prestations). Éprouvé par `e2e/22`.

**C'est un indice, pas une preuve** (30/09/2026). La position vient du navigateur du
prestataire, qui peut la fausser. Le libellé dit donc « Position du téléphone : sur place »,
et non plus « Position vérifiée » : présenter comme preuve ce qui n'en est pas une
tromperait le client.

| Colonne de `missions` | Contenu |
|---|---|
| `arrivee_localisation` | `sur_place` (≤ 300 m, imprécision du GPS déduite jusqu'à 500 m), `eloignee`, `position_absente`, `adresse_introuvable` ; NULL avant le 29/09/2026 |
| `arrivee_distance_m` | distance brute en mètres, NULL si non mesurable |

Toutes deux fermées à l'écriture depuis le navigateur (migration
`2026-09-29_pointage_localise.sql`). Le constat est écrit à part de `arrived_at` : si la
migration manque, le pointage passe quand même.

| Colonne de `missions` | Contenu |
|---|---|
| `identite_statut` | `confirmee`, `refusee`, ou NULL tant que le client n'a pas répondu |
| `identite_repondu_at` | horodatage de la réponse ; sur un refus, date l'incident |

Les deux sont **fermées à l'écriture depuis le navigateur** : un refus rembourse et suspend,
un client capable de les écrire se rembourserait lui-même.

Ce qu'un refus déclenche (`api/missions.js`, action `refuser_identite`) :

1. **remboursement intégral, frais de service compris.** C'est la seule annulation client dans
   ce cas, et pour une raison précise : les frais rémunèrent une mise en relation, or elle n'a
   pas eu lieu — la personne annoncée ne s'est pas présentée. Même raisonnement que la
   défaillance du prestataire, CGPS art. 8.2 ;
2. la prestation passe `cancelled`, **même si le remboursement a échoué** — on ne laisse
   personne travailler chez un client qui vient de dire que ce n'est pas la bonne personne. Le
   ticket et l'écran disent alors franchement que le virement est à reprendre ;
3. le prestataire est **suspendu** (`missions_enabled = false`), de façon **réversible d'un clic
   depuis le back-office** : c'est une mise en attente, pas une sanction ;
4. prestataire prévenu par notification et par courriel, avec l'adresse pour s'expliquer ;
   ticket support et courriel à l'administration.

**La photo suit désormais la prestation, plus le catalogue.** Elle ne venait que de
`/api/prestataires`, filtré sur `status=approved`, `missions_enabled=true`, les secteurs ouverts,
et masqué sans la case « j'autorise l'affichage de ma photo ». Un prestataire qui sortait de ce
filtre entre la réservation et le jour J laissait le client devant de simples initiales, sans
un mot d'explication. `/api/missions` sert maintenant `prestataire_photo` au client **de cette
prestation**, quel que soit le consentement d'affichage : celui-ci régit le catalogue, où
n'importe qui regarde, mais la photo devient nécessaire à l'exécution du contrat et à la
sécurité de quelqu'un qui va ouvrir sa porte. Quand aucune photo n'existe, l'écran **le dit**
au lieu de replier silencieusement sur des initiales.

**La photo d'identification est celle qu'ALANE a validée.** Deux photos coexistent, et rien ne
les rapprochait :

| | D'où elle vient | Qui la contrôle |
|---|---|---|
| `profiles.avatar_url` | le prestataire la choisit et la change quand il veut, **après** validation de son dossier | personne |
| document `photo` de `DOCS_REQUIS` | déposé dans le bucket privé `Documents`, validé pièce par pièce depuis le back-office | l'administration |

**Depuis le 30/09/2026, seule la seconde est montrée aux clients, partout** (décision
d'Alexandre : « je garde que la photo qui est vérifiée »). Elle est servie par **URL signée
d'une heure** par `photosVerifiees()` de `api/_photos.js`, qui lit les photos validées et les
signe en un seul appel par lot de 100 :

- dans le **catalogue** (`/api/prestataires`), pour ceux qui ont coché l'accord d'affichage ;
- sur les **prestations en cours** (`list_client` de `/api/missions`, statuts `assigned`,
  `pending_acceptance`), quel que soit cet accord.

Plus aucun repli sur `avatar_url`, et donc plus de mention « Photo déclarative, non vérifiée » :
le client voit « ✓ Photo vérifiée par ALANE », ou les initiales avec « Aucune photo disponible ».
Un prestataire sans photo validée apparaît sans photo.

**L'écran « Modifier mon profil » dépose la photo comme pièce** (`deposerPhoto()` de
`src/lib/documents.js`) : fichier `{id}/photo` du bucket, converti en JPEG quand le navigateur
sait le décoder (un HEIC ne s'affiche pas dans Chrome), puis `/api/notify-doc`. Une nouvelle
photo **repasse en attente** et n'est montrée qu'après validation. L'écran l'annonce (« En
attente de vérification »). `profiles.avatar_url` n'est plus écrit ni lu par l'application ;
la colonne reste en base avec ses anciennes valeurs (aucune suppression sans accord).
`piecesManquantes()` ne compte plus `avatar_url` comme la pièce photo.

**La qualité de la photo se contrôle à deux endroits** (16/09/2026), et aucun des deux ne juge
un visage.

Au **dépôt** : un contrôle des dimensions, au moins 400 × 400 pixels, pour la seule pièce
`photo`. Il **ne bloque jamais s'il ne peut pas s'exécuter** — iOS Safari échoue à décoder les
photos de la pellicule (HEIC déguisés en JPEG, Live Photos), et un contrôle qui refuse quand il
ne sait pas empêcherait la moitié des prestataires iPhone de déposer leur dossier. Un minuteur
de trois secondes évite qu'une image qui ne se charge pas laisse le dépôt bloqué sur
« Envoi… ». **Jusqu'au 30/09/2026, ce contrôle n'a jamais rien refusé en production** : il
lisait l'image par une adresse `blob:`, que la politique de sécurité du site (`img-src` de
`vercel.json`) interdit ; l'image ne se chargeait pas, et le contrôle, qui laisse passer quand
il ne sait pas lire, laissait tout passer. Il lit désormais le fichier en adresse `data:`
(`lireEnDataUrl()`), et e2e/27 vérifie qu'une photo de 300 px est refusée. Règle générale :
**jamais `blob:` pour une image affichée ou décodée**, ni `fetch()` d'une adresse `data:`
(`connect-src` l'interdit aussi). L'intitulé de la pièce dit désormais à quoi elle sert : *« c'est cette photo que vos
clients verront pour vous reconnaître à leur porte »*.

> **Pas d'heuristique de netteté ni de luminosité.** Un contrôle de « qualité » fondé sur la
> clarté de l'image écarterait les peaux foncées : ce serait discriminatoire, et faux. Le
> contrôle automatique ne porte que sur les dimensions. Un test l'interdit explicitement.

Au **back-office** : la photo et la pièce d'identité s'ouvrent **côte à côte**, dans les deux
sens. C'est le seul moment où quelqu'un vérifie que la photo montrée aux clients est bien celle
du titulaire du dossier — et il fallait jusqu'ici ouvrir les deux pièces l'une après l'autre, de
mémoire. Personne ne le faisait. **Le rapprochement se fait là, une fois, par un humain.**

> **Ce n'est pas la pièce d'identité**, et ce ne doit jamais l'être. La CNI porte la date et le
> lieu de naissance, la nationalité et un numéro de document : rien de tout cela n'aide à
> reconnaître un visage, et le transmettre au client dépasserait de loin le nécessaire
> (RGPD art. 5.1.c), en exposant le prestataire à l'usurpation d'identité. Elle reste dans le
> bucket privé, lisible du seul back-office — qui, lui, compare la photo à la pièce au moment
> de valider le dossier. C'est là que se fait le rapprochement, une fois, par un humain.

Le drapeau `isVirtual` sert bien : `api/bo-action.js` (action `list_docs`) injecte en tête de
liste un document *synthétique* représentant la photo de `user_metadata`, qui n'a pas de ligne
en table `documents`, et le marque `isVirtual: true` pour l'exclure des boutons Valider et
Refuser. `backoffice.jsx` le lit à sept endroits, et le flux est cohérent.

**L'asymétrie à connaître** : l'onglet « Documents » global s'alimente de `list_all_docs`, qui
**n'injecte pas** ce document synthétique. Les gardes `!d.isVirtual` n'y filtrent donc jamais
rien. Sans effet aujourd'hui, mais c'est le genre d'écart entre deux chemins qui finit par
produire un défaut.

`genMissionCode()` et l'écran `presta_pointage` — un code à quatre chiffres censé être comparé
au pointage — ont été **supprimés le 11/09/2026**. L'écran était strictement injoignable
(aucune navigation, absent même du panneau de test du back-office) et sa validation n'écrivait
qu'une clé de navigateur, sans aucun appel serveur. Le code, dérivé de l'identifiant du
prestataire et de la date, se générait sans jamais voir le client : il ne prouvait rien.

**Les métiers réglementés exigent leur titre** (11/09/2026). Le document « Diplômes &
certifications » était facultatif pour tout le monde. Un agent de sécurité pouvait donc être mis
en relation avec un client **sans avoir jamais produit sa carte professionnelle**, alors
qu'exercer sans carte est puni de trois ans d'emprisonnement et 45 000 € d'amende (code de la
sécurité intérieure, art. L617-1) — et que la plateforme, qui organise la mise en relation,
aurait eu du mal à expliquer qu'elle n'avait rien demandé.

[`api/_qualifications.js`](api/_qualifications.js) nomme, **métier par métier**, le titre
attendu et le texte qui l'impose — 42 métiers à ce jour :

| Famille | Titre attendu |
|---|---|
| Sécurité privée (6 métiers) | Carte professionnelle CNAPS, diplôme SSIAP à jour |
| Sport et baignade (4) | Carte professionnelle d'éducateur sportif (dont le professeur de Pilates), BNSSA ; pour l'intervenant sportif en milieu scolaire, la même carte (une carte vérifiée pour le coach le couvre) ou, à l'école primaire, l'agrément de l'Éducation nationale |
| Animation (2) | BAFA ou équivalent |
| Conduite (5) | Carte VTC, permis C ou D avec FIMO/FCO, permis B (chauffeur livreur, voiturier — depuis le 29/09/2026) |
| Coiffure et esthétique (5) | CAP, BP, ou 3 ans de pratique — y compris le modelage bien-être, la prothésie ongulaire et le maquillage (09/11/2026) |
| Petite enfance (1) | Agrément « services à la personne » pour la garde d'enfants de moins de 3 ans (code du travail, art. L7232-1 — 09/11/2026) |
| Danse (1) | Diplôme d'État de professeur de danse (classique, jazz, contemporaine) |
| Métiers de bouche (13) | CAP de la spécialité, ou 3 ans de pratique |
| Bâtiment, travaux sur cordes (2) | CAP du second œuvre, CQP cordiste / IRATA |
| Commerce et recouvrement (2) | Immatriculation au RSAC (agent commercial) ; assurance RC et compte dédié (chargé de recouvrement) |
| Désinfection (1) | Certibiocide « désinfectants » |

Agent commercial, chargé de recouvrement et agent de désinfection **existaient déjà** au catalogue
quand leur titre est devenu obligatoire (02/11/2026) : un prestataire déjà inscrit sous l'un d'eux
n'y est plus proposé tant que son justificatif n'est pas déposé et vérifié — le bandeau « Justificatif
à fournir » le lui dit. Vérifié en production ce jour-là, en lecture seule : aucun prestataire
**validé** ne les déclarait, personne n'a donc perdu de prestation.

**Le sport est distingué selon le lieu** (02/11/2026, demande d'Alexandre) : « Éducateur
sportif / Coach » vise le particulier et la salle de sport (alias « coach sportif »,
« personal trainer ») ; « Intervenant sportif en milieu scolaire » vise l'établissement
scolaire (alias « prof de sport », « professeur d'EPS »). Le libellé du coach n'a pas changé :
les comptes qui l'avaient déclaré ne sont pas touchés. Le professeur d'EPS titulaire est un
fonctionnaire, il ne passe pas par la plateforme : c'est l'intervenant extérieur qui est visé.

Le fichier vit dans `api/` et non dans `src/constants/` : **la règle s'applique côté serveur**,
et `src/constants/data.js` la ré-exporte. Une copie aurait divergé.

**Ce que ça change concrètement** :

1. `docsRequisPour(nationalite, metiers)` prend désormais les métiers déclarés. Le document
   devient obligatoire, et **son intitulé nomme le titre attendu** — « Carte professionnelle
   CNAPS » plutôt que « Diplômes & certifications ». Un prestataire à qui l'on réclame « un
   diplôme » envoie n'importe quoi ; à qui l'on réclame sa carte, envoie sa carte ;
2. l'inscription, Profil › Documents et la checklist « Premiers pas » lisent tous cette liste —
   l'onglet affichait jusqu'ici `DOCS_REQUIS` brut, donc la même liste pour tout le monde ;
3. **`enable_missions` refuse d'ouvrir l'accès aux prestations** tant que le justificatif n'est
   pas déposé **et vérifié**. Un document déposé mais jamais regardé ne vaut pas une
   vérification. Si la vérification elle-même échoue, l'accès n'est pas ouvert au bénéfice du
   doute : réponse 503, et on réessaie ;
4. **un métier réglementé ajouté APRÈS l'activation est fermé tant que son titre n'est pas
   vérifié** (29/09/2026, décision d'Alexandre : ne pas bloquer le compte, imposer le
   justificatif). Le contrôle n'avait lieu qu'à l'activation : un prestataire activé pouvait
   ajouter « Agent de sécurité » et être proposé sans carte CNAPS. La vérification d'un
   justificatif `diplomes` note désormais les titres qu'il couvre (`documents.titres_couverts`,
   écrit par `verify_doc` seul). `peutExercer()` (`api/_qualifications.js`) ouvre un métier
   réglementé seulement si son titre y figure, et `api/_habilitations.js` l'applique partout où un
   prestataire est choisi, prévenu ou affecté : catalogue (le métier est retiré de sa fiche, ses
   autres métiers restent), `list_open`, `candidater`, `assign_after_payment` (client
   remboursé), sélection automatique et notifications. Le prestataire voit le bandeau « Justificatif
   à fournir » ; le back-office affiche « À revérifier » sur la pièce et permet de la revalider.
   Les justificatifs sont lus par lots de 100 prestataires (un seul `in.(…)` dépassait la longueur d'adresse admise au-delà de quelques centaines, et tous les métiers réglementés disparaissaient — 30/09/2026) ; `verify_doc` compte le métier principal **et** la liste. Une pièce **remplacée** garde les titres déjà constatés pendant son attente : ses métiers
   validés ne se ferment pas. Un refus supprime la ligne, et les titres avec. Les justificatifs
   vérifiés avant le 29/09 ont été repris pour les métiers déclarés ce jour-là (migration
   `2026-09-29_titres_couverts_par_justificatif.sql`). Éprouvé par `e2e/24`.

> **Ce que la plateforme ne fait PAS.** Elle n'authentifie aucun titre. Contrôler une carte
> CNAPS auprès du CNAPS, un permis auprès de l'ANTS ou un diplôme auprès de son école suppose
> des accès qu'elle n'a pas. C'est une exigence de **production**, vérifiée à l'œil par le
> back-office comme les autres pièces — pas une certification.

**Ce qui est exigé et ce qu'il faut savoir sont deux registres distincts.** `NOTES_METIERS`,
dans le même fichier, porte les conditions qui existent sans s'appliquer à tous : le numéro de
déclaration d'activité DREETS n'est nécessaire qu'à un formateur qui facture de la **formation
professionnelle continue** (OPCO, employeur, CPF), pas à celui qui donne un cours à un
particulier. L'exiger de tous aurait écarté la majorité des inscrits. Le Certiphyto n'est
exigé du jardinier que s'il applique lui-même des produits phytosanitaires, et le Certibiocide
de l'agent de bionettoyage que s'il utilise des biocides désinfectants : ce sont des notes,
pas des exigences (02/11/2026). Même partage pour la danse et le yoga : la danse classique, jazz et
contemporaine est un métier à part, qui exige le diplôme d'État (code de l'éducation,
art. L362-1) ; « Professeur de danse (autres styles) » — salsa, hip-hop — n'en exige aucun.
Le yoga, dont le statut au regard du code du sport n'est pas tranché, porte une note, quand
le Pilates, activité physique, exige la carte d'éducateur sportif. Le modelage s'appelle
« bien-être » : le massage thérapeutique reste réservé aux masseurs-kinésithérapeutes. La garde
d'animaux (06/11/2026) s'exerce **chez le propriétaire** seulement — « Garde d'animaux / Promeneur de
chiens (chez le propriétaire) », alias « dog sitter », « pet sitter » : aucun titre exigé, mais une note
qui exclut l'hébergement chez le prestataire (réglementé : déclaration en préfecture, ACACED,
locaux conformes — code rural, art. L214-6-1), borne le crédit d'impôt aux personnes âgées ou
dépendantes et conseille une assurance RC professionnelle. Le 09/11/2026 (décision d'Alexandre) : la **garde
d'enfants** en deux métiers — « de 3 ans et plus / Baby-sitting (chez les parents) », sans titre, et
« de moins de 3 ans (agrément) », qui exige l'agrément SAP ; garder chez soi (assistante maternelle,
agrément PMI) reste hors plateforme, et « nounou », jusque-là volontairement sans résultat, mène
aux deux. Les **petits travaux de bricolage** (note : ni électricité, ni plomberie, ni gaz, ni
bâtiment ; crédit d'impôt limité aux interventions de 2 h), l'**assistance informatique à
domicile** (sans titre) et le **maquillage** (même titre que l'esthéticienne) rejoignent le
catalogue. Même logique pour le permis des
coursiers (« Coursier / Livreur », « Livreur courses à domicile ») : ils peuvent livrer à vélo
ou à pied, le permis leur est donc signalé, pas exigé (décision d'Alexandre, 29/09/2026). Ces notes s'affichent au
moment où le prestataire choisit le métier, et n'imposent aucun document. Un métier ne peut pas
figurer dans les deux tables — c'est testé.

**Diplôme obligatoire ou non, dit au choix du métier** (04/11/2026, demande d'Alexandre). Un même
encart (`src/components/qualification-metier.jsx`) s'affiche sous le métier choisi, **à l'inscription**
comme dans « Ajouter un métier » du profil : « ⚖️ Diplôme ou titre obligatoire » avec le titre, son
détail et le texte qui l'impose, ou « ✅ Aucun diplôme obligatoire pour ce métier » — « dans le cas général » quand une note suit, car le métier peut alors exiger un titre pour une partie de l'activité (05/11/2026) ; puis la note
éventuelle. L'inscription n'en disait rien jusque-là : le prestataire découvrait l'exigence après
coup. La liste des métiers ajoutés à l'inscription porte aussi une pastille par métier. Éprouvé par
`diplome-par-metier.test.js` et par `e2e/03` (inscription).

**Avant d'ajouter une entrée** : vérifier que le titre est exigé par un *texte*, et pas
seulement recommandé par l'usage. Le CACES en est le contre-exemple — c'est une recommandation
de la CNAM, et c'est l'autorisation de conduite délivrée par l'employeur qui est obligatoire ;
un indépendant n'en a pas. De même, servir ou vendre n'est pas *préparer* : les vendeurs en
boulangerie ne sont pas concernés, les boulangers le sont. Une exigence sans fondement finit
par être contournée, et décrédibilise les autres.

**Le courriel de validation nomme les pièces attendues** (14/09/2026). Il disait « déposez vos
documents justificatifs », sans dire lesquels, ni que rien ne se passerait tant qu'ils
manqueraient. Le prestataire lisait « compte activé », se connectait, ne trouvait aucune
prestation, et écrivait au support.

Il énumère désormais les pièces **de ce prestataire** — le titre de séjour n'est réclamé qu'aux
ressortissants hors UE, le justificatif de qualification qu'aux métiers réglementés, et il y
est nommé précisément (« Carte professionnelle CNAPS » plutôt que « Diplômes »). Il distingue
l'obligatoire du facultatif, rappelle les deux mandats, et dit d'emblée que **le compte ne
donne pas encore accès aux prestations**.

Depuis le 13/11/2026, il réclame aussi le **SIRET** à qui ne l'a pas encore renseigné (lu sur
`profiles.siret`, à défaut sur l'inscription — 91 inscrits en attente n'en avaient pas) et renvoie
vers sa saisie dans l'espace du prestataire (voir « SIRET déclaré par le prestataire », plus bas),
rappelle
le **CV** quand il est incomplet (l'accès aux prestations exige les deux), et renvoie vers la page
LinkedIn d'ALANE. La photo demandée précise qu'elle n'est **pas celle de la pièce d'identité**. Le
compte de virement n'y est pas demandé : son lien part à l'ouverture de l'accès (`enable_missions`).
Le bouton « Valider le profil des N prestataires en attente » du back-office l'envoie à chacun.

**`DOCS_REQUIS` et `docsRequisPour()` ont rejoint [`api/_documents.js`](api/_documents.js)** à
cette occasion, `src/constants/data.js` les ré-exportant : le serveur en a besoin pour rédiger
ce courriel, et les libellés s'y trouvaient déjà en double depuis la surveillance de
péremption. Deux listes de libellés finissent par diverger.

**La péremption des pièces est surveillée, pour tous les types** (11/09/2026). Une attestation
URSSAF vaut six mois, une RC Pro s'arrête à une date, une carte CNAPS dure cinq ans, un titre
de séjour expire. **Seule la RC Pro était surveillée** : un prestataire validé en janvier avec
une attestation de vigilance de décembre restait actif indéfiniment, et la plateforme
continuait de l'envoyer chez des clients.

Le mécanisme existant — `documents.expires_at`, relance, puis suspension au terme des trente
jours de tolérance de l'article 19.1 des CGPS — **n'a pas été doublé, il a été généralisé**.
L'ancien traitement RC Pro a été retiré : deux traitements pour la même attestation, c'est deux
relances, puis deux règles qui divergent.

| | |
|---|---|
| Où | `api/_documents.js` (les règles) + `?action=documents` de `cron-reset-monthly` (le balayage, tous les jours à 7 h UTC) |
| Colonne ajoutée | `documents.relance_expiration_at` — la relance est désormais suivie **par document**, là où `profiles.rc_pro_relance_at` ne valait que pour un type |
| Cycle | valide → bientôt (J-30) → expiré → **suspendable** (J+30) |
| Relance | au plus une fois par semaine — une relance quotidienne finit par être filtrée, et c'est alors la vraie alerte qui se perd |

**Qui est prévenu, et comment** (15/09/2026). Le balayage prévenait le prestataire, et personne
d'autre : le seul endroit où une suspension apparaissait, c'étaient les journaux Vercel.

| Événement | Le prestataire | L'administration |
|---|---|---|
| Relance (J-30, puis 1×/semaine) | notification + push | récapitulatif **du lundi**, s'il y a matière |
| Suspension (J+30) | notification + **courriel** | **alerte le jour même** |
| Rien à signaler | — | **aucun envoi** |

Le back-office porte en tête de l'onglet **Documents** la liste de ce qui expire, **triée par
urgence**, avec le nom du prestataire et le lien d'ouverture de la pièce. L'état s'affichait
déjà sur chaque document, mais il fallait ouvrir la fiche de chaque prestataire pour le voir :
sur trois, cela va ; sur trente, personne ne le fait. Les pièces qui ne suspendent pas y sont
signalées comme telles, pour ne pas se lire comme une urgence.

**Aucun envoi quotidien « tout va bien ».** Un courriel qu'on classe sans lire ne prévient plus
de rien le jour où il compte — c'est le raisonnement qui limite déjà les relances du prestataire
à une par semaine. Pour distinguer « rien à signaler » de « le traitement ne s'exécute plus », le
balayage horodate son passage dans `platform_settings.derniere_surveillance_documents`.

**Ce qui suspend, et ce qui ne suspend pas.** `EXPIRATION_BLOQUANTE` ne retient que ce qui met
quelqu'un en danger : RC Pro, URSSAF, pièce d'identité, titre de séjour, justificatif de
qualification. Un justificatif de domicile de quatre mois ne met personne en danger — on
relance, on n'exclut pas. Suspendre pour un motif disproportionné pousse à désactiver la règle
entière, et c'est alors l'assurance qui n'est plus surveillée.

**La suspension pour pièce expirée ne touche pas aux prestations déjà acceptées.**
`missions_enabled` ferme l'accès aux **nouvelles** prestations ; celles qui sont en cours vont à
leur terme. Annuler la prestation de demain parce qu'une attestation expire aujourd'hui
punirait le client, qui n'y est pour rien.

**Client suspendu** (décision du 24/12/2026, `e2e/115`) : même traitement pour ses
réservations à venir non démarrées (`client_id`, statuts `open` à `needs_replacement`) —
remboursées en entier, annulées, et le **prestataire** prévenu (« Prestation annulée par ALANE »,
sans le motif). Elles restaient prévues jusque-là : un prestataire pouvait travailler pour un
compte suspendu pour fraude. Une réservation **sans paiement rattaché** voit d'abord ses paiements
relus chez Stripe (`paiementsAboutisDe()`, puis la liste des paiements du client par
`paiementDejaAbouti()`, à jour quand la recherche a une minute de retard — 31/12/2026) : un paiement
abouti mais pas encore rattaché, ou une
lecture impossible, la laisse en place avec un message à l'administrateur — annulée, elle sortait
de tout ce qui relit les paiements orphelins, et l'argent restait encaissé (relecture du 30/12/2026).

**La suspension conservatoire du back-office, elle, les annule** (`suspend`, décision
d'Alexandre du 30/09/2026). Ce n'est pas la même mesure : `status = 'suspended'` **empêche
toute connexion**, le prestataire ne peut donc plus honorer ce qu'il a accepté. Ses
prestations restaient pourtant à son nom, et le client attendait quelqu'un qui ne viendrait
pas, sans en être prévenu. Chaque prestation `pending_acceptance`, `assigned` ou
`needs_replacement` **non démarrée** est désormais remboursée (`rembourserDepuisLeBO`,
frais compris, cashback rendu), annulée, et son client prévenu. Une prestation **déjà
démarrée** reste en place — il est à l'œuvre — et elle est signalée à l'administrateur, avec
les éventuels échecs de remboursement ; le tout est consigné dans `bo_logs.details`. Une
réservation réglée par l'**ancien portefeuille** (`wallet_…`) n'est jamais annulée d'office :
Stripe ne la rembourse pas, et l'annuler faisait perdre la somme au client, à qui l'on
annonçait un remboursement. Elle est signalée, à traiter à la main ; la suppression d'un
compte qui en a une est refusée pour la même raison (relecture du 01/10/2026).

**Les dates qui se déduisent sont calculées, les autres sont saisies.** Une attestation URSSAF
vaut six mois à compter de son émission : la date se calcule. La période de garantie d'une
RC Pro est écrite sur l'attestation et n'a aucun rapport avec le jour du dépôt : la déduire
donnerait une fausse date — et **une fausse date rassure à tort, ce qui est pire que pas de
date du tout**. Le back-office porte un champ de saisie à côté de chaque pièce concernée.

**Les trois vérifications officielles, gratuites, sont dans le back-office** à côté de la pièce
correspondante :

| Document | Service | Ce qu'il prouve |
|---|---|---|
| Attestation URSSAF | `urssaf.fr` — code de sécurité | Distingue une vraie attestation d'une reconstitution graphique |
| Diplôme Éducation nationale | CycladesVerif — QR code depuis 2025 ; `diplome.gouv.fr` — clé de vérification pour un diplôme plus ancien | Authenticité du CAP, BEP, BTS, bac |
| Carte professionnelle CNAPS | téléservice du ministère | La carte est-elle toujours active |

Aucune plateforme payante de conformité ne fait mieux : la plupart se contentent d'appeler ces
mêmes services. Le lien affiché **suit le métier** — pour un agent de sécurité, « diplômes »
renvoie au CNAPS ; pour un pâtissier, à CycladesVerif. Les liens pointent toujours vers le site
officiel, jamais vers un lien fourni par le prestataire, qui est le vecteur classique de la
fausse attestation.

**La référence à saisir, donnée par le prestataire** (décision d'Alexandre du 09/11/2026 —
migration `2026-11-09_documents_reference_verification.sql`, passée en recette puis en
production et vérifiée le 08/11/2026). Le service officiel demande un numéro — de carte, ou la clé d'un diplôme — qu'il
fallait lire sur le scan ou réclamer au prestataire. Celui-ci peut désormais le donner depuis son
onglet Documents, une fois le justificatif « Diplômes & certifications » déposé et tant qu'il
n'est pas vérifié. `/api/notify-doc` l'écrit dans `documents.reference_verification` (3 à 80
caractères, lettres, chiffres, espaces, points, tirets, barres — **jamais une adresse**), sur la
pièce déjà déposée ; le back-office l'affiche à côté du lien officiel, avec un bouton « copier ».
Les vérifications restent faites sur le site officiel, par l'équipe : la référence ne vaut pas
preuve. Un fichier redéposé efface la référence de l'ancien (`reference_verification: null`, 09/11/2026).

**L'offre de lancement : éligible par l'ancienneté, déclenchée par le travail** (15/09/2026).
Les 100 premiers prestataires bénéficient du quota Premium — 8 prestations par mois au lieu de
2 — sans payer l'abonnement. La règle tient en deux temps, à ne pas confondre.

| | Ce qui la détermine | Ce qui l'enregistre |
|---|---|---|
| **L'éligibilité** | les **100 premiers inscrits** dont l'accès aux prestations est ouvert, classés par date d'inscription | rien — elle se calcule |
| **Le déclenchement** | la **première prestation acceptée** | `profiles.offre_lancement_at` |

Le fait générateur a changé trois fois, toujours pour la même raison : une place consommée par
quelqu'un qui ne travaille pas. À l'inscription, un compte refusé la gardait ; à l'ouverture de
l'accès (24/08/2026), un compte validé qui ne travaillait jamais la gardait aussi. Aujourd'hui,
l'ancienneté donne le **droit** à l'offre, et le travail la **déclenche**.

Le filtre sur l'accès ouvert protège des inscriptions fantômes : cent faux comptes créés en une
soirée ne peuvent pas fermer l'offre, puisqu'ils ne passeront jamais la validation.

**L'éligibilité n'est évaluée qu'une fois, au déclenchement.** C'est ce qui rend le classement
stable : ouvrir l'accès à quelqu'un inscrit de longue date le fait entrer dans les 100 et en
pousse un autre dehors. Réévaluée à chaque lecture, cette bascule ferait perdre en cours de mois
une offre déjà accordée et déjà utilisée. Une fois `offre_lancement_at` posée, le mois est
acquis — le quota ne consulte plus aucun classement.

**L'offre dure jusqu'à la fin du mois civil du déclenchement.** Première prestation acceptée le
3 septembre : 8 prestations jusqu'au 30 septembre, puis retour au quota Gratuit.

> ⚠️ **Effet connu et assumé par Alexandre** : accepter sa première prestation le 28 ne laisse
> que trois jours d'offre. La règle est délibérée, elle n'est pas un oubli — ne pas la
> « corriger » sans le lui demander. Un test le verrouille.

**Sauf abonnement souscrit**, et cela ne coûte aucune ligne de code : `quotaPrestations` rend
directement la limite du plan dès qu'il n'est plus `free`, sans même consulter l'offre. Un
abonné Premium ou Elite n'est donc jamais concerné. Un test verrouille ce court-circuit.

La règle vit dans [`api/_offre.js`](api/_offre.js). `declencherOffreLancement()` est appelée sur
**les quatre chemins** par lesquels une prestation peut être acceptée — lien d'un courriel,
action `accept` de l'application, réponse à une demande directe, reprise d'un remplacement. Elle
est idempotente, écrit sous condition `is.null` **en base** plutôt que de lire puis écrire, et
ne lève jamais : une offre non déclenchée ne doit pas faire échouer l'acceptation d'une
prestation. Le mois se compte **en heure de Paris** — le 31 août à 22 h UTC, il est déjà le
1er septembre en France.

**Une offre épuisée disparaît** (16/09/2026). Les 100 places servies, l'offre n'est plus
annoncée nulle part — ni badge, ni mention à l'inscription, ni « 100/100 places, offre
terminée ». Un nouveau venu ne peut plus figurer parmi les 100 premiers inscrits : le lui
annoncer serait lui vendre ce qu'il n'aura pas.

**La décision est prise par le serveur, à un seul endroit.** `/api/prestataires?action=places`
renvoie `ouverte`, vrai si **les deux** conditions sont réunies : le réglage `launch_phase`
n'est pas explicitement fermé — une ligne absente vaut ouverte, comme dans `quotaPrestations` —
**et** il reste des places. En cas de doute, `ouverte` vaut `false`.

Côté écrans, `fetchOffreLancement()` est la seule source. Auparavant la question se posait à
trois endroits, chacun à sa façon — une constante du code, le réglage, le décompte des places —
et ils ont divergé **trois fois**. Seul le message « Tarif transparent » du tunnel de
réservation subsiste indépendamment : il ne promet rien de l'offre. **Ce n'était pas vrai partout jusqu'au 14/10/2026** (étude d'octobre 2026,
constaté en recette, `e2e/82`) : l'accueil du prestataire relisait ensuite `launch_phase` et
réécrivait la réponse du serveur — l'offre s'affichait avec « 0 place restante sur 100 » —,
l'écran « Mon abonnement » et « Comment ça marche ? » ne lisaient que le réglage (« 100/100 — offre
terminée »), et trois écrans l'annonçaient d'office le temps que le serveur réponde. L'écran
d'abonnement disait en outre « 8 prestations/mois gratuites », sans le second temps de la règle.

**Le réglage `launch_phase` gouverne l'annonce, pas seulement le quota** (16/09/2026). Constaté
en relevant les réglages réels : `launch_phase` valait `false`, et les deux écrans d'inscription
annonçaient pourtant « 8 prestations/mois gratuites aux 100 premiers » — ils lisaient
`isLaunchPhase()`, une **constante du code**, et non le réglage que consulte le serveur. Le
prestataire lisait une promesse que la plateforme refusait ensuite d'honorer.

C'était le **troisième écart de ce type sur cette même offre**. Les deux écrans lisent désormais
`platform_settings.launch_phase`, avec le même repli que le serveur — une ligne absente vaut
offre active, seul un `false` explicite la ferme. En cas d'échec de lecture, rien n'est annoncé :
ne pas promettre une offre qui existe est un moindre mal que d'en promettre une qui n'existe pas.

**Ce qui est annoncé doit correspondre à ce qui est appliqué**, et les deux temps doivent être
dits. Ne dire que l'éligibilité laisserait croire à une offre permanente ; ne dire que le
déclenchement laisserait croire qu'elle est ouverte à tous. L'écart entre l'annonce et la règle
serveur est une pratique commerciale trompeuse (art. L121-2 du Code de la consommation), et il
s'est déjà produit deux fois sur cette offre. **Les compteurs de places affichés comptent
l'éligibilité** — les comptes dont l'accès est ouvert —, car c'est la question que se pose celui
qui lit : reste-t-il de la place pour moi ? C'est testé des deux côtés.

`missions_enabled_at` **n'est pas supprimée** : elle garde son sens propre — la date d'ouverture
de l'accès — et sert au suivi. Elle ne commande plus l'offre.

**Le prix affiché et le prix prélevé sont comparés** (16/09/2026). Ils viennent de deux sources
qui ne se parlent pas : le prestataire voit `platform_settings.subscription_prices`, réglable
depuis le back-office, et il est prélevé du montant du tarif Stripe désigné par les variables
`STRIPE_PRICE_*`, réglable depuis le tableau de bord Stripe. **Rien ne les rapprochait.**
Modifier l'un sans l'autre fait afficher un prix et en prélever un second — et sur un
prélèvement récurrent, la réclamation n'arrive qu'au premier relevé bancaire.

[`api/_prix.js`](api/_prix.js) lit les deux et les compare, sur les quatre tarifs vendus
(Premium et Elite, mensuel et annuel). Le contrôle est branché **des deux côtés** : un bouton
« Comparer avec les tarifs Stripe » dans les réglages du back-office, et un passage automatique
dans le balayage quotidien, qui alerte par courriel.

**L'abonnement annuel vaut le prix mensuel × 12, moins 20 %** (règle confirmée le 25/09/2026) :
Premium 287,90 €/an (soit 23,99 €/mois), Elite 767,90 €/an (63,99 €/mois) pour 29,99 € et
79,99 € par mois. `prixAnnuel()` de `src/constants/plans.js` porte la règle. L'écran affiche
le prix annuel **réglé dans le back-office** (`subscription_prices.<formule>.yearly`, celui que ce
contrôle compare à Stripe), ramené au mois et suivi de « facturés une fois par an » ; à défaut
de réglage, la règle. Il affichait `Math.round(mensuel × 0,8)` — « 24 € » —, arrondi à l'euro et
sans dire que le prélèvement est annuel. Le back-office rappelle sous chaque champ annuel le
montant qu'impose la règle.

**Il ne corrige rien, et c'est délibéré** : baisser le prélèvement léserait l'entreprise,
relever l'affichage léserait le prestataire. C'est un arbitrage, pas une réparation — un test
interdit d'ailleurs toute écriture depuis ce module.

**« Je n'ai pas pu vérifier » n'est pas « tout va bien ».** Une clé Stripe absente, un tarif
introuvable ou un tarif à paliers rendent `indisponible` et non `ok` : ils se journalisent sans
déclencher d'alerte — ils relèvent de l'exploitation, pas d'une promesse trompeuse. Seul un
écart constaté réveille quelqu'un.

**Deux compteurs mensuels, à ne pas confondre** (séparés le 27/08/2026) :

| Colonne | À qui elle sert | Incrémentée quand |
|---|---|---|
| `missions_completed_month` | **Prestataire** — son quota mensuel (2 en Gratuit, 8 en Premium) | il termine une prestation |
| `commandes_mois` | **Client** — son palier de cashback (0,5 % à 1,5 %) | une prestation qu'il a commandée est validée |

Les deux étaient une seule colonne. Un compte exerçant les deux rôles voyait donc son palier
client gonflé par ses propres prestations — un compte à zéro commande affichait « Palier 🥈
Silver ». Dans l'autre sens, une commande consommait son quota de prestataire. Le traitement
mensuel remet **les deux** à zéro ; la fonction `increment_cashback()` vise `commandes_mois`.
Ni l'une ni l'autre n'est modifiable depuis le navigateur. Seules les journées **assurées**
s'ajoutent à `commandes_mois` (`joursAuQuota()`), sur les trois chemins de validation, comme pour
le palier de la prestation elle-même : la journée non assurée relevait jusqu'au 30/12/2026 les
paliers des commandes suivantes.

**Fiche du client illisible à la validation** (21/11/2026) : le palier se lit dans
`commandes_mois`. Illisible, il était calculé comme pour un premier achat du mois — un cashback
trop bas, crédité et annoncé sans trace — par la validation du client (`complete`), la validation
automatique et « Valider de force ». Désormais rien n'est crédité et le journal dit de recalculer
et créditer à la main. Le crédit de **secours** de `complete` (valeur absolue, quand
`increment_cashback()` échoue) est conditionné au solde et au compteur lus : il effaçait tout
crédit ou débit survenu entre la lecture et l'écriture. Le 22/11/2026 : `complete` ne retente plus
`increment_cashback()` qu'après un 503 (rien n'a été exécuté) — après un 504 ou une coupure,
souvent postérieurs à l'exécution, le nouvel essai doublait le cashback et le compte des
commandes, la procédure n'étant pas idempotente ; sur une telle issue incertaine, le journal dit
de vérifier le solde avant tout crédit à la main. Et la validation automatique **attend** le
crédit avant d'annoncer « Cashback crédité » (notification et e-mail) : elle l'annonçait en même
temps qu'elle le demandait, crédité ou non.

**`missions`** — la prestation. C'est l'objet central. Attention : **il n'existe pas de table
`prestations`**, malgré le vocabulaire employé dans l'interface.
Statuts autorisés : `open`, `pending_acceptance`, `assigned`, `needs_replacement`,
`completed`, `closed`, `cancelled`, `disputed`, `rejected`, `refused`.

`contrat_client_signe_at` et `contrat_presta_signe_at` sont les signatures du contrat de
prestation, posées par le serveur : celle du client au paiement, celle du prestataire à
l'acceptation (depuis le 01/10/2026 — voir §5 « La signature du client n'était jamais
enregistrée »). `fin_attestee_presta_at` (ajoutée le 01/10/2026) est l'attestation de fin de
prestation du prestataire (`validate_presta`).

`acceptee_at` (migration `2026-11-01_pilotage_acceptee_at.sql` — passée en recette puis en
production le 02/11/2026) est la **première** acceptation par un prestataire : posée par le déclencheur
`missions_acceptee_at` quand la prestation passe à `assigned` **depuis une demande en attente** (`open`,
`pending_acceptance`), quel que soit le chemin (e-mail, écran, candidature choisie, webhook Stripe) —
pas sur un remplacement ni une réaffectation ; depuis `needs_replacement` aussi, mais seulement pour une prestation créée à partir du 03/11/2026, quand personne n'a encore accepté (le webhook pose ce statut sur un paiement dont le prestataire n'a pas été retenu — migration `2026-11-03_pilotage_acceptee_at_remplacement.sql`, passée en recette puis en production et vérifiée des deux côtés le 03/11/2026) — jamais déplacée ensuite sauf à la main depuis l'éditeur SQL,
imposée à l'INSERT et jamais écrite par le code ni par le navigateur. Rien n'est inventé pour les
prestations antérieures. Elle sert au délai d'acceptation du tableau « 📈 Pilotage de l'activité ».

`retractation_renonciation_at` et `retractation_version` portent la preuve que le client a
demandé l'exécution avant la fin du délai de rétractation et reconnu perdre son droit après
exécution complète (CGPS art. 8.3). La version est enregistrée avec la date : sans elle, on
saurait dans deux ans QUAND le client a renoncé, mais pas À QUOI. Elles restent NULL sur les
prestations antérieures au 15/08/2026 — le droit n'y a pas été purgé, et il faut que cela
reste visible.

Le versement au prestataire se suit sur `payout_status`
(`pending` → `processing` → `transferred`, ou `failed`, ou `held` en cas de retenue),
`payout_amount` (le montant dû, figé à la clôture), `payout_due_at` (l'instant à partir
duquel le virement est émissible, soit la fin de la prestation + 48 h),
`payout_hold_reason` / `payout_hold_at` / `payout_hold_until` (retenue de l'art. 7.4) et
`payout_compensation` (somme retenue au titre de l'art. 8B.3).
Ces colonnes sont écrites **dans l'écriture même qui clôt la prestation**, conditionnée à
`status=eq.assigned` — par la validation du client (`complete`), l'arrêt en cours
(`cancel_in_progress`, « arrêter toute la prestation »), la validation automatique et la
validation forcée. Jusqu'au 11/11/2026, `complete` et `cancel_in_progress` les écrivaient à part,
juste après : un échec laissait une prestation `completed` sans versement, que le traitement des
versements ne voit jamais, et l'arrêt en cours, sans condition, pouvait écraser une validation du
même instant. Exception voulue : l'arrêt de **toute** la prestation rembourse le client **avant**
d'écrire ; son écriture accepte donc une prestation qu'une validation vient de clore, tant que le
versement est encore en attente (`status=in.(assigned,completed)` et `payout_status` vide ou
`pending`), pour fixer le versement au prorata. Limitée à `assigned` le 11/11/2026, elle laissait
dans ce cas le client remboursé **et** le prestataire payé en entier (relecture du 12/11/2026).
Le prestataire est prévenu (notification et push) quand son virement part, et quand Stripe le
refuse (`avisDeVersement()`, `api/_virement.js`) — il ne l'était pas avant le 14/10/2026.
Le traitement des versements lit **tous** les versements dus (`lireTout`) et traite d'abord ceux
qui peuvent partir — compte de virement actif, ou retenue à poser (en cours : une retenue échue ne compte plus, 27/10/2026) —, en gardant au moins 20 places
pour relire les autres comptes (`ordonnerVersements()`, 26/10/2026) : les versements bloqués faute de
compte occupaient la file, et au-delà de 1 000 dus, certains n'étaient jamais lus.
Voir « Le versement au prestataire » au §6.

`cashback_applique` porte la part du prix réglée en cashback et `cashback_debite` dit si le
solde du client a réellement été prélevé. La seconde n'est pas une redondance : entre la
création de l'intention de paiement et sa confirmation, `cashback_applique` porte une réduction
PROMISE que rien n'a encore consommée — un panier abandonné ne doit rien coûter au client.
Et le débit vérifie ce que la carte a **réellement** payé (`payePleinTarif()`, relecture du
23/10/2026) : un paiement au plein tarif — deux paiements préparés, case décochée puis cochée,
le premier confirmé — ne prend rien sur le solde et remet `cashback_applique` à 0, qui plafonne
les remboursements. **L'inverse** (relecture du 30/12/2026) : case cochée puis décochée, et le
premier paiement, réduit, confirmé — la seconde préparation avait remis `cashback_applique` à 0,
si bien que rien n'était débité : le client payait moins et gardait son cashback, à chaque
réservation. Le webhook appelle désormais `alignerReductionSurPaiement()` (`api/_cashback.js`)
avant le débit : chaque paiement porte sa propre réduction (`metadata[cashback_applique]`, écrite
par `stripe-intent`), et si elle dépasse celle inscrite sur la prestation, celle-ci est réécrite
puis débitée (`reductionReelle()`, plafonnée à la part du prix que la carte n'a **pas** payée —
02/01/2027 : ramenée au prix entier la veille, elle faisait payer deux fois un prix baissé après la
préparation, et rendait la carte impossible à rembourser). Du 30 au 31/12/2026, la réduction était déduite de l'écart entre
le prix et le montant reçu : un prix modifié après la préparation aurait été pris sur le solde d'un
client qui n'avait pas choisi d'utiliser son cashback.

`cashback_gagne` (numeric, 0 par défaut, migration `2026-12-24_missions_cashback_gagne.sql`) retient
le cashback **crédité** au client à la validation de la prestation (`complete`, validation
automatique, `force_complete`). Quand la prestation est ensuite remboursée — litige tranché pour
le client, « Rembourser » ou « Annuler et rembourser » du back-office, remboursement Stripe du
back-office —, `reprendreCashbackGagne()` (`api/_reprise_cashback.js`) en reprend la même
proportion que ce qui est rendu, sur le solde du client, **sans jamais le rendre négatif**, et le
prévient (« Cashback ajusté »). La reprise est prise sur la prestation par une écriture
conditionnelle avant tout débit : deux chemins simultanés ne reprennent pas deux fois. Décision du
24/12/2026 (CGPS 5B.1) : le client gardait jusque-là le cashback d'une prestation remboursée.
Colonne absente, rien n'est retenu ni repris, et le journal le dit. Les prestations validées avant
la migration valent 0.

`resolution_proposee` (`verser_prestataire` | `rembourser_client`, sous contrainte `CHECK`),
`resolution_motif`, `resolution_montant`, `resolution_notifiee_at`, `resolution_echeance_at`,
`resolution_opposition_par` / `resolution_opposition_at` et `resolution_executee_cause`
portent le dénouement d'un litige : la proposition formulée par ALANE, le délai de 48 h
pendant lequel chacune des deux parties peut s'y opposer, et la cause qui a finalement fait
bouger les fonds — accord tacite, décision de justice, ou procédure de l'établissement de
paiement. C'est la seule chose qu'on aura à produire si l'on demande un jour au titre de quoi
l'argent a bougé. Voir « Dénouer un litige » au §6.

`resolution_acceptation_client_at` et `resolution_acceptation_prestataire_at` (timestamptz,
nullables) enregistrent l'acceptation EXPRESSE d'une proposition par chacune des parties.
Ajoutées le 21/08/2026 : l'écran ne proposait que « Je m'oppose », et accepter consistait à ne
rien faire pendant 48 h. Une acceptation seule ne dénoue rien — l'article 17.1 exige l'accord
des parties. Lorsque les deux sont renseignées, `resolution_echeance_at` est ramenée à
l'instant présent et le traitement automatique exécute la proposition à son passage suivant :
c'est le MÊME chemin que l'accord tacite, aucune logique d'exécution n'est dupliquée. Non
modifiables depuis le navigateur — une partie pourrait sinon inscrire l'acceptation de l'autre.

`alerte_sans_prestataire_at` (timestamptz, nullable) marque l'envoi de l'avertissement adressé
au client 6 h avant l'annulation automatique d'une prestation que personne n'a acceptée. Elle
ne sert qu'à ne l'envoyer qu'une fois. Non modifiable depuis le navigateur : un client pourrait
sinon l'effacer pour être alerté en boucle, ou la remplir pour ne jamais l'être.

`resolution_montant` (numérique, nullable, `CHECK > 0`) porte le montant d'un remboursement
PARTIEL. `NULL` — le cas courant — vaut remboursement du prix de la prestation, frais de
service retenus. Elle n'a de sens qu'avec `resolution_proposee = 'rembourser_client'` ; un
versement au prestataire la laisse nulle. Elle a été ajoutée le 21/08/2026 : sans elle, un
litige partiel — deux heures sur trois réalisées — n'avait que deux issues, tout rendre ou ne
rien rendre, et l'arbitre devait choisir celle qui lésait le moins mal. Comme toutes les
colonnes qui décident d'un montant, elle n'est pas modifiable depuis le navigateur.

**`creances_prestataires`** — les sommes dues par un prestataire à ALANE (art. 8B.3), avec
leur reste à recouvrer, leur notification et leur date d'exigibilité. `prestataire_id` est
`NULL` pour une créance dont le compte a été supprimé (`ON DELETE SET NULL`, 14/10/2026).
**`compensations_versements`** — le journal des retenues opérées sur chaque versement. Les
deux sont en lecture seule pour l'intéressé (RLS `SELECT` sur `auth.uid()`) ; créer ou
éteindre une créance passe par `/api`.

**`documents`** — les pièces justificatives des prestataires. `verified_at` date la
vérification, `expires_at` porte la fin de validité des attestations qui en ont une (RC Pro,
URSSAF), `purged_at` marque la suppression du fichier.

> **La date saisie à la main au back-office ne s'enregistrait pas** (corrigé le 23/09/2026).
> `set_expiration` écrivait dans `date_expiration`, une colonne qui n'a jamais existé.
> PostgREST refusait la requête entière : chaque saisie finissait sur « La date n'a pas pu
> être enregistrée », et le badge d'expiration de la fenêtre des documents, calculé sur le
> même mauvais nom, ne s'affichait jamais. Une pièce dont la date n'était connue que par
> cette saisie — typiquement une RC Pro — n'était surveillée par personne. `npm run colonnes`
> l'aurait signalé : c'est la requête à passer après chaque migration.

**L'attestation URSSAF se fournit sous deux mois, pas le jour de l'inscription** (23/09/2026).
Elle ne s'obtient qu'une fois le compte URSSAF ouvert — quatre à six semaines après
l'immatriculation. L'exiger au dépôt du dossier fermait la plateforme à tout auto-entrepreneur
qui vient de se déclarer, c'est-à-dire précisément à ceux que la promesse « zéro commission »
attire.

`DELAI_REGULARISATION` (`api/_documents.js`) porte ce délai — 60 jours — et
`etatRegularisation()` en donne l'état. **Ce n'est pas une tolérance : c'est une échéance.**
Passé le terme sans pièce vérifiée, l'accès aux prestations se ferme, comme pour une pièce
périmée.

**Le délai part de l'IMMATRICULATION, pas de l'inscription sur ALANE** (23/09/2026). Sa raison
d'être est l'attente du compte URSSAF, qui suit l'immatriculation. Le faire partir de l'arrivée
sur ALANE donnait deux mois sans attestation à **tout le monde**, y compris — cas très
majoritaire — à des prestataires immatriculés depuis des années, qui ont déjà la leur.
`api/_sirene.js` lit `date_creation` dans la base SIRENE (`recherche-entreprises.api.gouv.fr`,
service public, gratuit, sans clé) à partir de `profiles.siret`.

Deux garde-fous encadrent ce calcul :

- **Date inconnue = pas de sanction.** SIRET illisible, entreprise introuvable, service muet :
  `etatRegularisation()` retombe sur l'ancien calcul (inscription + 60 jours). Le balayage est
  une surveillance, pas une sanction — on ne suspend jamais faute de savoir.
- **`DELAI_DEPOT_MINIMAL` = 15 jours.** Un prestataire immatriculé de longue date n'est pas
  suspendu le lendemain de son inscription : il garde quinze jours pour ouvrir l'écran des
  documents. L'échéance est donc `max(immatriculation + 60 j, inscription + 15 j)`.

| Où | Ce qui change |
|---|---|
| Balayage quotidien `?action=documents` | une **seconde passe** part des COMPTES et non des pièces : la première ne pouvait rien voir d'un document jamais déposé. SIRENE n'est interrogé que pour les comptes à qui il manque réellement une pièce |
| `enable_missions` | refuse de rouvrir l'accès si le délai est dépassé — sans quoi le back-office rouvrirait le matin ce que le balayage referme la nuit |
| Attestation client | distingue « en cours d'obtention, à fournir avant le … » de « non vérifiée » |

> Une pièce **déposée mais non vérifiée** ne compte pas comme fournie. Déposer n'est pas
> prouver, et c'est la vérification qu'ALANE atteste.

**Le client peut PROUVER les vérifications, pas seulement les croire** (23/09/2026). L'action
`attestation_conformite` de `/api/missions` établit, à la demande du client et pour une
prestation donnée, l'état des quatre pièces qui l'intéressent : attestation de vigilance
URSSAF, immatriculation, RC Pro et pièce d'identité.

Deux règles la gouvernent :

- **La validité s'apprécie au jour de la prestation**, jamais au jour où l'attestation est
  tirée. Une pièce expirée depuis n'efface pas une prestation qui s'est déroulée
  régulièrement — et une pièce déposée après coup ne couvre pas rétroactivement.
- **Aucune pièce ne circule.** Seuls partent la date de vérification, la date de fin de
  validité et le constat. La pièce d'identité d'un prestataire n'a pas à se retrouver chez ses
  clients ; ce que le client doit pouvoir justifier, c'est que la vérification a eu lieu.

Seul le client de cette prestation y a accès (`403` sinon), et seulement si un prestataire est
affecté. L'écran est accessible depuis l'historique, à côté de la facture.

> **Pourquoi ce document existe.** L'article L8222-1 du Code du travail n'impose au donneur
> d'ordre de vérifier l'attestation de vigilance qu'à partir de **5 000 € HT** par contrat,
> puis tous les six mois. En dessous du seuil, le client n'a rien à vérifier — mais il reste
> exposé à la solidarité financière de l'article L8222-2 s'il a fermé les yeux sur un travail
> dissimulé. ALANE exige ces pièces de tout prestataire dès l'inscription, bien au-delà de ce
> que la loi demande au client : l'attestation transforme cette exigence en argument
> opposable.

**La purge des pièces d'identité supprime le FICHIER, pas la LIGNE.** CNI, Kbis et
justificatif de domicile partent du stockage 30 jours après la vérification, et au plus tard
12 mois après le dépôt même sans vérification (CGPS art. 14.4, `api/_conservation.js`). La
ligne survit avec `purged_at` : elle est la preuve que la vérification a eu lieu, ce
qu'ALANE doit pouvoir justifier (art. L8222-1 du Code du travail, CGPS art. 10B.8 et 10D.4).
Supprimer la ligne effacerait la démarche en même temps que la pièce. Si la suppression du
fichier échoue, `purged_at` n'est **pas** écrit — sinon la pièce serait réputée supprimée
alors qu'elle est toujours là, et plus rien ne repasserait dessus. Pour la même raison, une
pièce **redéposée** après une purge perd sa marque (`notify-doc`, 30/09/2026) : elle la
gardait, et la nouvelle pièce d'identité n'aurait jamais été purgée. La preuve de l'ancienne
vérification disparaît alors avec elle — c'est la nouvelle pièce qui sera vérifiée.

**La résiliation d'un compte professionnel passe par un préavis de 30 jours** (CGPS art. 16.2,
règlement P2B). `resiliation_prevue_at` porte la date d'effet, `resiliation_motif` ce qui a été
notifié — une décision qu'on ne sait plus justifier ne se défend pas. Le compte fonctionne
normalement pendant le préavis : un préavis n'est pas une suspension. Le traitement quotidien
exécute à l'échéance, mais **reporte** si une prestation est en cours ou si un versement reste
dû — supprimer le compte le ferait disparaître avec l'argent.

Les attestations RC Pro sont relancées 30 jours avant l'échéance, puis à l'expiration, et
l'accès aux propositions est suspendu 30 jours après (`missions_enabled = false`), comme
l'écrit l'article 19.1. La suspension ne dépend pas de l'envoi de la relance : elle tombe au
terme de la tolérance, que l'e-mail soit parti ou non.
Types : `photo`, `kbis`, `urssaf`, `cni`, `domicile`, `rib`, `rc_pro`, `diplomes`, `tva`,
`autre`, `titre_sejour`, `casier`. **Un seul document par prestataire et par type** (contrainte unique).

**`casier` — l'extrait de casier judiciaire** (bulletin n° 3 ; décision d'Alexandre du 09/11/2026,
migration `2026-11-09_documents_casier_judiciaire.sql` — passée en recette puis en
production et vérifiée le 08/11/2026). ALANE l'exige — aucun texte ne l'impose — pour les métiers au contact d'enfants,
`METIERS_CASIER` d'`api/_qualifications.js` : les deux gardes d'enfants, l'animateur club
enfants, l'animateur périscolaire et le professeur particulier. Comme un titre professionnel, il
ouvre le **métier** et non le compte : `peutExercer()` refuse ces métiers tant que l'extrait
n'est pas vérifié ou qu'il a dépassé son échéance, que le back-office saisit à la vérification
(un an après l'émission). `justificatifsDe()` d'`api/_habilitations.js` le lit avec le
justificatif `diplomes`, sous la clé `casier`. `docsRequisPour()` ne le demande qu'à qui
déclare un de ces métiers, et l'exige alors pour ouvrir l'accès. Les CGPS (art. 3) le disent
depuis la version du 9 novembre 2026. Éprouvé par `e2e/14`. Validé sans date (« Tout valider », saisie laissée vide), il reçoit une échéance d'un an à compter de la vérification (`verify_doc`) : sans elle, `casierValide()` le tenait pour valable à vie (relecture du 09/11/2026). Et `casierValide()` lui-même ne tient plus une échéance absente pour illimitée — extrait vérifié avant ce correctif, ou date effacée depuis le back-office : il vaut un an après `verified_at`, et rien sans elle (10/11/2026). Le bandeau « Justificatif à fournir » du prestataire nomme les métiers fermés faute d'extrait.

**`titre_sejour` n'était pas accepté par la contrainte `documents_type_check`** jusqu'au
25/09/2026 (migration `2026-09-25_documents_titre_de_sejour`, appliquée en production le
27/09/2026 par Alexandre, vérifiée en lecture seule) : le titre de séjour, réclamé aux
ressortissants hors UE depuis le 11/09, ne pouvait pas être déposé. Et l'ouverture de l'accès
aux prestations (`enable_missions`) ne l'exigeait pas — l'exigence ne vivait que dans l'écran.
Elle exige désormais, pour un prestataire dont `user_metadata.nationalite` contient « hors »,
un titre de séjour **déposé et vérifié**, comme la carte professionnelle d'un métier réglementé.

**`candidatures`** — les prestataires qui se proposent sur une demande diffusée (`missions.status =
'open'`, sans prestataire). Statuts : `pending`, `accepted`, `rejected` ; une seule par
`(mission_id, prestataire_id)`. **Écrite et lue uniquement par `/api`** (`candidater`,
`get_candidatures`, `fermerDiffusion`) : la RLS ne donne la lecture qu'au prestataire auteur, et
aucune écriture au navigateur. Voir §6 « Ne pas choisir le prestataire ».

**`messages`** — la messagerie client ↔ prestataire. Chaque message porte ses **deux
participants en colonnes** (`client_id`, `prestataire_id`), son auteur (`sender_id`, `sender_tag`
= `client` | `prestataire`) et `lu_at` (posé quand le destinataire ouvre la conversation).
`conversation_key` (`prov{P}-user{C}`) reste écrite, pour l'historique, mais plus rien ne la lit
pour décider d'un droit. **Écrite uniquement par `/api`** (`envoyer_message`, qui exige une
prestation en commun ; `marquer_messages_lus`, par le destinataire seul). Le navigateur n'a que
la lecture, limitée aux participants. Publiée pour le temps réel. Pas de clé étrangère vers les
comptes, volontairement : un message survit à la suppression de son auteur (CGPS 17.1, pièce
conservée). Voir §5 « Messagerie : des participants explicites ».

**`notifications`**, **`support_tickets`**, **`ratings`**,
**`tracking_positions`** (géolocalisation en cours de prestation), **`favorites`**,
**`push_subscriptions`**.

**`visits`** — compteur de visites anonymes. Une ligne est insérée au premier chargement de
chaque session (`App.jsx:1103`), avec un simple `session_id` et aucune donnée personnelle.

**`wallet_topups`** — le registre des recharges du portefeuille, clé primaire = identifiant
du paiement Stripe. `montant_rembourse` porte ce qui a déjà été rendu sur chaque recharge :
sans lui, une seconde demande de remboursement rejouerait les mêmes, Stripe refuserait, mais
le solde du client aurait été débité deux fois.

**`booking_drafts`** — réservations abandonnées en cours de tunnel. Écrites par
`booking-draft.js` à l'entrée du tunnel et effacées à la fin ; `cron-abandon.js` les relit
pour envoyer les relances. L'effacement dépend du navigateur (`clearDraft`, sans garantie) :
depuis le 13/10/2026, `cron-abandon` relit la prestation du brouillon et ne relance pas une
réservation **payée**, annulée ou disparue (`relanceSansObjet()`) — 83 clients de la recette
avaient reçu « vous n'avez pas finalisé votre réservation » après avoir payé.

**`contracts`** — contrats de prestation générés et signés (`client-screens.jsx:4756`).

### Fonctions SQL (RPC)

**Le déclencheur `missions_field_tamper_guard` ne couvre que les `UPDATE`.** Vérifié en base
le 30/07/2026 : `CREATE TRIGGER missions_field_tamper_guard BEFORE UPDATE ON public.missions`.
Une ligne `missions` est **insérée par le navigateur du client** (`App.jsx`,
`client-screens.jsx`) : à la création, il choisit donc librement `tarif_horaire` et
`montant_total`. Ne jamais considérer ces deux champs comme fiables. Ils sont contrôlés
côté serveur à deux endroits, et il faut les deux :

- `api/_montant.js` (`verifierMontant`) — le total moins la part horaire doit correspondre à
  l'un des trois frais de service du barème, sinon le paiement est refusé. Appelé par
  **`stripe-intent.js`**, seul chemin d'encaissement depuis la suppression de `wallet.js`
  (23/09/2026). Le portefeuille prépayé, second chemin, n'avait pas été contrôlé jusqu'au
  06/08/2026 : un client pouvait créer sa prestation avec `montant_total = tarif × heures`, la
  régler depuis son portefeuille et ne payer aucun frais de service ;
- `api/missions.js` (`assign_after_payment`) — le tarif horaire payé ne peut pas être
  inférieur au `tarif_net` réellement annoncé par le prestataire affecté, et une prestation
  sans tarif (0 ou absent) n'est jamais affectée : le client est remboursé (14/10/2026,
  `e2e/88` — 2 € payés suffisaient à engager un prestataire, qui n'aurait rien touché) ;
- `api/_paiement.js` — à l'affectation, le montant réellement encaissé par Stripe doit être
  celui de la prestation (prix plein, ou réduit du cashback retenu).

**`missions_creation_guard`** (migration `2026-07-30_secu_verrou_creation_prestation.sql`)
double ces contrôles au niveau de la base, seul endroit qu'aucun chemin d'écriture ne peut
contourner. Pour un compte connecté, il interdit à la création : un `client_id` autre que
soi-même, un `prestataire_id` renseigné, un statut hors `open`/`pending_acceptance`, un
`stripe_payment_intent`, un `acceptance_deadline`, un pointage antidaté, et un
`montant_total` inférieur à la seule part horaire (frais de service négatifs). `service_role`
et les rôles d'administration sont exemptés. Il pose une **borne basse** sur le montant, pas
le calcul exact du tarif : reproduire la grille tarifaire en base finirait par diverger du
tunnel de réservation et bloquerait des réservations légitimes.

> **⚠️ Il ne bloquait RIEN, et n'était posé nulle part** (constaté le 24/09/2026). Le
> déclencheur manquait en production comme en recette ; et une fois posé sur la recette, un
> client créait sans peine une prestation déjà affectée, une autre à 1 € pour 104 € de
> travail, une troisième avec un faux paiement. La fonction est `SECURITY DEFINER`,
> propriété de `postgres` : `current_user` y vaut toujours `postgres`, et sa première ligne
> exemptait `postgres`. La migration `2026-09-24_secu_verrou_creation_prestation_effectif`
> juge désormais sur le rôle du **jeton** (`auth.role()` : `authenticated` ou `anon` sont
> contrôlés, `service_role` et l'éditeur SQL passent) et pose le déclencheur. **Appliquée en
> recette le 24/09/2026** — scénario `e2e/12` : sept fraudes refusées, les deux créations de
> l'application acceptées, scénarios 06 à 09 verts. **Appliquée en production le 25/09/2026**
> par Alexandre (éditeur SQL), vérifiée le même jour en lecture seule : deux déclencheurs sur
> `missions`, exemption par `auth.role()`.
>
> Le verrou des modifications, `prevent_missions_field_tampering`, n'a pas ce défaut : il
> exempte sur `auth.uid() IS NULL`, ce qui ne dépend pas du propriétaire de la fonction.

**Il laissait passer ce qui fixe la part du prestataire** (relecture du 06/10/2026). Le
navigateur peut créer une prestation, et rien n'interdisait d'y poser déjà `actual_hours = 24`,
des heures supplémentaires à 500 €/h, un versement ou un cashback : le client payait le prix
recalculé par le serveur, et la clôture versait au prestataire ce qu'il avait écrit. Depuis
la migration `2026-10-06_heures_supp_par_journee.sql`, la création refuse toute valeur autre
que celle par défaut sur `actual_hours`, les colonnes `extra_hours_*`, les heures ajoutées
(`montant_heures_ajoutees`, `heures_ajoutees_*`), `heures_perdues`, le versement
(`payout_*`, `stripe_transfer_id`), `invoice_number` et le cashback. Relevé avant (CLAUDE.md
1.6) : les deux créations de l'application n'envoient aucune de ces colonnes. **Appliquée en
recette le 06/10/2026** — `e2e/12` et `e2e/70`. **Appliquée en production le 06/10/2026** par
Alexandre (éditeur SQL), vérifiée le même jour : six colonnes, quatre contraintes, garde à jour,
un déclencheur.

**`wallet_topups`** — le registre des recharges de portefeuille. La clé primaire est
l'identifiant du paiement Stripe : c'est la base, et non le code, qui empêche qu'une même
recharge soit créditée deux fois. Lisible par le seul service role. `user_id` passe à `NULL` quand le compte est
supprimé (`ON DELETE SET NULL` depuis le 14/10/2026 ; la ligne était effacée). Avant elle, l'argent
entrait dans le portefeuille sans laisser aucune trace — un solde ne pouvait être ni
justifié, ni rapproché des encaissements Stripe.

Quatre procédures stockées sont appelées depuis le code, et n'existent donc que dans la base.
`check_prestataire_slot` existe encore en base mais **n'est plus appelée** depuis le 23/12/2026 :
elle comptait des **prestations** (`assigned` ou `pending_acceptance`, y compris celle qu'on
accepte), alors que le quota se compte en **jours** (CGPS 6B.2). Constaté en recette : à un jour
restant sur deux, une prestation d'un jour était refusée ; à deux jours restants, une série de dix
jours passait. Le quota se calcule désormais dans `quotaMensuelAtteint()` (`api/missions.js`) :
**mois par mois** (relecture du 24/12/2026, `verdictQuotaParMois`) : pour chaque mois civil que
touche la prestation à accepter, `limite − jours des prestations déjà acceptées tombant ce mois-là −
(missions_completed_month si c'est le mois en cours) ≥ jours de la prestation dans ce mois`. Compter
toutes les prestations acceptées dans le mois en cours faisait qu'une série de janvier, acceptée en
décembre, bloquait décembre. Les trois chemins d'acceptation (prestataire, lien de l'e-mail, reprise d'une demande)
et l'acceptation d'une proposition par le client l'utilisent ; `refresh_plan` renvoie
`jours_utilises`, que le compteur de l'écran affiche (`src/tests/api/quota-en-jours.test.js`,
`e2e/111`). La supprimer de la base reste à décider (règle 2.4).
À la clôture, `compterAuQuota()` n'ajoute au compteur que les jours **du mois en cours** : ceux d'un
mois écoulé en sont retirés (relecture du 25/12/2026). Une journée non assurée d'un mois écoulé, déjà retirée par
l'appelant, ne l'est pas une seconde fois (26/12/2026). Une série du 28/12 au 03/01 validée le 03/01
ajoutait ses sept jours à janvier, et une prestation que la règle d'acceptation annonçait possible
était refusée.

- Le compteur `missions_completed_month` est écrit **sous condition de la valeur lue** (trois essais :
  deux validations simultanées s'effaçaient l'une l'autre, relecture du 30/12/2026), et un refus est
  journalisé. Il est incrémenté par `compterAuQuota()` (`api/missions.js`) à la
  validation par le client **et**, depuis le 14/10/2026, à la validation automatique — qui ne
  comptait rien : la place se libérait. Depuis le 15/10/2026 (`e2e/96`,
  `src/tests/api/quota-clotures.test.js`), par toutes les clôtures qui paient le prestataire :
  la validation forcée du back-office (qui tenait sa propre version : une journée quelle que
  soit la durée, et le quota gratuit jamais marqué épuisé), l'arrêt complet d'une prestation
  en cours (les journées faites, pas les journées annulées) et le dénouement d'un litige qui
  verse quelque chose au prestataire — seulement s'il a été contesté avant la validation,
  sans quoi elle l'avait déjà comptée. Un litige intégralement remboursé ne compte pas.
- `increment_cashback` — crédite le cashback de façon atomique. **Appelable par `service_role`
  uniquement** : elle ne vérifie pas son appelant. Le 27/08/2026 une migration l'a supprimée
  puis recréée, et le verrou a disparu avec elle (un `DROP FUNCTION` perd les droits, un
  `CREATE OR REPLACE` les conserve) : n'importe qui pouvait créditer n'importe quel compte
  jusqu'au 23/09/2026. Toute migration qui recrée une fonction `SECURITY DEFINER` refait
  son `REVOKE` — voir `2026-09-23_secu_fermer_increment_cashback.sql`.
- `debiter_cashback_mission(p_mission_id)` — **réserve, débite et note** le cashback consommé
  par une prestation, en une transaction sous verrou de ligne (`2026-10-05_cashback_debit_atomique.sql`).
  `debiterCashback()` l'appelle d'abord ; en trois écritures séparées, une coupure entre la
  réservation et le débit laissait la prestation « débitée » sans débit, et une annulation
  rendait ensuite un cashback jamais pris. Absente ou en erreur, le code garde l'ancien
  chemin (même drapeau, pas de double débit). `service_role` uniquement. Renvoie `etat`
  (`debite`, `deja_debite`, `rien`, `solde_nul`, `introuvable`, `profil_introuvable`),
  `debite`, `solde`. Appliquée sur la recette puis en production le 05/10/2026.
- `crediter_portefeuille` — enregistre une recharge et incrémente le solde dans une seule
  transaction ; renvoie `NULL` si la recharge avait déjà été traitée. Le webhook sait
  fonctionner sans elle (repli sur l'ancien crédit, non protégé, signalé dans les journaux).
- `prestations_terminees_par_prestataire()` — une ligne par prestataire (`prestataire_id`,
  `nombre`) : le compteur « prestations réalisées » du catalogue
  (`2026-10-09_perf_compteur_prestations_terminees.sql`). `/api/prestataires` lisait toutes les
  prestations terminées pour les compter, un volume sans fin qui échouait au-delà de 50 000.
  Lecture seule, `SECURITY INVOKER`, `service_role` uniquement. Absente ou en erreur, le code
  garde la lecture complète (signalée dans les journaux). Appliquée sur la recette puis en
  production le 09/10/2026 ; l'appel par le catalogue est vérifié sur la recette.

Comme elles ne sont pas visibles dans les fichiers SQL du dépôt, une modification de leur
signature casse le code sans que rien ne le signale. **La référence, c'est la base.**

**`platform_settings`** — les réglages modifiables depuis le backoffice, stockés en clé/valeur.
Chaque clé est listée avec **l'endroit qui l'applique réellement** : un réglage qu'aucun code
ne lit est un piège, l'administrateur croit agir alors que rien ne change.

| Clé | Appliquée par |
|---|---|
| `cashback_rates` | `api/missions.js` (action `complete`), `cron-reset-monthly.js` (validation automatique), `bo-action.js` (`force_complete`) — le taux crédité passe par `tauxDuPalier()` (`api/_cashback.js`, 29/10/2026) : paliers triés par seuil, comme à l'écran, et un taux de 0 % reste 0 % (il devenait 1 %). Depuis le 30/10/2026, la règle est **exactement** celle de l'écran : paliers réglés filtrés comme les sert `paliers_cashback` (identifiant, seuils et taux lisibles, 0 ≤ taux < 1), qui remplacent identifiant par identifiant la grille du code (`PALIERS_CASHBACK_DEFAUT`, testée égale à `CASHBACK_TIERS`) — un taux saisi 150 au lieu de 1,5 était écarté à l'écran et crédité 1 % |
| `subscription_prices` | `api/plans.js`, écrans d'abonnement |
| `plan_limits` | `api/missions.js` — helper `limitePlanMensuelle()`, appliqué au plan lu dans **`profiles`** |
| `launch_phase` | badges de l'interface **et** `limitePlanMensuelle()` (8 prestations/mois aux 100 premiers prestataires) |
| `frais_service` | tunnel de réservation, `api/stripe-intent.js`, et `api/_heures_supp.js` pour les prolongations. Sous-clés : `single` (4,90 €), `range` (2,90 €/jour, **à partir de deux jours** : une réservation « plusieurs jours » d'un seul jour paie `single` depuis le 30/09/2026), `urgent` (9,90 €), `pourcentage` (2 %), et **`minimum_prolongation`** (0,90 €) — plancher appliqué **aux seules prolongations**, qui ne rappellent pas la part fixe et ne laissaient donc que 2 %, en dessous de la commission fixe de Stripe sur les petits montants |
| `urgency_surcharge` | écran de secteur (majoration affichée au client) |
| `seuils_dependance` | `api/bo-action.js` — action `signaux_dependance`. Absent = valeurs par défaut de `_dependance.js` (60 % du CA, 8 prestations minimum, 24 jours sur 8 semaines, fenêtre 180 j) |
| `disabled_sectors` | `api/missions.js` — `get_sector_status` (affichage) et `assign_after_payment` (refus de réservation) |
| `invoice_sequence` | **Plus lu depuis le 16/11/2026** (voir §« Facturation », numérotation par prestataire). Conservé : il dit jusqu'où est allée l'ancienne série commune (3 factures en production) |
| `commission_rate` | **personne** — vestige : la plateforme se rémunère sur les frais de service, `prixClient()` applique 0 % de commission. Ne pas s'y fier. |

**Ouverture des secteurs** — la règle vit dans `api/_secteurs.js`, seul endroit, et repose
sur trois réglages :

| Clé | Effet |
|---|---|
| `sector_min_prestataires` | Seuil d'ouverture automatique. **20** par défaut. `0` ouvre tout |
| `disabled_sectors` | Fermés d'autorité, quoi qu'il arrive |
| `forced_open_sectors` | Ouverts malgré un effectif insuffisant |

Ordre de priorité : fermeture d'autorité → ouverture forcée → effectif ≥ seuil → fermé.
La fermeture d'autorité l'emporte sur l'ouverture forcée : entre deux réglages
contradictoires, on retient le plus prudent.

Le seuil a existé à 30, puis a été **retiré le 30/07/2026** — non parce qu'il était mauvais,
mais parce qu'il n'avait jamais fonctionné : `get_sector_status` répondait 401 à ses deux
appelants. Le jour où ce défaut a été corrigé, appliquer le seuil aurait fermé tous les
secteurs d'un coup. Il est **rétabli le 07/08/2026** à la demande d'Alexandre, avec
`forced_open_sectors` en plus : sans cette échappatoire, aucune plateforme ne peut démarrer —
il faudrait vingt prestataires pour accepter la première commande, et une première commande
pour attirer des prestataires.

Le décompte ne retient que les prestataires **approuvés ET avec `missions_enabled`** : un
compte que l'administration n'a pas activé n'est pas réservable, le compter serait mentir.

Trois chemins consomment cet état — l'accueil client, le refus de réservation après paiement
(`assign_after_payment`), et l'affectation chez un tiers — via `etatSecteursAvecCache()`, avec
un cache de 5 minutes. **Un changement de réglage met donc jusqu'à 5 minutes à se refléter.**

**`account_blacklist`** — empreintes des comptes supprimés, pour empêcher qu'on recrée un
compte afin de récupérer l'essai gratuit. **Ne contient que des empreintes**, jamais de
données en clair.
Une empreinte **ne compte que 3 ans** à partir de son inscription (`CONSERVATION_EMPREINTES_MS`,
CGPS art. 14.4, décision d'Alexandre du 21/10/2026) : au-delà, `ensemblesListeNoire()` l'ignore, et
les deux lectures directes — inscription (`support.js`) et validation (`bo-action.js`) — portent le
filtre `and=dansLaConservation(…)` : moins de 3 ans, ou sans date (la colonne admet NULL, et une
ligne sans date reste comptée partout).
Rien ne supprime encore les lignes périmées ; la plus ancienne date du 22/06/2026, la première
purge sera donc due en juin 2029.

**`mission_remplacements`** — le droit de remplacement du prestataire (CGPS art. 9), créé le
06/08/2026 par `2026-08-06_droit_de_remplacement.sql`.

Une ligne par demande : `mission_id`, `sortant_id`, `entrant_id`, `client_id`, `motif`,
`statut` (`en_attente`, `accepte`, `refuse`, `annule`, `expire`), `accord_entrant_at`,
`accord_client_at`, `refus_par`, `refus_motif`, `execute_at`.

Le remplacement n'est exécuté **qu'une fois les deux accords recueillis** : celui du
remplaçant — indépendant, il ne peut pas être volontaire d'office — et celui du client, qui
reçoit quelqu'un chez lui. Tant qu'il en manque un, le sortant reste titulaire et engagé.
Un index unique partiel garantit **une seule demande ouverte par prestation** : sans lui, un
prestataire pourrait en proposer trois et laisser le client arbitrer, ce qui lui rendrait le
choix nominatif que l'article 5.2 lui retire.

L'exécution se réduit à basculer `missions.prestataire_id`. Le virement de fin de prestation
lit ce champ : le remplaçant est donc payé de ce qu'il a réellement fait et facture en son
nom, sans aucun code de paiement à modifier.

RLS : **lecture seule**, réservée aux trois personnes concernées. Aucune policy d'écriture —
tout passe par `/api/missions`, qui seul vérifie les qualifications et l'ordre des accords.

**Toute notification part sur les deux canaux.** `notifier()` dans `api/_push.js` écrit la ligne
dans `notifications` ET envoie la notification push. C'est le passage obligé : le 18/08/2026, le
dépôt comptait 86 insertions pour 20 push, écart que personne n'avait décidé — la validation
d'une prestation ne prévenait pas le prestataire, alors qu'un retard de quinze minutes le
faisait. Les envois groupés gardent leur insertion en lot, suivie d'une boucle de push. Une
insertion directe sans push est refusée par `npm run coherence`.

**`push_subscriptions`** — **un appareil n'appartient qu'à un compte à la fois.** L'`endpoint`
identifie une installation du site dans un navigateur, pas une personne : à la reconnexion sous
un autre compte, il est réenregistré sans que l'ancienne ligne soit retirée. L'appareil recevait
alors les notifications des deux comptes — nom du client, montant, adresse d'intervention — soit
une communication de données personnelles à qui n'y a pas droit. `push_subscribe` supprime
désormais les lignes portant le même endpoint et un autre `user_id` avant d'insérer la sienne
(migration `2026-08-18_un_appareil_un_compte.sql`). Plusieurs appareils par compte reste normal ;
c'est l'inverse qui ne l'est pas.

**L'abonnement d'un appareil** (13/10/2026) passe par `activerNotifications()` de
`src/lib/push.js`. La demande d'autorisation partait seule à l'ouverture de l'application :
l'iPhone ne l'accepte qu'après un geste, et l'ignorait. Un iPhone ne s'abonnait que si l'accord
avait été donné d'un appui ailleurs — le bandeau « Activer les notifications » de l'accueil client,
que les prestataires n'ont pas (5 appareils Apple abonnés en production le 13/10/2026, dont 4
clients ; cette page disait « aucun iPhone », c'était faux). Sur iPhone,
l'ouverture ne fait plus que rafraîchir un abonnement déjà accordé ; l'activation se fait dans
**Réglages › Notifications**, qui affiche l'état réel (`etatNotifications()` : activées, à
activer, bloquées, ou « ajoutez ALANE à l'écran d'accueil » — seule l'application installée reçoit
des push sur iPhone). La ligne disait « Activées » en dur. `push_subscribe` écrit en
`on_conflict=user_id,endpoint` et **vérifie son écriture** : sans `on_conflict`, la fusion portait
sur `id` et un appareil réabonné heurtait l'unicité, réponse « success » à l'appui. Une
notification locale (« votre prestataire arrive ») passe par `notifierLocalement()` : `new
Notification()` lève une erreur sur téléphone.

**Seuls les services de notification des navigateurs sont contactés** (13/10/2026) —
`serviceDeNotificationReconnu()` de `api/_push.js` : Apple (`*.push.apple.com`), Google
(`fcm.googleapis.com`, `android.googleapis.com`), Mozilla (`*.push.services.mozilla.com`),
Microsoft (`*.notify.windows.com`), en https sur le port normal. Toute adresse en https était
acceptée comme « téléphone », et le serveur y envoyait ensuite chaque notification du compte :
n'importe quel compte pouvait faire envoyer, par le serveur d'ALANE, des requêtes vers le site de
son choix (constaté en recette le 13/10/2026, où un faux téléphone a servi à tester l'envoi). La
règle joue à l'abonnement (`push_subscribe` répond 400 « Service de notification non reconnu ») **et
à l'envoi** (`sendWebPush` rend `service_refuse` sans rien contacter) : un abonnement enregistré
avant elle n'est plus jamais appelé, sans être supprimé — si un navigateur légitime manquait à la
liste, l'élargir suffirait à le rétablir. En production le 13/10/2026 : 5 abonnements Apple,
1 Google, tous couverts.

**Notification de test** (Réglages, 13/10/2026) : action `push_test` de `/api/missions`. Elle
réinscrit d'abord l'appareil (`envoyerNotificationTest()`, sans rien demander), attend **cinq
secondes** — le temps de quitter l'application, un téléphone n'affichant pas toujours la
notification de l'application ouverte — puis écrit à tous les appareils du compte appelant, à eux
seuls, et rend le bilan de `sendPushToUser()` : `{ appareils, acceptes, expires, echecs: [{ service,
raison }] }` — le service, jamais l'adresse de l'appareil. L'écran le traduit en une phrase
(`messageTest()`). Un abonnement que le service déclare expiré (410) est retiré par le serveur, et
l'écran en refait un neuf. `sendPushToUser()` rend ce même bilan à tous ses appelants (il ne
rendait rien) et signale des appareils illisibles au lieu de les confondre avec « aucun ». Essai :
`e2e/73` — aucun service réel n'étant joignable depuis la recette, l'appareil y est simulé : un
iPhone, application installée, dont l'autorisation n'est accordée qu'après un appui (comme le fait
l'iPhone), avec une adresse Google inexistante — Google répond 410, ce qui prouve l'envoi. Le
navigateur de recette affiche « refusé » quoi qu'on lui accorde : la permission y est simulée aussi.

**`bo_logs`**, **`bo_rate_limits`** — traçabilité et limitation du backoffice.

### Tables supprimées

`prestataires`, `metiers`, `disponibilites`, `abonnements`, `bookings` et `mission_responses`
ont été **supprimées le 05/08/2026** (migration `2026-08-05_nettoyage_tables_mortes.sql`).
Elles doublonnaient des données vivant dans `profiles`, `missions` et `candidatures`, et
n'étaient lues par aucune ligne de code.

Elles portaient **25 règles RLS** — 4, 6, 5, 2, 5 et 3 respectivement — que plus personne ne
relisait, dont une sur `prestataires` ouverte au rôle `public` : un visiteur non connecté
pouvait y créer une fiche. C'est la raison de fond du nettoyage, bien plus que l'encombrement.

Si ces noms réapparaissent dans un ancien fichier `.sql` de la racine, c'est un vestige :
**ne pas les recréer**.

### Où vivent les données

C'est le point le plus déroutant du projet, et la source de plusieurs pannes.

| Emplacement | Contenu | Limite |
|---|---|---|
| `auth.users.user_metadata` | Infos saisies à l'inscription : téléphone, adresse, secteur, métier, tarif, disponibilités, compétences, provenance (`connu_par`) | **Encodé dans le jeton, ~16 Ko max** |
| `profiles.rib` | IBAN du prestataire | **Jamais dans `user_metadata`** — voir ci-dessous |
| Table `profiles` | Rôle, statut, soldes, abonnement, CV (`cv`, depuis le 29/09/2026). `avatar_url` : ancienne photo de profil, plus lue ni écrite depuis le 30/09/2026 — la photo est la pièce `photo` du bucket | CV : 12 Ko |
| Storage `Documents` | Les fichiers justificatifs | 10 Mo par fichier |

Beaucoup d'informations métier sont dans `user_metadata` plutôt que dans une table. C'est un
héritage. **La règle absolue : rien de volumineux dans `user_metadata`** — voir CLAUDE.md §1.1.

---

## 5. La logique Supabase

### Deux clés, deux niveaux de confiance

**La clé anonyme** est publique, embarquée dans le code envoyé au navigateur. N'importe qui
peut la lire. Elle ne donne aucun privilège : c'est la **RLS** (sécurité au niveau des lignes)
qui décide de ce qui est lisible.

**La clé service role** contourne toute la sécurité. Elle n'existe que dans les variables
d'environnement Vercel et n'est utilisée que dans `/api`. Si elle fuitait, toute la base
serait exposée.

### Jamais plus de 1 000 lignes par requête

PostgREST rend **au plus 1 000 lignes**, quel que soit le `limit` demandé : `limit=5000` en rend
1 000, sans erreur ni avertissement. Ce qui dépasse se comporte comme « absent ». Constaté en
recette le 30/09/2026 avec 1 017 prestataires actifs : le traitement des documents suspendait des
prestataires dont l'attestation URSSAF était vérifiée (1 076 attestations, 1 000 lues), et le
catalogue n'en montrait que 995. Toute lecture qui doit être **complète** — un balayage, un
catalogue, une recherche de candidats — passe par `lireTout()` de `api/_lignes.js`, qui lit page
par page et lève si une page est refusée — **ou si son garde-fou de 50 000 lignes est atteint** :
elle rendait alors la partie lue comme si c'était tout (relecture du 01/10/2026).

Conséquence à connaître : le catalogue complet pèse lourd — **1 600 Ko et environ deux
secondes** pour 1 226 prestataires en recette (01/10/2026). L'écran d'un secteur affichait
pendant ce temps « 0 prestataire · Indisponible » sur chaque métier, rien n'étant cliquable ; il
affiche désormais « Chargement… » (`useProviders().loading`). Si le nombre réel de
prestataires approche ce volume en production, alléger la réponse de `/api/prestataires`.

**Deuxième balayage, le 08/10/2026.** Seize lectures restaient tronquées sans le dire. Elles
passent toutes par `lireTout()`, ou ne lisent plus que les lignes utiles :

| Où | Ce qui était faux au-delà de 1 000 lignes |
|---|---|
| Tâche planifiée, comptes orphelins | Tous les comptes après le 1 000e profil passaient pour orphelins, et étaient relus un par un à chaque passage : 1 771 appels inutiles sur la recette. **Cause probable de la lenteur de la tâche** |
| Tâche planifiée, rappels de la veille | Le nom du destinataire manquait |
| BO, tableau de bord (`stats`) | Comptes, prestations et chiffre d'affaires plafonnés |
| BO, visites (`visits_stats`) | Compteurs plafonnés à 1 000. Ils **comptent** désormais (`Prefer: count=exact`) au lieu de lire les lignes |
| BO, Documents (`list_all_docs`) | 1 000 pièces sur 9 318 en recette : les plus anciennes, souvent celles qui expirent, étaient invisibles, y compris dans « à surveiller ». L'écran reçoit maintenant une **page de 200** pièces filtrées (statut, type), et le serveur calcule sur l'ensemble les compteurs et la liste « à surveiller ». Les URL signées sont faites par lots de 100 (signature groupée du stockage), et non plus une par pièce. Tout renvoyer aurait dépassé les 4,5 Mo de réponse admis par Vercel |
| BO, export DAC7 | Déclaration fiscale limitée à 1 000 prestataires et 1 000 versements |
| BO, communication par e-mail et notification à tous | Les destinataires après le 1 000e ne recevaient rien |
| BO, conformité : dépendance économique, mise à disposition | `limit=20000` rendait 1 000 lignes ; la seconde analyse ne regardait que les 1 000 dernières prestations |
| BO, versements | Coupés à 300 versements et 200 créances |
| BO, avis et tickets | Noms manquants, tickets anciens absents |
| BO, liste noire | Un compte banni n'était plus reconnu |
| Diffusion d'une demande, abonnements push | Les téléphones suivants ne recevaient pas la notification |
| Catalogue, avis | Notes incomplètes |
| Catalogue, prestations réalisées | Le `in.(…)` de **tous** les prestataires dépassait la longueur d'adresse admise : la lecture échouait, et chaque fiche affichait zéro prestation réalisée (1 300 prestataires en recette) |

Le même piège a un cousin : un `in.(…)` de plusieurs centaines d'identifiants dépasse la
longueur d'adresse admise. Toujours par **lots de 100**, comme `api/_habilitations.js`.

### La RLS, en pratique

Chaque table a des règles décrivant qui peut lire et écrire quoi. Le principe général :

- **`profiles`** : chacun ne voit et ne modifie que sa propre ligne.
- **`missions`** : visibles par le client concerné, le prestataire assigné, et tout le monde
  si la mission est ouverte (pour que les prestataires puissent postuler).
- **`documents`** : chaque prestataire ne voit que les siens. Le backoffice y accède via `/api`.
- **`platform_settings`** : seules les clés nécessaires avant connexion sont publiques
  (tarifs, phase de lancement). La commission et les taux de cashback sont privés.
- **`notifications`** : chacun lit et marque comme lues **ses** notifications, mais
  **personne ne peut en créer** depuis le navigateur. Toutes les notifications sont
  insérées par `/api/missions` en service role. Cette écriture était ouverte à tout
  compte connecté jusqu'au 29/07/2026 — c'était un vecteur de phishing in-app.
- **Storage** : chacun n'écrit que dans son dossier `{user_id}/`.

Deux conséquences pratiques :

1. **Une requête qui ne renvoie rien n'est pas forcément une erreur** — ce peut être la RLS
   qui filtre. Vérifier le rôle avant de conclure à un bug.
2. **Toute opération sensible passe par `/api`**, qui vérifie l'appelant puis agit en service
   role. Le front ne doit jamais pouvoir modifier un montant ou un statut de mission.

### Les fonctions serveur

Les 78 fichiers de `/api` — 21 points d'entrée et 57 modules partagés préfixés `_` (compte du 04/11/2026 ; il en annonçait 66 depuis le 13/10). Les principaux :

| Fichier | Rôle |
|---|---|
| `missions.js` | Cycle de vie complet des prestations (le plus gros) |
| `bo-action.js` | Toutes les actions du backoffice |
| `prestataires.js` | Catalogue des prestataires ; `?action=places` (offre de lancement) ; `?action=paliers_cashback` (23/10/2026) : seuils et taux de `platform_settings.cashback_rates`, que les clients ne peuvent pas lire directement — `chargerPaliersCashback()` (`ui.jsx`) les reporte dans `CASHBACK_TIERS` au démarrage (`appliquerPaliersCashback()`, `plans.js`), pour que les écrans affichent le taux réellement crédité et non la grille du code |
| `stripe-*.js` | Paiement, remboursement, abonnement, portefeuille, webhook |
| `references.js` | **Références d'expérience confirmées par e-mail** (09/11/2026). `ajouter` (prestataire connecté, rôle lu sur `profiles`) : 5 au plus, SIRET contrôlé dans SIRENE (entreprise active), contact différent du prestataire, doublon refusé ; alerte au back-office pour une adresse personnelle ou un contact qui sert déjà à d'autres prestataires ; e-mail construit par le serveur seul (nom officiel de l'entreprise, métier du catalogue) — s'il ne part pas, la ligne est retirée. `lire` / `repondre` (publics, par jeton à usage unique, 30 jours) : la page `public/reference.html` ; la réponse ne s'écrit qu'une fois (`statut=eq.en_attente`). **Une relance, une seule**, 7 jours après l'envoi sans réponse, par le balayage du matin (`relancerReferences()`, `?action=documents`) : le jeton n'étant gardé que par son empreinte, un nouveau lien remplace l'ancien (écriture conditionnée à l'ancienne empreinte) ; si l'e-mail ne part pas, l'ancien est rétabli. « Déjà relancée » se lit sans colonne : la relance repousse `envoyee_at` à plus d'un jour de `created_at`. Relecture du 09/11/2026 : le nom du prestataire vient de sa **fiche** (`profiles`, réduit à des lettres par `nomExpediteur()`) et le métier doit être **au catalogue** — `user_metadata`, que le titulaire réécrit à sa guise, faisait partir n'importe quel texte au nom d'ALANE ; le balayage du matin passe « sans réponse » les demandes dont le lien a expiré, qui ne comptent plus dans le plafond de 5 ; le rappel donne la vraie date limite (celle de la première demande) ; et le compteur public ne compte que les confirmations **sans alerte** et sans « je ne le recommande pas ». Le 10/11/2026 : l'alerte « contact partagé » remontait sur les références antérieures dès la **saisie** — remplacé le 11/11/2026 : n'importe qui pouvait ainsi retirer du compteur public la référence d'un concurrent en tapant l'adresse de son contact, et l'alerte restait même si sa demande échouait. Désormais la saisie ne marque que la **nouvelle** demande ; les autres ne sont marquées (« ce contact a confirmé pour plusieurs prestataires », **ajouté** à une alerte déjà présente) que lorsque le contact a lui-même **confirmé** pour deux prestataires au moins (`repondre`) ; un lien expiré par le balayage dit « expiré », plus « déjà répondu » ; l'e-mail annonce le dernier jour entier où le lien vaut ; et les règles que l'écran partage avec le serveur (30 jours, plafond, demande vivante) vivent dans `api/_references_regles.js`, sans dépendance. Règles dans `_references.js`. Le catalogue (`prestataires.js`) en donne le **nombre** confirmé (`references_confirmees`), affiché sur le profil ; le back-office (`list_references`) en montre le détail |
| `notify-doc.js` | **Enregistre un document déposé** (ligne de `documents`), après avoir vérifié que le fichier est dans le dossier de l'appelant, puis prévient l'administration par e-mail — **plus de courriel par pièce pendant l'inscription** (décision d'Alexandre du 29/09/2026 : sept ou huit par prestataire), sauf pour un prestataire **déjà activé** qui remplace une pièce (elle repasse en attente et doit être revérifiée) ; et, **au dépôt de la dernière pièce obligatoire** d'un prestataire validé mais pas encore activé, un courriel unique « ✅ Dossier complet — à vérifier et activer » qui dit aussi ce qui bloquerait encore l'activation (CV, mandats) (29/09/2026 ; détection par `piecesManquantes()` avant le dépôt et **relue après** l'enregistrement — deux dépôts simultanés des deux dernières pièces ne s'aveuglent plus l'un l'autre, 30/09/2026 ; sans colonne). Une photo déposée depuis l'écran de profil passe par ce même chemin (pièce `photo`) depuis le 30/09/2026, et déclenche donc l'alerte si elle complète le dossier. Seul chemin d'écriture de `documents` depuis l'application — voir « Ce que le front n'a plus le droit d'écrire ». `save-document.js` et `get-documents.js` ont été supprimés le 11/09/2026 ; `upload-document.js` est en sursis (plus aucun écran ne l'appelle) |
| `support.js` | Tickets, emails, suppression de compte ; `declarer_siret` (13/11/2026) : le prestataire déclare son SIRET, une seule fois, vérifié dans SIRENE |
| `cron-*.js` | Tâches planifiées (remise à zéro mensuelle, relances) |
| `_auth.js`, `_email.js` | Fonctions partagées — `verifyUser`, envoi d'emails, hachage. `sendEmail()` rend `true` (accepté), `false` (refus durable de Resend, sans second essai), `null` (clé absente, rien n'est tenté) ou rien (`undefined` : deux pannes — une limite de débit 429 compte pour une panne). Les trois dernières issues sont fausses pour qui teste `if (envoye)` (29/10/2026) |
| `stripe-intent.js` | PaymentIntent, SetupIntent, portail de facturation, suppression de carte. **L'identifiant client Stripe se lit dans `profiles.stripe_customer_id`, jamais dans le corps de la requête** — helper `clientStripeDuCompte()`, qui le crée et le persiste s'il manque. Depuis le 18/12/2026, il le **cherche d'abord chez Stripe** par `metadata['supabase_id']` : un client créé dont l'identifiant n'avait pas pu être enregistré était recréé au-delà des 24 h de la clé d'idempotence, et la carte mémorisée sur le premier devenait inutilisable. Le portail d'abonnement revient toujours sur `appUrl()`, jamais sur l'en-tête Origin ou Referer choisi par l'appelant. Le PaymentIntent porte toujours ce `customer` : sans lui, Stripe refuse toute confirmation avec une carte enregistrée Tout identifiant de carte reçu du navigateur passe par le contrôle de format `^pm_[A-Za-z0-9]+$` avant d'entrer dans une adresse Stripe appelée avec la clé secrète — le paiement d'heures supplémentaires y échappait jusqu'au 11/11/2026 |
| `_dependance.js` | Détection de la dépendance économique et de l'intégration durable (CGPS art. 10D) — `couplesADependance()`. Seuils réglables par `platform_settings.seuils_dependance`. Exposé au backoffice par l'action `signaux_dependance` |
| `_litiges.js` | **Relance quotidienne** à l'administration des litiges sans décision depuis plus de 48 h (🔴 au-delà de 72 h) — `relancerLitiges()`, appelée par la tâche `documents`. Ne tranche jamais |
| `_avoirs.js` | **Avoirs** sur une facture déjà émise quand la prestation est remboursée — `assurerAvoir()` (rappelable sans risque), `avoirApresRemboursement()`. Série `AV-…` par prestataire, archivée dans `factures_archives`. Voir « Avoirs » plus bas |
| `_reprise_cashback.js` | Serveur uniquement. `noterCashbackGagne()` retient le cashback crédité à la validation ; `reprendreCashbackGagne()` le reprend, en proportion, quand la prestation est remboursée (24/12/2026) |
| `_cashback.js` | Le cashback en réduction du paiement — `reductionCashback()`, `debiterCashback()`, `restituerCashback()`, `plafonnerRemboursement()`. Importé aussi par `payment.jsx` : le tunnel AFFICHE la réduction avec la même fonction que celle qui la calcule côté serveur |
| `_paiement.js` | Vérification d'un paiement de réservation — `verifierPaiementReservation()`, `controlerPaiement()`, `delaiReponseMinutes()`. Appelé par `assign_after_payment` et `affecter_tiers` **avant toute autre opération** : le paiement est relu chez Stripe (abouti, en euros, non remboursé, `metadata[mission]` et `metadata[client]` égaux à la prestation et à l'appelant, montant de la prestation). Refuse tout identifiant `wallet_…`. Calcule aussi le délai de réponse du prestataire. Voir §6 « Réserver : ce qui est vérifié, et quand » ; `paiementsAboutisDe()` (13/11/2026) : les paiements de réservation aboutis d'une prestation, lus chez Stripe — la clôture des demandes dépassées les rembourse au lieu de les ignorer |
| `_recurrence.js` | Séries hebdomadaires — `programmerOccurrenceSuivante()` crée, débite et propose la semaine suivante ; `dateSuivante()`, `montantOccurrence()`. Appelé par `complete` et la validation automatique. Voir §6 « Réserver chaque semaine » |
| `_nouvelle_demande.js` | `prevenirNouvelleDemande()` — notification, e-mail avec réponse en un clic, SMS au prestataire désigné. Partagé par `missions.js` et `_recurrence.js` |
| `_abonnement.js` | Échéance d'un abonnement — `abonnementEchu()`, `retrograderEnGratuit()` ; et, depuis le 14/12/2026, `finAbonnementOffert()` / `ajouterMois()` (abonnement offert depuis le back-office, voir §5 « Offrir un abonnement »). Date de fin lue dans `profiles.subscription_end_date`, jamais dans `user_metadata`. Appelé par les deux contrôles de quota de `missions.js` et la remise à zéro mensuelle |
| `_stripe_erreur.js` | `messageErreurStripe()` — ce que voit l'utilisateur quand Stripe refuse : une phrase en français, jamais le message brut, qui avait affiché le 25/09/2026 « Invalid API Key provided: sk_test_…KGVj » sur l'écran de paiement. Le message complet part dans le journal Vercel. Utilisé par `stripe-intent`, `stripe-refund`, `stripe-subscription` |
| `_montant.js` | Cohérence du montant encaissé — `verifierMontant()`. Appelé par `stripe-intent.js`, seul chemin d'encaissement depuis la suppression de `wallet.js` (23/09/2026). Comparaison en centimes entiers : en euros flottants, un écart d'exactement un centime sortait de la tolérance et refusait un montant juste |
| `_annulation.js` | Annulation par le client : les frais de service sont-ils retenus ? `fraisRetenusAnnulationClient()`, `sansPrestataireTrouve()`. Non en cas de défaillance du prestataire (CGPS art. 8.2), ni quand personne n'a repris une réservation payée (`open`, `needs_replacement` — décision D2, 14/10/2026). Appelé par `cancel_client` |
| `_liste_noire.js` | Liste anti-recréation (`account_blacklist`, décision D4, 14/10/2026) — `empreintes()`, `filtreListeNoire()`, `ligneListeNoire()`, `comptesRecrees()`, `remiseAZeroMensuelle()`, `telephoneNormalise()`. Utilisé par l'inscription, la validation, la liste du back-office, les trois suppressions, la tâche des deux heures et la remise à zéro du 1er du mois |
| `_suppression.js` | Suppression d'un compte — `resilierAbonnement()`, `anonymiserPrestations()`, `effacerPieces()`, `supprimerCompteAuth()`, et les états qui la bloquent (`STATUTS_EN_COURS`, `VERSEMENTS_DUS`, `creancesOuvertes()`). Partagé par `support.js` (`delete_account`), `bo-action.js` (`delete`) et la résiliation de `cron-reset-monthly.js`. Voir §5 « Suppression de compte et anti-recréation » |
| `_ecriture.js` | `ecrireVerifie()` — écriture dont le résultat est lu : refus de la base ou aucune ligne touchée = échec journalisé. Passage obligé des écritures qui suivent un mouvement d'argent (voir « L'audit des écritures qui suivent un mouvement d'argent ») |
| `_temps.js` | Conversion des horaires de prestation — `heure_debut` est une heure **locale française**, Vercel tourne en **UTC**. Toute comparaison à `Date.now()` passe par `debutPrestationMs` / `finPrestationMs` / `retardMinutes`. Ne jamais recopier la formule : trois copies manuelles sur quatre étaient fausses (voir l'en-tête du fichier). Depuis le 06/10/2026, `debutPrestationMs` ne garde que le **jour** de la date reçue : `date_debut` (timestamptz) passée telle quelle donnait un début inconnu pour toute prestation sur plusieurs jours — alerte « sans prestataire » jamais envoyée, clôture repliée sur la veille |
| `_sirene.js` | Date d'immatriculation d'une entreprise — `dateImmatriculation()`, `datesImmatriculation()`. Lit `date_creation` sur `recherche-entreprises.api.gouv.fr` (public, gratuit, sans clé). **Renvoie `null` dès que la date n'est pas lisible avec certitude** : l'appelant doit traiter `null` comme « on ne sait pas », jamais comme « pas d'immatriculation ». Sert au délai de dépôt de l'attestation URSSAF |
| `_vagues.js` | Validation des prestataires **par vagues** (demande d'Alexandre du 20/10/2026) — `etatDossier()` (`incomplet` : une pièce obligatoire absente · `a_verifier` : tout est déposé, une pièce attend le contrôle · `pret`), `aUnSiret()` (`profiles.siret`, puis `siret` des métadonnées — pas `ae_siret`, que personne ne renseigne et que l'empreinte anti-recréation ne lit pas), `destinatairesRelanceSiret()` et `emailRelanceSiret()`. La liste du back-office (`list`) porte `etat_dossier` et `sans_siret` ; l'écran « Validation des comptes » en tire le filtre **📋 Dossier** (Dossiers complets à vérifier · Pièces manquantes · Sans SIRET), le bouton **« Valider les N profils affichés »** (la vague filtrée, chacun par `approve` ; le bouton vert valide toujours tout le monde) et la **relance des inscrits sans SIRET** (action `relance_sans_siret` : aperçu, puis envoi au nombre annoncé, refus 409 sinon ; texte et destinataires établis par le serveur ; un compte relancé ne l'est plus pendant 30 jours, `bo_logs`). Le SIRET reçu se saisit dans « Modifier profil » (`update_profile`, champ **« SIRET (14 chiffres) »** de la rubrique Activité, 14 chiffres et clé de Luhn contrôlés, écrit dans `profiles.siret` et les métadonnées) ; le prestataire peut aussi le déclarer lui-même depuis son accueil (`declarer_siret`, voir « SIRET déclaré par le prestataire »). Le champ « SIRET de la société (client professionnel) » (`kbis`) n'est plus proposé pour un prestataire (19/11/2026) : six SIRET y avaient été saisis le 17/11, invisibles du compteur, de la validation et de l'échéance URSSAF. Méthode complète : document « Méthode de validation des prestataires à l'ouverture ». Depuis le 14/12/2026, la liste se filtre aussi par **fourchette de taux horaire net** (deux cases « €/h min » / « €/h max », chacune facultative, bornes incluses) : le taux lu est celui du **métier filtré** — chaque entrée de `metiers_list` porte son `tarifNet` — par `tarifsDuProfil()` / `tarifDansFourchette()` (`src/constants/data.js`). Pour le **premier métier de `metiers_list`**, c'est `tarif_net` qui prime (relecture du 16/12/2026) : c'est lui que facturent l'attribution et la liste des clients, et lui seul que change « Modifier profil » ; lire son `tarifNet` filtrait sur un taux périmé après une correction au back-office. Le premier de la liste, et non `metier` (relecture du 17/12/2026) : l'écran du dossier recopie `tarif_net` et `secteur` depuis `metiers_list[0]` mais laisse `metier` au choix de l'inscription, si bien qu'une prestataire qui place un autre métier en tête se voyait attribuer, pour son métier d'inscription, le taux de l'autre. Depuis le 18/12/2026, le dossier met aussi `metier` à jour depuis `metiers_list[0]`, comme l'inscription : `metier`, `tarif_net` et le premier métier de la liste restent d'accord, et « Modifier profil » ou l'écran de tarif du prestataire, qui présentent `tarif_net` comme le taux de `metier`, disent vrai. Conséquence voulue : un métier d'inscription retiré du dossier ne compte plus dans `metiersDeclares()` (`api/_qualifications.js`), ni pour les demandes reçues ni pour les pièces exigées. Le 18/12/2026, aucun des 243 profils de production n'avait de `metier` différent du premier de sa liste. Un libellé en texte dans `metiers_list` (profils anciens) garde son rang : en tête, c'est lui qui reçoit `tarif_net`, sans que celui-ci passe au métier suivant ; une liste faite seulement de libellés garde donc son taux (relecture du 19/12/2026 — ces profils disparaissaient du filtre). Chaque fiche de prestataire affiche ce taux sous son nom. Passer au filtre « 🏢 Clients » efface les filtres réservés aux prestataires (secteur, métier, dossier, taux), qui disparaissent alors de l'écran : restés actifs, ils vidaient la liste |
| `_invitation.js` | « Invitez vos clients » (02/11/2026) — `recompenserInvitations()`, branché sur `cron-reset-monthly` toutes les deux heures ; `prestationQualifiante()`, `fraisAOffrir()`, `decisionMoisOffert()`, `offrirMoisAbonnement()`. Les chiffres (50 €, 6 mois par an) vivent dans `_invitation_regles.js`, lu aussi par l'écran. Action `mes_invitations` de `support.js` : le bilan du prestataire, en nombres seulement |
| `_garantie.js` | Garantie « mois sans proposition » (04/11/2026, CGPS 6B.3) — `appliquerGarantie()`, `droitGarantie()`, `moisEcoule()`, `estDebutDeMois()`. Les trois premiers jours de chaque mois, avec les rappels de `cron-reset-monthly` : un abonné Premium ou Elite à qui **aucune prestation n'a été proposée** de tout le mois écoulé (`propositions_recues`, heure de Paris) reçoit un **avoir d'un mois** chez Stripe (clé `garantie-{id}-{mois}`, et l'avoir porte la marque `metadata.garantie_prestataire` / `garantie_mois` : avant d'en créer un, l'examen cherche s'il existe déjà — sur tout l'historique du client et quel que soit le mois : un avoir d'un mois précédent consomme la garantie —, car la clé d'idempotence ne protège que 24 h — 06 et 07/11/2026), **une seule fois**. Conditions **pendant tout le mois**, relevées chaque matin par `noterReleves()` (tâche de 7 h, table **`garantie_releves`** — une ligne par abonné et par jour, écrite par le serveur seul ; migration `2026-11-05_garantie_releve_quotidien.sql`, passée en recette puis en production et vérifiée le 05/11/2026) : abonnement Stripe **actif** (`past_due` exclu — et relevé quand même : le relevé lit toute fiche qui porte un abonnement Stripe, quelle que soit sa formule, car un impayé la repasse en « free » ; 08/11/2026) et non résilié en fin de période, profil validé et accès ouvert, des jours de disponibilité, un rayon ≥ 10 km (50 km s'il n'a jamais été renseigné, comme pour la recherche des clients) ; un seul jour « indisponible » exclut le mois, et deux relevés manquants au plus sont tolérés. L'abonnement doit aussi avoir été souscrit avant le 1er. La première version ne vérifiait ces conditions que le jour du contrôle : une suspension levée avant le 1er, ou un rayon d'1 km remis à 20 km le 31, passaient (relecture du 05/11/2026). L'examen lit d'abord la base (propositions, relevés) et n'appelle Stripe qu'une fois ensuite ; un avoir refusé — ou une coupure réseau pendant sa création — rend la réservation, pour que la garantie unique ne soit pas consommée, sauf au dernier passage du mois, où elle est gardée (un avoir créé à la main n'a pas la marque que cherche l'examen : rendue, la réservation aurait permis un second avoir — 08/11/2026) ; le montant est ce que l'abonné paie réellement (quantité, remise), lu par `prixMensuelDepuisAbonnement()` — la même règle pour la récompense d'invitation et, depuis le 09/11/2026, pour le mois offert du parrainage (`stripe-webhook.js`, qui en gardait une copie sans les remises) ; chaque lecture passe par `lireAbonnementStripe()` (`expand[]=discounts`, puis relecture du coupon resté en identifiant ; les deux formes de Stripe, `coupon` et `source.coupon`, sont lues — 10/11/2026), et une remise listée mais illisible reporte plutôt que de créditer trop ; le parrainage lit ce prix **avant** de réserver la récompense (une panne ne la consomme plus ; un prix nul la donne en prolongation), et la garantie ne s'en sert qu'à l'examen — le relevé du matin n'en dépend pas, pas même quand un coupon est devenu illisible (supprimé dans Stripe alors que la remise court : il levait jusqu'au 11/11/2026, avant même le calcul du prix) ; un examen impossible au **dernier** passage du mois écrit « À FAIRE À LA MAIN » au journal, au lieu d'un « reporté » qui n'aurait plus de suite ; une panne du prix au parrainage aussi, puisque seul l'abonnement d'un autre filleul la reprendrait ; au dernier passage du mois (intervalle `INTERVALLE_RAPPELS_H`, vérifié contre `vercel.json`), le journal dit « À FAIRE À LA MAIN » et demande de regarder d'abord le solde du client, l'avoir ayant pu être créé malgré l'erreur. Le relevé du matin écrit par lots de 10 abonnés, chaque lot aussitôt, et ne relève plus ceux qui ont déjà eu leur mois offert (06/11/2026). Une proposition refusée ou sans réponse l'exclut. Premier mois examiné : décembre 2026 (le registre n'existe pas avant). Le prix est lu avant la réservation ; une panne reporte au passage suivant. `_propositions.js` (`noterProposition()`, et `noterPropositions()` en une écriture groupée par lot de 20 prestataires pour la diffusion — 05 et 06/11/2026) écrit le registre depuis `prevenirNouvelleDemande()` (choix du client, cascade, série) et la diffusion (`broadcast`) |
| `_moderation.js` | Services à caractère sexuel (02/11/2026) — `motsSuspects()`, `signalerAuBackOffice()`, `contenusSuspects()`. Repère des mots sans ambiguïté (« escort », « naturiste », « happy ending »…) dans chaque message envoyé (`envoyer_message`) et, chaque jour à 7 h (`cron-reset-monthly?action=documents`), dans la présentation (`user_metadata.bio`) et le CV des prestataires et les demandes des dernières 24 h. Ouvre un ticket « [Modération] » au back-office, un seul par contenu (empreinte dans le sujet) ; **ne bloque ni ne suspend rien** : la décision reste humaine. Le ticket **n'est pas rattaché** au compte concerné (`user_id` vide, compte nommé dans le sujet et le message) : rattaché, « Répondre » lui écrivait et la suppression de son compte l'effaçait. Le balayage quotidien passe **après** la surveillance des documents, pour ne jamais lui prendre son temps — et tourne aussi quand celle-ci échoue (04/11/2026). « escorte » (français, sécurité) et « sensuel » seul ne sont pas repérés : faux positifs (03/11/2026). Un mot ajouté ne doit crier sur aucun libellé, compétence ou titre des métiers — c'est testé (`moderation.test.js`). Interdiction écrite dans les CGPS, **article 4.1 bis « Prestations interdites »** (version du 3 novembre 2026, décision d'Alexandre) : suspension immédiate puis clôture du compte, signalement aux autorités. Bouton « 🚩 Signaler » (`BoutonSignaler`, `ui.jsx`) sur la fiche d'un prestataire et dans la messagerie : un ticket « Signaler un utilisateur » portant l'identifiant du compte |
| `_pilotage.js` | Pilotage de l'activité (01/11/2026) — `chiffresPilotage()`, `estServie()`. Sur les seules réservations payées des douze derniers mois : **demandes servies** (confirmées, faites, closes ou contestées ÷ tranchées ; une **annulation compte comme non servie** — la base ne dit pas qui a annulé, et l'automatisme annule les réservations restées sans prestataire : le chiffre peut sous-estimer, jamais rassurer à tort ; `needs_replacement` est en attente, le webhook la posant aussi sans qu'aucun prestataire ait accepté), **délai d'acceptation** (médiane de `acceptee_at − created_at`, dès que la colonne existe), **retour des clients** (servis au moins deux fois ÷ servis, hors semaines suivantes d'une série), et la ventilation par secteur (corrigé le 02/11/2026). Action BO `pilotage_activite`, tuile « 📈 Pilotage de l'activité » en tête du tableau de bord |
| `_journal_comptable.js` | Journal comptable du mois, depuis le relevé du solde Stripe : `bornesMois()` (heure de Paris), `ligneJournal()`, `totauxJournal()` (partagé avec l'écran), `fraisServiceDeduits()`. Utilisé par l'action `export_comptable` de `bo-action.js`. Voir §5 « Back-office » |
| `_rattrapage_heures_supp.js` | Rattrapage des **prolongations payées mais jamais appliquées** (relecture du 23/10/2026, branché sur `cron-abandon`, toutes les 30 min) : un client qui fermait l'application entre le paiement des heures supplémentaires et `confirmer_heures_supp` était débité sans que les heures soient ajoutées ni payées au prestataire. Un paiement `heures_supp` abouti depuis plus de 15 min et non rattaché est appliqué par `appliquerHeuresSupp()` (exportée de `missions.js`, la fonction même de l'action, mêmes contrôles) ; plus applicable et **jamais appliqué de façon certaine** (le compteur `extra_hours_appliquees + heures_ajoutees_total` n'a pas bougé depuis le `deja_appliquees` du paiement), il est remboursé avec la clé `refund-heures-supp-{paiement}` de l'action — **seulement** sur un refus certain (409 : plus de prolongation en attente, prestation plus en cours) ; dans le doute (compteur changé, paiement sans repère, ou autre refus — montant qui ne couvre plus le devis, paiement qui ne correspond pas), un ticket `[Interne]` et rien d'autre. Une panne de Stripe à la relecture du paiement (429, 5xx) rend 502 et non plus 400 « non confirmé », qui faisait rembourser une prolongation valable (relecture du 27/10/2026). La recherche Stripe est lue sur toutes ses pages (5 au plus), et les prestations citées en une requête par lot de 100, au lieu d'une par paiement. Depuis le 28/10/2026 : les paiements de moins de 15 min sont écartés dans la requête même (`created<`), une page suivante refusée laisse traiter les précédentes, un repère de prestation malformé est journalisé, et une base illisible rend 502 au lieu de 404 « Prestation introuvable » (le rattrapage attend au lieu d'ouvrir un ticket). Depuis le 29/10/2026 : les 502 rendus **après le paiement** disent au client que son paiement est enregistré et sera appliqué automatiquement (`MESSAGE_VERIFICATION_DIFFEREE`) — « Réessayez » renvoyait vers un second règlement ; seule la 502 attend le passage suivant, une autre 5xx (remboursement refusé, écriture refusée, clé absente) ouvre un ticket au lieu d'être sautée jusqu'à sortir de la fenêtre de trois jours ; une exception sur un paiement n'arrête plus le passage pour les suivants. Le 29/10/2026 : à la confirmation, les frais de service sont lus par `lireFraisServiceOuNull()` (`api/_montant.js`) ; illisibles, la confirmation rend 502 au lieu de contrôler le paiement contre les valeurs par défaut, qui le faisaient paraître insuffisant (400) quand les frais réglés sont plus élevés. Le 30/10/2026 : seule une panne passagère (5xx, 429) rend `null` — un refus durable (4xx) rend les valeurs par défaut, pour qu'un écart finisse en ticket plutôt qu'en 502 répété sans trace ; la **création** du paiement de la prolongation (`stripe-intent.js`) lit les frais de la même façon et refuse de préparer le paiement (502) s'ils sont illisibles ; une exception sur le ticket ou le remboursement n'arrête plus le passage du rattrapage ; et l'écran du client remplace le bouton « Régler » par « Paiement reçu » quand la confirmation a échoué après le paiement — il invitait à payer une seconde fois, avec une autre carte. Le 31/10/2026 : `lireFraisServiceOuNull()` est remplacée par **`lireFraisServiceEtat()`**, qui rend `{ frais, etat }` (`ok`, `panne`, `refus`) — un refus durable (4xx) ne fait plus ni payer ni appliquer sur des frais par défaut (la prolongation aurait été enregistrée sous le montant payé, et un remboursement plafonné aurait rendu moins que le débit) : la confirmation rend 500, que le rattrapage transforme en ticket ; **`stripe-intent.js` refuse (409) un second paiement** pour une prolongation dont un paiement abouti, non remboursé, porte le même repère `deja_appliquees` (recherche Stripe ; illisible, 502 — on ne fait pas payer à l'aveugle) ; l'écran ne marque payée que la prolongation en cours (clé : prestation + compteur), et ne promet l'application automatique qu'après une panne passagère (502) — sinon « notre équipe finalise ». Le 01/11/2026 : le garde lit aussi la **liste des paiements du client** (à jour tout de suite), en plus de la recherche par prestation (qui peut avoir une minute de retard), comme `paiementDejaAbouti` ; son message ne promet plus d'application automatique ; un **refus durable** du réglage `frais_service` à la création du paiement rend 503 et ouvre **un ticket interne** (un seul tant qu'il est ouvert) au lieu de bloquer en silence ; l'écran relit la liste après un échec, ne marque rien sur un 409 (paiement remboursé), et traite une réponse illisible comme une panne passagère. Un paiement dont la prestation n'existe pas dans la base est ignoré : la recette et la production partagent le même compte Stripe de test. `src/tests/api/rattrapage-heures-supp.test.js` |

| `_diffusion.js` | E-mail d'information à **tous les inscrits** (action BO `send_info_mail`, 13/10/2026) — `destinatairesInformation()`, `envoyerInformation()`. Clients et prestataires, validés ou non ; écartés : comptes `rejected`/`suspended`, bannis, et par défaut les adresses jamais confirmées (rejets = réputation du domaine). Un e-mail par adresse, par lots de 100 (`/emails/batch` de Resend). Aperçu du nombre, test à `ADMIN_EMAIL`, puis envoi refusé (409) si le nombre a changé depuis l'aperçu ; journalisé dans `bo_logs`. **Information sur le service uniquement** : une offre commerciale relève de `send_global_comm`, réservée aux prestataires consentants (L.34-5 CPCE). `bo-action.js` a une durée maximale de 60 s pour cet envoi : au-delà de 2 000 adresses (`MAX_DESTINATAIRES`), refus — à 4 000, le plafond d'origine, 40 lots pouvaient dépasser la minute et la fonction s'arrêter au milieu, un second appui renvoyant l'e-mail (relecture du 14/10/2026). **`send_global_comm` passe par la même `envoyerInformation()` depuis le 30/10/2026**, avec le même plafond (413 au-delà) : elle envoyait cinq e-mails en parallèle, au-dessus de la cadence de Resend — chaque refus attendait puis réessayait, et au-delà d'une centaine de destinataires la fonction dépassait sa minute — et comptait comme envoyés les envois refusés ; l'écran affiche désormais le nombre accepté et les échecs. Ses adresses passent depuis le 01/11/2026 par `destinatairesInformation()`, comme l'e-mail d'information : normalisées, dédoublonnées, de forme valide (`adresseValide()` — le simple test du « @ » laissait passer « jean@gmail », et Resend refuse un lot entier pour une seule adresse mal formée), sans comptes bannis ni adresses jamais confirmées ; les adresses mal formées écartées sont comptées (`ecartees.invalides`, 02/11/2026) — au journal, et dans l'aperçu de l'e-mail d'information, pour qu'on sache qui relancer |

**« Modifier profil » enregistre enfin ce qu'il affiche** (20/10/2026, `champsModifierProfil()` d'`api/bo-action.js`, `e2e/98`). L'IBAN, l'adresse, le code postal, la société, le Kbis, le SIRET auto-entrepreneur, la présentation et les besoins d'un client étaient envoyés puis ignorés par `update_profile`, qui répondait « mis à jour ». Chacun va désormais là où l'application le lit : la colonne de `profiles` **et** les métadonnées quand les deux existent (adresse, code postal, ville, société, téléphone → `tel`), l'IBAN dans `profiles.rib` seul (contrôlé modulo 97, retiré du jeton), le Kbis et le SIRET auto-entrepreneur contrôlés (clé de Luhn). L'écran n'envoie que les champs modifiés ; l'IBAN, masqué dans la liste, s'ouvre vide et n'est pas effacé s'il reste vide. Le secteur « BTP », qui n'existe pas sur la plateforme, n'est plus proposé.

### Comment l'appelant est vérifié

Il n'y a **pas** un seul schéma d'authentification mais quatre, selon la nature de l'appel.
Le confondre conduit à ajouter la mauvaise vérification dans un nouveau fichier.

| Mécanisme | Fichiers | Principe |
|---|---|---|
| `verifyUser` | `missions`, `support`, `stripe-intent`, `stripe-connect`, `booking-draft`, `get-profile`, `notify-doc`, `reparer-profil` | Jeton Supabase de l'utilisateur, validé auprès de `/auth/v1/user`. (`wallet`, `stripe-wallet-topup` et `get-documents`, encore cités ici jusqu'au 13/10/2026, n'existent plus) |
| Vérification inline équivalente | `upload-document`, `stripe-subscription` | Même principe, mais avec une copie locale du code au lieu de `_auth.js`. **Corrigé le 01/10/2026** : cette ligne était fausse pour `upload-document`, qui *décodait* le jeton sans en vérifier la signature (voir plus bas) ; `save-document` et `update-profile`, encore cités, avaient été supprimés le 11/09/2026 |
| Token backoffice | `bo-action`, `bo-verify-pin`, `stripe-refund`, `verify-docs` | Session BO signée en HMAC avec `BO_SESSION_SECRET`. `verify-docs` (bouton « Vérifier IBAN / SIRET ») ne vérifiait **aucun** appelant jusqu'au 13/10/2026 — relais public vers l'annuaire SIRENE ; il passe par `sessionBOValide()` (`api/_session_bo.js`), qui refuse l'ancien format à deux parties encore accepté par les trois autres copies |
| Lien signé | `invoice` | Jeton éphémère `{user}.{prestation}.{exp}` signé par `generate_invoice_token` (30 min) — ce n'est pas une session BO |
| Lien de réinitialisation | `forgot-password` (public), `reset-password` (public) | Lien à usage unique signé par `api/_reinitialisation.js` — voir plus bas. Ces deux fonctions étaient rangées à tort dans la ligne précédente |
| `CRON_SECRET` / signature Stripe | `cron-abandon`, `cron-reset-monthly` / `stripe-webhook` | Appels machine, jamais déclenchés par un utilisateur |

**`upload-document.js` (en sursis) : jeton vérifié, type de pièce borné** (audit « sécurité »,
01/10/2026, `e2e/56`). Constaté en recette : la fonction **décodait** le jeton sans en vérifier
la signature — un jeton fabriqué au nom d'un prestataire obtenait une adresse d'envoi vers sa
carte d'identité, et remettait ses pièces « non vérifiées » ; et le type de pièce, segment du
chemin, n'était pas borné : `../autre-compte/cni` donnait une adresse dans le dossier d'un autre
compte. Le jeton est désormais vérifié auprès de Supabase (`/auth/v1/user`) et le type doit
appartenir à la liste de la contrainte `documents.type`. La règle 10 de `npm run coherence` ne
voyait pas ce cas (découpage et décodage sur deux lignes) : elle regarde maintenant les trois
lignes qui suivent le découpage. La fonction reste en sursis — aucun écran ne l'appelle ; sa
suppression attend la lecture des journaux Vercel (`[upload-document] APPELÉE`).

**`api/reparer-profil.js` — l'inscription en deux temps, et son rattrapage** (31/08/2026).

L'inscription crée le compte (`auth.signUp`) puis la ligne `profiles`, en deux appels depuis
le navigateur. Quand le second échouait — le plus souvent parce que `signUp` ne renvoie pas
toujours de session immédiate, si bien que l'`upsert` partait en rôle anonyme et se faisait
refuser par la RLS — le compte d'authentification existait **déjà**. L'utilisateur lisait
« Erreur création profil », recommençait, se heurtait à « Un compte existe déjà avec cet
email », et ne pouvait pas non plus se connecter : « Profil introuvable ». Impasse complète,
constatée sur un vrai candidat prestataire qui a abandonné.

**Le filet de sécurité ne pouvait pas voir ces comptes.** Le balayage des inscriptions en
attente part de `profiles` : un compte sans profil n'y figure pas. Ni alerte immédiate, ni
rattrapage, ni trace dans le back-office — personne ne savait que ce prestataire s'était
inscrit. Un second balayage part donc de `auth.users`, la seule source qui fasse foi pour
« quelqu'un s'est inscrit », et reconstruit les profils manquants ; le dossier rejoint alors
le flux normal et est signalé par le relevé suivant, dans le même passage. Il laisse 15 minutes
de battement — une inscription en cours a le droit de finir toute seule — et **ne devine
jamais le rôle** : un compte sans rôle déclaré est journalisé, pas rangé d'office côté client.

`reparer-profil` reconstruit la ligne manquante en service role, à partir de
`user_metadata`. Elle est **idempotente**, n'accorde aucun droit — `status: "pending"`, plan
`free` — et ne modifie jamais un profil existant. Elle est appelée à deux endroits : au
rattrapage immédiat de l'inscription, et à la connexion si le profil est introuvable. Un
compte à moitié créé se répare donc tout seul à la première reconnexion.

**« Introuvable », c'est un 404 — rien d'autre** (relecture du 01/10/2026). La connexion
prenait **toute** réponse en échec de `get-profile` (502 passager, réseau) pour un profil
absent : la réparation trouvait le profil intact, et l'écran annonçait « votre compte est en
attente de validation » à un client validé, puis le déconnectait — constaté en recette. Une
panne affiche désormais « Connexion impossible pour le moment. Réessayez dans un instant. »

`missions.js` utilise une version **étendue** de `verifyUser` qui contrôle en plus le `status`
du profil. C'est volontaire : ne pas la remplacer par celle de `_auth.js`.

**Compte suspendu ou refusé : `refuserCompteBloque()`** (`_auth.js`, 14/10/2026). L'application
déconnecte un tel compte, mais son jeton reste valable et se rafraîchit : par un appel direct,
il enregistrait encore une carte, payait une réservation ou souscrivait un abonnement. Ces
trois chemins — `stripe-intent` (`setup_card`, paiement de réservation), `stripe-subscription`
(sauf `free`) et `booking-draft` (`save`) — répondent désormais **403** (`code: compte_bloque`),
et **503** si le statut est illisible. Restent ouverts, volontairement : retirer sa carte,
résilier, payer un complément d'heures déjà travaillées, le support (CGPS 16.2 : il présente
ses observations), la suppression du compte, les pièces justificatives et le compte de
versement (`stripe-connect` : les versements dus pour le travail fait). Éprouvé par `e2e/87`.

### Un endpoint sans authentification : le catalogue

- **`get-profile.js`** — **authentifié**. Il recevait un `userId` dans le corps de la requête
  et renvoyait en service role le rôle, le statut et l'abonnement de n'importe quel compte. Il
  ne lit plus que le profil de l'appelant, dont l'identifiant vient du jeton vérifié. (Cette
  section le disait encore ouvert jusqu'au 28/09/2026.)
- **`prestataires.js`** — sert le catalogue des prestataires approuvés (identifiant, prénom,
  **initiale du nom** depuis le 28/09/2026 — « Sam R. » —, photo si consentie) sans vérifier
  l'appelant. Le nom complet ne sort plus du catalogue : il permettait de retrouver le
  prestataire ailleurs et de le contacter hors plateforme, et exposait l'identité de particuliers
  au-delà du nécessaire. Le **client de la prestation** l'obtient par `identite_prestataire`
  (`/api/missions`, prestation vérifiée : `pending_acceptance` à `closed` ou `disputed`), que lit
  l'écran de suivi ; l'historique le reçoit par `list_client`. L'écran de suivi lisait
  auparavant `profiles` depuis le navigateur, ce que la RLS refuse pour autrui — en silence.
  Éprouvé par `e2e/21`. Cela **contourne la décision S-11** de l'audit, qui
  avait fermé ce catalogue aux comptes connectés en retirant les policies RLS publiques : la
  restriction porte sur l'accès direct à la table, pas sur cet endpoint. La route allégée
  `?action=count` doit rester publique (écran d'accueil avant connexion).
- **Le CV n'est plus dans le catalogue** (décision d'Alexandre du 14/10/2026). Le catalogue,
  public et gardé 30 s par le réseau de Vercel, rendait le CV complet — parcours, employeurs,
  diplômes — à tout visiteur, alors que l'écran ne le montre qu'à un client connecté. Il ne
  rend plus que `a_cv` (un CV non vide existe, `cvPresent()` de `api/_cv.js`). Le contenu se
  lit par **`GET /api/prestataires?action=cv&id=…`**, jeton requis : **client approuvé**
  seulement (401 sans compte, 403 pour un prestataire ou un compte suspendu), prestataire
  affiché au catalogue seulement (404 sinon), réponse `private, no-store`. Repli sur
  `user_metadata.cv` pour un CV antérieur au 29/09/2026 (un compte en production le
  14/10/2026). L'écran du parcours et la fenêtre de la réservation le chargent à l'ouverture
  (`useCv`, `client-screens.jsx`). Éprouvé par `e2e/23`.

Refermer le catalogue est une **décision produit** : il sert aussi les liens de partage
`?profil=`, qui fonctionnent aujourd'hui sans compte.

### Ce que le front n'a plus le droit d'écrire

Trois écritures sensibles se faisaient directement depuis le navigateur. Elles passent
toutes par `/api/missions` depuis le 29/07/2026, et **rien ne doit les y ramener** :

| Écriture | Action serveur | Pourquoi |
|---|---|---|
| Notification | `prevenirNouvelleDemande()`, appelée à l'affectation | Un compte pouvait notifier n'importe qui, avec un texte libre. Depuis le 25/09/2026, plus aucune notification de nouvelle demande ne part du navigateur : `notify_prestataire` ne fait plus rien (gardée pour les onglets d'une version antérieure) |
| Clôture de mission + cashback | `complete` | Le client écrivait son propre solde ; taux de `plans.js` au lieu de la base, et lecture-écriture non atomique |
| Refus après délai expiré | `acceptance_timeout` | Le serveur revérifie que `acceptance_deadline` est réellement dépassée |
| Identifiant du paiement et délai de réponse du prestataire | `assign_after_payment`, `affecter_tiers` | Le paiement est relu chez Stripe ; le délai est calculé par le serveur. Le navigateur les fournissait jusqu'au 24/09/2026 (voir §6) |
| Ligne d'un document déposé (`documents`) | `/api/notify-doc`, par `enregistrerDocument()` de `src/lib/documents.js` | Voir ci-dessous |

**Le dépôt d'un document était refusé par la base, sur tous les écrans** (constaté en recette le
25/09/2026, scénario `e2e/14` ; la production n'a pas été relue). Les cinq écrans de dépôt écrivaient la ligne par un `upsert`
(« insérer, ou mettre à jour si la pièce existe »). Un upsert réclame le droit de **modifier**
toutes les colonnes envoyées — `prestataire_id`, et parfois `verified` — droits retirés au
navigateur le 17/08/2026 par la migration `colonnes_non_modifiables`, pour qu'un prestataire ne
puisse plus se déclarer lui-même « vérifié ». Résultat : « permission denied for table
documents » à chaque dépôt. Le fichier arrivait dans le bucket, la ligne jamais, et le
back-office ne voyait rien. L'écran « Mes documents » (`DocUploadScreen`) ne regardait même pas
la réponse et affichait « Envoyé ».

Les droits étaient justes : c'est l'écriture qui n'avait rien à faire dans le navigateur. Le
serveur l'écrit désormais, et **un dépôt remet la pièce en attente** — `verified`,
`verified_at`, `expires_at` et `relance_expiration_at` remis à zéro : un document remplacé n'a
été vu par personne, il n'hérite ni de la validation ni de la date de validité du précédent.
Jusque-là, un remplacement qui aurait abouti gardait l'une et l'autre.

**Le refus d'une pièce laissait le fichier dans le bucket** (même jour, même scénario) :
`reject_doc` appelait la suppression d'un objet unique avec un en-tête `Content-Type: application/json`
et sans corps, que le stockage refuse — et la réponse n'était pas lue. La ligne disparaissait, le
fichier restait. Il est désormais supprimé par liste (`prefixes`), comme la purge de conservation,
et un échec annule le refus au lieu de le taire.

**Un fichier remplacé directement dans le bucket repasse aussi en attente** (migration
`2026-09-25_secu_fichier_remplace_remis_en_attente`, appliquée en production le 27/09/2026 par
Alexandre, vérifiée en lecture seule). Le prestataire peut écraser son propre
fichier sans passer par l'application (règle `docs_update_own_folder`, nécessaire au
remplacement) : la ligne restait « vérifiée » sur un fichier que personne n'avait vu. Le
déclencheur `documents_fichier_remplace` sur `storage.objects` (fonction `SECURITY DEFINER`,
exécutable par personne en direct) remet la pièce en attente à chaque remplacement. Éprouvé
par `e2e/14`, rouge sans le déclencheur.

La règle générale reste celle de `CLAUDE.md` §3.3 : **argent, statut de mission et cashback
ne s'écrivent jamais depuis `src/`.**

### Les documents contractuels

| Document | Où il vit | Quand il est présenté |
|---|---|---|
| **CGPS** (23 articles) | `src/constants/cgps.js` — **source unique** | Modale d'inscription (acceptation), écran Documents, et `public/cgps.html` généré |
| Contrat-cadre Client Professionnel | `src/constants/contrat-cadre-pro.js` | Avant la première réservation chez un tiers |
| Contrat de prestation | `client-screens.jsx` (`contrat_prestation`) | Signé à chaque prestation |
| CGU | `App.jsx` | Modale « Conditions Générales » du pied de page |

Les CGPS ont existé en **quatre exemplaires** jusqu'au 06/08/2026 : le texte intégral, une
copie HTML manuelle dans `public/cgps.html`, et **deux résumés distincts de huit sections**
dans `auth.jsx` — un par parcours d'inscription, chacun titré « CGPS » et validé par un
bouton « J'accepte les CGPS ».

Le document que l'utilisateur acceptait n'était donc pas celui qui l'engage, et il était
**faux sur l'argent** : il annonçait une commission de mise en relation qui n'existe pas
(`prixClient()` applique 0 %), affirmait qu'ALANE ne détient pas les fonds alors qu'ils sont
séquestrés par Stripe Connect jusqu'à la double validation, et niait toute retenue sur le
montant de la prestation que l'article 8.1 prévoit pourtant.

Depuis, un seul texte : `src/constants/cgps.js`, importé par l'application, par les écrans
d'inscription et par le générateur. **Ne jamais en recopier un extrait dans un écran** —
importer `CGPS` et rendre les sections.

Pour modifier les CGPS : éditer `src/constants/cgps.js`, mettre à jour `maj` s'il s'agit
d'une évolution de fond, puis `npm run cgps`. La CI (`npm run cgps:verifier`) refuse toute
divergence avec `public/cgps.html`.

### Le formulaire de paiement — Payment Element

**Migré le 18/08/2026**, sur signalement de Stripe. `elements.create("card")` et
`confirmCardPayment` sont une intégration obsolète : aucune nouveauté n'y arrive plus, ni
moyens de paiement, ni améliorations du 3-D Secure.

Le tunnel utilise désormais **Payment Element en mode différé** — `mode: "payment"` avec un
montant, sans `clientSecret`. Ce choix n'est pas cosmétique : le PaymentIntent n'est créé
qu'au clic sur « Payer ». Le créer à l'ouverture remplirait Stripe d'intentions abandonnées et
romprait la règle du cashback, qui ne réserve rien tant que le paiement n'a pas abouti.

Trois conséquences à connaître :

- `elements.submit()` valide les champs **avant** que le PaymentIntent n'existe. Une erreur à
  cette étape est une erreur de saisie, jamais un refus bancaire.
- Le montant est transmis à la création puis par `elements.update()` quand le cashback est lu.
  Recréer l'élément effacerait un numéro de carte déjà saisi.
- `redirect: "if_required"` garde le client sur ALANE quand la banque ne demande rien. Le
  `return_url` doit exister malgré tout — Stripe refuse la confirmation sans lui.

**`paymentMethodTypes: ["card"]` est obligatoire en mode différé.** Le PaymentIntent n'existant
pas encore au montage, Payment Element ne peut pas lire le `payment_method_types` que le serveur
lui imposera : sans cette liste, il propose tout ce qui est activé sur le compte Stripe.
Constaté le 18/08/2026 — Bancontact, MB WAY, Amazon Pay et EPS sont apparus dans le tunnel
d'une plateforme française de services.

Ce n'est pas qu'une question d'encombrement : toute la mécanique de litige raisonne sur une
carte. La liste doit rester alignée sur celle d'`api/stripe-intent.js`, sinon un moyen proposé
au client serait refusé à la confirmation, en anglais, après le clic.

Le nom du titulaire reste dans le champ d'ALANE (`billingDetails.name: "never"`) : il est déjà
obligatoire et validé. **Apple Pay et Google Pay gardent leur bouton séparé** (`paymentRequest`)
plutôt que ceux de Payment Element : un seul chantier à la fois sur un tunnel qui déplace de
l'argent. À reprendre avec la bascule Stripe Connect.

### Facturation

La facture est établie **par le prestataire au client**. ALANE n'en est pas l'émetteur :
elle apparaît en en-tête comme intermédiaire, et le document le dit explicitement.

`VITE_ALANE_FORME` n'a **plus de valeur par défaut**. Elle valait `"SAS"`, si bien que toute
facture affirmait l'existence d'une société qui n'était pas encore immatriculée. Les trois
mentions (`VITE_ALANE_SIRET`, `VITE_ALANE_ADRESSE`, `VITE_ALANE_FORME`) ne s'affichent que si
elles sont renseignées dans Vercel.

**Archive immuable** — `factures_archives` (migration `2026-08-07`). La facture était
**reconstruite depuis les données vivantes à chaque affichage** : un prestataire qui changeait
de raison sociale voyait toutes ses factures passées changer avec lui, et une suppression de
compte les vidait de l'identité des parties. Un document comptable ne se réécrit pas.

L'état est désormais figé **à l'émission**, c'est-à-dire à l'attribution du numéro — le moment
où la facture existe juridiquement. Les affichages suivants relisent cet instantané. Deux
déclencheurs interdisent en base toute modification et toute suppression : une erreur se
corrige par un avoir, pas par une réécriture.

**Avoirs** (`api/_avoirs.js`, revue du 23/12/2026). Les CGPS (art. 6.3, version du 23/12/2026) précisent que le mandat de facturation couvre les avoirs ; l'écran d'acceptation du mandat le dit aussi. Rien n'émettait l'avoir annoncé : un client
remboursé après avoir téléchargé sa facture la gardait valable pour le montant entier. Désormais :

- un avoir est dû quand une prestation **numérotée** est remboursée — `closed` ou `cancelled`
  (rien versé au prestataire), ou `completed` après un litige dénoué (`resolution_executee_cause`,
  versement réduit au reliquat). Son montant HT = facturé − ce que le prestataire touche − avoirs
  déjà émis ; une prestation ordinaire n'en reçoit jamais (un écart de moins de 5 centimes relu sur
  la prestation est un arrondi) ;
- il est émis **au remboursement** (`executerResolution`, `manual_refund`, `cancel_mission`,
  `stripe-refund`) et, à défaut, **au prochain affichage** de la facture (`assurerAvoir`, rappelable
  sans risque : il relit les avoirs existants) ;
- série propre par prestataire, continue : `AV-{12 premiers caractères de son id}-000001`, au nom du
  prestataire par son mandataire de facturation, avec le numéro et la date de la facture corrigée ;
- archivé dans **`factures_archives`** (aucune table nouvelle), `numero` commençant par `AV-`,
  montants **négatifs**, `contenu.type = "avoir"`, `contenu.facture`, `contenu.motif`, `contenu.total` ;
- affiché sous la facture qu'il corrige, sur sa propre page à l'impression, donc aussi dans l'export
  du mois. `e2e/108`.

Les frais de service d'ALANE n'y figurent pas : ils ne sont pas sur la facture du prestataire, et leur
propre facture attend l'immatriculation (IMMATRICULATION.md).

Conservation **dix ans** (art. L123-22 du Code de commerce). Le droit à l'effacement ne s'y
oppose pas : le RGPD art. 17.3.b réserve les traitements nécessaires à une obligation légale.
C'est ce qui rend licite l'anonymisation des prestations à la suppression de compte — la pièce
comptable, elle, subsiste.

Les factures numérotées **avant** cette migration sont archivées au premier affichage suivant,
avec une trace en journal : leur contenu a pu dériver entre-temps, mais il cesse de dériver.

**Adresse du client** (20/12/2026). Le nom et l'adresse des deux parties sont obligatoires sur la
facture. Depuis l'inscription client en deux étapes (19/12/2026), le profil du client n'a plus
d'adresse : il la donne à la réservation. `adresseDuClient()` (`api/invoice.js`) prend donc
l'adresse du profil, sinon celle de la prestation (`missions.adresse`, `missions.ville`). Sans ce
repli, la première facture — archivée telle quelle — serait partie sans adresse client.
Deux garde-fous depuis le 21/12/2026 : un profil sans rue (ville ou code postal seuls) cède la
place à l'adresse complète de la prestation ; et une prestation déclarée **chez un tiers**
(`missions.tiers_declaration`, CGPS art. 10B) n'est jamais reprise — c'est l'adresse du client
du client. Limite connue : `missions` n'a pas de code postal, l'adresse reprise n'en porte donc pas.
Le cas restant — un professionnel sans rue dans son profil qui réserve chez un tiers, donc sans
adresse reprenable — est fermé à la réservation (22/12/2026) : le formulaire demande alors son
adresse de facturation (rue, code postal à cinq chiffres, ville), bloque « Confirmer & payer »
tant qu'elle est incomplète, et l'écrit dans `profiles` avant le paiement (`besoinAdresseFact`,
`client-screens.jsx` ; `e2e/106`).

**Numérotation — une série par prestataire** (16/11/2026). Chaque prestataire est l'émetteur de
ses factures : sa numérotation doit être continue et sans trou (art. 242 nonies A, annexe II au
CGI). La série commune à toute la plateforme (`platform_settings.invoice_sequence`,
`FAC-{année}-{6 chiffres}`) y laissait des trous — les numéros des autres — et en créait aussi
elle-même : le compteur était incrémenté **avant** l'écriture sur la prestation, et un affichage
perdant laissait un numéro jamais attribué. Désormais `FAC-{12 premiers caractères de l'identifiant
du prestataire}-{6 chiffres}` (douze et non huit depuis le 17/11/2026 : deux prestataires au même
début d'identifiant auraient partagé une série ; aucune facture n'avait été émise avec huit) (`prefixeSerie()`, `numeroSuivant()`) : le suivant du plus grand
numéro de la série, lu dans `missions.invoice_number` **et** `factures_archives` (une prestation
effacée garde sa facture), écrit sur la prestation sous la garde de l'index unique
`idx_missions_invoice_number` — un doublon est refusé (409), la série est relue et l'écriture
retentée. Un numéro n'est donc consommé qu'une fois attribué. Les 3 factures déjà émises en
production gardent leur numéro de l'ancienne série. La série ne se réinitialise pas au changement
d'année.

**Mentions** (16/11/2026) — nom **et adresse** des deux parties (`adressePostale()`, figées dans
l'archive, version 2 : une facture plus ancienne n'en reçoit pas après coup) ; pour un client
professionnel (raison sociale ou SIRET), les conditions de règlement (réglée à la réservation,
sans escompte), les pénalités de retard et l'indemnité forfaitaire de 40 € (art. L.441-10 et
D.441-5 du Code de commerce) — sur une facture seulement : une attestation (pas de mandat, pas
de numéro) ne les porte pas, elle se dit « pas une facture » — elles ne figuraient que pour un prestataire assujetti à la TVA, et
aucun ne l'est. **Reste à trancher** : un auto-entrepreneur qui dépasse le seuil de la franchise
doit facturer la TVA. Le prix payé par le client ne la prévoit pas : ajouter 20 % sur la facture la
rendrait supérieure au paiement. C'est une décision de prix, qui appartient à Alexandre.

Si aucun numéro ne peut être tiré, **l'édition est refusée** (503). Le repli précédent
fabriquait `FAC-{8 caractères de l'identifiant}` — hors séquence, non chronologique, et non
conservé : au réaffichage suivant la même prestation recevait un vrai numéro, soit deux
documents portant deux numéros pour une seule opération, ce qu'interdit l'article 242 nonies A
de l'annexe II au CGI. Ne pas produire de document est rattrapable ; en produire un mal
numéroté ne l'est pas.

**Date d'émission** — celle de l'archive (`contenu.emise_le`), en heure de Paris. Elle était
recalculée à chaque affichage jusqu'au 04/10/2026 : une facture émise en août se disait
« émise le » jour où on la rouvrait. Sans archive (attestation sans numéro), c'est la date du jour.

**Accès** — chaque prestation réalisée (ou déjà facturée) porte un bouton « Ma facture » /
« Facture », côté client (détail de la prestation) comme côté prestataire (Prestations › Terminées).
Le bouton prestataire n'apparaissait que pour `completed` : une prestation facturée puis
remboursée (`closed` avec `invoice_number`) restait sans accès pour lui, alors que le client
la voyait. Aligné le 04/10/2026.

**Toutes les factures du mois** (04/10/2026) — menu du mois et bouton « 🧾 Mes factures de {mois} » (« d'octobre », « de mai »)
en tête de la liste des prestations (client, onglets « Toutes » et « Terminées ») et de
Prestations › Terminées (prestataire). Il ouvre `/api/invoice?mois=AAAA-MM&token=…` : un seul
document, une facture par page à l'impression, à enregistrer en PDF. Le jeton vient de
`generate_invoice_token` avec `{ mois }` — signé `{user}.mois-{AAAA-MM}.{exp}`, 30 minutes —
et n'ouvre que ce mois-là ; un jeton de facture seule ne l'ouvre pas, et inversement. Le
serveur retient les prestations de l'appelant (client **ou** prestataire, lu dans le jeton,
jamais dans un paramètre) réalisées ou déjà numérotées, dont la `date` tombe dans le mois.
Chaque facture passe par le même rendu qu'une facture seule (`produireFacture`) : même
numérotation, même archive. Plafond de 100 factures par document, signalé s'il est atteint.
Une prestation de plusieurs jours pouvait avoir une `date` NULLE : le filtre teste aussi
`date_debut` (sans quoi elle manquait au document, 05/10/2026). Depuis le 06/10/2026, la
réservation écrit `date` = premier jour en plus de `date_debut` / `date_fin` ; le filtre reste
pour les lignes plus anciennes. Les factures encore sans numéro sont rendues
**une par une** : en parallèle, elles se disputaient le compteur et l'une échouait par lot.
Le tri par jour se fait dans le code (`date`, à défaut `date_debut`) : `date.asc.nullslast` rejetait
les prestations de plusieurs jours en fin de liste — numérotées après celles de la fin du mois, et
écartées en premier par le plafond (06/10/2026).
Un menu propose le mois en cours (heure de Paris, `moisEnCoursParis()` de `ui.jsx`) et les douze
précédents (`moisProposes()`, 05/10/2026 — le 2 novembre, c'est octobre qu'un prestataire déclare) ;
le serveur accepte n'importe quel mois, et ne rend que les factures de l'appelant.
Essai : `e2e/68-factures-du-mois`.

### Le backoffice

`admin.alane.fr` n'est **pas un déploiement séparé** : c'est la même application, le même
bundle. `App.jsx` bascule sur l'écran `bo_login` quand `window.location.hostname` vaut
`admin.alane.fr`. Les écrans `bo_login` et `bo_dashboard` sont dans `PUBLIC_SCREENS` :
`www.alane.fr/admin` ouvre donc la même page de connexion. La sécurité réelle est
**entièrement côté serveur**.

**La liste des comptes s'affiche par tranches de 100** (`PAR_PAGE_COMPTES`, 06/10/2026). Les
4 770 fiches de la recette, rendues d'un coup, figeaient l'écran (≈ 5 Mo, 6,8 s de réponse puis
le rendu). La recherche et tous les filtres portent toujours sur l'ensemble des comptes ; seul
l'affichage est découpé, avec un bouton « Afficher 100 de plus » et le compte « N affichés sur M ».
La tranche revient à 100 à chaque changement de critère.

**Authentification** — `bo-verify-pin` valide le mot de passe (`BO_PASSWORD`, comparaison
`timingSafeEqual`, 10 tentatives / 5 min / IP persistées dans `bo_rate_limits`) et rend un
jeton `ts.nonce.HMAC`. `bo-action` le vérifie **une seule fois, avant tout aiguillage** :
les 50+ actions sont couvertes sans exception possible. Expiration 24 h. Jeton rangé en
`sessionStorage`.

Si `BO_PASSWORD` est absent, un mot de passe de repli dérivé de la clé service role reste
accepté, mais il n'est **jamais transmis au navigateur** — il s'écrit dans les journaux
Vercel. Il l'était jusqu'au 06/08/2026, affiché en clair sur l'écran de connexion avec un
bouton pour s'en servir : une variable d'environnement absente ouvrait le backoffice à
quiconque connaissait l'adresse. Une tentative ratée ne renvoie plus aucun diagnostic
(elle donnait la longueur exacte de `BO_PASSWORD` et la liste des variables d'environnement).

**IBAN** — l'action `list` ne renvoie plus que `rib_present` et `rib_fin` (4 derniers
caractères). La valeur complète s'obtient fiche par fiche via `reveal_iban`, **tracée dans
`bo_logs`**. L'export CSV ne contient plus que les 4 derniers caractères. Jusqu'au
06/08/2026, l'IBAN complet de **tous** les comptes partait au navigateur à chaque ouverture
du backoffice — contraire à la minimisation (RGPD art. 5.1.c), et une session compromise
emportait tout le fichier bancaire.

**Journal** — toute action sensible écrit dans `bo_logs` via le helper `journaliser()`.
Sept ne le faisaient pas : `approve`/`reject`, `verify_doc`, `reject_doc`,
`send_global_comm`, `save_settings`, `delete_ticket`, `reset_visits`,
`list_missions_export`, `seed_docs`. La validation des pièces d'identité et la modification
des réglages — frais de service, cashback, seuils de vigilance — ne laissaient aucune trace.

**« 🧾 Export comptable » (`list_missions_export`)** — n'exporte que des montants enregistrés :
montant de la prestation, versement programmé au prestataire (`payout_amount`) et son état. Il
calculait une « commission ALANE » à 20 % du prix, un taux qui n'existe pas (ALANE se rémunère sur
ses frais de service), et s'arrêtait à 1 000 lignes : corrigé le 24/10/2026 (`lireTout`). Ce n'est
**pas** un journal comptable : c'est la liste des prestations (`src/tests/export-comptable.test.js`).

**« 📈 Pilotage de l'activité » (`pilotage_activite`, `api/_pilotage.js`)** — en tête du tableau de
bord (demande d'Alexandre du 01/11/2026) : les trois chiffres à suivre chaque semaine, sur 7, 30,
90 jours ou un an. **Demandes servies** — bas, il manque des prestataires ; **délai
d'acceptation** — long, les clients attendent ; **clients qui reviennent** — bas, qualité ou prix ;
et les demandes servies par secteur. Seules comptent les réservations payées. Le délai a besoin de
`missions.acceptee_at` : il est lu **à part**, et s'affiche « disponible après la mise à jour de
la base » tant que la migration `2026-11-01_pilotage_acceptee_at.sql` n'est pas passée — une
colonne inconnue ferait échouer tout le tableau (`src/tests/api/pilotage.test.js`).

**« 📒 Journal comptable du mois » (`export_comptable`, `api/_journal_comptable.js`)** — le fichier
à remettre au comptable (26/10/2026). Source : le **relevé du solde Stripe**
(`/v1/balance_transactions`, paiements dépliés par `expand[]=data.source.charge`), où chaque euro
entré ou sorti figure une fois, avec la commission Stripe et le net. Une ligne par mouvement,
nommée : Réservation, Réservation (série), Heures supplémentaires, Abonnement prestataire,
Remboursement — (nature du paiement d'origine), Versement prestataire, Virement vers le compte
bancaire, Frais Stripe, Contestation bancaire… ; un type inconnu sort en « Autre (type) », jamais
écarté. Puis les **totaux par nature**, calculés au centime. Les bornes du mois sont celles de
**Paris**. La base n'éclaire que : le métier de la prestation, et la part **« dont frais de service
ALANE »** d'une réservation — `montant_total − tarif × heures × jours`, comme `verifierMontant()`
à l'encaissement — **seulement** quand le paiement égale encore le prix enregistré (cashback
déduit) ; une prestation prolongée, interrompue ou recalculée laisse la case vide plutôt qu'un
chiffre deviné. Lecture **par tranches** de 600 mouvements (`suite`, reprise contrôlée `txn_…`) :
un mois du compte de test en compte plus de 4 000, la recette en produit chaque jour, et un seul
appel dépassait le délai de la fonction ; l'écran enchaîne les tranches et s'arrête en le disant
au-delà de 36 000. Tant que le compte est en **mode test**, le fichier le dit en première ligne et
dans son nom (`-TEST`), et la colonne « Prestation connue » sépare la recette de la production,
qui partagent ce compte (IMMATRICULATION.md §7). Un refus de Stripe ou de la base arrête l'export
(502) : un fichier incomplet remis au comptable serait pire qu'aucun. `src/tests/api/journal-comptable.test.js`,
`e2e/100`.

**Documents de démonstration (`seed_docs`, bouton « 🌱 Seed démo ») — recette uniquement**
(24/09/2026). L'action insère sept pièces fictives **marquées vérifiées**, ce qui suffit à
ouvrir l'accès aux prestations. Utile à la recette, où `e2e/fabrique.js` s'en sert pour
préparer un prestataire ; en production, un clic rendait opérationnel un vrai prestataire
sans aucun vrai document. Le serveur la refuse désormais quand `VERCEL_ENV` vaut
`production` (variable posée par Vercel lui-même), et le bouton ne s'affiche que sur une
adresse `*.vercel.app` ou en local. Vérifié le même jour : aucune pièce de démonstration
n'existait en production.


**Une saisie vide n'est pas une annulation** (corrigé le 25/09/2026). La fenêtre de saisie du
back-office (`showPrompt`, `PromptModal` de `ui.jsx`) rendait `null` — « annulé » — dès que le
champ était vide. Deux gestes étaient ainsi impossibles, sans message : valider une attestation
URSSAF ou RC Pro sans date de validité (la fenêtre dit pourtant « laissez vide si le document
n'en porte pas »), et annuler une prestation sans motif (« Motif d'annulation (optionnel) »).
« Envoyer » rend désormais la saisie, même vide ; seuls « Annuler », Échap et un clic hors de la
fenêtre annulent. Chaque appelant traite la saisie vide (motif obligatoire, etc.) — relu un par un.

### Carte

Leaflet est chargé dynamiquement par `loadLeaflet()` (`client-screens.jsx`). Il tente d'abord
**la copie locale uniquement** : `public/leaflet.js` et `public/leaflet.css`, déposés le
07/08/2026 et servis par ALANE.

Il n'y a **aucun repli sur un CDN**. La bibliothèque venait d'`unpkg.com` ; un CDN compromis y
exécuterait du code arbitraire sur le site, `admin.alane.fr` compris puisqu'il partage le même
bundle, avec accès au jeton de session du backoffice. `unpkg.com` a été retiré de `script-src`
et de `style-src` : un repli serait de toute façon bloqué par le CSP, et le laisser dans le
code donnerait l'illusion d'un filet qui n'existe pas.

Les fichiers sont **à la racine de `public/`** et non dans un sous-dossier : le dépôt se gère
depuis l'interface web de GitHub, où l'envoi de fichiers ne permet pas de choisir un chemin
imbriqué. Un chemin plus profond aurait été plus propre, mais il ne serait jamais déposé.

**Si la carte cesse de s'afficher**, la console indique le fichier manquant. Pour le
reconstituer :

```bash
curl -o public/leaflet.js  https://unpkg.com/leaflet@1.9.4/dist/leaflet.js
curl -o public/leaflet.css https://unpkg.com/leaflet@1.9.4/dist/leaflet.css
```

### En-têtes de sécurité

Le CSP de `vercel.json` n'autorise plus `'unsafe-inline'` dans **`script-src`** : le build ne
contient aucun script inline (seulement des blocs `application/ld+json`, qui ne sont pas
exécutés) ni aucun gestionnaire `on*`. Vérifié avant de retirer la directive.

`script-src` n'autorise plus qu'**un seul domaine tiers : `js.stripe.com`**. Toute
bibliothèque ajoutée devra être hébergée par ALANE, ou le CSP la bloquera — c'est voulu.

`'unsafe-inline'` reste **obligatoire dans `style-src`** : tout le projet est écrit en styles
en ligne (règle 3.1). Ne pas le retirer.

Ajoutés au passage : `form-action 'self'` et `frame-ancestors 'none'`.

### Suppression de compte et anti-recréation

**Décision D4 d'Alexandre, 14/10/2026** (`api/_liste_noire.js`, éprouvée par `e2e/94` et
`src/tests/api/liste-noire.test.js`). Quatre trous laissaient revenir un compte supprimé ou exclu
avec un quota gratuit neuf :

- **l'IBAN n'était comparé qu'à l'inscription et à la validation**, avant que le prestataire le
  saisisse (il l'écrit depuis son espace, directement dans `profiles.rib`) : il ne reconnaissait
  personne. La tâche des deux heures (`cron-reset-monthly?action=reminders`) compare désormais
  **tous les comptes**, IBAN compris (`comptesRecrees()`), et repose `trial_exhausted` où il manque ;
- **le téléphone était haché tel que saisi** : « 06 12… », « 0612… » et « +33 6 12… » donnaient
  trois empreintes. Il est inscrit sous une forme unique (`telephoneNormalise()`, « 0612345678 ») et
  comparé sous toutes ses écritures, car les empreintes déjà enregistrées l'ont été sur le numéro
  brut. Même chose pour l'IBAN (sans espaces, en majuscules) et le SIRET (chiffres seuls) ;
- **la remise à zéro du 1er du mois rendait le quota gratuit à tous**, comptes recréés compris :
  elle les écarte (leurs compteurs repartent de zéro, la pénalité reste). Liste illisible : la
  remise vaut pour tous, et la tâche des deux heures repose la pénalité au passage suivant ;
- **la résiliation à l'échéance n'inscrivait rien** — voir le tableau ci-dessous.

L'inscription lit aussi le SIRET d'un prestataire (`siret`) : seul `kbis`, celui d'un client
professionnel, l'était.

**Suites de D4** (relecture du 15/10/2026, `e2e/94` et `src/tests/api/liste-noire.test.js`) :

- **seule compte une ligne inscrite avant la création du compte** (`account_blacklist.created_at` <
  `profiles.created_at`, dans `comptesRecrees()` et la liste du back-office) — **pour les lignes
  d'avant le 19/10/2026 seulement** (voir ci-dessous). La suppression inscrit
  l'empreinte puis peut échouer — pièces non effacées : « votre compte n'a pas été supprimé » — et
  la tâche des deux heures privait alors de son quota gratuit un compte resté ouvert. Constaté sur
  la recette avant le correctif ; aucun compte touché en production ;
- **le numéro modifié dans le profil est enregistré par paires** (« 06 12 34 56 78 », comme
  l'affiche `formatPhone`) : les empreintes d'avant D4 l'ont haché ainsi. Il fait partie des
  écritures comparées, avec ses variantes à points et à tirets et « +33 6 12 34 56 78 » ;
- **la remise à zéro du 1er du mois n'écarte plus les comptes recréés dans l'adresse**
  (`id=not.in.(…)`) : au-delà de 400 environ, l'adresse dépassait 15 000 caractères et la requête
  échouait (mesuré sur la recette), emportant la remise à zéro de **tous** les comptes. Tous sont
  remis à zéro, puis les comptes recréés repénalisés par lots de 100 (`remiseAZeroMensuelle()`) ;
- la tâche des deux heures ne relit plus la table des profils une seconde fois : celle des rappels
  lui est passée (`COLONNES_PROFIL_LISTE_NOIRE`).

**L'empreinte n'est inscrite qu'une fois le compte supprimé** (relecture du 16/10/2026,
`inscrireListeNoire()`, `e2e/94`). Elle l'était avant la suppression, qui pouvait échouer ensuite ;
la règle de date ci-dessus corrigeait ce cas, mais ouvrait un trou : **ouvrir le nouveau compte
avant de supprimer l'ancien** suffisait à garder un quota gratuit neuf, la ligne étant postérieure
au nouveau compte. Les identifiants sont toujours lus avant l'effacement ; seule l'écriture attend
l'effacement des données — et non plus, depuis le 20/10/2026, la suppression du compte lui-même
(précisions ci-dessous) — dans les trois chemins (suppression par le back-office, par l'utilisateur,
résiliation à l'échéance, qui, elle, reprend le lendemain et n'inscrit qu'au succès). Une ligne inscrite depuis le 19/10/2026 (`INSCRIPTION_APRES_SUPPRESSION_MS`)
vaut pour tout compte, quelle que soit sa date de création ; la règle de date ne protège plus que les
lignes plus anciennes.

**Précisions du 20/10/2026** (relecture) : l'empreinte s'inscrit dès que les données du compte
sont **effacées**, même si la suppression du compte lui-même échoue ensuite — le support la
termine à la main, et l'empreinte ne se perdait plus en route. Le journal d'un échec nomme le
compte (`inscrireListeNoire()` passe par `ecrireVerifie()`). Rappel de la règle D4 : une empreinte
récente désigne **tout** compte qui la porte, ancien compris — deux prestataires qui partagent un
IBAN (compte joint) ou un téléphone sont concernés si l'un supprime son compte.

`account_blacklist` ne contient que des **empreintes** (`hashPii`) de l'email, du téléphone,
de l'IBAN et du SIRET — jamais de données en clair. Elle sert à empêcher qu'un compte
supprimé se recrée pour retrouver un essai gratuit, et reste compatible avec le droit à
l'effacement : elle évite précisément d'avoir à conserver les identifiants.

Deux chemins de suppression, et **un seul l'alimentait** jusqu'au 07/08/2026 :

| Chemin | Fichier | Empreinte enregistrée |
|---|---|---|
| Suppression par l'administration | `bo-action.js` (`delete`) | Oui, depuis toujours |
| Suppression par l'utilisateur | `support.js` (`delete_account`) | **Non — corrigé le 07/08/2026** |
| Résiliation à l'échéance d'un préavis (exclusion décidée par ALANE) | `cron-reset-monthly.js` | **Non — corrigé le 14/10/2026** (décision D4) |

Or c'est le second que les utilisateurs empruntent. Il suffisait de supprimer son compte
depuis l'application puis de se réinscrire pour retrouver un essai gratuit, autant de fois
que voulu.

Le contrôle à l'inscription (`support.js`, action `welcome`) était par ailleurs **incapable de
lire l'IBAN** : il référençait `SUPABASE_URL`, déclaré plus bas dans la même fonction, ce qui
levait « Cannot access before initialization » à chaque appel. Le `catch` l'avalait, la valeur
retombait sur `user_metadata.rib` — vide depuis la migration RGPD qui a sorti l'IBAN du jeton.

**Trois chemins, une seule façon de faire** (30/09/2026). La suppression par
l'utilisateur, par le back-office et la résiliation à l'échéance d'un préavis
(`cron-reset-monthly.js`) passent toutes par `api/_suppression.js` :

| Étape | Ce qui était faux |
|---|---|
| Prestations en cours (`STATUTS_EN_COURS`) | « à remplacer » et « en litige » n'étaient pas vues : on supprimait un compte en pleine contestation |
| Prestation **commencée** (back-office) | supprimer au back-office un compte dont une prestation avait démarré la **remboursait en entier et l'annulait** : le prestataire n'était pas payé du travail déjà fait. Refusée depuis le 14/10/2026 (décision D3 d'Alexandre, 409), comme un litige : on attend la fin ou on interrompt. L'utilisateur et la résiliation à l'échéance s'arrêtaient déjà à toute prestation en cours. Éprouvé par `e2e/91` |
| Versements dus (`VERSEMENTS_DUS`) | `held` et `failed` n'étaient pas vus : un virement retenu ou à relancer se perdait avec le compte |
| Sommes dues à ALANE (`creancesOuvertes()`, `CREANCES_OUVERTES`) | une somme due **active ou contestée** partait avec le compte (`creances_prestataires` était en cascade sur le compte, jusqu'à la migration du 14/10/2026) : la dette disparaissait sans trace. Depuis le 14/10/2026 la suppression est refusée (409), la résiliation à l'échéance reportée avec une erreur au journal — on règle ou on tranche d'abord. Éprouvé par `e2e/83` |
| `resilierAbonnement()` | l'utilisateur qui supprimait son compte **restait abonné** : Stripe le prélevait chaque mois. Un échec arrête désormais la suppression, avant tout effacement |
| `anonymiserPrestations()` | le back-office **effaçait** les prestations (factures, virements, DAC7) ; elles sont anonymisées, comme par l'utilisateur |
| `effacerPieces()` | le back-office effaçait les fiches mais **laissait les fichiers**, pièces d'identité comprises. Le dossier `{user_id}/` est aussi listé, pour les fichiers sans fiche. **Un échec arrête la suppression** avant celle du compte (relecture du 01/10/2026) : sans compte ni fiche, les fichiers restés en ligne n'auraient plus été retrouvables |
| `supprimerCompteAuth()` | la réponse n'était pas lue : la base refusait la suppression d'un prestataire ayant déjà travaillé, et l'écran disait « supprimé » |

Le back-office, en plus : les prestations non terminées sont **remboursées puis annulées**
une à une (`rembourserDepuisLeBO`), et le premier échec arrête tout avant le moindre
effacement — elles étaient remboursées « au mieux », puis effacées, remboursement réussi ou
non. Un compte ayant une prestation en litige ne se supprime pas : on tranche d'abord. Les
versements encore dus au prestataire supprimé passent à `annule` (supprimer un fraudeur
sans le payer reste l'usage voulu), et leur total est rendu à l'écran. Le courriel
« compte supprimé » part après la suppression, et non plus avant. Le SIRET d'un prestataire
(`siret`, et non `kbis`) entre enfin dans l'empreinte anti-recréation, à la suppression
comme au contrôle de l'approbation.

**Les prestations survivent au compte.** Depuis la migration
`2026-09-30_comptes_supprimes_prestations_conservees`, `missions.client_id`,
`missions.prestataire_id`, `contracts.client_id` et `contracts.prestataire_id` passent à
`NULL` quand le compte disparaît. Avant : supprimer un client **effaçait toutes ses
prestations par cascade** — le prestataire qui attendait son virement n'était jamais payé —,
et supprimer un prestataire ayant travaillé était **impossible** (clé `NO ACTION`). Une
prestation terminée peut donc avoir un client ou un prestataire `NULL` : l'écran
« Mes clients » du prestataire les ignore.

**Lister tous les comptes : `lireComptesAuth()`** (`api/_auth.js`, 26/10/2026). `admin/users?per_page=10000`
ne rend que 1 000 comptes ; les neuf lectures de `bo-action` (liste, prestations, envoi global,
pièces, DAC7, signaux), `cron-reset-monthly` (inscriptions à signaler), `missions` (affectation
automatique) et `prestataires` (catalogue) passent par elle. Une page refusée lève une erreur ;
l'envoi global répond alors 503 plutôt que d'écrire à une partie des destinataires.

**Retrouver un compte par son adresse : `utilisateurParEmail()`** (`api/_auth.js`, 01/10/2026).
`/auth/v1/admin/users?email=…` **ne filtre pas** — le paramètre est ignoré, la réponse commence
par le compte le plus récent — et trois endroits prenaient ce premier résultat pour le compte
demandé. Constaté en recette : la **réinitialisation du mot de passe** (`reset-password.js`)
changeait le mot de passe du **dernier inscrit**, pas celui du demandeur ; la demande de lien
(`forgot-password.js`) trouvait toujours « un » compte ; la pénalité anti-recréation de
l'inscription (`support.js`, `welcome`) tombait sur le dernier inscrit. La fonction parcourt la
liste et compare l'adresse ; l'inscription, elle, prend simplement l'appelant, dont le jeton est
vérifié. Éprouvé par `compte-par-email.test.js` et `e2e/42`. La **réaffectation d'une
prestation au back-office** (`reassign_mission`) l'utilise aussi depuis le 04/10/2026 : elle lisait
une seule page de 10 000 comptes et comparait l'adresse à la casse près — « Jean@… » saisi
« jean@… » restait introuvable. Elle vérifie en outre que le compte trouvé est un prestataire
approuvé, accès aux prestations ouvert : un compte client recevait la prestation (`e2e/67`).

**Lien de réinitialisation du mot de passe : `api/_reinitialisation.js`** (audit « sécurité »,
01/10/2026, `reinitialisation.test.js`, `e2e/52`). Trois défauts corrigés :

- **secret public de repli** : sans `BO_SESSION_SECRET`, les liens étaient signés avec
  « alane-reset-fallback », écrit en clair dans le dépôt — qui le lisait pouvait changer le mot
  de passe de n'importe quel compte. Le secret est désormais dérivé (HMAC dédié) de
  `BO_SESSION_SECRET`, ou à défaut de la clé service role ; sans aucune des deux, rien n'est
  envoyé (503). La dérivation dédiée empêche aussi qu'une signature de session du back-office
  serve de lien, ou l'inverse ;
- **lien réutilisable une heure** : il est signé avec `updated_at` du compte, et vérifié contre
  sa valeur actuelle. Supabase change cette date à chaque modification du compte — mot de passe,
  connexion — : un lien qui a servi ne vaut plus (« Lien invalide ou déjà utilisé ») ;
- **envois en rafale** : une demande au plus toutes les dix minutes par compte. L'heure est notée
  dans `app_metadata.reinit_demandee_at` (écriture réservée au serveur, quelques octets), **avant**
  la signature — c'est l'état qui en résulte qui signe le lien. Une demande trop rapprochée reçoit
  la même réponse qu'une autre : on ne révèle ni l'existence du compte, ni la demande précédente.

**Confirmation de réservation par courriel** (`support.js`, `booking_confirm`) — relue en base
depuis le 01/10/2026. Le destinataire et tout le contenu venaient de la requête : n'importe quel
compte connecté pouvait faire envoyer un courriel aux couleurs d'ALANE, au texte de son choix, à
l'adresse de son choix. Le navigateur n'envoie plus que `mission_id` ; la prestation doit
appartenir à l'appelant, et le courriel part à l'adresse de son compte. Il ne promet plus un argent
« en escrow, libéré après validation mutuelle » — faux depuis août —, et dit « demande
transmise » tant que le prestataire n'a pas accepté. Éprouvé par `e2e/41`.

**Formulaire de contact** — public, mais l'identité ne se déclare plus. `userId` était lu dans
le corps de la requête et servait à relever la limite anti-spam de 3 à 20 messages par dix
minutes, ainsi qu'à rattacher le ticket à un compte : inventer un identifiant suffisait pour
la limite haute, en copier un vrai pour écrire au nom d'autrui. Le jeton est désormais
vérifié quand il est présent, et c'est lui qui fait foi.

### Le webhook Stripe

Signature vérifiée systématiquement : HMAC-SHA256 sur le corps brut, comparaison à temps
constant, tolérance de 300 s. Sans `STRIPE_WEBHOOK_SECRET`, le webhook est **rejeté**, jamais
accepté par défaut.

**Deux secrets** depuis Connect v2 (05/10/2026) : les événements v2 (« légers ») partent d'une
*destination d'événements* distincte, signée par son propre secret, `STRIPE_WEBHOOK_SECRET_V2`
(facultatif). Un événement v2 ne porte que l'identifiant de l'objet : le webhook relit le compte
chez Stripe et n'en croit rien d'autre ; s'il ne peut pas le relire, il répond 500 pour que Stripe
renvoie l'événement.

**Idempotence** — Stripe réémet tant qu'il n'a pas reçu de 2xx. Deux protections :
la recharge de portefeuille passe par la procédure `crediter_portefeuille`, dont la clé
primaire est l'identifiant du paiement ; l'affectation d'une prestation vérifie
`stripe_payment_intent` puis filtre le `PATCH` sur les statuts non terminaux, si bien qu'une
seconde livraison ne modifie aucune ligne et s'arrête là.

**Le webhook est un chemin parallèle à `assign_after_payment`.** Il ne vérifiait pas que le
prestataire a toujours accès aux prestations : entre la création du paiement et sa
confirmation, l'administration peut avoir suspendu le compte. Depuis le 07/08/2026, le
webhook contrôle `status=approved` **et** `missions_enabled`. Si le prestataire ne remplit
plus les conditions, la prestation passe en `needs_replacement` plutôt qu'en `assigned` —
l'argent est encaissé, le client doit être servi — et le client est prévenu.

**Les événements réellement abonnés** (lus chez Stripe le 26/09/2026, complétés le 23/10/2026) :
`checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted` — les
abonnements des prestataires —, et `charge.dispute.created`, `charge.dispute.closed` — les oppositions
bancaires. **`payment_intent.succeeded` ne l'est pas** : tout le traitement des paiements de
réservation ci-dessus est aujourd'hui dormant, l'application affectant elle-même
(`assign_after_payment`, `affecter_tiers`).

**Un paiement arrivé après la fermeture de sa prestation est remboursé** (relecture du 11/11/2026).
Un client qui paie au dernier moment peut voir sa demande fermée entre-temps (clôturée faute de
paiement par la tâche planifiée, annulée). `assign_after_payment` vérifiait le paiement — réel, de
ce client, pour cette prestation — puis répondait « déjà traitée » sans rien rendre ; et le webhook,
de toute façon non abonné, laisse l'affectation à l'application. Sur une prestation `cancelled`,
`refused`, `rejected` ou `closed` qui ne porte pas ce paiement, il est désormais remboursé
(`rembourserDoublonPaiement()`, même clé d'idempotence que le webhook : jamais deux fois). Une
prestation qui porte déjà ce paiement est un nouvel essai : rien n'est rendu.

**Et quand le client a fermé son navigateur** (13/11/2026), `assign_after_payment` n'est jamais
appelé : la demande reste « sans paiement » pour la base. La clôture des demandes dépassées
(`cron-reset-monthly`) interroge désormais Stripe **avant** de clore une demande sans paiement
rattaché (`paiementsAboutisDe()`, `api/_paiement.js` — recherche par le seul identifiant de
prestation, l'état du paiement filtré par le code : Stripe refuse une requête qui mêle `AND` et
`OR`, et la première version, ainsi rejetée, aurait reporté sans fin la clôture de toute demande
sans paiement — corrigé le 14/11/2026, avant qu'une seule ne soit touchée en production ;
séries et heures supplémentaires écartées, paiements entièrement remboursés aussi) : un paiement
abouti trouvé, la demande passe « annulée », il est remboursé (le reste, s'il l'a déjà été en
partie) avec la clé de l'application et du webhook, et le client lit que sa réservation n'a pas pu
être finalisée ; un paiement **en cours de traitement**, la clôture attend ; Stripe muet, aussi —
et la demande est listée dans l'alerte de fin de passage. Sans clé Stripe, elle est close sans
vérification, comme dans `cron-abandon`. Limites connues : un paiement fait dans la minute qui
précède la clôture peut échapper à la recherche de Stripe (indexée avec un léger retard), et un
second paiement non rattaché sur une demande déjà payée n'est pas cherché. `cron-abandon` le faisait déjà pour
les réservations abandonnées. Abonner le webhook à `payment_intent.succeeded` aurait réveillé tout
le chemin endormi décrit ci-dessous ; relire les paiements récents du compte, essayé le même jour,
voyait aussi ceux de la recette (le compte Stripe de test est partagé) et ne rattrapait pas une
demande fermée plus de 48 h après le paiement. **Aucun réglage n'est à faire chez Stripe.**

Il cachait un défaut, neutralisé le 26/09/2026 avant qu'il ne serve : une réservation ordinaire
ne porte aucun prestataire dans son paiement (il n'est rattaché qu'après) ; ce chemin la passait
alors en `assigned` **sans prestataire**, et l'affectation de l'application, arrivant ensuite,
était refusée comme « déjà traitée ». `patchApresPaiement()` n'écrit plus rien dans ce cas.
**Avant d'abonner `payment_intent.succeeded`, relire ce chemin en entier** : il débite aussi le
cashback et ignore les paiements de série (`metadata[type] = serie`). Depuis le 04/10/2026, il **rembourse un
paiement en double** : si la prestation est déjà réglée par un autre paiement, celui qui arrive
est remboursé (`rembourserDoublon()`, clé `refund-doublon-{paiement}`) au lieu d'être ignoré.
Depuis le 05/10/2026, il rembourse aussi un paiement arrivé sur une prestation **annulée,
refusée ou clôturée** (`closed` ajouté le 06/10/2026 : c'est l'état d'une demande close sans prestataire ni paiement) sans paiement rattaché (« rien à faire », disait le journal) ; sur une prestation encore
vivante sans paiement rattaché, il ne touche à rien et le journalise.
Depuis le 23/10/2026, l'affectation exige qu'aucun **autre** paiement ne soit rattaché
(`or=(stripe_payment_intent.is.null,…)`, comme `filtrePaiementLibre`) — un second paiement
écrasait le premier sur une prestation `needs_replacement` —, et un paiement dont la candidature a
disparu est **signalé à l'équipe** (`signalerPaiementOrphelin()`) : un ticket de support `[Interne]`
au nom du client (celui du paiement, sinon celui de la prestation), **un seul par paiement**, et un
courriel ; ni l'un ni l'autre, 500 si la base est en panne (Stripe réémet) **ou s'il n'y a aucun
client à qui rattacher un ticket** et que le courriel a échoué sur une **panne** (deux essais sans
réponse) — le courriel était alors la seule trace (27/10/2026) ; un refus de Resend ou une clé
absente sont durables et ne font pas réémettre (28/10/2026) —, sinon journal « À TRAITER À LA MAIN » — réémettre sur une cause permanente finirait par faire désactiver le webhook. Sauf s'il est
déjà celui de la prestation. Le remboursement d'office (23/10) a été retiré le 24/10 : il pouvait croiser le
rattachement par l'application et laisser une prestation attribuée sur un paiement rendu. Une erreur
de lecture des candidatures répond 500 (Stripe réémet) au lieu de valoir « introuvable ».
Dormant tant que l'événement n'est pas abonné ; la protection effective contre le double paiement
est le refus de `/api/stripe-intent` (409 `deja_payee`).

**Accepter une candidature n'attribue jamais sans paiement** (05/10/2026). L'action `accept`
crée un paiement Stripe avec la clé `accept-{prestation}-{candidature}-{montant}` (04/10/2026).
Quand Stripe ne rendait pas de paiement — erreur, ou double clic : le second appel, même clé,
reçoit « requête en cours » (409) —, le code retombait sur l'affectation et la prestation
passait `assigned` sans rien d'encaissé. Il répond désormais 409 (« déjà en cours ») ou 502.
L'affectation directe ne subsiste que sans clé Stripe configurée. Essai : `e2e/69`. Une prestation **illisible ou introuvable** arrête aussi l'action (503 / 404, 06/10/2026) : tout le reste était conditionné à sa lecture, et un échec menait à l'affectation sans paiement ni contrôle du propriétaire.

### Les contraintes de la base peuvent être en retard sur le code

**Constaté le 18/08/2026**, sur un prestataire qui ne pouvait pas accepter une
prolongation. `missions_extra_hours_status_check` n'autorisait pas `accepte_presta`, valeur
introduite la veille avec la prolongation payante.

Le relevé a montré **trois contraintes** dans cet état, corrigées par
`2026-08-18_contraintes_en_retard_sur_le_code.sql` :

| Contrainte | Valeur manquante | Ce que ça cassait |
|---|---|---|
| `missions_extra_hours_status_check` | `accepte_presta` | Aucune prolongation acceptable |
| `missions_delay_status_check` | `pending` | **Le pointage entier** échouait en cas de retard > 15 min |
| `missions_payout_status_check` | `held` | Une retenue de l'art. 7.4 ne retenait rien |

La deuxième est la plus instructive. `delay_status = "pending"` est écrit **dans le même
PATCH** que `arrived_at` et `started_at` : la contrainte faisait donc échouer le pointage
lui-même, mais uniquement quand il y avait du retard. Un prestataire ponctuel n'écrit pas
cette colonne, et le défaut restait invisible. L'arbitrage du décalage (CGPS art. 10C) n'a
ainsi jamais pu se déclencher.

C'est la règle 1.6 de CLAUDE.md prise par l'autre bout : elle prescrit de relever toutes les
valeurs avant d'ajouter une contrainte ; il faut aussi relire la contrainte avant d'ajouter
une valeur. `npm run contraintes` met les deux listes en regard.

### Migrations

Le dossier `migrations/` contient les changements de schéma et de policies, datés et
nommés en français. Ils ne sont **pas appliqués automatiquement** : il faut les jouer dans
l'éditeur SQL Supabase. Chaque fichier porte ses requêtes de vérification et sa procédure
de retour arrière.

**La référence du schéma, c'est la base** — et ce document, qui la décrit. Trois fichiers
`*.sql` traînaient à la racine (`supabase-schema.sql`, `supabase_schema.sql`,
`supabase_migration.sql`) : des reliquats divergents dont aucun ne faisait autorité. Ils ont été
**retirés le 28/09/2026** (toujours lisibles dans l'historique git). Ils décrivaient encore les
six tables supprimées le 05/08 et une messagerie sans participants : les garder, c'était
inviter la session suivante à construire dessus.

Cette divergence avait déjà coûté une panne complète : `supabase-schema.sql` annonçait
`documents.id uuid`, `supabase_schema.sql` annonçait `documents.id BIGSERIAL`. Le backoffice
avait été écrit sur la première hypothèse et exigeait un uuid, si bien que **la validation
et le refus d'un document répondaient toujours « docId invalide »** — les boutons n'ont
jamais fonctionné. Avant d'écrire un contrôle de format sur une clé primaire, **relever son
type dans la base** (`SELECT pg_typeof(id) FROM <table> LIMIT 1;`), jamais dans un fichier.

---

## 6. Parcours utilisateur

### Inscription et validation

**Les deux rôles ne suivent pas le même chemin.** C'est une source de confusion fréquente.

**Inscription client en deux étapes** (avis du 19/12/2026, demande d'Alexandre) : identité,
puis compte. L'étape « Vos besoins » (secteurs, fréquence, volume horaire, deux adresses) n'est
plus demandée : l'adresse se donne à la réservation, qui l'exigeait déjà. Les comptes créés
depuis n'ont donc ni `ville`, ni `code_postal`, ni `secteurs_besoins` à l'inscription ; le
back-office affiche ces champs quand ils existent (comptes antérieurs) et sait s'en passer.

**Adresse de facturation proposée après la première réservation** (21/12/2026, demande
d'Alexandre). Tant que le profil du client n'a pas de rue et qu'il a au moins une réservation
payée, l'accueil (`/dashboard`) affiche une carte « Votre adresse de facturation », pré-remplie
avec l'adresse de sa réservation la plus récente — jamais celle d'une prestation chez un tiers
(`missions.tiers_declaration`). « Enregistrer » écrit `profiles.adresse`, `code_postal` et
`ville` (et leur copie courte dans `user_metadata`, que l'écran de réservation lit pour
pré-remplir) ; « Plus tard » la masque jusqu'à la prochaine ouverture de l'application. Règle :
`src/lib/adresse-facturation.js`. La facture lit cette adresse en priorité (voir §5, factures).
L'écran des réglages du client lit lui aussi l'adresse dans `profiles` (22/12/2026) : il ne la
lisait que dans `user_metadata`, et son enregistrement effaçait du profil une adresse que la
carte y avait mise sans réussir à la copier dans le compte (`e2e/105`).
Il la lit **champ par champ** (23/12/2026) : un profil qui n'a qu'une ville ou un code postal ne
vide plus la rue lue dans le compte, que l'enregistrement suivant aurait effacée partout.

**« Comment avez-vous connu ALANE ? »** (01/10/2026). Question **facultative**, posée à la
dernière étape des deux inscriptions, client et prestataire. La propreté dominait les
inscriptions de prestataires sans qu'on puisse dire pourquoi : aucun écran ne demandait d'où
venait la personne, donc aucun moyen de savoir quel canal amène quels métiers.

La réponse est un identifiant court de `SOURCES_CONNAISSANCE` (`src/constants/data.js`),
rangé dans `user_metadata.connu_par` — `null` si la personne ne répond pas. Le back-office le
reçoit (liste blanche `META_EXPOSE` de `bo-action.js`) : il l'affiche dans la fiche (« A
connu ALANE par ») et ajoute un filtre **📣 Provenance**, avec l'effectif de chaque canal, dans
« Validation des comptes ». Croisé avec le filtre secteur, il répond à la question « d'où
viennent mes cuisiniers ? ». Les comptes antérieurs apparaissent en « Provenance non
renseignée ». Pour ajouter un canal : une ligne dans la liste ; pour en renommer un, changer le
**libellé** seulement, jamais l'identifiant, qui ferait disparaître les réponses déjà données.

```
CLIENT
Inscription → status "approved" directement (auth.jsx:826)
           → email de bienvenue
           → accès immédiat à l'application, aucune validation backoffice

PRESTATAIRE
Inscription → status "pending" (auth.jsx:131)
           → email de bienvenue
           → écran d'attente, l'application est inaccessible
Backoffice → validation → status "approved" → email de confirmation
           → il faut EN PLUS missions_enabled = true pour accéder aux prestations
```

Autrement dit : **seuls les prestataires passent par une validation manuelle.** Un client
créé à l'instant peut réserver immédiatement.

**C'est la base qui fixe ce statut, pas le navigateur.** `handle_new_user` crée le profil
`approved` pour un client, `pending` pour un prestataire ; le verrou `profiles_privileges_guard`
interdit ensuite toute modification de statut depuis le navigateur. Du 30/07 au 23/09/2026,
le déclencheur ne fixait aucun statut : le client naissait `pending`, le navigateur tentait de
le passer `approved`, le verrou refusait — et chaque client inscrit restait bloqué sur
« Compte en attente » (cinq en production). Trouvé par les scénarios Playwright ; corrigé par
la migration `2026-09-23_inscription_client_validee_d_office.sql`. Les comptes bloqués se
rattrapent depuis le backoffice, onglet Comptes : « Valider les clients en attente et les
prévenir » (action `valider_clients_en_attente`, qui envoie un e-mail annonçant l'ouverture
prochaine de la plateforme).

**La base enregistre le profil complet à la création du compte** (24/09/2026, migration
`2026-09-24_inscription_profil_a_la_creation.sql`). `handle_new_user` lit dans
`raw_user_meta_data` ce que le formulaire y dépose déjà — adresse, code postal, ville, nom de
société, SIRET (`siret` du prestataire, `kbis` du client), consentement aux communications —
et le parrain (`parrain`), qu'il ne retient que s'il désigne un compte existant autre que soi ;
il recalcule alors `referral_count` du parrain. C'est ce qui rend l'inscription possible quand
la confirmation d'adresse e-mail est active : `signUp` ne rend alors aucune session, et
l'écran affiche « Vérifiez votre boîte mail ». Le navigateur appelle encore `track_referral` quand il a une session,
comme filet tant que la migration n'est pas passée partout : l'action vérifie désormais que le
parrain existe (elle rattachait n'importe quel uuid), et répond « déjà rattaché » sans erreur
quand la base l'a fait. **Piège constaté sur la recette avant mise en production** : un consentement
absent de `user_metadata` donnait `NULL`, refusé par la colonne `NOT NULL`, et faisait échouer
l'inscription entière — d'où le `COALESCE(…, false)`. Toute erreur dans ce déclencheur bloque
TOUTES les inscriptions (« Database error saving new user »).

**Le retour du lien de confirmation** (25/09/2026, `src/lib/confirmation.js`). L'inscription
passe `emailRedirectTo: <origine>/?confirmation=1`, et Supabase y ajoute `code=` (ou
`error_code=` si le lien a expiré ou déjà servi). Le client Supabase étant en flux **PKCE**
(`src/lib/supabase.js`), ce `code` ne s'échange contre une session **que dans le navigateur qui
a servi à l'inscription** : c'est lui qui garde la clé (`…-code-verifier`). Le premier essai
en production l'a montré : lien ouvert sur iPhone depuis Gmail, adresse bien confirmée, mais
retour sur l'accueil déconnecté, sans un mot. `App.jsx` attend donc `INITIAL_SESSION`, puis :
- **session ouverte** (même navigateur) → pose `alane_session_active` dans l'onglet — le lien
  s'ouvre dans un nouvel onglet, où cette marque manquait, et la session était aussitôt fermée
  au motif de « Rester connecté » — puis emmène l'utilisateur chez lui ;
- **pas de session** (autre appareil, navigateur intégré d'une messagerie) → écran de choix
  avec « Adresse e-mail confirmée — connectez-vous » ; lien expiré → message distinct avec le
  code d'erreur.
L'adresse de retour avec `?confirmation=1` n'est acceptée que si elle entre dans les
**Redirect URLs** de Supabase (`https://www.alane.fr/**`, `https://alane.fr/**`) ; sinon
Supabase renvoie vers la Site URL, sans le marqueur, et l'utilisateur retombe sur l'accueil.

**Le navigateur complète le profil, il ne le crée pas** (`completerProfil`, auth.jsx). La ligne
naît dans la base (`handle_new_user`) ; le navigateur n'y ajoute que des colonnes qu'il a le
droit de modifier, et vérifie qu'une ligne a été écrite. Jusqu'au 23/09/2026, il faisait un
`upsert` renvoyant aussi `role`, `status` et `plan_abonnement` : PostgreSQL refusait toute
l'écriture, et adresse, ville, SIRET, IBAN et consentement étaient perdus sans un mot. En
production, 87 des 88 prestataires inscrits depuis le 30/07 n'avaient aucun IBAN. Les champs
encore présents dans `user_metadata` sont recopiés par
`2026-09-23_rattrapage_profils_depuis_inscription.sql` ; l'IBAN des prestataires, lui, n'a
été écrit nulle part ailleurs : il se retrouve sur la pièce « RIB » du dossier. La clé de
contrôle de l'IBAN (MOD-97) est désormais vérifiée à la saisie.

**L'IBAN vit dans `profiles.rib`, jamais dans `user_metadata`.** Il y était stocké, donc
encodé dans le jeton d'authentification, transmis en en-tête HTTP à chaque requête et
conservé dans le navigateur. Ce n'est pas un problème de taille — 27 caractères — mais
d'exposition : une coordonnée bancaire atteignait ainsi chaque point d'entrée de la
plateforme, y compris ceux qui n'en ont aucun besoin (minimisation, RGPD art. 5.1.c). Les
quatre lectures (liste du backoffice, approbation, suppression, contrôle anti-recréation à
l'inscription) lisent `profiles.rib` en priorité et retombent sur l'ancien emplacement tant
que l'étape 2 de la migration `2026-07-30_rgpd_iban_hors_du_jeton` n'a pas été passée.

**Depuis le 24/09/2026, l'IBAN ne se saisit plus à l'inscription**, ni pour le prestataire
ni pour le client. Il se renseigne depuis l'espace de l'utilisateur, une fois connecté :
Paramètres du prestataire (`PrestaProfileEditScreen`), profil du client. La raison : avec la
confirmation d'adresse e-mail, le navigateur n'a pas de session au moment de l'inscription et
ne peut rien écrire. Ces deux écrans écrivaient eux-mêmes l'IBAN dans `user_metadata`
**seulement** — donc dans chaque jeton, et jamais dans `profiles.rib` où le lisent le
back-office et les virements. Ils écrivent désormais `profiles.rib` (clé MOD-97 vérifiée,
résultat vérifié), et retirent l'IBAN du jeton (`rib: null`). La liste de tâches du
prestataire ne compte l'IBAN comme renseigné que s'il est dans `profiles.rib`. Le bandeau « IBAN / RIB manquant — ajoutez
votre IBAN avant d'accepter une prestation » de l'espace prestataire et sa jauge « Complétude du
profil » le lisaient encore dans `user_metadata` jusqu'au 14/10/2026 : tout prestataire en règle
voyait le bandeau (étude d'octobre 2026, `e2e/82`). Vérifié en
production le 24/09/2026 (lecture seule) : aucun IBAN n'était resté dans un jeton seul.

**`profiles.plan_abonnement` fait seule foi pour l'abonnement.** `user_metadata` en contient
une copie, mais elle n'est **jamais** opposable : à l'inscription, le prestataire choisit son
plan d'un simple appui, sans paiement, et cette valeur y atterrit. Tant que le repli sur
user_metadata existait, il suffisait de sélectionner Elite en créant son compte pour obtenir
999 prestations par mois, le badge et la première place dans les résultats — sans rien régler.
`user_metadata.plan_souhaite` conserve désormais ce choix comme simple intention.

**Le niveau d'abonnement est public, et c'est voulu** (décision d'Alexandre du 01/10/2026). Le
catalogue (`/api/prestataires`) rend `plan_abonnement` et `trial_exhausted` à tout visiteur :
les badges « ✓ Certifié » (Premium) et « 👑 Elite », le filtre « certifiés » et le classement
en tête des abonnés en dépendent, et ce sont des avantages **vendus** aux prestataires
(`src/constants/plans.js`). **Ne pas les retirer sans décision.** Risque signalé et accepté :
« Certifié » pour un simple abonnement payant peut être lu comme une pratique commerciale
trompeuse, et un classement influencé par un paiement doit être signalé aux clients
(art. L.111-7 C. conso.) — aucune mention de ce type n'existe aujourd'hui.

Seuls quatre chemins accordent un plan payant : le webhook Stripe, la vérification directe de
l'abonnement dans `refresh_plan`, le forçage manuel depuis le backoffice (`repair_plan`, **sans
date de fin** : un plan à vie, sans prévenir le prestataire — à réserver aux réparations), et
**l'abonnement offert** (14/12/2026).

**Offrir un abonnement** (demande d'Alexandre du 14/12/2026) : fiche d'un prestataire au
back-office → **« 🎁 Offrir un abonnement »** → Premium ou Elite, 1, 3, 6 ou 12 mois. Action
`offrir_abonnement` de `bo-action`, règle dans `finAbonnementOffert()` (`api/_abonnement.js`) :
la formule **et** une date de fin dans `profiles` (écriture vérifiée), la copie dans
`user_metadata` (lue par « Mon abonnement »), une notification avec push et un e-mail signés
« L'équipe ALANE », une ligne de `bo_logs`. Aucun prélèvement, Stripe n'est pas touché ; à
l'échéance, le compte repasse au gratuit comme tout abonnement échu. La même formule encore en
cours est **prolongée** à partir de sa fin ; une autre repart d'aujourd'hui (heure de Paris).
**Refusé** à un client, à un prestataire qui a un abonnement Stripe (`stripe_subscription_id` :
il serait prélevé quand même, et le renouvellement réécrirait la date) et à un plan payant sans
date de fin (on lui poserait une échéance qu'il n'avait pas). Refusé aussi, depuis la relecture
du 16/12/2026, quand une **autre** formule encore en cours se terminerait plus tard que l'offre :
Premium un mois offert à un Elite valable jusqu'en juin lui retirait cinq mois. Et, depuis la
relecture du 17/12/2026, Premium n'est jamais offert à un Elite encore en cours, quelle que soit
la durée : douze mois de Premium lui retiraient Elite dès le jour même (offrir Elite le prolonge ;
passer de Premium à Elite plus long reste possible). L'écriture ne
s'applique qu'au profil **tel qu'il a été lu** (même formule, même date, toujours sans
`stripe_subscription_id`) : un paiement Stripe ou une seconde offre arrivés entre-temps ne sont
plus écrasés, l'action répond 409 et n'annonce rien. Un abonnement offert n'ouvre pas
droit à la garantie « mois sans proposition », réservée aux abonnés Stripe. Scénario
`e2e/104-bo-abonnement-offert`.

La **date de fin saisie dans « Modifier profil »** n'allait, jusqu'au 14/12/2026, que dans
`user_metadata` : elle ne mettait fin à rien, l'échéance se lisant dans `profiles`.
`champsModifierProfil()` l'écrit désormais aux deux endroits (format AAAA-MM-JJ contrôlé).

**La date de fin aussi se lit dans `profiles`** (`subscription_end_date`, corrigé le
24/09/2026). Elle était lue dans la copie `user_metadata` : la remise à zéro mensuelle
rétrogradait la copie, laissait `profiles` en Premium et effaçait la date — l'abonné échu
gardait son quota payant (scénario `e2e/11`). Et la prolongation d'un mois offerte par le
parrainage, écrite dans `profiles` seul, était défaite par le contrôle du quota qui lisait
l'ancienne date. `api/_abonnement.js` porte la règle : un abonnement vaut jusqu'à la fin de son
dernier jour (heure de Paris) ; les deux contrôles de quota et la tâche mensuelle rétrogradent
`profiles` **et** sa copie.

`status` et `missions_enabled` sont deux choses différentes : un prestataire peut avoir un
compte validé tout en n'ayant pas encore accès aux prestations, tant que son dossier
documentaire n'est pas complet.

`missions_enabled` vaut **`false` par défaut** (colonne créée avec `DEFAULT false`). Le verrou
est appliqué à trois endroits, et il faut les trois : l'interface du prestataire masque la
liste des prestations, `api/prestataires.js` l'exclut du catalogue client, et
`api/missions.js` (`assign_after_payment`) refuse de lui affecter une prestation. Tant que
l'administrateur n'a pas cliqué « ✅ Activer l'accès aux prestations » dans le backoffice, un
prestataire approuvé **n'apparaît pas** aux clients — c'est voulu, mais c'est aussi la première
chose à vérifier si le catalogue paraît vide.

**Les deux mandats conditionnent cette ouverture** (27/08/2026). `enable_missions` refuse en
409 tant que `profiles.mandat_facturation_at` ou `mandat_encaissement_at` est vide, et le
bouton du backoffice est désactivé avec la raison écrite au-dessus. La règle vit dans
[`api/_mandats.js`](api/_mandats.js), testée.

**Les pièces obligatoires aussi, validées** (30/09/2026, décision d'Alexandre).
`enable_missions` contrôlait les mandats, le CV, le titre de séjour et la carte
professionnelle, mais **ni la pièce d'identité, ni l'assurance RC Pro, ni le RIB, le KBIS,
le justificatif de domicile ou la photo** : un clic trop rapide ouvrait l'accès à quelqu'un
sans identité vérifiée ni assurance. `piecesAvantOuverture()` (`api/_documents.js`) les
exige désormais présentes et `verified`. Trois exceptions voulues : l'URSSAF garde son délai
de régularisation ; une pièce d'identité purgée après vérification (CGPS 14.4) reste valide,
sa ligne étant conservée ; une pièce périmée ne bloque qu'au seuil où le balayage de nuit
suspendrait (`suspendable`, pièces de `EXPIRATION_BLOQUANTE`). La liste du back-office
renvoie `pieces_a_valider` : le bouton est désactivé, la liste écrite au-dessus.

**Les métiers lus sont le principal ET la liste** — `metiersDeclares()` de
`api/_qualifications.js` (relecture du 01/10/2026). `enable_missions`, la liste du back-office,
le courriel de validation, l'alerte « dossier complet » et l'écran Docs du prestataire ne
lisaient que `metiers_list` : un agent de sécurité dont c'était le métier **principal**, non
repris dans la liste (comptes anciens), recevait l'accès aux prestations **sans carte CNAPS**
contrôlée — constaté en recette. La validation des justificatifs regardait déjà l'union.

Le motif est contractuel : l'article 7.2 des CGPS annonce que le mandat d'encaissement est
recueilli « préalablement à tout encaissement », et sans mandat de facturation `api/invoice.js`
n'émet qu'une **attestation sans numéro**, pas une facture opposable à la comptabilité du
prestataire. Le contrôle est posé à l'ouverture de l'accès **et non au versement** : refuser
l'accès n'immobilise l'argent de personne, alors que bloquer un virement retiendrait une somme
due à quelqu'un qui a déjà travaillé. Le prestataire signe depuis son espace, onglet Revenus de la barre du bas.

Quatre statuts existent : `pending`, `approved`, `rejected`, `suspended`. **Jusqu'au
23/09/2026, la contrainte `profiles_status_check` ignorait `suspended`** : la suspension du
backoffice était refusée par la base sans que personne ne le voie, et l'intéressé recevait
l'e-mail de suspension en gardant tous ses accès. `api/bo-action.js` vérifie désormais
l'écriture avant d'envoyer l'e-mail. Le dernier est
traité à la connexion (`auth.jsx:1175`) et au démarrage (`App.jsx:1391`) : la session est
fermée et l'utilisateur renvoyé à l'écran de choix de rôle.

### Cycle d'une prestation

```
open                 publiée, les prestataires peuvent postuler
pending_acceptance   un prestataire est sollicité, il a un délai pour répondre
assigned             accepté, prestation à venir ou en cours
completed            terminée et validée des deux côtés
closed               clôturée
```

Chemins de sortie : `cancelled` (annulation), `disputed` (litige),
`needs_replacement` (payée, prestataire écarté avant affectation), `rejected` / `refused`.

**Le prestataire se désiste d'une prestation payée : elle est annulée** (décision d'Alexandre
du 30/09/2026, conforme aux CGPS art. 8.2). `presta_cancel` rembourse intégralement le client,
lui rend son cashback, passe la prestation en `cancelled` et l'invite à réserver quelqu'un
d'autre. Elle passait auparavant en `needs_replacement` en gardant son paiement : l'écran
annonçait un paiement bloqué déjà rendu, aucun prestataire ne pouvait la reprendre (la place de
marché ne lit que `open`), et un remplaçant affecté depuis le back-office aurait été payé par
ALANE. Une prestation non payée retourne, elle, en `open`. Le back-office refuse désormais de
réaffecter une prestation annulée, close ou terminée.

**`needs_replacement` signifie « déjà payée ».** Il ne subsiste que pour un paiement confirmé
dont le prestataire n'a plus accès aux prestations (webhook Stripe) : l'argent du client est
conservé le temps de trouver un remplaçant. Si l'heure de début passe sans remplaçant, le
traitement automatique **rembourse intégralement** puis passe la prestation en `cancelled` —
le contrat le promet, et rien ne l'appliquait : la prestation était clôturée et l'argent
restait acquis à la plateforme. Un remboursement qui échoue **diffère la clôture** plutôt que
de la masquer : la prestation est reprise au passage suivant, et les prestations différées
depuis plusieurs passages sont journalisées en erreur — sans quoi elles restent visibles à
l'écran sans que personne ne sache pourquoi.

**Le client est prévenu 6 h avant** (21/08/2026). Il apprenait l'annulation au moment où elle
tombait : il avait réservé, payé, organisé sa journée, et découvrait à 08 h 30 que personne ne
viendrait. Un avertissement quelques heures plus tôt ne change pas la règle mais lui laisse le
temps de s'organiser. `missions.alerte_sans_prestataire_at` garantit un envoi unique — le
traitement repasse toutes les deux heures. L'écriture précède l'envoi : si elle échoue, rien
n'est envoyé, car mieux vaut pas d'alerte qu'une alerte toutes les deux heures.

**Corrigé le 21/08/2026 — deux trous dans cette clôture automatique.** Le filtre portait sur
`date < aujourd'hui` : une prestation qui commençait à 08 h 30 et n'avait toujours personne
restait « en recherche » toute la journée et n'était clôturée qu'après minuit — le client
attendait quelqu'un qui ne viendrait pas, son argent bloqué. L'échéance est désormais l'HEURE
DE DÉBUT, calculée en heure locale française par `debutPrestationMs()` (`api/_temps.js`).
Second trou : `date` était NULLE sur les prestations sur plusieurs jours, qui portaient
`date_debut` (la réservation écrit les deux depuis le 06/10/2026), et PostgREST écarte les NULL d'une comparaison — ces prestations n'étaient donc
**jamais** examinées. Une prestation du 30/07 était encore « Remplaçant recherché » le 21/08.
La requête teste maintenant `or=(date.lte.…, and(date.is.null, date_debut.lte.…))`.

**Changer de formule modifie l'abonnement, il n'en crée pas un second** (24/08/2026). Un
prestataire en Premium qui passait Elite repartait dans un tunnel de paiement neuf et se
retrouvait avec **deux abonnements actifs** — 29 € + 59 € prélevés chaque mois. Le profil ne
gardant que le dernier identifiant, le premier n'était plus surveillé par personne.

Trois défauts se tenaient :

| Défaut | Conséquence |
|---|---|
| Le changement de formule ouvrait un nouveau tunnel | Double prélèvement, indéfiniment |
| `customer.subscription.deleted` retrouvait le client par son seul `stripe_customer_id` | Un abonné Elite repassait **gratuit** le jour où son vieux Premium était résilié |
| Le retour au gratuit écrivait `plan_abonnement` sans rien dire à Stripe | Affiché « Gratuit », prélevé tous les mois |

`api/stripe-subscription.js` modifie désormais l'abonnement existant (`items[0][price]`), et
n'ouvre un tunnel que s'il n'y en a aucun de vivant — `active`, `trialing` ou `past_due`.

| Sens | Effet | Mécanisme |
|---|---|---|
| **Montée** (Premium → Elite) | immédiat, différence facturée | `always_invoice` |
| **Descente** (Elite → Premium) | **au terme de la période payée**, aucune déduction | calendrier d'abonnement, `proration_behavior: none` |
| **Retour au gratuit** | au terme de la période payée | `cancel_at_period_end` |

Une montée se facture dans la seconde parce que le quota l'est aussi ; la laisser courir
offrirait une formule supérieure à qui sait cliquer au bon moment.

**Aucune déduction pour une rétrogradation** — décision d'Alexandre du 24/08/2026. Cela ne peut
pas vouloir dire « formule inférieure tout de suite et le trop-payé reste chez ALANE » : ce
serait encaisser le prix d'Elite en fournissant Premium, ce qu'un client conteste et obtient.
La seule lecture qui tienne est l'inverse — le prestataire **garde sa formule jusqu'au terme
qu'il a payé**, et la nouvelle prend effet ensuite. Rien n'est déduit parce que rien n'est dû.

C'est ce que Stripe appelle un *subscription schedule* : la phase en cours va à son terme, la
suivante applique le nouveau tarif. Un simple changement de prix, même sans prorata, ne saurait
pas le faire. Un calendrier déjà posé est **remplacé** et non empilé : c'est la dernière volonté
du prestataire qui compte. La métadonnée `plan` est portée par la phase suivante, sans quoi le
webhook ne saurait pas quel plan appliquer au renouvellement.

La réponse porte `differe: true` dans ce cas : l'écran ne doit pas afficher la nouvelle formule
comme active, sans quoi le prestataire croit avoir déjà perdu la sienne.

Le webhook n'agit plus que sur l'abonnement **courant** du profil ; un événement portant sur un
autre est ignoré et journalisé en avertissement, parce qu'un abonnement fantôme encore facturé
est un problème en soi.

**L'offre de lancement s'attribue à l'ouverture de l'accès aux prestations** (24/08/2026).
Les 8 prestations mensuelles revenaient aux 100 profils prestataires les plus anciens **par
date d'inscription**, sans regarder le statut du compte ni l'accès aux prestations : la place
était prise en remplissant le formulaire, avant toute vérification. Un compte refusé la gardait,
un compte sans documents aussi, et cinquante inscriptions fantômes auraient consommé la moitié
de l'offre.

S'y ajoutait une incohérence d'affichage : le compteur « Plus que X places sur 100 » se
calculait sur les prestataires **approuvés**. Avec 150 inscrits et 40 validés, l'écran annonçait
60 places restantes quand il n'y en avait plus une seule — une promesse faite à des gens qui ne
l'auraient jamais eue (art. L121-2 du Code de la consommation).

`profiles.missions_enabled_at` marque l'entrée dans les 100 places. Le tri porte sur elle et non
sur `created_at` : trier les ouverts par leur date d'inscription rendrait le classement
instable, puisqu'ouvrir l'accès à quelqu'un inscrit de longue date le ferait entrer dans les 100
en poussant dehors un autre, qui perdrait une offre déjà accordée. Elle n'est écrite que si elle
est vide — une suspension suivie d'une réouverture ne coûte pas sa place. Elle n'est pas
modifiable depuis le navigateur : un prestataire s'y antidaterait.

`/api/prestataires?action=places` compte les places prises et restantes, et remplace partout le
décompte des approuvés : le compteur et la règle disent enfin la même chose. Les textes annoncent
« 100 premiers prestataires validés », et la mention « 10 missions/mois » de l'écran
d'abonnement — divergente depuis toujours — devient « 8 prestations/mois ».

**Le compte de virement (Stripe Connect)** — `api/_connect.js` est la source unique :
`assurerCompteConnect()` crée le compte au besoin, `lienConfiguration()` produit un lien frais.
Les deux appelants sont l'ouverture de l'accès aux prestations (`bo-action.js`,
`enable_missions`) et le bouton du prestataire (`api/stripe-connect.js`). Les paramètres Stripe
— pays, capacités, type de compte — n'existent qu'à un seul endroit ; ils étaient recopiés dans
deux fichiers.

**Connect v2 (Accounts v2) depuis le 05/10/2026**, à la demande de l'équipe Stripe Accelerate :
les comptes étaient créés par l'API historique (`POST /v1/accounts`, `type: express`), que Stripe
dit « legacy ». Ils le sont par `POST /v2/core/accounts` (JSON, en-tête `Stripe-Version:
2026-09-30.endive`, clé d'idempotence `compte-presta-{id}`), et le lien par
`POST /v2/core/account_links` (`use_case.type = account_onboarding`). Correspondance avec Express,
vérifiée contre la spécification officielle (`stripe/openapi`) : `dashboard: express`,
`defaults.responsibilities` = `fees_collector: application` et `losses_collector: application` (seule
valeur que Stripe accepte pour un compte `recipient` seul, confirmée par l'équipe Stripe Accelerate.
Elle suppose que le **profil de plateforme** — Paramètres > Connect > Profil de la plateforme —
déclare la plateforme responsable des soldes négatifs : sans cette attestation, Stripe refuse la
création (« set losses_collector to stripe »). Attestation signée en mode test le 06/10/2026 ; **à
refaire sur le compte de la société**, voir IMMATRICULATION.md §7), configuration `recipient` avec la capacité `stripe_balance.stripe_transfers` (l'ancien
`capabilities[transfers]`). Les virements restent des `POST /v1/transfers` vers `acct_…`, inchangés.
Les comptes déjà créés en v1 continuent de fonctionner. Le **statut** (`stripe_account_status`) est
lu par `statutCompte()` : en v2 (`stripe_transfers.status = active` → `enabled`), à défaut en v1
(`payouts_enabled`) ; une absence de réponse ne vaut jamais « pas activé ». Il est relu chez Stripe
quand le prestataire consulte son état (`stripe-connect`, action `statut`), avant de bloquer un
versement (tâche planifiée — une relecture par compte et **dix au plus par passage** : sans borne,
la tâche dépassait son délai en recette), et à chaque événement v2 `v2.core.account…` reçu par le webhook.

**Le lien part à l'ouverture de l'accès aux prestations, pas à la validation du compte**
(24/08/2026). Il partait auparavant dans l'e-mail de bienvenue. Trop tôt : le lien de Stripe
**expire en 24 h**, et valider un compte ne dit rien de l'état du dossier. Entre la validation
et le moment où le prestataire est réellement prêt, il peut s'écouler des jours — le lien
mourait avant d'avoir servi, et rien ne le remplaçait. Ouvrir l'accès aux prestations signifie
au contraire que le dossier est complet et vérifié : le prestataire va travailler, donc il doit
pouvoir être payé.

Aucune de ces étapes ne bloque l'ouverture de l'accès : un e-mail qui ne part pas ne doit pas
empêcher quelqu'un de travailler. Les échecs sont journalisés, et un prestataire dont le compte
est déjà actif ne reçoit rien — le renvoyer sur un formulaire qu'il a rempli lui ferait croire
qu'il a raté quelque chose.

**Le rattrapage quand les 24 h passent quand même :** `api/stripe-connect.js` régénère un lien
à la demande, autant de fois qu'il le faut. L'identité vient du jeton — chacun ne configure que
son propre compte. Le bloc `CarteVirements` l'affiche en tête de l'onglet « Prestations » tant
que le compte n'est pas actif, et « Compte de virement configuré » figure dans la liste des
premiers pas : l'IBAN qui y était déjà sert à la FACTURE, pas au virement, et la liste pouvait
être entièrement cochée sans qu'un euro puisse partir.

**Un virement sans destinataire n'est pas un traitement en panne** (24/08/2026). Le versement
exige un compte **Stripe Connect actif** chez le prestataire (`profiles.stripe_account_id` +
`stripe_account_status = 'enabled'`). Faute de quoi le traitement repasse la prestation en
`pending` et continue — ce qu'il faisait **sans une ligne de journal**. Le versement retombait
en attente à chaque passage, indéfiniment, et le back-office affichait « en retard » en
accusant le traitement automatique, qui tournait très bien.

Connect n'étant pas encore en place, c'est aujourd'hui le cas de TOUS les versements. Le
traitement journalise désormais chaque blocage et son bilan, et le back-office les compte à
part : bannière « virements impossibles — compte de paiement manquant », distincte du retard
de traitement, et mention sur la ligne concernée. Le versement partira seul à l'activation du
compte, par le webhook `account.updated` (v1), un événement `v2.core.account…` (comptes
v2), ou la relecture du statut par la tâche planifiée elle-même (05/10/2026).

**`missions.payout_status = 'annule'`** (24/08/2026) — le versement n'aura pas lieu. Ce n'est
ni un échec technique (`failed`, qu'on réessaie) ni une retenue (`held`, qui se lève d'office
au bout de 90 jours selon l'art. 7.4).

Il naît du dénouement d'un litige par un remboursement du client. `executerResolution()`
posait jusque-là un `held` **sans motif ni échéance** : l'écran affichait « Retenu pour
« null » — fin au plus tard le — », et surtout le bouton « Lever » du back-office aurait versé
au prestataire un argent déjà rendu au client — ALANE payant deux fois, sur ses fonds propres.
Le hold ne protégeait que par accident, la levée d'office filtrant sur `payout_hold_until`,
qui était nul.

**Tranché le 24/08/2026 — ce qui n'est pas remboursé revient au prestataire.** Sur ce que le
client a payé et qui ne lui est pas rendu, ALANE ne garde que ses frais de service :

    prestataire = montant payé − remboursé au client − frais de service

Le prestataire ne touchait auparavant RIEN dès qu'un remboursement était prononcé, même de
30 % : sur une prestation à 20,20 € remboursée de 6,06 €, 8,94 € ne revenaient ni au client ni
au prestataire et restaient chez ALANE sans que personne l'ait décidé.

La règle englobe l'ancien comportement — sur un remboursement total du prix, frais retenus, le
reste tombe à zéro tout seul — ce qui évite deux règles à maintenir. Deux bornes, parce qu'il
s'agit d'argent : jamais plus que ce que le prestataire aurait touché sans litige, et rien
en dessous d'un euro, seuil sous lequel Stripe refuse un virement (le versement est alors
`annule` plutôt que programmé pour échouer).

Le montant retenu est celui que **Stripe a réellement rendu** (`refund.amount`), et non le
montant demandé : le remboursement est plafonné à ce que la carte a supporté, cashback déduit.

La prestation repasse alors en `completed` avec un versement `pending` — le traitement des
versements ne lit que ce statut, un `closed` portant un versement en attente ne serait jamais
payé. Les deux parties sont informées du montant reversé : sans cela, le prestataire découvre
un virement qu'il n'attendait pas et le client croit qu'il n'a rien touché.
Éprouvé par `src/tests/api/resolution-partage.test.js`.

**Un dénouement repris ne rembourse pas deux fois** (relecture du 15/10/2026,
`src/tests/api/litige-reprise.test.js`, `e2e/95`). Le remboursement part chez Stripe, puis
l'écriture en base échoue : la prestation reste en litige et le passage suivant — traitement
automatique toutes les deux heures, ou back-office — recommence. Il comptait le remboursement
qu'il avait lui-même fait dans ce qui avait « déjà été rendu » : au montant ordinaire, il ne
trouvait plus rien à rendre et demandait la totalité sous la même clé d'idempotence, que Stripe
refuse avec d'autres paramètres — le litige ne se fermait plus, puis, passé les 24 h où Stripe
garde la clé, les frais de service étaient rendus ; sur un remboursement partiel, la somme
rendue était déduite **deux fois** de la part du prestataire (44 € au lieu de 74 € sur la
prestation type). Le remboursement d'un litige porte désormais une étiquette
(`metadata[alane_operation]` = `resolution-{id}`, la valeur de sa clé d'idempotence, et
`metadata[mission]`). Chaque passage la cherche parmi les remboursements du paiement : trouvée,
le remboursement n'est pas refait, son montant sert au partage et il est exclu du « déjà
rendu » ; les remboursements d'autres opérations (décalage, heures plafonnées) restent déduits.
Même parade que `rembourserAjoutsNonFaits()` (`api/_remboursement_bo.js`).

**`platform_settings.cron_dernier_passage`** — l'horodatage et le mode du dernier passage du
traitement automatique, inscrits **au début** de chaque exécution : c'est un témoin de passage,
pas de succès. Un traitement qui démarre puis échoue doit quand même prouver qu'il a démarré,
sinon on cherche une panne d'horloge là où il y a une panne de traitement.

Il répond à la seule question qui compte quand un virement traîne : l'horloge bat-elle encore ?
L'écran « Versements » l'affiche — jusqu'au 24/08/2026 il conseillait « vérifiez les journaux
Vercel », c'est-à-dire qu'il demandait à un non-développeur d'aller lire des journaux serveur.

**L'authentification du traitement automatique compare des jetons dépouillés de leurs espaces.**
Vercel envoie la valeur BRUTE de `CRON_SECRET` dans l'en-tête, que le code lisait nettoyée : une
seule espace invisible dans la variable — le piège documenté de ce projet — suffisait à faire
répondre 401 à chaque passage. Plus rien ne tournait alors : ni les virements, ni
l'auto-validation, ni la clôture des prestations sans prestataire, ni le dénouement des litiges.
Le refus était en outre muet ; il est désormais journalisé, seule façon de distinguer « le cron
ne s'exécute pas » de « le cron est refusé ».

**`profiles.alerte_inscription_at`** (timestamptz, nullable, ajoutée le 24/08/2026) marque
l'instant où l'administration a été prévenue qu'un dossier prestataire attend sa validation.

L'alerte partait auparavant d'un appel lancé par le **navigateur** juste après la création du
compte (`notify_signup`), en `.catch(() => {})`. Or un `.catch()` n'attrape que les erreurs
réseau : un 401 se résout normalement et disparaît sans trace — et l'appel exige un jeton que
`signUp()` ne renvoie pas toujours, notamment lorsque la confirmation par e-mail est active.
Une alerte dont l'envoi dépend d'un navigateur n'est pas une alerte : huit comptes attendaient
une validation que personne ne savait en attente, dont un depuis le 5 août.

Le traitement automatique relève donc toutes les deux heures les comptes prestataires
`status = 'pending'` dont `alerte_inscription_at` est nul, envoie **un** courriel qui les liste
tous, et les marque — mais **seulement si l'envoi a été accepté**, sans quoi le dossier serait
perdu en silence. `notify_signup` renseigne la colonne lui aussi quand il réussit : l'alerte
immédiate est conservée quand elle fonctionne, et le balayage ne la redouble pas.

Depuis le 01/10/2026 (audit « sécurité », `alerte-inscription.test.js`, `e2e/53`), la colonne
sert aussi de **verrou** : un compte déjà signalé — client ou prestataire — ne déclenche plus
d'alerte. Et l'alerte porte l'identité lue en base (`profiles.prenom`, `nom`, `role`) et
l'adresse du compte connecté : elles venaient de la requête, si bien que n'importe quel compte
pouvait faire envoyer à la direction, sans limite, des alertes au nom et à l'adresse de son choix.

Colonne non modifiable depuis le navigateur : un compte qui l'inscrirait lui-même ne serait
jamais signalé, donc jamais validé.

**`profiles.accuse_inscription_at`** (timestamptz, ajoutée le 29/09/2026) marque l'envoi de
l'**accusé de réception** au prestataire qui vient de s'inscrire. Alexandre l'envoyait à la main :
le courriel `welcome` partait du navigateur, et il n'y a plus de session à l'inscription depuis
que la confirmation de l'adresse est active — il ne partait donc presque jamais, et promettait
une validation « sous 24 h ». Même principe que ci-dessus : le traitement automatique (toutes les
deux heures, **les plus récents d'abord**) l'envoie à chaque prestataire `pending` dont la colonne est vide, et `welcome`
l'envoie tout de suite quand la session existe, à l'adresse **du compte**, jamais à celle du
corps de la requête. Une seule fois (prise conditionnelle avant l'envoi, rendue si l'envoi
échoue). Les prestataires inscrits avant le 29/09/2026 ont été marqués sans envoi. Texte et
règle : [`api/_accuse_inscription.js`](api/_accuse_inscription.js). **Le texte est provisoire,
jusqu'à la création de la société** (voir IMMATRICULATION.md). Éprouvé par `e2e/26`.
Depuis le 30/09/2026, la fiche d'un prestataire en attente, dans « Comptes » du back-office, le
dit : « 📧 Accusé d'inscription envoyé le … », « ⏳ pas encore envoyé — nouvel essai
automatique », ou, pour un inscrit d'avant le 29/09, « pas d'accusé envoyé par ALANE ».

**`profiles_privileges_guard`** (migration `2026-07-30_secu_verrou_champs_profil.sql`) protège
les champs privilégiés du profil. La ligne `profiles` est créée **et** modifiée par le
navigateur — quatre `upsert` dans `auth.jsx`, des `update` dans les écrans de profil — qui y
choisit donc lui-même `role` et `status`. L'application n'écrit jamais autre chose que
`status = 'pending'`, mais rien ne l'y obligeait : seule la RLS protégeait ces champs. Le
déclencheur rend la question sans objet. Restent libres : nom, prénom, adresse, ville, code
postal, `avatar_url`, `rib`, `cv`, `tel`, `societe_nom`, les champs fiscaux DAC7 (`nif`,
`nif_collecte_at`, `residence_fiscale`) et le consentement (`accepte_communications`, `_at`).

**`created_at` ne l'est plus** (étude du 13/10/2026, migration
`2026-10-13_secu_profils_date_inscription_non_modifiable.sql`, `e2e/77`). Le droit de colonne était
resté ouvert : un prestataire réécrivait sa date d'inscription (prouvé en recette). Elle décide de
l'offre de lancement (tri des 100 premiers, `estEligible()`) et de l'échéance de l'attestation
URSSAF (`etatRegularisation()`) : antidatée, le quota Premium sans payer ; postdatée, plus jamais de
suspension faute d'attestation. **Appliquée en recette le 13/10/2026** (403 vérifié) **et en
production le 14/10/2026** par Alexandre — vérifié en lecture seule : `created_at` n'est plus
modifiable ni par `authenticated` ni par `anon`, et les autres colonnes ouvertes au navigateur le
restent, comme en recette. Production lue le 13/10 : aucun profil à la date réécrite.

**`siret` non plus** (étude d'octobre 2026, migration `2026-10-14_secu_profils_siret_non_modifiable.sql`,
`e2e/85`). Un compte connecté réécrivait son propre SIRET (204 en recette). Or il décide de
l'échéance de l'attestation URSSAF (immatriculation lue dans SIRENE + 60 jours) : remplacé par celui
d'une entreprise créée la veille, il la repoussait autant de fois que voulu ; et il figure sur les
factures émises au nom du prestataire. La base le pose à la création du compte (`handle_new_user`) ;
le seul écran qui le renvoyait, l'inscription client, ne le fait plus (déployé avant la
migration). Un changement de SIRET passe par le back-office.

**SIRET déclaré par le prestataire** (13/11/2026). Qui n'en avait pas à l'inscription le saisit
dans son espace — page d'accueil, liste « Pour recevoir des prestations » (`SaisieSiret`), qui reste
affichée tant qu'il manque, même fermée (sauf quand le serveur refuserait : accès déjà ouvert une
fois, ou SIRET déjà présent dans le seul compte — 4 prestataires le 14/11/2026 — : la ligne n'y est
pas proposée, ces cas passent par le support) — au lieu de l'envoyer par e-mail. L'écriture passe par le
serveur (`support.js`, action `declarer_siret`) : compte non bloqué, 5 essais par 10 minutes (le
registre SIRENE est partagé avec les traitements planifiés), format et clé de contrôle
(`validerSiret()`, `api/_siret.js` — Luhn, ou la règle propre à La Poste), puis registre SIRENE
(entreprise existante et active, `entrepriseSirene()`). Il est écrit sur la fiche **et** dans le
compte (`user_metadata.siret`, seule clé envoyée : le service d'authentification fusionne). La
liste noire est consultée aussitôt (SIRET d'un compte supprimé : essai épuisé). La validation du
profil, la liste du back-office et les deux suppressions de compte lisent désormais le SIRET **sur
la fiche d'abord** : `user_metadata`, que le navigateur peut réécrire, n'est plus qu'un repli.

Garde-fous contre la faille du 14/10 : **jamais de remplacement** (écriture conditionnée à
`siret=is.null`) — sauf un SIREN de 9 chiffres admis à l'inscription, que complète un SIRET de la
**même** entreprise (même immatriculation) ; et **jamais une fois l'accès aux prestations ouvert** —
accès ouvert ne serait-ce qu'une fois (`missions_enabled_at`, même suspendu depuis) — l'échéance de l'attestation URSSAF y court déjà, depuis l'inscription faute de SIRET, et un premier
SIRET la ferait partir de l'immatriculation — d'une entreprise créée la veille, elle reculerait. Ces
cas passent par le support. Limite connue : rien ne vérifie que l'entreprise est bien celle du
prestataire — c'est l'extrait KBIS / INSEE, vérifié au back-office, qui le dit ; le nom retrouvé
dans le registre lui est affiché, avec l'adresse du support s'il se trompe. La relance des inscrits
sans SIRET et l'e-mail de validation renvoient vers cette saisie. Production lue le 14/10 : aucun SIRET
différent de celui déclaré à l'inscription. **Appliquée en recette et en production le 14/10/2026** —
vérifié en lecture seule : `siret` n'est plus modifiable ni par `authenticated` ni par `anon`, et les
15 colonnes qui restent ouvertes au navigateur sont les mêmes des deux côtés.

**`META_EXPOSE` dans `api/bo-action.js` liste les champs `user_metadata` renvoyés au
backoffice.** C'est une liste blanche volontaire — un champ sensible ajouté plus tard ne fuite
pas par accident — mais elle doit être **étendue en même temps que l'inscription**. Elle datait
d'avant le formulaire prestataire actuel : le backoffice affichait « Secteur », « Métier »,
« Tarif net », « Adresse » et « Langues » sans jamais les recevoir, et la fiche d'un candidat
se résumait à son email, son téléphone et son IBAN — alors que c'est sur ces informations que
repose la décision de validation.

**Le SIRET d'un prestataire est dans `user_metadata.siret`**, pas dans `kbis`, qui n'est
renseigné que pour les clients professionnels. Le contrôle à l'approbation et le bouton
« Vérifier IBAN / SIRET » ne lisaient que `kbis` : aucun SIRET de prestataire n'était vérifié.

**`api/update-profile.js` filtre ce que le navigateur peut écrire dans `user_metadata`.**
Il fusionnait sans aucun filtre l'objet reçu : un compte pouvait donc s'attribuer un
abonnement, se valider lui-même ou se créditer un portefeuille en modifiant son profil. Une
liste de champs privilégiés est refusée (`plan_abonnement`, `status`, `missions_enabled`,
`prepaid_balance`, les identifiants Stripe…). Deux garde-fous de taille s'y ajoutent, la
fonction écrivant précisément le champ visé par la règle 1.1 : toute valeur commençant par
`data:` est refusée, et l'ensemble est plafonné à 6 Ko — bien en deçà des 16 Ko de l'en-tête,
qui doit aussi porter la signature du jeton.

**Les avis reçus par un CLIENT ne sont visibles que dans le back-office** (décision du
18/08/2026). Ils étaient enregistrés et lus par personne — une collecte de données
personnelles sans finalité, ce que le RGPD n'admet pas. Les montrer au prestataire avant qu'il
accepte aurait été l'usage naturel, mais aurait fait de la note un critère de sélection, donc
un pouvoir sur le client exercé par la plateforme qui l'affiche.

L'onglet Avis sépare les deux sens et calcule une moyenne par client **à partir de trois
avis** : en dessous, un seul prestataire mécontent condamnerait quelqu'un. Le sens de l'avis se
déduit du rôle du destinataire, sans colonne supplémentaire.

**`ratings.reviewee_provider_id` porte le prestataire OU le client** selon le sens — le nom est
trompeur. `list_ratings` demandait `reviewee_id`, colonne qui n'existe pas : PostgREST refusait
toute la requête et l'onglet affichait « Aucun avis » quel qu'en soit le nombre. Corrigé le
18/08/2026.

**Les avis passent par `/api/missions` (`submit_rating`), jamais par le navigateur.**
L'insertion s'y faisait directement : le contrôle d'éligibilité était une requête du front,
contournable, et côté prestataire il n'existait pas du tout — on pouvait noter n'importe qui,
autant de fois que voulu, alors que la note pilote le classement du catalogue. Le serveur
vérifie que l'auteur a pris part à la prestation, qu'elle est terminée, et qu'il n'a pas déjà
donné son avis ; le destinataire est déduit de la prestation. `reviewee_provider_id` porte
selon le sens le prestataire **ou** le client — le nom de la colonne est trompeur.
Une prestation `closed` sans `started_at` — remboursée avant d'avoir commencé — ne se note pas
(24/12/2026) : le prestataire n'était jamais venu, ou n'y était pour rien.

**Les frais de service sont dus sur toute annulation à l'initiative du client**, quel que
soit le délai — CGPS art. 8.1, « en principe retenus et non remboursables car ils couvrent des
coûts déjà engagés ». Le serveur les remboursait pourtant au-delà de 24 h, alors que l'écran
de confirmation annonçait déjà « hors frais de service ». **Deux exceptions**, où le remboursement
est intégral, frais compris — `fraisRetenusAnnulationClient()` de `api/_annulation.js` :

- la **défaillance du prestataire**, CGPS art. 8.2 (son retard, ci-dessous) ;
- **personne n'a repris une réservation payée** : elle est repartie en recherche (`open`, la
  cascade des candidats ou l'affectation par ALANE n'a trouvé personne) ou attend un remplaçant
  (`needs_replacement`). Décision D2 d'Alexandre, 14/10/2026 : la mise en relation n'a produit
  personne, et la tâche planifiée rendait déjà tout à l'heure de début — le client qui annulait
  avant, lui, perdait ses frais. L'écran propose « Annuler » dans ces deux états (il ne le
  proposait pas en `needs_replacement`), l'annonce intégrale, et la politique d'annulation
  affichée avant le paiement le dit. Éprouvé par `e2e/86`.

**Retard du prestataire : le client peut annuler sans aucun frais.** Le seuil est
proportionnel à la durée — `min(60 min, max(20 min, 25 % de la durée))`, soit 20 min pour une
prestation d'une heure, 30 min pour deux heures, 60 min au-delà de quatre. Un retard se juge
en proportion : 30 minutes sur une heure, c'est la moitié du service perdu ; sur huit heures,
un contretemps. Le droit **se referme dès le démarrage** — le prestataire est alors à l'œuvre
et c'est l'arbitrage du décalage qui rééquilibre ; annuler le ferait travailler pour rien.
Le remboursement est **intégral, frais de service compris**, comme le promet le contrat en cas
de défaillance du prestataire. Le retard est recalculé par `cancel_client` et jamais lu depuis
la requête. Le seuil est dupliqué dans `seuilAnnulationRetardMin()` côté front pour
n'afficher le bouton qu'à bon escient : les deux doivent rester alignés.

**Article 5.2 des CGPS — l'affectation est faite par ALANE dès qu'un tiers est en jeu.** Le
choix libre d'un prestataire nommément désigné a été identifié comme le principal point de
vulnérabilité de la plateforme : il est exactement le critère que l'article 10B.2 interdit.
Le choix reste libre quand le client commande pour lui-même ; il disparaît dès qu'il déclare
intervenir chez un tiers. Le code doit suivre : voir « affectation automatique » ci-dessous.

**Parrainage** — la récompense « 3 filleuls abonnés = 1 mois offert » est évaluée dans
`api/stripe-webhook.js`, au moment où un filleul **souscrit réellement**, et non plus dans
`track_referral` à son inscription. Le code l'accordait dès trois créations de compte : trois
inscriptions suffisaient à obtenir un abonnement payant. `profiles.referral_rewards_granted`
compte les récompenses déjà versées, sans quoi chaque nouvel abonnement d'un filleul en
redéclencherait une.

La récompense **prolonge** l'abonnement du parrain, elle ne le remplace jamais : elle écrivait
`plan_abonnement: "premium"` avec une fin à trente jours, ce qui déclassait un parrain Elite et
tronquait sa souscription en cours.

**Parrain déjà abonné : un avoir chez Stripe** (décision d'Alexandre du 01/10/2026). Avancer
`subscription_end_date` en base ne changeait rien à sa facturation : Stripe le prélevait le mois
suivant, et le mois « offert » ne l'était pas. Le webhook crée désormais un **avoir** du prix d'un
mois de son abonnement (prix annuel divisé par douze) sur son client Stripe
(`balance_transactions`, montant négatif), déduit automatiquement de sa prochaine facture ; sa
date de fin reste celle de Stripe. La récompense est **réservée d'abord** — écriture conditionnée
à `referral_rewards_granted` — puis l'avoir créé avec la clé `parrainage-{parrain}-{n}` : deux
livraisons du webhook n'offrent pas deux mois. Un avoir refusé est journalisé avec le chemin pour
le créer à la main. Un parrain gratuit reçoit, comme avant, un mois de Premium.
Éprouvé par `parrainage-avoir.test.js` (non éprouvable en recette : abonnement réel requis). `track_referral` ne fait plus que rattacher le filleul, une
seule fois — le filtre `referred_by IS NULL` interdit de réattribuer un parrainage — et
recalcule le compteur depuis la source au lieu de l'incrémenter. Depuis le 02/11/2026, il refuse
un compte créé **il y a plus de 24 h** : un client ancien pouvait se rattacher après coup à un
prestataire et lui faire gagner le mois offert ci-dessous.

**« Invitez vos clients »** (décision d'Alexandre du 02/11/2026, option A) — le prestataire
envoie son lien (`/?ref={son id}&profil={son id}` : le client s'inscrit avec lui pour parrain et
arrive sur sa fiche), depuis l'encart de son accueil ou l'écran `/provider/invite-clients`.
Quand un client **nouveau** inscrit par ce lien termine sa **première prestation d'au moins
50 € hors frais**, sans litige et une fois la fenêtre de contestation de 48 h close :

- le **client** reçoit en **cashback** le montant des frais de service qu'il a payés
  (`montant_total − payout_amount`), utilisable sur sa prochaine réservation et non
  convertible en espèces (CGPS 5B.2 et 5B.4) ;
- le **prestataire** reçoit **un mois offert**, par la même règle que le parrainage : avoir
  Stripe d'un mois s'il est abonné (clé `invitation-{client}`), un mois Premium sinon.
  **Six mois au plus sur douze mois glissants**, et **rien si la carte qui a payé est une
  carte enregistrée du prestataire** (faux client qui se réserve lui-même : il récupère
  l'argent, le minimum de 50 € ne l'arrête pas seul). Le contrôle de la carte n'est possible
  que si le prestataire a un client Stripe ; sinon seul le plafond limite.

Pourquoi un crédit après la prestation et pas une remise au paiement : retirer les frais du
montant prélevé touchait une dizaine de calculs (paiement, remboursements, litiges, facture,
export comptable, contrôle Stripe). Le crédit n'en touche aucun. Le traitement
(`recompenserInvitations()`) tourne toutes les deux heures et ne dépend d'aucun chemin de
validation : il décide (plafond, carte) **avant** de réserver la récompense, réserve par une
écriture conditionnée à `invitation_recompensee_at IS NULL`, puis crédite et offre. Une
lecture impossible reporte tout au passage suivant ; un crédit ou un avoir refusé APRÈS la
réservation est journalisé avec la marche à suivre à la main. Garde-fous ajoutés le 04/11/2026 : seuls les clients **inscrits depuis le lancement** (03/11/2026) sont lus — le rattachement par lien existe depuis le 24/09, sans promesse ; seul un **paiement par carte** (`pi_…`, pas `wallet_…`) et une **part du prestataire fixée à la clôture** (`payout_amount`) ouvrent la récompense ; le **prix de l'abonnement** est lu avant la réservation (une panne Stripe reporte, ne perd plus le mois ; un abonnement disparu chez Stripe ou gratuit ne reporte plus sans fin : le mois est offert en prolongeant la formule, 05/11/2026) ; le traitement ne tourne qu'en mode **rappels** (ni à 7 h avant les documents, ni au passage mensuel du 1er, qui aurait pu doubler un mois en courant sur le même plafond). Éprouvé par
`src/tests/api/invitation.test.js` et, en recette, par `e2e/101` (lien, rattachement, bilan ; puis
prestation de 65 € terminée, cashback et mois offerts une seule fois — la seconde moitié saute tant
que la migration n'est pas passée).

**Le parrainage entre prestataires a changé d'écran** (02/11/2026). Son écran (`/referral`)
n'était accessible que depuis l'espace **client**, alors que sa récompense vise les prestataires ;
il affichait un « code de parrainage » qu'aucun formulaire n'accepte (seul le lien `?ref=`
rattache) et une liste de filleuls lue dans d'autres fiches `profiles`, que la RLS refuse —
toujours vide. Le parrainage des prestataires est désormais sur `/provider/invite-clients` (même
lien : le filleul choisit son rôle à l'inscription), ses chiffres comptés par `mes_invitations`.
Côté client, `/referral` devient « Recommandez ALANE » : un lien à partager, **sans récompense
promise** — il n'en existe aucune pour un client. Le seuil (3 filleuls abonnés) vit dans
`api/_invitation_regles.js`, lu par le webhook et par l'écran.

**Contrat-cadre Client Professionnel** — `src/constants/contrat-cadre-pro.js`, huit articles,
distinct des CGPS. Celles-ci sont acceptées par tous et ne peuvent pas porter les engagements
propres au client professionnel : garantie de vendre un résultat, maintien du pouvoir
d'organisation, coopération aux audits, indemnisation (civile uniquement), conservation des
preuves cinq ans.

Son acceptation est un **préalable bloquant** : `affecter_tiers` refuse une réservation chez
un tiers si `profiles.contrat_cadre_pro` est absent. Elle est écrite par l'action
`accepter_contrat_cadre` en service role — le navigateur ne peut pas se l'attribuer — et
conserve la **version** acceptée. Toute modification de fond doit incrémenter
`VERSION_CONTRAT_CADRE` : les clients devront réaccepter, et l'on saura quelle rédaction
liait un client à la date d'une prestation donnée.

Sans la migration `2026-08-05_contrat_cadre_professionnel.sql`, l'acceptation ne peut pas être
enregistrée et les réservations chez un tiers restent bloquées pour les comptes
professionnels. C'est volontaire : un engagement qu'on ne peut pas prouver ne sert à rien.
Les réservations ordinaires ne sont pas affectées.

**Ce qu'un prestataire voit avant d'accepter** (18/08/2026) : la ville, la **distance à vol
d'oiseau**, et non l'adresse exacte.

L'adresse complète était transmise à tout prestataire sollicité, y compris à ceux qui
refuseraient. Pour un hôtel, sans conséquence ; pour une prestation au domicile d'un
particulier, c'est l'adresse d'une personne communiquée à quelqu'un qui n'y mettra jamais les
pieds. Elle est **retirée de la réponse serveur**, pas seulement masquée à l'affichage — une
donnée envoyée au navigateur est une donnée communiquée. Elle réapparaît dans `assigned`, dès
l'acceptation.

La distance vient du calcul qui filtrait déjà les candidats (`geocodeFR` + `haversineKm`) :
elle était jetée après usage. Elle est arrondie et affichée avec un tilde — annoncer 12 km
quand la route en fait 20 serait pire que ne rien dire.

Au-delà du confort : plus le prestataire dispose d'éléments objectifs pour accepter ou refuser,
plus son autonomie est manifeste. Une plateforme qui sollicite sans dire où, en comptant sur
l'urgence pour faire accepter, ressemble à une affectation plutôt qu'à une offre.

**Affectation automatique chez un tiers** — `candidatsPourMission()` et l'action
`affecter_tiers` dans `api/missions.js`. Dès qu'une prestation porte une
`tiers_declaration`, le prestataire consulté par le client n'est **pas** transmis :
`affecter_tiers` remplace `assign_after_payment` et la plateforme sélectionne elle-même.

Les critères sont **objectifs et uniquement objectifs** : métier (principal ou secondaire),
secteur, tarif — jamais en dessous du `tarif_net` du prestataire —, jour de disponibilité
déclaré, rayon d'intervention, quota restant. L'ordre est la distance puis la charge du mois.
**Ni note, ni abonnement, ni ancienneté** : un classement fondé sur le comportement donnerait
prise au reproche d'un pouvoir de direction déguisé. Ne pas en ajouter.

`affecterCandidatSuivant()` fait la cascade : un refus (`respond_mission`) ou un délai dépassé
(`acceptance_timeout`) passe au candidat suivant au lieu de rembourser — le client n'a désigné
personne, sa commande tient. À court de candidats, la prestation bascule en `open`, donc en
diffusion : c'est alors le prestataire qui se propose, ce qui rend son autonomie visible et
horodatée.

**Le client lit que sa commande tient, sur tous les canaux** (relecture du 12/11/2026). La
notification de l'application le disait ; l'e-mail, le SMS et la notification du téléphone
annonçaient « refusé — choisissez un autre prestataire », et le client en réservait un second pour
le même créneau. Ces quatre canaux partagent désormais le même texte (`texteCascade`) ; le refus par le lien de l'e-mail du prestataire a le sien, au même sens. Si la cascade
**et** le remboursement échouent, la prestation est remise en attente (`remettreARembourser()`) et
la tâche planifiée cherche à son tour le candidat suivant : le client lit alors « nous recherchons
un autre professionnel ; à défaut, votre paiement vous sera intégralement remboursé — inutile de
réserver à nouveau ». Sauf si l'heure de début est passée : personne ne sera plus cherché, et le
client lit que son paiement lui sera intégralement remboursé — ni « nous recherchons », ni
« choisissez un autre prestataire », qu'il n'avait pas choisi (13/11/2026). Il le lit aussi quand la
cascade échoue et que le **remboursement réussit** : ce cas tombait sur le message du refus ordinaire,
« choisissez un autre prestataire », sans un mot du remboursement (relecture du 14/11/2026).

Le candidat suivant reçoit **le même délai de réponse** que le premier (`delaiReponseMinutes`) :
il valait 4 h en dur, y compris pour une prestation urgente. Et il est **prévenu** : jusqu'au
25/09/2026, la cascade l'affectait sans aucune notification.

**La cascade ne vaut que pour une prestation affectée par la plateforme** —
`affecteeParLaPlateforme()` de `api/missions.js`. Elle se déclenchait sur la seule présence de
`tiers_declaration`, or un client professionnel qui réserve **dans ses propres locaux** y
enregistre aussi une réponse, `{ lieu: "etablissement_propre" }` (gardée pour repérer les
clients multi-sites). Sa réservation passait donc pour une affectation de la plateforme : le
prestataire qu'il avait **choisi** refusait, et un autre lui était imposé au lieu du
remboursement. Constaté en recette le 25/09/2026 (`e2e/15`), corrigé le même jour : il est
remboursé, comme un particulier.

**Articles 10B.5 à 10B.8** — garanties du client professionnel, droit d'audit sur le contrat
conclu avec le bénéficiaire final, clause d'indemnisation (civile uniquement : elle ne couvre
pas le pénal, qui reste personnel), et fondement contractuel des mécanismes de détection avec
conservation des vérifications.

**Le contrat de prestation ne prétend plus interdire une requalification.** Il affirmait
« Aucune requalification en contrat de travail ne saurait résulter du présent accord » — une
clause qu'un juge ignore, et qui donne l'impression de vouloir neutraliser une règle d'ordre
public. Elle est remplacée par la reconnaissance que la qualification dépend des conditions
réelles d'exécution et relève de l'appréciation souveraine des juridictions.

**Article 10C des CGPS — horaires, décalage et durée facturée.** Le mécanisme de décalage
modifie le montant dû : il devait donc figurer dans les conditions, et y être qualifié. Le
10C.3 énonce que l'ajustement détermine le prix du service réellement exécuté et **n'est ni
une pénalité, ni une sanction**, sans conséquence sur l'accès à la plateforme, le classement
ou le quota — ce qui doit rester vrai dans le code. Le 10C.4 ouvre un réexamen contradictoire
sous quinze jours, le 10C.5 décrit l'annulation sans frais pour retard substantiel.

**La grille de cashback des CGPS doit suivre `CASHBACK_TIERS`.** Elle annonçait une grille qui
n'a jamais existé — 0,5 % sous 10 prestations, 1 % de 10 à 29, 1,5 % au-delà de 30 — alors que
la grille réelle est 0,5 / 0,75 / 1 / 1,5 % aux paliers 0-2, 3-5, 6-9 et 10+. Trois endroits à
garder alignés : `plans.js`, `platform_settings.cashback_rates` et l'article 5B.1.

**`missions.tiers_declaration`** (migration `2026-08-05_declaration_intervention_tiers.sql`)
conserve la déclaration de l'article 10B : bénéficiaire final, service vendu, périmètre et
critères, livrable attendu, et identité de la personne qui organise le travail sur place.
Elle n'est demandée qu'aux **comptes professionnels** qui cochent « exécutée au bénéfice ou
dans les locaux d'un tiers », et les cinq champs conditionnent alors la réservation.

Le point de droit qui justifie ce formulaire : **il n'existe aucun seuil de durée ni de
récurrence**. Une mission d'une journée peut être requalifiée, une prestation récurrente peut
rester licite. Ce qui distingue les deux, c'est l'objet de ce qui est vendu — un livrable, ou
la présence d'une personne. Le formulaire force la première formulation.

La déclaration est envoyée par l'action `declarer_tiers`, **après** la création de la
prestation et sans bloquer : elle a une valeur probatoire, pas opérationnelle, et perdre une
réservation payante parce que la colonne manque serait un remède pire que le mal. Un échec est
journalisé en erreur, avec le contenu déclaré.

**La question du lieu est posée, pas devinée.** Une adresse différente de celle du compte ne
signifie **pas** qu'on intervient chez un tiers : une entreprise multi-sites commande
légitimement ailleurs. Le client professionnel répond donc explicitement — « dans mon
entreprise » ou « chez un tiers » — et sa réponse est enregistrée dans `tiers_declaration`
dans les deux cas. C'est ce qui permet à la détection de distinguer un multi-sites d'un compte
silencieux, au lieu de les confondre.

**Traçabilité des signaux** — actions `traiter_signal` et `historique_conformite` de
`api/bo-action.js`, consignées dans `bo_logs` sous le préfixe `conformite_`. Une détection
qu'on ne traite pas est **pire que pas de détection** : elle établit que la plateforme savait.
Cinq décisions possibles, et « classer sans suite » exige un motif écrit — c'est la plus
exposée, celle qu'il faudra justifier.

**L'axe de la durée** (18/08/2026, sur recommandation du conseil juridique). La détection
mesurait la RÉCURRENCE — un même lieu revient au moins trois fois — sans distinguer un pic de
trois semaines d'une présence continue de six mois. Or c'est la continuité qui caractérise la
mise à disposition durable.

`analyserContinuite()` dans `api/_dependance.js` rend, pour le lieu qui revient le plus : mois
civils consécutifs, mois distincts, jours maximum dans un même mois, et bornes de la période.
Le drapeau `presence_continue` exige **les deux** conditions — au moins 3 mois consécutifs ET
au moins 4 jours dans un même mois. Trois mois à raison d'une venue chacun n'est pas une
présence ; huit jours dans un seul mois est un chantier, pas une intégration.

Les comptes marqués remontent en tête de l'onglet Modération, avec un badge. Comme le reste du
module, **ce ne sont pas des seuils légaux** : ils déclenchent un examen, ils n'absolvent rien,
et ils ne doivent jamais être présentés comme une limite à ne pas franchir.

**Détection des schémas de mise à disposition** — action `signaux_mise_a_disposition` de
`api/bo-action.js`, affichée dans l'onglet Modération. Elle croise le lieu d'intervention des
prestations avec la ville déclarée par le client et ne retient que la **récurrence au même
endroit** (au moins trois fois, sur au moins trois prestations). Aucun signal ne prouve quoi
que ce soit : il désigne les comptes à qui poser une question, première marche de l'escalade
du 10B.4. Les seuils sont volontairement bas et la ville de compte est cherchée dans
`profiles.ville` puis dans `user_metadata` — sans elle, rien n'est signalé plutôt que
d'accuser à tort.

**Article 10B des CGPS — intervention au bénéfice d'un tiers.** La sous-traitance n'est pas
interdite : un client professionnel peut faire exécuter une prestation chez son propre client,
c'est licite. Ce qui est prohibé est le schéma précis — fournir à un tiers un prestataire
nommément désigné ou un volume d'heures, ce tiers exerçant directement sur lui le pouvoir de
direction. Une interdiction plus large aurait bloqué la vraie sous-traitance. Le client
professionnel déclare le bénéficiaire final, le lieu réel, la nature du service vendu et
l'identité de la personne qui organise le travail. L'engagement figure aussi dans le contrat
signé à la commande, seul document opposable aux deux parties.

**Le décalage est un ajustement de prix, jamais une sanction.** La distinction n'est pas
cosmétique : un ajustement automatique décidé par le seul client, appliqué en silence et sans
droit de réponse, constitue un indice de pouvoir disciplinaire — ce qu'une plateforme ne peut
exercer sur un indépendant sans risquer la requalification. Trois règles en découlent, à
préserver : les textes parlent de **durée facturée** et de **temps réalisé**, jamais de
pénalité ni de refus ; le prestataire est **notifié avec les chiffres** et une voie de
contestation (`direction@alane.fr`) ; et le retard **n'alimente ni suspension, ni classement,
ni quota** — vérifié le 05/08/2026, `arrival_delay_minutes` et `delay_status` ne servent qu'au
calcul du prix.

**Un démarrage tardif ne décale pas la fin sans l'accord du client.** Le décalage est
mesuré à deux moments — au pointage d'arrivée (`checkin_mission`) **et** au démarrage
(`start_mission`), le plus défavorable au client étant retenu — au-delà de 15 minutes. Il est
inscrit dans `arrival_delay_minutes` avec `delay_status = "pending"`, et le client est
notifié. Trois issues :

| `delay_status` | Fin de la prestation | Heures facturées |
|---|---|---|
| `approved` | repoussée du retard | heures prévues |
| `rejected` | heure initiale | réduites par `respond_delay` |
| `pending` (sans réponse) | heure initiale | plafonnées à la clôture (`complete`, ou validation automatique du cron) |

Un décalage **déjà refusé** n'est jamais rouvert : si le démarrage est plus tardif encore que
l'arrivée, l'écart est déduit (`actual_hours`, ou `heures_perdues` sur plusieurs jours) et rendu
tout de suite, avec sa propre clé Stripe — `retardAggraveApresRefus()` (`api/_decalage.js`,
14/10/2026, `e2e/89`). Le démarrage remettait `delay_status` en attente avec le retard total :
accepté, il effaçait la réduction déjà rendue ; refusé, il retirait le retard une seconde fois.

**Les heures retirées sont remboursées au client** (depuis le 30/09/2026, `api/_decalage.js`).
Elles ne l'étaient jamais : 110,98 € payés pour 8 h, 7 h facturées, prestataire payé 91 €, 0 €
rendu — l'heure non faite restait à ALANE et la facture la présentait comme des frais de service.
`respond_delay` (refus) rembourse la valeur des heures retirées et baisse `montant_total`
d'autant, pour que la clôture retrouve les frais d'origine ; la clôture d'un décalage non arbitré
rembourse de même et inscrit les heures plafonnées dans `actual_hours`, que lit la facture du
prestataire. Clé d'idempotence `refund-decalage-{id}` : un seul remboursement par prestation.
Éprouvé par `e2e/29`. **Cinq** chemins de clôture le font : la validation par le client, la
validation automatique, « Valider de force », et — depuis la relecture du 01/10/2026 — le
règlement d'un litige ouvert avant la validation par « verser au prestataire »
(`executerResolution`), qui payait les heures réduites sans rien rendre (`e2e/34`).

**La durée réservée ne bouge pas** (étude du 13/10/2026, `e2e/29`). `respond_delay` écrivait la
durée retenue dans `missions.hours`, une colonne **entière** : 7,67 h après vingt minutes de
retard, et la base refusait toute la réponse (« n'a pas pu être enregistrée ») — un refus
n'aboutissait que pour un retard d'une heure pile, le seul cas éprouvé. `hours` garde la durée
réservée ; la durée retenue va dans `actual_hours` (prestation d'un jour), `montant_total` reste le
prix payé (la clôture le ramène à ce qui est dû). **Sur plusieurs jours, le retard ne concerne que
la journée où il a été mesuré** — le démarrage n'est pointé qu'une fois : il était retiré de la
durée par jour, donc remboursé au client et retiré au prestataire sur chaque journée de la série.
Un refus l'inscrit dans `heures_perdues` ; un retard non arbitré est déduit une fois par
`montantsDeCloture()` (`ajustementRetard.unJour`, rien n'est réécrit) ; `valeurHeuresRetirees()`
compte une journée. Les durées s'écrivent « 7 h 40 » (`dureeTexte()`, `api/_temps.js`).

**Interruption en cours, rien de remboursable sur la carte** (relecture du 30/12/2026) : le
remboursement est plafonné à ce que la carte peut encore rendre ; à zéro (remboursements
antérieurs, part réglée en cashback), Stripe refusait le montant nul et l'arrêt était refusé à
chaque essai. Il passe désormais sans appel à Stripe, et l'e-mail interne signale le montant non
remboursé. Le client lit ce qui est **réellement** parti sur sa carte (`rembourseClient`) et, s'il
est inférieur au dû, que le reste avait déjà été remboursé ou réglé en cashback (31/12/2026 : le
montant dû était annoncé « remboursé » même quand rien n'était parti). Au second essai d'un arrêt
dont la réponse s'est perdue, le plafond a baissé et Stripe refuse la même clé avec un autre
montant : le remboursement du jour est alors retrouvé (`remboursementDejaFait()`,
`api/_virement.js`, qui rend `{ id, centimes }`) au lieu d'être annoncé en échec. Il est cherché
aussi quand le plafond tombe à zéro — le premier essai a pu vider la carte —, et c'est **son**
montant qui est annoncé au client, non le plafond recalculé (01/01/2027). Son étiquette porte l'issue, comme la clé
d'idempotence (`arret-{mission}-{jour}-fin` ou `-jour`, 31/12/2026) : une journée écourtée le matin
puis la prestation arrêtée l'après-midi ne sont pas confondues.

**Tout ce qui suit un refus lit `actual_hours`** (relecture du 14/10/2026, `e2e/78`). Deux actions
partaient encore de `hours` : l'**interruption en cours** (`cancel_in_progress`) rendait au client,
une seconde fois, l'heure déjà remboursée — 8 h réservées, une heure de retard refusée, arrêt au bout
de 3 h : 6 h rendues au lieu de 5, 3 h versées au prestataire, ALANE de sa poche d'une heure ; et
une **prolongation payée** (`confirmer_heures_supp`, une journée) remettait `actual_hours` à vide,
si bien que la clôture versait au prestataire l'heure rendue au client — et plaçait la fin de la
prestation une heure trop tard. L'interruption prend désormais la durée retenue pour base de la
journée ; la prolongation l'augmente des heures ajoutées.

**Interrompre une prestation commencée en retard ne facture pas le retard** (étude d'octobre 2026,
`e2e/81`, `interruption-retard.test.js`). `cancel_in_progress` compte les heures faites depuis
l'heure de début **prévue** : le retard passait pour du travail fait. Constaté en recette (8 h à
13 €, début prévu il y a 3 h 50, démarrage réel une heure plus tard) : 52 € rendus au lieu de 65 €,
quel que soit l'arbitrage. `retardADeduireDuJour()` (`api/_decalage.js`) retranche le retard du temps
écoulé, le jour du démarrage, quand il est réglé ailleurs : décalage **accepté** (fin repoussée) ou
**refusé sur une journée** (durée retenue). Refusé sur plusieurs jours, il est déjà dans
`heures_perdues` ; jamais arbitré, c'est la clôture qui plafonne — et l'interruption, qui clôt
quand le client arrête tout, **rend désormais les heures retirées** comme les cinq autres
clôtures (elle ne lisait même pas `delay_status` : rien n'était plafonné, le prestataire était payé
du retard).

La règle vit à trois endroits qui doivent rester alignés : `api/missions.js` (mesure et
plafonnement), et les deux comptes à rebours — client dans `client-screens.jsx`, prestataire
dans `presta-screens.jsx` — qui s'ancraient auparavant sur `started_at` seul.

**Le passage en `disputed` est borné à 48 h après la fin effective de la prestation**, délai
imposé par les CGPS art. 17.1 (« au-delà de 48 heures sans signalement, la Prestation est
réputée définitivement validée »). Le point de départ est le pointage réel (`started_at`)
s'il existe, sinon l'horaire prévu (`date` + `heure_debut` + `hours`). La règle vit à deux
endroits qui doivent rester alignés : `api/missions.js` (action `dispute`, seul juge) et
`contestationOuverte()` dans `client-screens.jsx`, qui masque le bouton pour ne pas envoyer
l'utilisateur dans un mur. Sans date exploitable, aucun des deux ne bloque.

### Signaler un litige

Deux boutons « Signaler un problème » existent, à deux moments différents. Ils faisaient
**deux choses différentes** jusqu'au 12/08/2026, et un seul protégeait le client.

| Où | Ce qu'il fait |
|---|---|
| Écran de validation (`ValidationScreen`) | Appelle l'action `dispute`. **Corrigé le 12/08** : il se contentait auparavant de créer un ticket de support. **Réécrit le 13/10/2026** : écran du client seul — il validait aussi pour le prestataire, sur le téléphone du client ; la note était écrite dans `missions` depuis le navigateur (refusé par la RLS, donc perdue) ; et il annonçait un virement déjà fait, même quand le serveur refusait. Il valide par `complete` (si la prestation est encore `assigned`) puis dépose l'avis par `submit_rating` ; le suivi ne l'ouvre qu'une fois la prestation terminée |
| Historique des prestations (`MissionHistoryScreen`) | Appelle l'action `dispute` — correct depuis toujours |
| Carte d'une prestation terminée (bouton « Signaler un problème ») | Appelle l'action `dispute` **depuis le 21/08/2026** — elle appelait auparavant `raise_dispute` |

**`raise_dispute` a été supprimée le 21/08/2026.** Deux actions faisaient la même chose et
avaient divergé : `dispute` appliquait le délai de 48 h des CGPS et vérifiait le résultat de
ses écritures ; `raise_dispute` appliquait un délai de 7 jours, n'en vérifiait aucune, et
renvoyait `{ success: true }` là où le front teste `j.ok`. Conséquences constatées : le délai
de contestation dépendait du bouton utilisé, et un signalement parfaitement abouti — litige
enregistré, e-mail parti — affichait « Erreur lors de l'envoi du signalement ». L'alerte
administrateur que portait `raise_dispute` a été reprise dans `dispute`.

Le défaut : le bouton de l'écran de validation insérait une ligne dans `support_tickets` et
envoyait un email. La prestation restait `assigned`, **l'auto-validation la clôturait 24 h plus
tard et le virement partait au prestataire**. Le client croyait s'être opposé au paiement ; il
ne s'était opposé à rien.

**Recevabilité** — l'action `dispute` acceptait uniquement `status = completed`. Or le moment
décisif est celui d'avant, quand le client est invité à valider. Elle accepte désormais aussi
une prestation `assigned` dont `validation_prestataire` est vrai.

**Ce qui gèle les fonds** : le passage en `disputed` fait sortir la prestation des deux
filtres qui la feraient avancer — `status=eq.assigned` de l'auto-validation, et
`status=eq.completed` du versement différé. Il n'y a pas d'autre verrou.

**Le signalement avant validation ne fonctionnait pas** malgré son ouverture le 12/08 :
l'action l'acceptait à l'entrée, mais l'écriture filtrait sur `status=eq.completed` seul.
Une prestation encore `assigned` ne correspondait à aucune ligne et le client recevait un
409. Corrigé le 14/08 — le filtre couvre `completed` et `assigned`.

**Le délai de contestation et l'échéance de versement partent du même instant**, la fin
*prévue* de la prestation : `echeanceVersementMs` neutralise `actual_hours`, comme le
contrôle de délai de l'action `dispute`. Sans cela, une prestation écourtée — 2 h déclarées
sur 4 h commandées — voyait son versement partir deux heures avant la fermeture de la
fenêtre, le client pouvant encore signaler un problème sur un argent déjà versé.

**Tranché le 14/08/2026 — le versement est différé de 48 h.** Le virement partait auparavant
à l'instant de la validation, alors que l'article 17.1 accorde au client 48 h pour signaler
un problème *après la fin de la prestation* : ces heures n'existaient donc pas. Un client qui
validait de bonne foi en fin de service puis constatait un défaut l'après-midi même n'avait
plus rien à bloquer, l'annulation du Transfer échouant dès que Stripe a viré les fonds sur le
compte bancaire du prestataire. Voir « Le versement au prestataire » ci-dessous.

### Réserver : ce qui est vérifié, et quand

**Corrigé le 16/08/2026, après un incident en production.** L'ordre des opérations était :

1. le navigateur insère la prestation (`status: "pending_acceptance"`, `prestataire_id: null`) ;
2. `/api/stripe-intent` crée le paiement — il vérifiait le montant, pas le secteur ;
3. Stripe encaisse ;
4. `assign_after_payment` affecte le prestataire — **et c'est seulement là** que le secteur,
   l'activation du prestataire, son tarif et son rayon d'intervention étaient contrôlés.

Un refus à l'étape 4 laissait donc le client débité, la prestation sans prestataire et sans
`acceptance_deadline` — donc invisible de tous les traitements automatiques, rien ne la
reprenait jamais — et le prestataire jamais sollicité. Le message affiché disait « votre
paiement a bien été enregistré », ce qui était exact et sans recours.

**Deux corrections, à deux niveaux.**

*La cause* : le secteur est désormais vérifié dans `/api/stripe-intent`, **avant** que le
moindre euro ne bouge. Refuser là ne coûte rien au client. La règle et son cache ont pour
cela été sortis de `api/missions.js` vers `api/_secteurs.js`, seul moyen que les deux chemins
lisent la même chose plutôt que d'en recopier une troisième version.

*Le double paiement* (relecture du 04/10/2026, `e2e/63`) : `/api/stripe-intent` refuse aussi
(409 `deja_payee`) de créer un paiement de réservation pour une prestation dont le paiement a
**abouti** — état relu chez Stripe (`succeeded`, `processing`, `requires_capture`), un paiement
inabouti n'empêchant pas un nouvel essai. Revenu sur l'écran de paiement, le client pouvait
payer deux fois ; le webhook du second paiement écrasait la trace du premier, jamais remboursé,
et passait la prestation « acceptée » sans réponse du prestataire. Le complément d'heures, paiement
distinct, n'est pas concerné.

*Le paiement abouti mais pas encore rattaché* (étude du 13/10/2026, `e2e/74`) : le refus
précédent ne voyait un paiement qu'une fois **rattaché** à la prestation, ce que fait
l'affectation juste après. Affectation perdue (réseau coupé, application fermée), le client qui
revenait payer en changeant une option (« mémoriser ma carte », cashback) recevait un second
paiement — débité deux fois — et le premier n'était plus jamais rendu ; constaté en recette.
`/api/stripe-intent` cherche désormais chez Stripe un paiement de réservation déjà abouti pour
cette prestation et ce client (`paiementDejaAbouti()` de `api/_paiement.js` : liste des paiements
du client Stripe, **puis**, rien n'y étant trouvé, recherche sur `metadata['mission']` — un paiement
créé sans client Stripe, quand celui-ci était indisponible au premier essai, n'est que là ;
relecture du 14/10/2026) ; trouvé, il répond 409
`deja_payee` avec son identifiant, et le tunnel achève l'affectation avec lui au lieu de faire
payer. Stripe illisible : 503, rien n'est créé. Et si deux paiements ont tout de même abouti (deux
onglets), l'affectation du second le **rembourse en entier** (`rembourserDoublonPaiement()`, clé
`refund-doublon-{paiement}`, la même que le webhook) au lieu de le refuser sans rien rendre ;
l'écriture de l'affectation est conditionnée à « aucun paiement rattaché, ou celui-ci »
(`filtrePaiementLibre()`), pour que deux affectations simultanées ne s'écrasent pas.
Le refus d'un paiement après coup (`rembourserRefusApresPaiement()`, secteur fermé, zone, prestataire
non activé…) porte la même condition sur l'annulation : un second paiement refusé pendant qu'un
premier venait d'être rattaché annulait la réservation réglée par celui-ci, sans le rendre
(relecture du 14/10/2026).

*Le paiement abouti mais jamais affecté* (relecture du 04/10/2026, `e2e/65`) : le webhook ne
rattache pas le paiement d'une réservation ordinaire — c'est `assign_after_payment`, appelé par
l'application juste après, qui le fait. Un client qui fermait l'application à cet instant, ou
une affectation en erreur, laissait une ligne aux mêmes marqueurs qu'un tunnel abandonné
(`pending_acceptance`, sans prestataire ni paiement) : `cron-abandon` l'annulait deux heures
plus tard, client débité sans prestation ni remboursement. Avant d'annuler, `cron-abandon`
demande désormais à Stripe (recherche `metadata['mission']`) si un paiement a abouti ; s'il en
trouve un, il le **rembourse**, annule et prévient le client. Sans réponse de Stripe, il
n'annule pas et le journalise. Il traite 50 lignes par passage, **tirées au hasard parmi les 200
plus anciennes** (`tirerAuHasard()`, 05/10/2026) : celles laissées en l'état (Stripe muet,
remboursement incomplet) restaient en tête et pouvaient bloquer toutes les suivantes. Une
annulation refusée est journalisée — elle était avalée — et le message « vous êtes remboursé »
n'est envoyé qu'une fois l'annulation faite. **Depuis le 06/10/2026, l'annulation précède le
remboursement** : elle est conditionnelle et PREND la ligne ; si elle ne trouve rien, la prestation a
été affectée entre-temps et son paiement est conservé. Dans l'ordre inverse, une affectation arrivée
entre les deux donnait une prestation attribuée dont le paiement venait d'être rendu. Un remboursement
incomplet remet la ligne en attente pour le passage suivant.

*Le filet* : les quatre autres refus de `assign_after_payment` — prestataire indisponible,
prestataire non activé, tarif incohérent, adresse hors zone — et les deux de
`affecter_tiers` **remboursent intégralement et annulent la prestation**
(`rembourserRefusApresPaiement`). Le remboursement porte sur la totalité, frais de service
compris : le client n'a commis aucune faute, c'est la Plateforme qui refuse — même règle que
l'annulation par le prestataire (CGPS art. 8).

Le message rendu au client dit ce qui s'est réellement passé, et **ne promet jamais un
remboursement qui n'a pas eu lieu** : si Stripe refuse, il invite à écrire au support et
l'incident est journalisé en erreur. Le message générique du front (« votre paiement a bien
été enregistré ») n'est plus ajouté lorsque le serveur a déjà parlé de l'argent — il
affirmait au client qu'il était débité alors qu'il venait d'être remboursé.

Le refus est idempotent : la clé `refus-<mission_id>` empêche qu'un client qui réessaie
déclenche un second remboursement du même paiement.

**Le tunnel de réservation affichait deux fois le récapitulatif.** `BookingScreen` contenait
les étapes 2 et 3 **en double**, et le premier exemplaire de l'étape 3 embarquait sous le
récapitulatif une copie entière du formulaire de l'étape 1, second bouton « Continuer »
compris. L'écran de paiement enchaînait donc : récapitulatif, formulaire de réservation,
récapitulatif, paiement. Les deux copies de l'étape 2 étaient identiques ; celles de
l'étape 3 avaient déjà divergé. Supprimé.

**Le paiement annoncé n'était pas vérifié** (corrigé le 24/09/2026, constaté par le scénario
de recette `e2e/07`). `assign_after_payment` et `affecter_tiers` écrivaient tels quels
l'identifiant de paiement et le délai de réponse reçus du navigateur. Un client pouvait donc,
en appelant la fonction directement :

- faire proposer sa prestation au prestataire **sans rien payer**, ou avec un identifiant
  inventé — le prestataire se déplaçait pour une prestation que personne n'avait réglée ;
- fixer le délai de réponse du prestataire à un an ;
- transmettre l'identifiant du paiement **d'un autre client** : les refus du « filet »
  ci-dessus l'auraient remboursé à son insu.

Désormais, **avant toute autre opération**, `api/_paiement.js` relit le paiement chez Stripe
avec la clé secrète et exige : statut `succeeded`, devise EUR, aucun remboursement,
`metadata[mission]` = cette prestation et `metadata[client]` = l'appelant (posés par
`/api/stripe-intent`), pas de `metadata[type]` (complément d'heures, recharge), et un montant
compris entre le prix réduit du cashback et le prix plein. Une prestation déjà rattachée à un
autre paiement est refusée. Un identifiant `wallet_…` est refusé : le portefeuille n'existe
plus. Si Stripe est injoignable ou la clé absente, la réservation est **refusée** (502/503)
avec un message qui dit que le paiement est bien enregistré — mieux vaut un client qui
réessaie qu'une prestation affectée sans preuve de paiement.

Seul cas où le paiement est réel mais refusé : **un montant qui ne correspond pas** à la
prestation. Il est alors remboursé intégralement (`rembourserRefusApresPaiement`), comme les
autres refus.

**Le délai de réponse du prestataire** (`acceptance_deadline`) est calculé par le serveur,
avec la règle qu'appliquait le tunnel : **20 min** en urgence, **1 h** pour une prestation du
jour même (jour français, pas UTC), **4 h** sinon. L'urgence n'a pas de colonne : elle se
reconnaît aux frais de service encaissés, ceux du tarif `urgent`. `App.jsx` n'envoie plus ce
délai, et le serveur ignore toute valeur reçue.

**Ce délai est aussi celui qu'on annonce au prestataire.** L'e-mail « Nouvelle demande de
prestation » disait « valable 24 h », et la notification déduisait « 1 heure » ou « 4 heures »
d'un indicateur `same_day` envoyé par le navigateur, sans jamais connaître l'urgence. Depuis le
25/09/2026, la phrase est tirée d'`acceptance_deadline` (`texteDelaiReponse()` de
`api/_temps.js`, heure de Paris) ; les boutons Accepter / Refuser de l'e-mail expirent à la même
échéance.

**Le prestataire est prévenu par le serveur, à l'affectation** — `prevenirNouvelleDemande()` de
`api/missions.js`, appelée par `assign_after_payment`, `affecter_tiers` et la cascade. Elle relit
tout dans la base : notification (dans l'application et push), e-mail avec réponse en un clic,
SMS. C'était le navigateur qui déclenchait l'envoi, avec ses propres données : le tarif affiché
était le tarif de base même en urgence, et sur une prestation chez un tiers — où c'est la
plateforme qui choisit — on tentait de prévenir le prestataire de l'écran au lieu du vrai.

**La réponse par le bouton de l'e-mail suit les règles de l'application** (01/10/2026, audit
« prestations », `src/tests/api/reponse-par-email.test.js`). `handleEmailAction` de
`api/missions.js` avait ses propres règles : le remboursement partait **avant** une écriture
inconditionnelle — un refus cliqué pendant que la même demande était acceptée dans l'application
remboursait le client et annulait une prestation acceptée — et une prestation affectée par la
plateforme était annulée et remboursée au lieu de passer au candidat suivant (CGPS art. 5.2).
Désormais, comme `respond_mission` : écriture conditionnée à « toujours en attente, toujours
adressée à ce prestataire », remboursement seulement après, cascade pour les prestations
affectées, et quota du plan vérifié à l'acceptation. Ce parcours ne peut pas être rejoué en
recette : les liens sont signés avec `BO_SESSION_SECRET`. `respond_mission` lui-même ne conditionnait
son écriture qu'à « toujours en attente » — pas au prestataire, contrairement à ce que cette
phrase affirmait : une réponse arrivée pendant que la tâche planifiée confiait la prestation au
candidat suivant s'appliquait à ce dernier (« acceptée » sans qu'il ait rien accepté ni signé).
Corrigé le 15/11/2026, ainsi que l'effacement du prestataire sur un délai dépassé — dans
`respond_mission` seulement : le même effacement par le lien de l'e-mail l'a été le 16/11/2026.
Le même jour, **les écritures de la cascade** (`affecterCandidatSuivant()`, candidat suivant et
bascule en diffusion) ont été conditionnées : elles écrasaient une annulation survenue pendant
leurs lectures — prestation déjà remboursée, réaffectée — ou l'acceptation de dernière minute du
prestataire muet. La condition était une liste de statuts (`pending_acceptance` ou `refused`) :
insuffisante, « refusée » étant aussi l'état final d'une prestation déjà remboursée — un refus
dans l'application pendant la cascade de la tâche planifiée laissait celle-ci réaffecter la
prestation remboursée. Depuis le 17/11/2026, chaque appelant donne **l'état exact** qu'il a laissé
(`gardeCascade()` : `prise` par la tâche planifiée — en attente, échéance vidée ; `refusee` —
refusée, sans prestataire ; `expiree` — en attente, échue). Le 18/11/2026, le prestataire lu a été
retiré des gardes `prise` et `expiree` : une réponse tardive l'efface, la garde échouait, et la
tâche remboursait une commande qui avait encore des candidats. Et après une cascade en échec, la
tâche ne reprend pour la rembourser qu'une prestation **encore dans l'état de sa prise** (échéance
vide) : sur « toujours en attente » seulement, elle retirait la prestation au prestataire qu'une
cascade concurrente venait de solliciter. Ces gardes devinent l'état à partir des colonnes ; un
jeton de cascade écrit par celui qui prend la prestation serait plus sûr (demande une migration). Et un refus de la
base sur la réponse du prestataire est journalisé et annoncé comme tel (500), non plus comme
« plus en attente ».

**Le tarif urgent part du tarif du prestataire réservé** : son tarif + `urgency_surcharge`
(`platform_settings`, 2 € HT/h par défaut), calculé par `BookingScreen`. Jusqu'au 25/09/2026,
l'écran d'urgence transmettait un prix calculé sur le tarif **par défaut du métier** : un
prestataire à 18 €/h dans un métier à 14 €/h était réservé à 16 €/h, sous son propre tarif. Le
serveur ne l'aurait pas vu — le verrou de création ne pose qu'une borne basse.

**La liste des métiers suit** (25/09/2026, reliquat constaté par `e2e/16`) : elle partait encore
du tarif par défaut du métier — 17,50 € annoncés en urgence, 18,00 € facturés. Elle part des
tarifs réels des prestataires du métier, « dès » le plus bas s'ils diffèrent. Et le surcoût
n'est plus supposé à 2 € le temps de lire le réglage : l'envoi et « Continuer » attendent la
lecture (2 € journalisés si le réglage est illisible).

**Une réservation urgente part à un seul prestataire** : le premier *disponible* de la liste.
L'écran annonçait une diffusion — « tous les prestataires disponibles reçoivent votre demande,
le premier qui accepte assure la prestation » — qui n'existe pas ; il prenait en outre le premier
de la liste sans regarder sa disponibilité. Corrigé le 25/09/2026 : l'écran nomme le prestataire
sollicité et son délai de 20 minutes.

### Un secteur fermé ne montre plus rien

**Corrigé le 16/08/2026.** Le contrôle du secteur existait sur le paiement, pas sur la
vitrine. Un secteur fermé faisait quand même apparaître ses prestataires dans « Top
prestataires », dans le catalogue et dans la recherche : le client en choisissait un,
remplissait tout le formulaire, et se faisait refuser au moment de payer.

C'est exactement le défaut déjà corrigé pour `missions_enabled` — une règle appliquée à
l'affectation mais pas à l'affichage.

Le filtrage vit dans **`/api/prestataires`**, source unique du catalogue client (dix écrans
l'utilisent via `useProviders`). L'effectif y est compté sur la population déjà chargée —
exactement celle que compte `etatSecteursAvecCache` : prestataires approuvés, accès aux
prestations activé, secteur lu dans `user_metadata`. Aucun second recensement des comptes, et
surtout aucune seconde version de la règle.

**Deux garde-fous, parce que masquer est dangereux.** `lireReglagesSecteurs` renvoie désormais
`lu`, qui distingue « réglages lus » de « réglages retombés sur leurs valeurs par défaut » :
sans cette distinction, une panne de lecture d'une seconde appliquerait le seuil par défaut,
fermerait tous les secteurs et **viderait la vitrine**. Réglages illisibles → aucun filtrage.
De même, un secteur inconnu du module n'est jamais masqué. Le filtrage est un affinage, pas
une sécurité : le refus de réservation reste assuré par `/api/stripe-intent`.

**La tuile d'un secteur fermé affichait `3/undefined presta`.** `ss.min` n'a jamais existé —
l'API renvoie `seuil`. Mais le vrai problème n'était pas la faute de frappe : afficher
l'effectif contredit `messageSecteurFerme`, qui s'interdit délibérément de le dire au client
pour ne pas lui donner la mesure exacte de la faiblesse du réseau. La tuile affiche
« Bientôt », sans chiffre.

**Conséquence pratique au démarrage** : le seuil d'ouverture automatique est à 20 prestataires.
Tant qu'un secteur est sous ce seuil, il faut l'inscrire dans `forced_open_sectors` depuis le
backoffice pour que ses prestataires soient visibles — sans quoi le catalogue reste vide, ce
qui est désormais le comportement correct et non plus une incohérence.

**Le réglage avait deux boutons « Sauvegarder » identiques**, côte à côte : l'un enregistrait
`disabled_sectors`, l'autre `forced_open_sectors`, et rien ne disait lequel. Cocher « Ouvrir
malgré le seuil » puis cliquer sur celui de gauche enregistrait l'autre réglage — la coche
était perdue en silence, et le secteur restait invisible aux clients sans qu'on sache
pourquoi. Un seul bouton enregistre désormais les deux clés, le second seulement si le
premier a réussi : une erreur suivie d'un « ✓ Sauvé » ferait croire que tout est passé.

### Le contrôle des tables mortes confondait « vide » et « jamais analysée »

**Corrigé le 17/08/2026, après l'avoir passé.** La septième requête de `npm run rls` lisait
`pg_class.reltuples` pour estimer le nombre de lignes. Or PostgreSQL y écrit **-1** tant que la
table n'a jamais été analysée — ce qui n'a rien à voir avec une table vide.

Sur la base réelle, onze tables ressortaient à `-1`, dont `messages`, `ratings` et `contracts`.
Prises pour vides, elles auraient été candidates à la suppression. **Le contrôle censé
identifier les tables mortes désignait des tables pleines.**

Il compte désormais réellement, via `query_to_xml` — un compte par table, sans écrire une
requête par table.

**Ce que le passage a donné.** Six tables sans aucune policy : `account_blacklist`, `bo_logs`,
`bo_rate_limits`, `booking_drafts`, `factures_archives`, `wallet_topups`. Aucune n'est touchée
depuis `src/` — vérifié. Zéro policy y est donc **la bonne réponse** : c'est ce qui les réserve
au serveur.

Une table sans policy n'est une anomalie que si l'application y accède : l'écran afficherait
alors une liste vide sans jamais dire pourquoi.

### Les jumelles invisibles

**Constaté après avoir fermé les quatre droits ouverts, le 17/08/2026.** Le relevé suivant a
montré que les policies fermées avaient des **jumelles** — invisibles jusque-là parce qu'elles
portent sur `authenticated` et non `public`, et que la requête de diagnostic ne remontait que
les secondes :

```
contracts    | contracts_insert / contracts_select / contracts_update
candidatures | cand_insert / cand_select / cand_update
documents    | docs_select   (en double avec documents_presta_own)
```

**Fermer une porte pendant qu'une seconde reste ouverte à côté ne ferme rien.** Ce ne sont pas
deux règles identiques : ce sont deux règles pour le même geste, écrites à deux moments, dont
une seule apparaissait dans le contrôle.

`contracts` : `src/` contient exactement **un** accès — une insertion à la signature. Aucune
lecture, l'écran de contrat lit `missions`. `contracts_update` permettait donc de modifier un
contrat signé, pour un geste que personne ne fait.

`candidatures` : un seul accès, une **lecture** côté client. `cand_insert` et `cand_update`
laissaient ouverte une écriture vers un chemin qui mène à de l'argent — une candidature
acceptée déclenche un PaymentIntent — pour une fonctionnalité qui n'existe pas.

**La leçon sur le contrôle lui-même** : filtrer sur `public` ne suffisait pas. Le relevé
complet, sans filtre de rôle, est celui qui a tout montré — et c'est celui qu'il faut passer.

### `missions` : lecture par les parties seules, aucune modification depuis le navigateur

**Audit « sécurité », 01/10/2026** (`2026-10-01_secu_missions_lecture_parties_sans_modification.sql`,
`e2e/54`). Deux défauts constatés en recette :

- **Lecture publique des demandes ouvertes.** `missions_open_read`, accordée à `public`, laissait
  lire toute demande `open` ou `needs_replacement` **sans compte**, avec la seule clé publique du
  site — toutes colonnes : adresse et nom du client, description, montant, déclaration de tiers
  (40 demandes lisibles en recette). Désormais `missions_lecture_parties` : **les parties
  seulement** (`client_id` ou `prestataire_id` = l'appelant), comptes connectés. La place de
  marché passe par `list_open` (qui masque l'adresse) et le compteur de l'accueil par
  `/api/prestataires?action=demandes_ouvertes` ;
- **Quinze colonnes encore modifiables** par le client et par le prestataire (droits par colonne
  hérités de la correction du 17/08), dont `extra_hours_appliquees`, qui entre dans le calcul du
  virement (`partHoraire()` de `api/_cloture.js`) : après une prolongation à un tarif supérieur,
  le prestataire pouvait déclarer toutes les heures à ce tarif et être payé plus que ce
  qu'ALANE avait encaissé. Aussi `recurrence`, `adresse`, `metier`, `sector`… La règle
  `missions_update` est supprimée et `UPDATE`, `DELETE`, `TRUNCATE` sont retirés à `anon` et
  `authenticated`. **Le navigateur ne fait plus que créer** une demande (`missions_insert`,
  contrôlée par `missions_creation_guard`) **et lire les siennes**.

L'écriture directe de la validation (`persistValidation`, `client-screens.jsx`) — seule
écriture restante — était déjà refusée par `prevent_missions_field_tampering` : elle échoue
désormais un cran plus tôt, sans rien changer à ce qui se passe.

### La signature du client n'était jamais enregistrée

**Corrigé le 01/10/2026** (audit « sécurité », `e2e/55`). `contrat_client_signe_at` et
`contrat_presta_signe_at` *sont* la signature (art. 4 du contrat de prestation depuis le 01/10/2026, ex-article 11 — voir plus bas) — et la
première n'était écrite par **personne** : 0 sur 884 prestations payées en recette. L'écran de
réservation (`BookingScreen`) fait bien signer le contrat avant de laisser payer, mais
l'horodatage restait dans le navigateur. Il est désormais transmis (`contratSigne` →
`contrat_signe`) et la date est posée **par le serveur, à son heure**, au paiement
(`assign_after_payment` et `affecter_tiers`), comme la renonciation au délai de rétractation.
Une prestation payée sans cette mention est journalisée en erreur.

**Côté prestataire, même défaut, corrigé le même jour**
(`2026-10-01_signature_prestataire_a_l_acceptation.sql`). Le prestataire signe le contrat **en
acceptant** (`ContractModal` de l'écran prestataire), mais la date restait dans le navigateur ;
`contrat_presta_signe_at` recevait à la place l'**attestation de fin** posée par
`validate_presta` — deux actes dans une seule case. Désormais `contrat_presta_signe_at` est posée
par le serveur à l'acceptation (`respond_mission`, `contrat_signe: true`), et l'attestation de fin
a sa colonne, `missions.fin_attestee_presta_at`. Les dates antérieures, qui étaient des
attestations de fin, y ont été recopiées ; elles restent aussi dans `contrat_presta_signe_at`,
où elles désignent donc la fin et non l'acceptation pour les prestations d'avant le 01/10/2026.

**Bouton « Accepter » de l'e-mail** : il vaut signature (décision d'Alexandre du 01/10/2026).
L'e-mail porte, juste avant le bouton, la mention « En cliquant sur « Accepter », vous signez
électroniquement le contrat de prestation… » (`api/_nouvelle_demande.js`), et l'acceptation pose
`contrat_presta_signe_at` à l'heure du serveur (`handleEmailAction`).

**Reprise et remplacement** (décision d'Alexandre du 01/10/2026, `e2e/18`, `e2e/47`) : la
**reprise directe** d'une prestation déjà payée (`candidater`, attribuée sur-le-champ) et
l'**accord du remplaçant** (`repondre_remplacement`) exigent désormais la signature du contrat
(`contrat_signe: true`, 400 `contrat_a_signer` sinon) — l'écran présente le même contrat qu'à
l'acceptation. La reprise pose `contrat_presta_signe_at` ; le remplacement y inscrit l'heure de
l'accord du remplaçant (`accord_entrant_at`) à la bascule. La candidature simple (« Je suis
disponible ») n'engage pas encore : le prestataire retenu reçoit ensuite une demande à accepter,
où il signe comme pour toute acceptation.

**Les contrats ne recopient plus les CGPS** (décision d'Alexandre du 01/10/2026). Le contrat de
prestation affiché au client (`ContractScreen`) et celui de l'écran « Documents légaux »
reprenaient des extraits des CGPS qui avaient divergé — confidentialité « pendant 2 ans »,
prévenance « de 4 h », règlement amiable « sous 15 jours », recherche d'un remplaçant : rien de
cela n'est dans les CGPS. Ils ne gardent que ce qui leur est propre (objet, montants, signature)
et renvoient pour le reste aux articles des CGPS (`src/constants/cgps.js`), dont ils citent la
version. L'article de signature du contrat de l'écran légal (désormais article 4) dit qui signe et
quand : le client à la réservation, le prestataire à l'acceptation, depuis l'e-mail, ou en
reprenant ou remplaçant une prestation.

**Table `contracts` : fermée à l'écriture** (`2026-10-01_secu_contrats_ecrits_par_le_serveur.sql`).
`ContractScreen` y écrivait une ligne en déclarant lui-même le **prestataire** signataire ;
l'écriture échouait toujours (colonne `hours` inexistante, erreur jamais lue — table vide), et la
règle `contracts_client_creation` permettait à un client de fabriquer un contrat « signé » par
n'importe qui. L'écriture est retirée de l'écran, la règle et les droits supprimés ; la lecture
de ses contrats reste permise.

### La garde des profils ne gardait rien

**Audit « sécurité », 01/10/2026** (`2026-10-01_secu_profils_garde_role_du_jeton.sql`).
`profiles_privileges_guard` exemptait les appels dont `current_user` vaut `service_role` ou
`postgres` — or dans une fonction `SECURITY DEFINER`, `current_user` vaut **toujours** son
propriétaire, `postgres` : la garde laissait tout passer. C'est le défaut déjà corrigé dans
`missions_creation_guard`. Rien n'en profitait en pratique — les droits par colonne bornent ce
que le navigateur modifie, et la création d'un profil par le navigateur échouait puisque
`handle_new_user` le crée à l'inscription — mais une garde qu'on croit active est un piège. Elle
lit désormais le rôle du **jeton** (`auth.role()`), et le navigateur perd le droit de **créer**
un profil (règle `profiles_insert` et droits `INSERT` retirés : 49 colonnes y étaient
inscriptibles, dont `plan_abonnement`, `missions_enabled`, `cashback_balance`). Aucun écran ne
crée de profil ; la réparation passe par `/api/reparer-profil`, en service role.

**Règle pour la suite** : dans une fonction `SECURITY DEFINER`, ne jamais tester `current_user`
pour reconnaître l'appelant — lire `auth.role()`.

### Quatre droits ouverts sur des gestes que l'application ne fait pas

**Dernier résultat du diagnostic RLS, le 17/08/2026.** Quatre policies `ALL` — donc SELECT,
INSERT, UPDATE **et DELETE** — et deux doublons. Chacune correctement bornée aux lignes de
l'intéressé ; aucune ne correspondant à un geste réel de l'application.

| Règle | Ce qu'elle permettait |
|---|---|
| `documents.docs_own` (ALL) | Un prestataire pouvait **supprimer ses propres pièces** — identité, Kbis, RC Pro — y compris après vérification. L'article 14.4 dit l'inverse : la trace de la vérification est conservée « ALANE devant pouvoir justifier de ses obligations de vigilance ». Une trace que l'intéressé efface ne justifie rien. L'application ne fait que déposer et lire |
| `contracts.contracts_client_own` (ALL) | Même défaut sur la pièce la plus lourde : le client pouvait réécrire ou **faire disparaître le contrat signé** — ce qui prouve ce qui a été commandé, à quel prix, par qui |
| `tracking_positions.tracking_presta_write` (ALL) | **Le contournement de la fenêtre de partage** fermée le matin même. Le contrôle vit dans `update_position` ; cette règle permettait d'écrire directement dans la table. L'application ne touche jamais cette table |
| `candidatures.candidatures_presta_insert` | Une écriture vers un chemin qui mène à de l'argent — une candidature acceptée déclenche un PaymentIntent — pour un geste que **l'application ne propose pas** : ni bouton « postuler », ni insertion dans `src/` |

Plus deux policies de lecture sur `missions` qui se répètent : les policies permissives
s'additionnent, `missions_select` n'ajoute rien à `missions_open_read` sinon la règle qu'on
oubliera de modifier le jour où la règle change.

`contracts` reçoit deux règles explicites — lecture et création — à la place de son `ALL`.

**C'est le même motif pour la cinquième fois de la journée** : un droit ouvert « au cas où »,
sur un geste que personne ne fait, et qui se trouve contourner un contrôle serveur écrit
ailleurs avec soin.

### La preuve et les dates étaient réécrivables

**Suite du précédent, le 17/08/2026.** Le relevé de ce qui restait modifiable après la première
migration a montré trois familles oubliées. La première visait l'argent et les droits ;
celle-ci vise **la preuve et les dates**.

| Colonne | Ce qu'elle permettait |
|---|---|
| `invoice_number` | Le numéro de facture, réécrivable par le client comme par le prestataire. `api/invoice.js` le dit lui-même : « numérotation continue, sans rupture ». C'est une obligation (art. 289 CGI), et le mandat de facturation qu'ALANE exerce repose entièrement sur cette séquence |
| `contrat_client_signe_at` / `contrat_presta_signe_at` | **Ces deux dates *sont* la signature** — il n'y a rien d'autre. L'article 4 du contrat de prestation (article 11 avant le 01/10/2026) leur donne la valeur d'une signature manuscrite (eIDAS, art. 1366 C. civ.). Chaque partie pouvait effacer la sienne, ou inscrire celle de l'autre |
| `date`, `date_debut`, `date_fin`, `heure_debut` | Tout en dépend : fenêtre de pointage, heures supplémentaires, délai de réclamation, échéance de versement. Déplacer la date d'une prestation réservée déplace toutes ces bornes d'un coup, sans que l'autre partie le sache |

La création n'est pas concernée — elle relève de l'INSERT. Un changement de date après
réservation est une modification du contrat, et passe donc par le serveur.

**Ce qui reste volontairement modifiable** (situation du 17/08/2026, **close le 01/10/2026** : plus
aucune colonne de `missions` n'est modifiable depuis le navigateur — voir plus haut) : `validation_client` et `validation_prestataire`.
L'écran de validation les écrit directement, en même temps que les notes et commentaires ; les
fermer casserait ce geste. Elles ne déplacent pas d'argent par elles-mêmes — c'est `complete`
qui programme le versement, et elle refait ses propres contrôles. À reprendre le jour où cet
écran passera par `/api` comme le reste.

**Deux colonnes mortes découvertes au passage**, et supprimées le même jour : `nb_heures` et
`stripe_transfer_id_col` n'étaient référencées **nulle part** — ni dans `api/`, ni dans `src/`,
ni ici — et le comptage a confirmé qu'elles étaient vides.

La première ressemble à un ancien nom de `hours`, la seconde à une colonne créée par erreur à
côté de `stripe_transfer_id` : le suffixe `_col` a tout d'un copier-coller resté en place.

Le risque n'était pas ce qu'elles contenaient, mais ce qu'elles attendaient. Le jour où
quelqu'un écrit dans `stripe_transfer_id_col` en croyant écrire dans `stripe_transfer_id`, le
virement devient intraçable : `stripe-refund` lit la seconde pour annuler un transfert, et ne
trouverait rien. Aucun message — juste une colonne remplie que personne ne regarde, et une
autre restée vide.

Même raisonnement que pour les six tables mortes du 05/08/2026 (`2026-08-17_colonnes_mortes.sql`).

### Le navigateur pouvait fixer le montant de son propre virement

**Le résultat le plus grave du diagnostic RLS, le 17/08/2026.** Trois règles de mise à jour
sans aucune restriction de colonne :

```
missions  | missions_update | UPDATE | {public}        | USING (client_id = uid OR prestataire_id = uid)
profiles  | profiles_update | UPDATE | {authenticated} | USING (uid = id)
documents | docs_update     | UPDATE | {authenticated} | USING (uid = prestataire_id)
```

Elles décident correctement **quelles lignes** chacun peut modifier : les siennes. Elles ne
disent rien de **quelles colonnes** — et c'est là que tout se joue, parce qu'une ligne « à
soi » contient aussi ce qu'on se doit à soi-même.

| Table | Ce qu'on pouvait s'écrire |
|---|---|
| `missions` | `payout_amount = 9999`, `payout_status = 'pending'`, `payout_due_at = hier`. Le traitement des versements lit exactement ces colonnes et vire le montant : **chemin direct vers un virement choisi**. Côté client, `montant_total` et `hours` — donc le prix et ce qui reste de frais après clôture |
| `profiles` | `plan_abonnement = 'elite'` (illimité, sans payer), `missions_enabled = true` (accès sans vérification), `status = 'approved'`, `cashback_balance = 500` |
| `documents` | `verified = true` sur ses propres pièces : le badge « vérifié » sans qu'aucune pièce ait été regardée — l'obligation de vigilance qui tombe. **Encore possible jusqu'au 29/09/2026 par une CRÉATION de ligne** (la règle `docs_insert` ne contrôlait que `prestataire_id`) et par un changement de `type` d'une pièce vérifiée (`docs_update`) — sans compter `TRUNCATE`, hors RLS. Depuis la migration `2026-09-29_titres_couverts_par_justificatif.sql`, le navigateur n'a plus que la lecture : la ligne est écrite par `/api/notify-doc` et `/api/bo-action`, en service role |

**La correction ne touche pas aux règles** : les lignes restent les bonnes. Elle retire
l'écriture sur les colonnes qui ne regardent que le serveur.

La méthode est volontairement **inverse d'une liste blanche** : on autorise toutes les colonnes
de la table sauf celles nommées. Une liste blanche écrite à la main aurait cassé la première
écriture légitime oubliée — et il y en a beaucoup, réparties dans l'inscription, l'édition de
profil, le dépôt de documents. L'inventaire vient d'`information_schema`, donc de la base
elle-même, jamais d'une liste recopiée qui divergerait.

**Le motif de la journée, une quatrième fois.** `messages_ecriture`, les deux `ratings_insert`,
et maintenant ces trois-là : à chaque fois, un contrôle serveur soigneusement écrit, et une
règle de base qui laissait le navigateur l'ignorer. **Un contrôle serveur ne protège rien tant
que la base accepte l'écriture directe.**

### Les avis pouvaient être déposés sans passer par les contrôles

**Troisième résultat du diagnostic RLS, le 17/08/2026.** `ratings` portait **deux** policies
d'insertion, toutes deux pour le rôle `public` :

```
ratings | ratings_insert               | INSERT | {public}
ratings | users can insert own ratings | INSERT | {public}
```

Le doublon n'est pas l'essentiel. Le dépôt d'un avis passe par `submit_rating`, qui vérifie que
la prestation existe, que l'appelant y a pris part, qu'elle est terminée, et qu'il n'a pas déjà
donné son avis. Ces contrôles ont été ajoutés **parce qu'ils manquaient** : « rien n'empêchait
de noter n'importe qui, autant de fois que voulu », et la note pilote le classement du
catalogue.

Or une policy d'INSERT laisse le navigateur écrire **directement** dans la table. Les quatre
contrôles étaient donc contournables — même forme que `messages_ecriture`, fermée quelques
heures plus tôt : **un contrôle serveur ne protège rien tant que la base accepte l'écriture
directe**.

Les deux règles sont retirées. Aucun code front n'en avait besoin : les trois usages de
`ratings` côté application sont des lectures.

### Messagerie : n'importe qui pouvait écrire à n'importe qui

**Deuxième résultat du diagnostic RLS, le 17/08/2026.** La règle d'écriture :

```
messages_ecriture | INSERT | {authenticated}
  WITH CHECK (sender_id = auth.uid()
              AND conversation_key LIKE '%' || auth.uid() || '%')
```

Elle vérifie que l'auteur déclaré est bien l'appelant, et que son identifiant figure dans la
clé. **Elle ne vérifie pas que l'autre participant ait le moindre rapport avec lui.**

La clé s'écrit `prov{prestataire}-user{client}`, et les identifiants des prestataires sont
publics — ils figurent dans le catalogue. N'importe quel compte pouvait donc fabriquer la clé
`prov{X}-user{moi}` et écrire dedans : sans prestation, sans relation, sans que X puisse s'y
opposer.

Le tag n'était pas contraint non plus. Un prestataire pouvait insérer un message portant
`sender_tag = 'client'` : l'écran affiche les messages selon ce tag, le message apparaissait
donc **du mauvais côté de la conversation**.

Ce n'est pas anodin. L'article 17.1 des CGPS fait des messages une **pièce** : « Les messages
échangés via la Plateforme ne peuvent être supprimés par leurs auteurs. Ils sont conservés en
l'état […] pour les besoins de la preuve. » Une preuve dont l'apparence d'auteur se falsifie
n'en est pas une.

**L'écriture est retirée au navigateur.** Tout passe par `envoyer_message`, qui exige une
prestation en commun puis dérive lui-même la clé et le tag. Le service role n'étant pas soumis
à la RLS, l'insertion serveur continue sans policy dédiée.

⚠️ La migration se passe **après** le déploiement de `envoyer_message` : appliquée avant, elle
couperait l'envoi.

**La lecture est laissée en l'état**, et elle tient — mais pour une raison fragile : la clé
contient les deux identifiants entiers, séparés par `-user`, qui n'apparaît dans aucun UUID. Un
identifiant ne peut donc ni s'y retrouver par accident, ni chevaucher la frontière. La règle est
juste **tant que le format de la clé ne change pas** : elle repose sur une convention de
nommage, pas sur un modèle. C'est le point de fond qui reste ouvert.

### Les avis étaient lisibles en entier, sans compte

**Premier résultat du diagnostic RLS, le 17/08/2026.** Deux règles sur `ratings`, toutes deux
`USING (true)`, toutes deux pour le rôle `public` :

```
ratings | ratings are readable by all | SELECT | {public} | true
ratings | ratings_read                | SELECT | {public} | true
```

`public` en PostgreSQL ne veut pas dire « visible de tous » mais **tous les rôles**, `anon`
compris — la clé embarquée dans le navigateur, lisible dans le code de la page.

La table entière était donc interrogeable sans compte : `reviewer_id`, `mission_id`,
`reviewee_provider_id`, `reviewee_name`, `comment`. Les trois premiers réunis dressent **la
carte de qui a travaillé avec qui, et quand**. Ce sont des données personnelles.

Rien dans l'application n'en avait besoin : l'écran de profil n'affiche que la note, la date et
le commentaire. `reviewer_id` était sélectionné par le front **sans jamais être utilisé**.

**La correction ne ferme pas la lecture publique** — les avis doivent être visibles d'un
visiteur non connecté, c'est leur raison d'être. Elle la ramène aux colonnes affichées, par des
droits de colonne : la RLS décide quelles **lignes** sont lisibles, les `GRANT` décident quelles
**colonnes**.

Une seule lecture avait réellement besoin de `reviewer_id` — « quelles prestations ai-je déjà
notées ? ». Elle filtrait dessus, et **filtrer sur une colonne exige de pouvoir la lire** :
c'est ce seul besoin qui maintenait la colonne ouverte à tous. Elle est passée par `/api`
(`mes_avis`), où le serveur filtre pour l'appelant sans rien exposer.

Et les deux règles n'en font plus qu'une. Deux policies identiques, c'est une que personne ne
relit.

### `npm run rls` — la seule zone qu'un audit du dépôt ne couvre pas

Les règles de sécurité vivent dans la base, pas dans le code. Aucun contrôle du dépôt ne peut
les voir — et ce sont elles qui décident qui lit quoi.

Le précédent est connu : six tables mortes portaient à elles seules **vingt-cinq règles que
plus personne ne relisait**, dont une ouverte au rôle `public`. Une table oubliée avec une
policy permissive n'encombre pas : elle expose.

`scripts/verifier-rls.sql` (affiché par `npm run rls`) pose sept questions, à passer dans
l'éditeur SQL Supabase :

| # | Question | Attendu |
|---|---|---|
| 1 | Tables **sans RLS** | 0 ligne — sans RLS, la clé du navigateur lit et écrit tout |
| 2 | Policies ouvertes à `public` ou `anon` | Chaque ligne justifiable ; une écriture, presque jamais |
| 3 | Policies **sans condition** (`USING (true)`) | 0 ligne, sauf justification écrite au §5 |
| 4 | Écritures autorisées sur les tables sensibles | L'argent et les statuts passent par `/api` |
| 5 | Les règles de `messages` | Une seule policy, `SELECT`, sur `client_id` / `prestataire_id` — aucune sous-chaîne |
| 6 | Tables verrouillées (RLS active, zéro policy) | Pas une faille : un blocage silencieux |
| 7 | Tables vides portant encore des policies | Le précédent des six tables mortes |

Ce n'est pas un contrôle automatique et ça ne peut pas l'être. C'est une relecture, à faire
avant toute mise en production et après toute migration touchant aux droits.

### Messagerie : la clé de conversation ne vient plus du navigateur

**Corrigé le 17/08/2026.** L'insertion d'un message se faisait **depuis le navigateur**, et
c'est lui qui choisissait `conversation_key` et `sender_tag`.

Or ces deux valeurs sont **la seule chose** qui rattache un message à une conversation et à son
auteur : la table `messages` n'a pas de modèle de participants, et les règles de sécurité
elles-mêmes lisent la chaîne de caractères — c'est le point ouvert documenté depuis des mois.

L'action `envoyer_message` dérive désormais les deux **de la prestation partagée** : elle exige
une prestation en commun entre l'auteur et le destinataire — le même contrôle que `chat_notify`
(neutralisée depuis, voir « le destinataire prévenu par le serveur ») appliquait déjà pour la notification, mais pas pour le message lui-même — puis construit la clé
et le tag à partir de `client_id` et `prestataire_id`. Le navigateur n'envoie plus que le
destinataire et le texte, tous deux bornés.

**Ce n'est pas la refonte du modèle de conversation**, qui reste à faire. C'est ce qu'on peut
faire sans elle : retirer au client la main sur ce qui l'identifie. La lecture reste gouvernée
par la RLS, qu'aucun code ne peut corriger depuis l'extérieur.

Le comptage des non-lus, lui, cherchait l'identifiant de l'utilisateur **par `ILIKE` dans la
clé** — repris par la refonte ci-dessous.

### Messagerie : des participants explicites

**Refondue le 28/09/2026** (migration `2026-09-28_messagerie_participants_explicites.sql`,
éprouvée par `e2e/19`). Quatre défauts, dont deux découverts en la préparant :

| Défaut | Correction |
|---|---|
| Aucun modèle de participants : la lecture cherchait `auth.uid()` **dans la chaîne** `conversation_key` | `client_id` et `prestataire_id` en colonnes, remplis depuis la clé pour l'existant ; la règle de lecture les compare. Contraintes `NOT VALID` sur les nouveaux messages : deux participants distincts, auteur du bon côté |
| Le non-lu vivait en `localStorage` : propre à l'appareil, et ouvrir **une** conversation éteignait le badge de **toutes** | `lu_at`, posé par `marquer_messages_lus` à l'ouverture de la conversation et à chaque message reçu. Le badge compte `lu_at IS NULL` hors messages de l'utilisateur. L'historique est réputé lu à la migration |
| La table n'était **pas publiée pour le temps réel** : l'écran s'abonnait, mais ne recevait rien — un message n'apparaissait chez l'autre qu'en rechargeant | Ajoutée à `supabase_realtime`. L'abonnement filtre sur `client_id` et vérifie le prestataire à la réception |
| `anon` et `authenticated` détenaient `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE` — `TRUNCATE` n'est **pas** soumis à la RLS | Le navigateur ne garde que `SELECT` (authentifié). Une pièce ne repose plus sur l'absence d'une policy |

**Ordre de passage : la migration, puis le code.** Le nouveau code échoue avant la migration
(colonnes inconnues). L'ancien fonctionne après elle grâce au déclencheur
`messages_participants_depuis_cle`, qui déduit les participants de la clé quand l'écrivain ne
les fournit pas — sans lui, les contraintes auraient refusé tout message envoyé par l'ancien
code entre la migration et le déploiement. Les
messages déjà échangés dont la clé ne suit pas le format `prov{uuid}-user{uuid}` resteraient
sans participants, donc illisibles : la vérification n° 1 de la migration doit rendre 0.

### Messagerie : le destinataire prévenu par le serveur

**Décision D5 d'Alexandre, 14/10/2026** (`api/_messagerie.js`, éprouvée par `e2e/92`). La notification
d'un message partait d'un second appel, `chat_notify`, auquel le navigateur donnait le nom de
l'expéditeur et le texte : ALANE les envoyait tels quels, à son nom, par e-mail **et SMS**, sans
lien avec un message enregistré, autant de fois qu'on l'appelait — un SMS « ALANE » au texte de son
choix (hameçonnage), chacun payé. `notify_client` faisait de même avec le nom du prestataire.

Désormais `envoyer_message` prévient lui-même, après avoir enregistré le message :

- l'expéditeur est lu dans **son profil** (« Prénom N. », `nomExpediteur()`), réduit à des lettres :
  ni lien ni numéro ;
- la notification dans l'application (doublée d'une push) suit **chaque** message ;
- l'e-mail cite le message **enregistré** ; le SMS ne contient **aucun texte libre**
  (`texteSmsMessage()`) ;
- e-mail et SMS sont **plafonnés** (`alerteExterieureDue()`) : un seul tant que le destinataire
  n'a pas lu depuis la dernière alerte (un rappel par jour), et un seul par rafale — des
  messages à moins d'une demi-heure les uns des autres. Historique illisible, ou plus de 200
  messages du même expéditeur en 24 h (`HISTORIQUE_MAX`) : ni e-mail ni SMS. L'e-mail et le SMS
  partent **ensemble** : l'un après l'autre, l'expéditeur attendait les deux services avant de
  voir son message envoyé.

**La règle se rejoue sur les messages des dernières 24 h** (relecture du 15/10/2026,
`src/tests/api/messagerie-notification.test.js`). Elle ne regardait que le message précédent de
l'expéditeur, et tenait un message non lu pour « déjà signalé » — or il avait pu être retenu par
la demi-heure : message lu, un deuxième dix minutes après (retenu), un troisième une heure après…
et le destinataire n'était plus prévenu ni par e-mail ni par SMS pendant 24 h. `envoyer_message`
lit désormais les messages de l'expéditeur des 24 dernières heures (`created_at`, `lu_at`) et la
règle y retrouve la dernière alerte réellement partie. Rien n'est enregistré de plus.

**Le rappel d'un message non lu part une fois par jour** (relecture du 16/10/2026) : au premier
message d'une nouvelle journée, heure de Paris, si rien n'a été lu depuis la dernière alerte et
qu'elle date d'une demi-heure au moins. La règle promettait un rappel « au bout de 24 h » : or
l'historique lu ne remonte qu'à 24 h, et le rejeu prend son premier message pour une alerte. Tant
que l'expéditeur écrivait au moins une fois par jour, le rappel ne partait donc jamais.
Depuis le 20/10/2026, le jour se compare à celui de la **dernière alerte** (un premier message
trop proche de l'alerte de la veille ne fait plus sauter le rappel de la journée), et le rappel
ne part pas au milieu d'une rafale (une rafale qui passe minuit ne donne qu'une alerte).

`chat_notify` et `notify_client` restent acceptées **sans rien envoyer**, pour les onglets d'une
version antérieure ; plus aucun écran ne les appelle. L'acceptation ou le refus d'une prestation
sont annoncés au client par `respond_mission`, avec les données du serveur.

### Écrire à un prestataire après la prestation : l'équipe ALANE seulement

**Décision d'Alexandre, 28/09/2026.** La messagerie client ↔ prestataire (`envoyer_message`)
n'est ouverte que pendant une prestation en commun (`open`, `pending_acceptance`, `assigned`) :
une fois la prestation finie, le client ne peut plus écrire. L'équipe ALANE, elle, peut écrire
à tout utilisateur à tout moment, depuis le back-office (fiche → « 📧 Contacter », action
`send_user_email`) : **e-mail, et notification dans l'application doublée d'une push**
(`notifier()`). La réponse dit quel canal est parti (`email`, `application`) et le back-office
signale un canal manquant ; l'envoi est journalisé (`bo_logs`). Le prestataire répond par
e-mail — il n'y a pas de fil de discussion avec ALANE dans l'application. Éprouvé par `e2e/14`.

### Support : répondre depuis le back-office

**Depuis le 28/09/2026.** Un ticket (`support_tickets`, créé par `/api/support`) ne pouvait être
que fermé ou supprimé : il fallait sortir du back-office pour répondre. L'onglet Support porte
désormais une zone de réponse, « ✉️ Répondre » ou « ✉️ Répondre et fermer » (action
`repondre_ticket`). La réponse part **par e-mail** (adresse du compte si le ticket en vient,
sinon celle du formulaire) **et dans l'application** si le ticket vient d'un compte
(`notifier()`). Elle est tenue au journal — `bo_logs`, action `repondre_ticket`, texte dans
`details.reponse` — et `list_tickets` la relit pour afficher le fil sous le ticket : aucune
colonne ni table nouvelle. Un ticket anonyme sans adresse ne peut pas recevoir de réponse.
Éprouvé par `e2e/14`.

`list_tickets` lit **toutes** les réponses par `lireTout()` puis les rattache aux tickets en
mémoire. Jusqu'au 03/12/2026, la liste des tickets était recopiée dans l'adresse
(`target_id=in.(…)`) : passé quelques centaines de tickets, l'adresse était refusée et chaque
ticket s'affichait sans ses réponses (0 sur 111 en recette, pour 706 tickets).

### Back-office : filtre par région

L'écran Comptes filtre par **région** (clients et prestataires), puis par ville. La région vient
du code postal (`regionDe()`, `src/constants/regions.js` — deux premiers chiffres, trois pour
l'outre-mer) ; sans code postal, seules quelques grandes villes sont reconnues par leur nom, et
le reste est « Région non renseignée » plutôt que deviné. Île-de-France = 75, 77, 78, 91, 92, 93,
94, 95. Secteur et métier restent réservés aux prestataires. La recherche filtre déjà par nom,
prénom, e-mail et téléphone ; un sélecteur trie la liste par date (défaut), par nom ou par
prénom (A → Z, comptes sans nom en dernier).

### Back-office, écran Finance : le mode test se voit

**Le bloc « Données Stripe en temps réel » lit le compte Stripe**, pas la base. Tant que la
production encaisse en mode test, sur le même compte que la recette (IMMATRICULATION.md §7),
ses montants sont fictifs et viennent surtout des scénarios automatiques de la recette : le
09/10/2026, il affichait 39 851 € « disponibles » et 95 « prestations » en 30 jours, pour aucune
activité réelle. Depuis : un bandeau « MODE TEST » s'affiche quand la clé n'est pas `sk_live_` /
`rk_live_` ; « Volume » devient l'**encaissé** (remboursements déduits) et compte des
**paiements** (une prolongation est un paiement à part) ; la « Commission ALANE (20 %) » —
20 % du volume, un chiffre inventé, ALANE se rémunérant sur ses frais de service — est remplacée
par le **versé aux prestataires** (virements Stripe, annulations déduites). Les listes sont lues
page par page (elles s'arrêtaient à 100 paiements), jusqu'à **300 opérations**, au-delà desquelles
l'écran le signale : Stripe se lit page après page, une à trois secondes chacune, et 10 pages
prenaient 29 s sur le compte de test. Quand l'activité réelle dépassera ce volume, ces chiffres
devront être calculés depuis la base. Un paiement remboursé en entier
n'est pas compté (10/10/2026) : le nombre correspond au montant encaissé ; le solde est lu en
même temps que les listes.

**Les commandes d'essai de la production ont été retirées le 09/10/2026** (décision d'Alexandre,
SQL passé par lui) : les 11 commandes, leurs candidatures, 2 messages et 12 notifications, et les
compteurs des comptes. Les **3 factures archivées sont gardées** : elles portent des numéros
émis, et un trou dans la numérotation se lirait comme des factures supprimées (à voir avec
l'expert-comptable). Les essais se font désormais sur la recette.

### Back-office : la liste de toutes les commandes

L'onglet **📋 Prestations** montre **toutes** les commandes, des plus récentes aux plus anciennes,
par pages de 200 (`list_missions` de `api/bo-action.js` ; la réponse est `{ prestations,
suivante }`, `suivante` valant `null` sur la dernière page). La page suivante se demande par un
**curseur** (`avant` = `{ created_at, id }` de la dernière commande affichée), et non par une
position : une commande créée pendant la lecture décalait les pages, une commande annulée sous un
filtre en faisait sauter une (relecture du 09/10/2026). L'onglet **Documents** fait de même, et
ne reçoit que les **100** échéances les plus pressantes (`echeancesTotal` donne le nombre réel).
Une réponse arrivée après un changement de filtre est ignorée. La date affichée part de `date`.
Un bouton « Afficher les prestations plus anciennes » charge la page suivante. Filtres : toutes,
ouverte, en attente, en cours, remplaçant recherché, terminée, en litige, clôturée, annulée.

**« Modifier » sur une prestation payée** (revue du 24/12/2026, `e2e/114`). Les heures et le tarif
d'une prestation déjà payée ne se modifient plus : le prix réglé par le client ne suivait pas (4 h
payées, 6 h versées, ou l'inverse sans remboursement) — une différence se règle par un remboursement
ou une prestation supplémentaire. Une nouvelle date est refusée si la prestation a commencé, ou si
le prestataire a déjà une prestation sur ce créneau. Date ou ville changées : le client et le
prestataire reçoivent « 📅 Prestation modifiée ».

**« Modifier » décale toute la période** (09/10/2026). L'action `update_mission` ne changeait que
`date` : une prestation sur plusieurs jours était annoncée au nouveau jour, mais son prestataire
restait réservé — et vérifié par `api/_creneaux.js` — sur l'ancienne période. `date_debut` et
`date_fin` sont désormais décalées d'autant, durée conservée (`periodeDecalee()`,
`api/_creneaux.js`), et une date mal formée est refusée. Le back-office ne vérifie pas que le
prestataire est libre au nouveau jour : c'est à l'administrateur de s'en assurer avant de déplacer.
Depuis le 10/10/2026 (relecture du samedi, décision prise sans Alexandre) : la période **commence
au nouveau jour** (décalage mesuré depuis `date_debut`, ce qui répare aussi une période déjà
décalée), l'écran reprend les champs réellement écrits (`misAJour`), et **une prestation qui a des
heures ajoutées, ou une demande d'heures en cours, ne peut plus être déplacée** (409) : ses heures
et leurs remboursements sont rattachés à leurs journées, qu'il faudrait déplacer avec l'argent.
L'annuler et en créer une nouvelle.

**La période ne bouge que si la date change** (relecture du 11/10/2026). Le formulaire renvoie
toujours la date : ancré sur `date_debut`, enregistrer un simple changement de ville déplaçait la
période d'une prestation dont `date` s'en écartait. `nouvellePeriode()` (`api/_creneaux.js`) ne
rend un décalage que si la date soumise diffère de `date` ; le refus des heures ajoutées porte sur
le même cas. L'écriture est conditionnée en base à l'absence d'heures ajoutées et de demande en
cours : une demande apparue entre la lecture et l'écriture fait échouer la modification (409) au
lieu de déplacer des journées payées. L'écran ne reprend que les champs réellement écrits.

**Seuls les champs changés sont écrits** (relecture du 12/10/2026, `api/_modification.js`). Le
formulaire renvoie aussi les heures et le tarif **lus à l'ouverture de la liste** : une heure
supplémentaire payée entre-temps (`hours` passé de 4 à 6, `extra_hours_appliquees` à 2) était
réécrite à 4 dès qu'on changeait la ville, et la clôture comme la facture ne correspondaient plus
à ce que le client avait payé. Désormais : `champsModifies()` compare chaque champ à la base et
n'écrit que ce qui diffère (rien de changé → « Aucun changement ») ; la **date, les heures et le
tarif** d'une prestation qui porte des heures ajoutées (appliquées, détaillées par journée, ou
demande en cours — `porteHeuresAjoutees()`) sont refusés (409) — la ville et le métier restent
modifiables ; et l'écriture est conditionnée par `gardeEcriture()` à ce que chaque champ modifié
vaille encore ce qui a été lu. Une modification concurrente (autre administrateur, heures payées,
suppression) fait échouer l'enregistrement avec « rechargez la liste et recommencez » au lieu
d'écraser.

**L'écran envoie ce qu'il affichait** (relecture du 13/10/2026). La comparaison à la base ne
suffisait pas : une valeur périmée du formulaire, différente de la base, passait pour une
intention de l'administrateur et était écrite — et une ville changée seule était refusée (409
« heures ajoutées ») dès que la liste datait d'avant un paiement d'heures. Désormais l'écran
n'envoie que les champs modifiés, avec `avant` (date, heures, tarif tels qu'affichés) ;
`champsPerimes()` refuse (409 « rechargez la liste ») un champ modifié dont la base ne vaut plus
la valeur affichée. Heures (entier positif) et tarif (nombre positif, avec un point) sont validés
par `valeursNumeriquesInvalides()` : « 18,50 » donnait `NaN`, que JSON écrit `null`, et le tarif
était effacé avec une réponse 200.

Corrigé le 08/10/2026 : la liste s'arrêtait **sans le dire** aux 300 plus récentes ; le filtre
« En litige » (`disputed`, absent de la liste blanche du serveur) affichait **toutes** les
commandes ; les annulées n'avaient pas de filtre ; une commande sur plusieurs jours n'affichait
que son premier jour (`periodePrestation()`, `src/lib/statuts.js`, affiche « du … au … ») ; et
les noms étaient lus sur **tous** les profils, donc tronqués à 1 000 lignes — au-delà, la liste
affichait « Client » et « Prestataire ». Les noms ne sont plus lus que pour les comptes de la
page. Une erreur de lecture s'affiche, au lieu d'une liste vide.

### Ne pas choisir le prestataire : la demande diffusée

**Réparé le 28/09/2026**, décision d'Alexandre. Le parcours ne pouvait pas aboutir : aucun
écran ne permettait à un prestataire de se proposer (écriture de `candidatures` fermée au
navigateur le 17/08, à juste titre — une candidature mène à un paiement), le client ne pouvait
pas lire les propositions (RLS réservée à l'auteur), et `list_open` renvoyait toutes les
demandes, **adresse et identifiant du client compris**, à tout compte connecté.

| Étape | Qui | Ce qui se passe |
|---|---|---|
| Demande | client, « Ne pas choisir le prestataire » (écran du métier) | `MissionRequestScreen` crée une prestation `open`, sans prestataire, sans prix : date, heure, durée, ville, adresse. `broadcast` prévient les prestataires qui peuvent se proposer (validés, accès ouvert, secteur principal ou secondaire, bon métier, dans leur rayon) |
| Proposition | prestataire, onglet Prestations, bloc « 📢 Demandes ouvertes » | `list_open` : les demandes de son métier, **ville et horaire seulement**. « 🙋 Je suis disponible » → `candidater` (validé, accès ouvert, bon métier, une seule fois, demande encore ouverte). Le client est prévenu |
| Choix | client, écran « Demande diffusée » | Propositions lues par `get_candidatures` (sa demande seulement). « Choisir » ouvre la réservation **pré-remplie** ; il réserve et paie au tarif du prestataire, comme d'ordinaire |
| Paiement | serveur, `assign_after_payment` avec `diffusion_id` | `fermerDiffusion()` : la demande passe `cancelled` (« pourvue »), la candidature du prestataire payé `accepted`, les autres `rejected`, leurs auteurs prévenus. **Seulement si le prestataire payé s'était proposé** : l'identifiant vient du navigateur |
| Abandon | client, « Annuler la demande » | `annuler_diffusion` : même fermeture, candidats prévenus |

La prestation réservée est une **nouvelle** ligne de `missions` : la demande diffusée n'a ni
prix ni prestataire, elle ne sert qu'à recueillir les propositions. Éprouvé par `e2e/18`.

**Une proposition ne disparaît plus faute de fiche** (étude du 13/10/2026, `e2e/18`). L'écran
« Demande diffusée » affiche chaque proposition avec la fiche du catalogue chargé à l'ouverture de
la page — gardé 30 s par le réseau et 3 min par la page. La proposition d'un prestataire absent de
cette liste (activé depuis, par exemple) était écartée **sans un mot** : le client lisait « 0
candidat » avec deux propositions en base. L'écran relit alors le catalogue en version fraîche
(`rechargerPrestataires()`, au plus une fois toutes les 30 s) et journalise ce qui reste absent. Et
`get_candidatures` ne rend plus le nom complet que du prestataire retenu : les autres sont en
« Prénom I. », comme au catalogue.

**Cas particulier : la prestation déjà payée.** Une prestation affectée par la plateforme
(client pro ou particulier chez un tiers, CGPS art. 5.2) repasse `open`, sans prestataire,
quand plus aucun candidat ne répond (`affecterCandidatSuivant`, `affecter_tiers`). Elle apparaît
alors dans « Demandes ouvertes », marquée « Déjà réservée et payée », avec le tarif réglé. Le
client n'a désigné personne et n'a aucun écran pour choisir : jusqu'au 28/09/2026, se proposer
n'y faisait **rien**, et la prestation restait sans prestataire jusqu'à son annulation à l'heure
prévue. Désormais, « ✅ Je prends cette prestation » → `candidater` l'attribue **directement**
(`assigned`) au premier prestataire éligible — **pas à moins de 30 minutes du début** (la
prestation disparaît alors de la liste ; la tâche planifiée l'annule et la rembourse une fois
l'heure passée, et sa clôture est conditionnée au statut pour ne jamais écraser une reprise) —,
tarif réglé au moins égal au sien, quota mensuel
(`quotaMensuelAtteint()`, partagé avec `respond_mission`), pas d'autre prestation sur le
créneau. L'écriture est conditionnelle (`status=open`, sans prestataire) : si deux prestataires
se proposent en même temps, un seul l'emporte. Une candidature `accepted` garde la trace
horodatée de ce choix, et le client est prévenu. `list_open` ne renvoie jamais l'identifiant
Stripe, seulement `deja_payee`.

### Réserver chaque semaine : chaque prestation payée à son tour

**Mis en place le 25/09/2026**, décision d'Alexandre : « chaque semaine payée au fur et à
mesure, avec le délai des 48 h ». Le client ne paie jamais la série d'avance.

| Étape | Qui | Ce qui se passe |
|---|---|---|
| Réservation | client, écran de réservation | Case « 🔁 Répéter chaque semaine » (date unique, hors urgence, jamais chez un tiers : la plateforme y choisit le prestataire, CGPS art. 5.2). La prestation porte `recurrence = 'weekly'` |
| Paiement de la 1re semaine | client, tunnel | Accord exprès obligatoire (case décochée, paiement bloqué sans elle) pour les prélèvements suivants. `stripe-intent` rattache la carte au client (`setup_future_usage = off_session`) **d'office**, quoi qu'envoie le navigateur |
| Validation d'une semaine | client (`complete`), tâche planifiée (validation automatique après 24 h) **ou** back-office (« Valider de force », depuis le 29/09/2026 — il arrêtait la série sans le dire) | `programmerOccurrenceSuivante()` de `api/_recurrence.js` : crée la semaine suivante (J + 7, même prestataire, même tarif, frais d'une prestation simple), la **débite seule** sur la carte de la première (`off_session`, clé d'idempotence **fixe** `serie-suivante-{id de la semaine validée}` — elle était tirée au hasard, et deux validations simultanées débitaient deux fois ; un appel concurrent reçoit l'erreur d'idempotence de Stripe et retire son doublon), puis la propose au prestataire (`prevenirNouvelleDemande()`, `api/_nouvelle_demande.js`) avec le délai de réponse ordinaire. Une réponse de Stripe perdue est rejouée une fois avec la même clé ; si le rejeu trouve le premier envoi **encore en cours** chez Stripe (409 d'idempotence avec les mêmes paramètres), ce n'est pas un doublon : on attend 3 s et on redemande (30/09/2026 — la semaine d'un client débité était supprimée). Si l'issue reste inconnue, **rien n'est annoncé au client**, la semaine reste en attente, **l'équipe est prévenue par courriel** (métadonnée Stripe à chercher), et `cron-abandon` ne l'annule plus (`parent_mission_id=is.null`). Depuis le 28/10/2026, une **erreur 5xx de Stripe au prélèvement** est aussi une issue inconnue — elle passait pour un refus : semaine annulée, « Rien n'a été débité » annoncé sans le savoir — et la carte de la première semaine, illisible sur une panne passagère (429, 5xx), est **relue une fois** avant de conclure à « carte non enregistrée », qui arrêtait la série. Le 29/10/2026 : la même règle vaut pour le troisième envoi (après un premier encore en cours chez Stripe), qui ne vérifiait pas la 5xx ; et une **limite de débit** de Stripe (429, rien n'est exécuté) est rejouée une fois avec la même clé au lieu d'arrêter la série d'un client dont la carte était bonne — et si elle persiste, la semaine reste en attente et l'équipe est prévenue, avec un courriel qui dit qu'**aucun prélèvement n'a été exécuté** (30-31/10/2026) — seulement si le premier envoi avait reçu sa réponse : rejoué après une réponse perdue, il a pu aboutir, et le courriel garde la consigne de chercher le paiement dans Stripe (01/11/2026). Au troisième envoi (premier encore en cours chez Stripe), un 429 est une issue inconnue comme une 5xx (31/10/2026). Un paiement que Stripe **traite encore** (`processing`, `requires_capture`) est aussi une issue inconnue (19/11/2026) : lu comme un refus, la semaine était annulée et le client lisait « Rien n'a été débité » sur une carte bientôt débitée |
| Carte refusée à la semaine suivante | tâche planifiée | La semaine est annulée, la série s'arrête ; le client est prévenu, **et le prestataire** (« Série hebdomadaire arrêtée — ne vous déplacez pas ce jour-là », sans le motif) — il ne l'était pas jusqu'au 23/12/2026 et pouvait se déplacer pour rien |
| Réponse du prestataire | prestataire | Comme toute réservation : accepte, ou refuse → remboursement intégral de cette semaine, et la série s'arrête (plus de semaine validée) |
| Versement | tâche planifiée | Règle commune : 48 h après la fin de **chaque** prestation |
| Arrêt | client, « Arrêter la série » dans ses prestations | Action `arreter_serie` : `recurrence` remise à `null` sur la prestation et ses suivantes. Les semaines déjà payées restent prévues et s'annulent par l'annulation ordinaire. Le prestataire reçoit « Série hebdomadaire arrêtée » (23/12/2026) |

**La semaine suivante reprend la durée RÉSERVÉE** (étude du 13/10/2026, `e2e/17`). Des heures
supplémentaires payées une semaine s'ajoutent à `hours` (prestation d'un jour) : la semaine
suivante était créée — et prélevée sur la carte — avec elles, sans que le client ait rien demandé
(10 h au lieu de 8 h en recette). `dureeReservee()` (`api/_recurrence.js`) retire
`extra_hours_appliquees`.

**Paiement refusé** (carte expirée, fonds insuffisants, authentification exigée par la
banque) : rien n'est débité, la semaine créée passe en `cancelled`, la série s'arrête, et le
client reçoit « Série hebdomadaire interrompue » avec la marche à suivre.

**Le webhook Stripe ignore ces paiements** (`metadata[type] = serie`) : il aurait passé la
semaine en `assigned` sans que le prestataire l'ait acceptée. Le serveur crée, débite et
affecte dans le même appel.

**Ce qui a été remplacé.** La semaine suivante naissait `open`, sans prestataire, sans paiement
ni montant, dans une place de marché où personne ne peut postuler (voir « Quatre droits
ouverts » : pas de bouton « postuler ») — et le client lisait « programmée pour le
2026-10-01 ». L'option n'existait que dans la demande diffusée, où elle est retirée : une
demande diffusée n'a ni prestataire ni paiement. Constaté en recette le 25/09/2026, éprouvé
par `e2e/17`.

**Rétractation** (décidé le 27/09/2026) : l'accord de série, coché en même temps que la
renonciation au délai de rétractation de la première semaine, demande **expressément** que
chaque prestation suivante commence elle aussi avant la fin de ce délai. La renonciation
(`retractation_renonciation_at`, `retractation_version`) est donc reportée sur chaque semaine,
avec la date et la version du texte réellement acceptés — jamais présumée si la première n'en
portait pas. À faire relire par un conseil au moment de l'immatriculation.

### Prestations récurrentes : un paiement calculé sur un seul jour

**Trouvé le 17/08/2026** en auditant les calculs multi-jours. Le paiement d'une **candidature
acceptée** — le parcours où un prestataire se porte candidat sur une prestation ouverte, puis
le client règle — calculait `tarif × heures`. Sans les **jours**, sans les **frais de service**.

C'était une troisième version du montant, distincte de celle du tunnel de réservation et de
celle de la clôture.

Sur cinq jours à 8 h et 15 €/h : **120 € encaissés au lieu de 626,50 €**. La clôture, elle,
compte bien les cinq jours — et comme les frais se déduisent de ce qui reste du montant payé,
ils tombent à zéro par-dessus le marché :

| | Attendu | Ancien calcul |
|---|---|---|
| Encaissé | 626,50 € | **120,00 €** |
| Dû au prestataire | 600,00 € | 600,00 € |
| Frais de service | 26,50 € | **0,00 €** |

**480 € de perte** sur une seule prestation.

Le montant vient désormais de `nombreDeJours` et `calculerFrais`, les mêmes fonctions que le
tunnel. Et `montant_total` est écrit avec ce qui va réellement être encaissé : sans cette
écriture, la clôture déduirait les frais d'un montant périmé, ce qui est précisément ce qui les
faisait disparaître.

### L'audit des écritures qui suivent un mouvement d'argent

**Mené le 17/08/2026**, après que quatre pannes de la même famille sont apparues en une
journée. La question posée : `cancellation_reason` était-elle isolée ?

Non. `npm run ecritures` relève les PATCH/POST vers `missions` ou `profiles` qui touchent une
colonne d'argent ou de statut sans que le résultat soit exploité. **45 au premier passage.**
Trois d'entre elles suivaient un mouvement d'argent réel :

| Où | Ce qui se passait |
|---|---|
| `stripe-webhook` — `checkout.session.completed` | **L'abonnement était payé et le plan jamais accordé.** L'écriture dans `auth` était vérifiée, celle dans `profiles` non — or c'est `profiles` que lit l'application, `user_metadata` n'étant jamais consulté pour le plan |
| `stripe-webhook` — `subscription.updated` / `.deleted` | Même chose dans les deux sens : un abonnement résilié restant « premium » offre un quota que plus personne ne paie |
| `stripe-refund` | Remboursement parti, prestation jamais close : elle se clôturait d'elle-même et le prestataire était payé sur un montant déjà rendu |
| `presta_cancel` | Remboursement parti, prestation toujours attribuée au prestataire qui venait d'annuler |

Toutes vérifient désormais leur résultat. Les webhooks répondent **500**, ce qui fait réessayer
Stripe — c'est ce que le même fichier faisait déjà pour l'écriture voisine, et personne n'avait
remarqué que la seconde ne le faisait pas.

**Le script n'est pas branché sur `npm run coherence`, volontairement.** Il reste 41
signalements, et beaucoup sont légitimes : compteurs, horodatages accessoires, écritures dont
l'échec est sans conséquence. Le critère qui compte — « de l'argent a-t-il déjà bougé avant
cette ligne ? » — ne se décide pas automatiquement. C'est une liste à relire, pas une liste à
corriger ; en faire un bloqueur produirait un contrôle qu'on ignore.

**Deuxième passage le 28/09/2026 : de 31 signalements à 7.** Toutes les écritures retenues
passent désormais par `ecrireVerifie()` de `api/_ecriture.js`, qui demande la ligne écrite en
retour et lit comme un échec un refus de la base **ou** une écriture qui ne touche aucune ligne.
Les plus graves :

| Où | Ce qui se passait |
|---|---|
| Tâche planifiée — versements | Virement Stripe **émis mais jamais inscrit** (`payout_status` restait `pending`) : aucun écran ne montrait que le prestataire était payé. La clé d'idempotence `payout-{id}` évite le double virement, mais Stripe l'oublie après 24 h. L'échec est désormais journalisé « VERSÉ … mais NON inscrit », à reprendre à la main |
| Tâche planifiée — clôtures et expirations | Prestation remboursée restée ouverte, donc versable |
| Recrédits de portefeuille (refus, expiration, trois annulations) | En plus du résultat non lu : un **solde illisible était pris pour 0**, et l'écriture « 0 + remboursement » effaçait tout le reste du portefeuille. Un solde illisible n'écrit plus rien |
| Back-office — remboursement, annulation, réaffectation, abonnement | Réponse « succès » alors que la prestation n'était ni close ni annulée après un remboursement parti. Répond désormais une erreur explicite |
| Décalage d'arrivée, heures supplémentaires (demande, refus) | Ces heures fondent la facturation ; l'autre partie était prévenue d'une réponse jamais enregistrée |

Les 7 restants sont des lignes de `bo_logs` et des copies de `user_metadata` dont `profiles`,
vérifié juste à côté, fait autorité.

**Troisième passage le 29/09/2026 : les écritures qui doivent être conditionnelles.** Une
écriture vérifiée ne suffit pas quand l'état a pu changer entre la lecture et l'écriture :

| Où | Condition ajoutée | Ce qui se passait |
|---|---|---|
| Validation automatique | `status=eq.assigned` | Client validant au même instant : cashback crédité deux fois, semaine suivante créée deux fois ; litige ouvert entre-temps écrasé, prestataire payé |
| Clôture faute de prestataire | la prestation est **prise** (conditionnellement) **avant** le remboursement ; rouverte si celui-ci échoue | Reprise entre la lecture et le remboursement : prestataire payé, client déjà remboursé |
| Verrou du versement | `status=eq.completed` en plus de `payout_status=eq.pending` | Litige ouvert pendant le traitement : virement émis quand même |
| Webhook `payment_intent.payment_failed` | `stripe_payment_intent=eq.<paiement refusé>` | Un refus arrivé après un second paiement réussi effaçait ce paiement et le prestataire |
| Expiration du délai de réponse (tâche planifiée) | prise conditionnelle (`status=eq.pending_acceptance`), remboursement, **puis** annonce ; remise en attente si le remboursement échoue | La prestation passait « refusée » même quand le remboursement échouait, n'était plus reprise, et le client lisait « Notre équipe procède au remboursement » sans que personne ne le fasse. Les remboursements partaient tous en parallèle : quand beaucoup expiraient ensemble, Stripe en refusait une partie — 19 sur 40 en recette le 29/09/2026. Désormais un par un, 20 par passage (idem pour la clôture faute de prestataire), **tirés au hasard** parmi les 200 plus anciens (`tirerAuHasard()`, `api/_lots.js`, 30/09/2026) : pris toujours en tête, un remboursement en échec permanent bloquait tous les suivants. Et « déjà remboursée » (`charge_already_refunded`, clé d'idempotence expirée après un premier remboursement réussi) compte comme un succès, au cron comme dans `missions.js`. **Un second bloc d'expiration, exécuté le 1er du mois, défaisait tout cela** (relecture du 04/10/2026, `e2e/62`) : il ne lisait pas le paiement, ne remboursait donc rien, passait la prestation « refusée » et écrivait « Votre paiement a été intégralement remboursé » — y compris pour celles que ce bloc-ci venait de remettre en attente. Il est retiré : l'expiration n'est plus traitée qu'ici. **Une prestation affectée par la plateforme** (chez un tiers, CGPS art. 5.2) passe au candidat suivant au lieu d'être remboursée, comme dans l'application (`acceptance_timeout`) : la tâche planifiée appelle la même `affecterCandidatSuivant()`, exportée de `missions.js`, après avoir pris la prestation (toujours en attente, toujours expirée) ; le remboursement ne joue qu'en cas d'échec (relecture du 04/10/2026, `e2e/66`). **Bornée** le 05/10/2026 : une fois l'heure de début passée, plus de candidat suivant — remboursement ; et la bascule en diffusion de `affecterCandidatSuivant()` est vérifiée (ignorée, un échec laissait la prestation en attente sans échéance, invisible de toutes les requêtes). Sur un **refus** du prestataire (application ou e-mail), une cascade en échec rembourse désormais le client comme un refus ordinaire : la prestation, déjà « refusée », restait payée sans personne (05/10/2026). `acceptance_timeout` n'écrit rien avant la cascade : en cas d'échec, la prestation reste expirée et la tâche planifiée la reprend. Depuis le 06/10/2026, la borne de l'heure de début est **dans** `affecterCandidatSuivant()` (elle rend `echec`, raison `heure_passee`, sans rien écrire) et vaut donc pour tous les appelants ; et un remboursement après `echec` exige que la prestation soit **toujours « refusée »** (`toujoursRefusee()`) : `echec` revient aussi quand la bascule en diffusion a abouti mais que sa réponse s'est perdue. **Remise en attente avec une échéance passée** (15/11/2026) : sur une prestation affectée par la plateforme, la prise « candidat suivant » efface l'échéance ; la cascade puis le remboursement en échec, la prestation revenait en attente sans échéance, et plus aucun passage ne la relisait — payée, sans personne, jamais remboursée. Et le client remboursé d'une telle prestation n'est plus invité à « choisir un autre prestataire » : il n'en avait choisi aucun |
| Refus du prestataire (application ou lien de l'e-mail), délai écoulé constaté par le client (`acceptance_timeout`) | remise en attente si le remboursement échoue — délai déjà échu et sans prestataire — personne ne peut plus l'accepter —, la tâche planifiée la rembourse à son passage suivant (`remettreARembourser()`, 11/11/2026). Limite connue : pour une prestation affectée par la plateforme, le refus efface le prestataire avant cette remise, et la recherche du suivant ne l'exclut donc pas — il peut, dans ce cas rare (cascade ET remboursement en échec), recevoir de nouveau la demande. Le garder inscrit (essai du 13/11/2026, retiré le jour même) faisait annoncer au client « de nouveau disponible », à tort | Même défaut, sur ces quatre chemins, jusqu'au 11/11/2026 : « refusée », l'argent gardé, et seule une ligne de journal |

**Et une validation automatique a été retirée** : l'action `list_client` de `api/missions.js`
validait d'office, à l'affichage de la liste du client, les prestations finies depuis plus de
24 h, « au cas où la tâche planifiée ne tournerait pas ». Elle ne programmait **aucun
versement** : passée `completed` sans `payout_status`, la prestation n'était plus reprise par la
tâche planifiée (qui ne valide que les `assigned`) et **le prestataire n'était jamais payé**.
Elle réécrivait aussi `montant_total` sans les frais de service, créditait un cashback au barème
recopié en dur, et interrompait les séries hebdomadaires. La validation automatique n'a plus
qu'un chemin : la tâche planifiée (`cron-reset-monthly`, `action=reminders`).

### Le bouton « Ma facture » ne faisait rien sur iPhone

**Signalé par Alexandre le 17/08/2026.** On appuie, et rien ne se passe. Aucune erreur, aucun
message : impossible même de savoir que quelque chose avait échoué.

Les deux boutons — celui du client, celui du prestataire — appelaient `window.open()` **après
deux `await`** : la lecture de la session, puis la génération du jeton. À cet instant, le
navigateur ne rattache plus l'ouverture au clic, et **Safari sur iOS la bloque silencieusement**.
Sur un poste de bureau, l'ouverture passait ; c'est pourquoi le défaut n'avait jamais été vu.

`ouvrirFacture()` (`src/components/ui.jsx`) ouvre l'onglet **tout de suite, dans le geste**, y
affiche « Préparation de la facture… », puis y envoie l'adresse une fois le jeton obtenu.

Si l'ouverture est refusée malgré tout — bloqueur strict, mode restreint — la facture s'affiche
dans **l'onglet courant** plutôt que de ne rien faire. Un échec qui ne se voit pas est pire
qu'un échec.

Vérifié en navigateur, sur les trois propriétés qui comptent : `window.open` est bien appelé
avant le premier `await`, le repli s'active quand l'onglet est refusé, et le jeton arrive
intact à destination.

### Les heures supplémentaires sont payées avant d'être appliquées

**Corrigé le 17/08/2026.** Elles n'étaient facturées à **personne**. Le client demandait, le
prestataire acceptait, et le code se contentait d'augmenter `hours`.

À la clôture, la part du prestataire suit les heures et les frais de service se déduisent de ce
qui reste du montant encaissé. Avec des heures gonflées et un encaissement inchangé, **les deux
dérivent ensemble** :

| | Avant | Après +1 h |
|---|---|---|
| Encaissé auprès du client | 19,90 € | **19,90 €** |
| Dû au prestataire | 15,00 € | **30,00 €** |
| Frais de service | 4,90 € | **0,00 €** |

Soit **10,10 € de perte** sur une heure ; plus de 50 € sur une prestation de 8 h prolongée de
2 h à 25 €/h. Un test reproduit ce calcul, chiffres à l'appui — il n'existe pas pour vérifier
le code d'aujourd'hui, mais pour que personne ne rétablisse l'ancien comportement en croyant
simplifier.

**Le nouveau parcours.** `extra_hours_status` gagne l'état `accepte_presta` : le prestataire a
accepté et **annoncé son tarif**, le client n'a pas encore payé. Rien ne s'applique dans cet
état — ni la durée, ni le montant.

1. le client demande *n* heures ;
2. le prestataire accepte **et fixe son tarif** pour ces heures (`extra_hours_tarif`). Il fixe
   librement son prix (CGPS art. 6.1), et une prolongation imprévue n'a pas de raison d'être
   vendue au tarif d'un créneau réservé à l'avance ;
3. le client voit le détail — heures, frais, total — et règle ;
4. `confirmer_heures_supp` **vérifie le paiement auprès de Stripe** : statut `succeeded`,
   `metadata.mission` égale à la prestation, montant reçu ≥ montant dû — **et** (01/10/2026)
   `metadata.type = "heures_supp"`, `metadata.client` égal à l'appelant, paiement différent de
   celui de la réservation, `metadata.deja_appliquees` égal aux heures déjà ajoutées. Alors
   seulement `hours` et `montant_total` bougent. Les quatre derniers contrôles manquaient : le
   paiement de la **réservation** — même prestation, montant supérieur — réglait n'importe quelle
   prolongation (constaté en recette : 4 h → 6 h sans rien payer), et celui d'une prolongation
   précédente redevenait utilisable dès qu'une seconde l'avait remplacé. `deja_appliquees` est
   inscrit par `stripe-intent` à la création du paiement ; un paiement plus ancien qui ne le porte
   pas n'est admis que pour une première prolongation. Éprouvé par `e2e/43`.

Se fier à ce que le navigateur affirme reviendrait à laisser le client s'accorder des heures
gratuitement. Le montant du PaymentIntent est lui aussi calculé côté serveur, depuis la
proposition enregistrée — jamais depuis ce que l'écran envoie.

**Le tarif des heures supplémentaires d'une prestation se fixe à la première prolongation
réglée** (étude du 13/10/2026, `e2e/75`). Sur une prestation d'un jour, toutes les heures
supplémentaires réglées sont versées au tarif `extra_hours_tarif`, un seul. Accepter une seconde
demande à un autre tarif le réécrivait **dès l'acceptation, avant tout paiement** : une heure réglée
20 € par le client était versée 60 € si le prestataire acceptait ensuite une heure de plus à 60 €/h —
que le client la paie ou non. `respond_extra_hours` refuse désormais (409 `tarif_heures_supp_fixe`)
un autre tarif que celui des heures déjà réglées (`tarifSuppFixe()`, `api/_heures_supp.js`) ; l'écran
du prestataire l'affiche en lecture seule. Les prestations de plusieurs jours, qui gardent un tarif
par journée (`heures_ajoutees_detail`), ne sont pas concernées.

**Les frais de service du complément ne comportent que leur part proportionnelle.** La part
fixe rémunère la mise en relation : elle a déjà eu lieu, et elle est déjà payée. La part
proportionnelle, elle, reste due — les CGPS disent qu'elle « couvre notamment les frais
prélevés par le prestataire de services de paiement », et ces frais-là s'appliquent bien au
nouvel encaissement. Le calcul vit dans `api/_heures_supp.js`, appelé par les trois chemins qui
doivent annoncer le même chiffre.

Deux verrous contre le double effet : le PATCH filtre sur `extra_hours_status=eq.accepte_presta`,
et un index unique sur `extra_hours_payment_intent` empêche qu'un même paiement serve deux fois.

Si l'application échoue **après** le paiement, la réponse le dit — « votre paiement est bien
enregistré mais la prolongation n'a pas pu être appliquée » — et l'incident part en erreur dans
les journaux. Laisser croire à un règlement perdu serait pire que l'échec.

**Un remboursement complet rend aussi les heures supplémentaires** (relecture du 04/10/2026,
`src/tests/api/remboursement-heures-supp.test.js`). Le paiement d'une prolongation est distinct
de celui de la réservation, et `extra_hours_payment_intent` ne garde que le dernier. Le
remboursement complet du back-office (`rembourserDepuisLeBO` : « Rembourser », « Annuler avec
remboursement », suspension d'un prestataire, suppression de compte, `stripe-refund`) ne rendait
que la réservation : ALANE gardait le prix des heures ajoutées, alors que le virement qui les
incluait était repris. `rembourserHeuresSupp()` retrouve désormais chez Stripe tous les paiements
`metadata[type]=heures_supp` de la prestation et les rembourse un par un (clé
`bo-refund-supp-{paiement}`) ; un échec est signalé à l'administrateur.

### Les heures supplémentaires se ferment 20 minutes après la fin

**Demandé par Alexandre le 17/08/2026.** La demande n'était bornée par rien — ni à l'écran, ni
côté serveur. Elle restait proposée jusqu'à la validation de la prestation, donc parfois des
heures après le départ du prestataire.

Ce n'est pas seulement incohérent : **accepter une telle demande rallonge `hours`**, donc le
montant dû, donc le versement — sur des heures que personne n'a travaillées.

`fenetreHeuresSupp()` (`api/_temps.js`) ferme la demande **20 minutes après la fin**. Le délai
laisse le temps de se décider pendant que le prestataire est encore là ; au-delà, ce n'est plus
une prolongation, c'est une nouvelle prestation, et elle se réserve.

**Sur une prestation de plusieurs jours : une heure supplémentaire vaut pour UNE journée**
(décision d'Alexandre du 06/10/2026, migration `2026-10-06_heures_supp_par_journee.sql`,
appliquée en recette puis en production le 06/10/2026). La
version du matin même — prolongation possible le premier jour seulement, facturée sur toutes les
journées (`finPremierJourMs()`) — est remplacée. Avant elle, une heure demandée le dernier jour
d'une série de cinq était facturée cinq fois, journées faites comprises.

Le client a désormais deux demandes distinctes, sur l'écran de suivi comme dans « Mes
réservations » :

| Demande | Quand | Ce qu'elle couvre |
|---|---|---|
| **⏱ Heures supplémentaires aujourd'hui** (`portee: "jour"`) | pendant une journée de la prestation, jusqu'à 20 min après sa fin | la journée en cours, payée une fois |
| **✏️ Modifier la commande** (`portee: "commande"`) | tant qu'une journée n'a pas commencé | chacune des journées **pas encore commencées**, en **hausse seulement** — une baisse passe par l'annulation et ses règles |

Entre deux journées, les heures supplémentaires sont refusées et l'écran renvoie vers la
modification de la commande. Le calcul vit dans `porteeDemande()` (`api/_heures_supp.js`), le
même côté serveur et côté écran.

**La portée est figée à la demande** (`extra_hours_portee`, `extra_hours_jours`) : le prix que
le prestataire annonce, celui que le client paie et ce qu'applique la clôture portent sur le
même nombre de journées (`joursFactures()`). Une demande antérieure, sans portée figée, garde
l'ancien calcul. Une prestation d'un seul jour garde le chemin d'origine (`hours`,
`extra_hours_appliquees`).

**`hours` ne bouge plus** sur plusieurs jours : il vaut pour toutes les journées. L'ajout est
tenu à part :

| Colonne de `missions` | Contenu |
|---|---|
| `extra_hours_portee` | `jour` ou `commande` — la demande en cours ; NULL sinon |
| `extra_hours_jours` | nombre de journées couvertes par la demande en cours (> 0) |
| `extra_hours_journee` | la journée visée par une demande « jour » en cours, retenue à la demande (migration `2026-10-07_heures_supp_jour_de_la_demande.sql`, appliquée en recette puis en production le 07/10/2026, vérifiée : colonne présente, garde à jour) : réglée le lendemain, la prolongation s'inscrivait au lendemain |
| `montant_heures_ajoutees` | part du prestataire ajoutée, en € (cumul) — ajoutée par `montantsDeCloture()`, la facture et `montantPrestataire()` |
| `heures_ajoutees_total` | heures ajoutées, toutes journées (cumul) |
| `heures_ajoutees_dernier_jour` | heures ajoutées au dernier jour : elles reculent la fin (`finPrestationMs`), donc l'échéance du versement |
| `heures_ajoutees_detail` | `[{ jour, heures, tarif, paiement }]`, une ligne par journée couverte |

Toutes fermées à l'écriture depuis le navigateur. Les cumuls se recalculent depuis le détail
(`cumulsAjouts()`). Le plafond de 24 h se juge sur la journée visée la plus chargée, heures déjà
ajoutées comprises (`dureeMaxDesJournees()`), à la demande comme à l'acceptation : `hours` seul
laissait des demandes successives le même jour dépasser 24 h. La fin de **chaque** journée tient compte des heures déjà
ajoutées ce jour-là (`joursDeLaPrestation()`, et l'écran de suivi lit `heures_ajoutees_detail`
depuis le 08/10/2026 pour en profiter) : seule la dernière en tenait compte, et la fenêtre
d'une journée prolongée se fermait à sa fin d'origine, prestataire encore au travail (relecture
du 07/10/2026). La notification d'acceptation annonce le tarif convenu : elle divisait la part par
les heures, journées comprises, et triplait le tarif d'une commande de trois journées.

**Arrêter une série rend les heures ajoutées qui ne seront pas faites.** À l'interruption
(`cancel_in_progress`), `ajoutsNonFaits()` relève, dans le détail, les heures des journées
annulées et celles d'aujourd'hui au-delà de ce qui a été travaillé (la journée de base est faite
d'abord). Elles sont remboursées **sur le paiement de prolongation qui les avait réglées**
(`rembourserAjoutsNonFaits()`, `api/_remboursement_bo.js`, plafonné à ce qui reste remboursable),
puis retirées de `montant_heures_ajoutees` et de `montant_total` ensemble — les frais se
déduisent de leur différence. Ils sont remboursés **après** la prestation elle-même (13/11/2026) :
rendus avant, un échec du remboursement principal arrêtait l'interruption et laissait des heures
déjà rendues que la clôture aurait payées au prestataire. Un échec à ce stade n'arrête plus rien —
la prestation est écourtée, le prestataire n'est pas payé de ces heures — et il ouvre un
**ticket interne** (`ticketHeuresAjoutees()`, partagé avec le désistement) ; la réponse et l'e-mail à
l'équipe n'annoncent plus que ce qui est réellement parti. Sans clé Stripe, l'interruption est refusée d'emblée. Les frais de service
de ces paiements restent acquis. Éprouvé par `e2e/70`.

Quand l'arrêt de **toute** la prestation ne laisse rien à verser, le versement est écrit
**annulé** (`payout_status = 'annule'`) : laissé vide, une validation du même instant gardait son
versement complet en attente (13/11/2026).

**Annuler avant le début rend aussi les modifications de commande** (relecture du 07/10/2026).
Une commande peut être modifiée avant la première journée, et chaque modification est un paiement
à part, ajouté à `montant_total`. `cancel_client` calculait le remboursement de la réservation sur
ce total : plus que son paiement n'avait encaissé, et Stripe le refusait ; les paiements de
modification, eux, n'étaient jamais rendus. Ils sont désormais lus chez Stripe, retirés du total,
et remboursés — la part du prestataire, ou tout si le prestataire est défaillant —, avant la
réservation. Un échec arrête l'annulation avant tout mouvement. Le courriel de confirmation annonce ce
second remboursement à part — il arrive sur le relevé en deux opérations (relecture du 08/10/2026). Quand les frais de
service absorbent tout le paiement principal et que seule la modification est rendue, le courriel ne
montre plus « Remboursement 0,00 € » ni « aucun montant n'est dû » : il annonce le remboursement de
la modification et son délai (relecture du 09/10/2026).

**Les heures supplémentaires d'une prestation d'une journée aussi** (relecture du 11/11/2026).
Sur une seule journée, une prolongation s'ajoute à `hours` et à `montant_total`, mais n'entre pas
dans `heures_ajoutees_detail` (réservé aux prestations de plusieurs jours), et
`extra_hours_payment_intent` ne garde que le dernier paiement. Aucune annulation ne les rendait :
`cancel_client` demandait à la réservation plus qu'elle n'avait encaissé (Stripe refusait, la
prestation passait quand même « annulée »), et `presta_cancel` ne remboursait que la réservation en
annonçant un remboursement intégral. `paiementsHeuresSupp()` (`api/_remboursement_bo.js`) les lit
désormais chez Stripe (recherche par `metadata[mission]` et `metadata[type]=heures_supp`, le dernier
paiement connu relu à part, la recherche pouvant avoir une minute de retard). À l'annulation par le
client : la part du prestataire (heures × tarif convenu) de chaque prolongation appliquée, tout pour
une prolongation payée jamais appliquée ; les heures et le montant retirés de la réservation avant
d'en déduire les frais. Au désistement du prestataire : tout, détail des prestations de plusieurs
jours compris — lus avant tout mouvement, mais remboursés **après** la réservation : rendus
d'abord, un échec de la réservation laissait la prestation au prestataire avec des heures déjà
rendues au client (relecture du 12/11/2026). Un échec à ce stade n'arrête plus l'annulation : il
ouvre un **ticket interne** (« [Interne] Heures ajoutées à rembourser »), visible au back-office —
le journal seul ne suffisait pas, plus rien ne repassant sur une prestation annulée (13/11/2026).
**Le ticket des heures ajoutées** (`ticketHeuresAjoutees()`, interruption et désistement) : un par
échec — son sujet porte l'événement (« interruption <jour> (journée|arrêt) », « désistement »), un
nouvel essai du même événement n'en recrée pas, un second échec sur la même prestation a le sien ;
il annonce ce qui **reste dû**, déduction faite de ce qui est parti avant l'échec (annoncer le
total faisait rembourser deux fois), avec le détail **par paiement** (un total sur plusieurs
paiements faisait rembourser le mauvais) ; et il demande de vérifier dans Stripe avant d'agir, un essai suivant ayant
pu rendre ces heures entre-temps.
Les paiements du détail que la recherche Stripe n'a pas encore indexés sont relus un à un. Une réservation réglée par le portefeuille est recréditée hors
heures ajoutées, déjà rendues sur leur carte. Un paiement sans repère `deja_appliquees`
(antérieur au 01/10/2026) compte comme appliqué. Stripe illisible : rien n'est annulé. Et sans clé Stripe, `cancel_client` n'annule
plus une prestation payée par carte : rien n'était rendu, et aucun e-mail ne prévenait l'équipe.

**Rejouer un remboursement d'heures ajoutées ne bloque plus rien.** Chaque remboursement porte
l'étiquette de son opération (`metadata[alane_operation]` : le jour et l'issue, ou
« annulation ») ; `rembourserAjoutsNonFaits()` cherche d'abord chez Stripe un remboursement de
cette opération et le compte comme fait. Une clé d'idempotence fixe faisait refuser un nouvel
essai dont le montant avait changé (heures écoulées) : la journée ne pouvait plus être écourtée.

> **À savoir** : une modification payée après le début d'une journée qu'elle couvrait (demande
> faite la veille, réglée le lendemain à midi) s'applique quand même à cette journée. Le prix a
> été annoncé et payé pour ce nombre de journées ; le refuser après paiement serait pire.

La règle est appliquée **aux trois endroits** : l'action `request_extra_hours`, l'écran de
suivi et l'historique des prestations. Le bouton disparaît, et le serveur refuse.

Fin illisible : la fenêtre reste **ouverte**. Refuser une prolongation sur une date mal formée
pénaliserait un client qui n'y est pour rien — et la demande reste de toute façon soumise à
l'accord du prestataire, qui, lui, sait s'il est encore sur place.

**`finMs()` suit désormais le pointage réel** dans `src/lib/accueil.js`, comme le fait déjà
`finPrestationMs` côté serveur : une prestation commencée avec du retard finit avec du retard.
Sans cet alignement, l'écran et la base auraient répondu différemment à la question « quand
cette prestation est-elle finie ? » — et c'est cette réponse qui ferme la fenêtre.

### La relance de validation ne créait aucune notification

**Signalé par Alexandre le 17/08/2026** : ni le prestataire ni le client ne reçoivent de
notification pour valider la fin d'une prestation.

Le traitement de relance existait pourtant, et il tournait. Mais il n'envoyait **que des
e-mails et des SMS** — jamais de notification dans l'application, jamais de notification
poussée. La cloche restait vide, alors que c'est le premier endroit où l'on regarde.

Pire : tout le bloc était conditionné à `if (pastMissions.length && RESEND_API_KEY)`. **Sans
clé Resend, plus rien ne partait du tout** — pas même ce qui n'a rien à voir avec l'e-mail.

Les notifications in-app et poussées partent désormais **d'abord**, indépendamment de toute
clé tierce. L'e-mail et le SMS restent, en plus.

L'horodatage anti-répétition (`last_validation_reminder_at`) est posé avec les notifications
et non plus avec les e-mails : il ne dépend donc plus d'un envoi tiers. Son échec est
journalisé — sans lui, la relance repart à chaque passage, toutes les deux heures.

**L'autre chemin de notification a une condition qui l'annule souvent.** L'action `notify_end`
crée bien les deux notifications, mais elle refuse si `started_at` est vide — donc si le
prestataire n'a jamais appuyé sur « Je commence », ce qui était précisément le cas tant que le
bouton de démarrage était inatteignable. Et elle n'est déclenchée que par l'écran du client,
donc seulement s'il a l'application ouverte. Le traitement automatique est le seul chemin
fiable ; c'est celui qui manquait.

**`sendWebPush` existait en deux exemplaires** — `api/missions.js` et `api/cron-abandon.js` —
déjà divergents. Le commentaire du second justifiait la copie par des « imports relatifs non
fiables sur Vercel », alors que `_temps.js`, `_email.js` et `_cloture.js` sont importés d'un
fichier à l'autre depuis toujours. Les deux fonctions vivent maintenant dans `api/_push.js`,
et les trois appelants l'importent.

### Pointage : cinq bornes différentes pour deux boutons

**Signalé par Alexandre le 17/08/2026** : à l'heure pile, aucun bouton ne permettait de
déclarer sa présence ni de démarrer.

La règle existait en **cinq exemplaires**, avec cinq bornes différentes :

| Où | Borne |
|---|---|
| « Je suis sur place », écran | à partir de l'heure de début |
| « Je suis sur place », **serveur** | **aucune** — on pouvait pointer trois jours avant |
| « Je commence », écran (cas GPS) | une heure avant |
| « Je commence », écran (cas arrivé) | cinq minutes avant |
| « Je commence », serveur | cinq minutes avant, jusqu'à H+2 h |

Conséquence directe : le bouton de démarrage apparaissait **une heure avant**, et le serveur
le refusait pendant cinquante-cinq minutes. Et un prestataire arrivé en avance ne pouvait rien
déclarer, alors que le serveur, lui, l'aurait accepté n'importe quand.

**La règle est désormais unique** — `fenetrePointage()` dans `api/_temps.js` :

- **arrivée** : de H−15 min à H+2 h ;
- **démarrage** : de H à H+2 h, et seulement après une arrivée déclarée.

Un quart d'heure d'avance couvre le prestataire ponctuel sans lui permettre de déclarer une
présence sans rapport avec la prestation. Au-delà de deux heures de retard, ce n'est plus un
pointage, c'est un litige.

**La fonction prend un instant, pas une prestation** — et c'est délibéré.
`debutPrestationMs()` interprète une date naïve dans le fuseau du runtime puis applique le
décalage français : juste sur Vercel, qui tourne en UTC, **faux dans un navigateur** déjà à
l'heure de Paris. Chaque côté calcule donc l'instant à sa façon (`debutLocalMs` côté écran) ;
seule la règle est partagée.

Horaire illisible : les deux gestes sont **autorisés**. Empêcher un prestataire de déclarer
qu'il travaille parce qu'une date est mal formée serait le punir d'un défaut qui n'est pas le
sien — et le client, lui, attend sur place.

### Une prestation jamais pointée : on demande au client

**Constaté en recette le 30/09/2026** : une prestation dont le prestataire n'avait jamais
signalé son arrivée était **validée d'office** par la tâche planifiée 24 h après l'heure de fin
prévue, et le virement programmé — y compris quand personne n'était venu, sans que le client
en sache rien. Le prestataire, lui, lisait « sans pointage, elle ne pourra pas être payée ».

Règle décidée par Alexandre le 30/09/2026 :

| Réponse du client | Le prestataire a confirmé la fin (`validation_prestataire`) | Effet |
|---|---|---|
| « Oui, elle a eu lieu » | peu importe | `complete` — autorisé sans confirmation du prestataire **pour une prestation jamais pointée dont l'horaire est passé**, et seulement elle |
| « Non, personne n'est venu » | non | `cancel_client` : le retard dépasse le seuil de défaillance, **remboursement intégral, frais compris** (CGPS 8.2) |
| « Non, personne n'est venu » | **oui** | `cancel_client` répond **409 `presence_declaree`** : parole contre parole, c'est un **litige** (`dispute`), qui gèle le virement ; l'équipe tranche |
| « Non, elle n'a pas eu lieu » — **arrivée prouvée à l'heure** (position sur place ou identité confirmée), pas de démarrage | — | `cancel_client` répond **409 `arrivee_signalee`** : c'est un **litige** (23/12/2026) |
| pas de réponse | — | validation automatique 24 h après l'heure de fin prévue, comme avant |

La question part de la tâche planifiée (toutes les 2 h), avec la relance « pointage
manquant » du prestataire, **une seule fois** : une notification `La prestation a-t-elle eu
lieu ?` portant `ref_id` sert de témoin. `cancel_client` refuse désormais **toute** annulation
d'une prestation dont le prestataire a confirmé la fin — le client pouvait jusque-là se
rembourser, frais compris, alors que le prestataire déclarait avoir travaillé.

**Client absent à l'arrivée** (revue du 23/12/2026, `e2e/109`). Les CGPS (art. 8.1) disent :
« Si le Client ne se présente pas, le montant intégral de la prestation est dû au Prestataire. »
Or `cancel_client` ignorait `arrived_at` : le retard se mesurait à l'horloge, si bien qu'un client
absent qui annulait — ou répondait « personne n'est venu » — une fois le seuil passé était
remboursé en entier, frais compris, et le prestataire venu ne touchait rien. Désormais
`arriveeSignaleeATemps()` (`api/_annulation.js`) : arrivée signalée, pas de démarrage, retard
d'arrivée (`arrival_delay_minutes`) sous le seuil, **et arrivée prouvée** — téléphone constaté sur place
au pointage (`arrivee_localisation = 'sur_place'`) ou identité confirmée par le client
(`identite_statut = 'confirmee'`), la parole du prestataire seule ne suffisant pas (demande du
propriétaire du projet, 23/12/2026) → `cancel_client` refuse (409
`arrivee_signalee`) **avant tout remboursement**, et `dispute` accepte ce cas comme celui de la fin
confirmée. Le litige gèle le versement ; l'équipe tranche (« verser » paie la durée prévue). Une
arrivée signalée **après** le seuil reste une défaillance : l'annulation sans frais demeure. Les
messages de la tâche planifiée ne disent plus « arrivée non signalée » à qui l'a signalée ; depuis le 24/12/2026, le message au prestataire suit lui aussi `arriveeSignaleeATemps()` (arrivée prouvée), et distingue l'arrivée non signalée de l'arrivée non confirmée sur place
(« Prestation non démarrée ⚠️ » ; au client : « votre prestataire a signalé son arrivée sur
place »), et l'écran du client propose « Non, elle n'a pas eu lieu », qui ouvre le signalement.

### L'accueil client montre la prochaine prestation

**Ajouté le 17/08/2026, à la demande d'Alexandre.** Il fallait ouvrir « Prestations » puis
l'onglet « Assignées » pour voir une prestation réservée : deux clics pour l'information la
plus attendue de l'écran.

L'accueil avait pourtant déjà deux blocs — mais aucun ne couvrait ce cas :

| Bloc | Quand il s'affiche |
|---|---|
| « Prestation à valider » (bandeau fixe) | Le prestataire a confirmé la fin |
| « Prestation en cours » (carte flottante) | Uniquement **pendant** le créneau |
| **« Prochaine prestation »** (nouveau) | La prestation n'a pas encore commencé |

La nouvelle carte est **dans le flux**, et non en surimpression : trois éléments flottants
superposés rendraient l'accueil illisible, et celui-ci informe — il n'interrompt pas. Elle
couvre aussi `pending_acceptance`, l'état où le client a payé et attend une réponse : c'est
précisément le moment où il a besoin de voir sa prestation.

**Deux sources devenaient une.** « À valider » venait de `/api/missions` toutes les 8 s,
« en cours » d'une requête Supabase directe toutes les 60 s — et cette seconde requête
**oubliait `actual_hours` dans son `select`** : une prestation prolongée disparaissait de
l'écran avant d'être finie. Les trois états sont désormais dérivés du même chargement.

Le tri vit dans `src/lib/accueil.js` (`etatAccueil`), hors du composant, pour être testable :
les dates de bord — une prestation qui vient de commencer, une qui vient de finir, une
prolongée au-delà de son créneau — ne se vérifient pas en cliquant dans une interface.
Quatorze tests les couvrent.

Les trois états sont **exclusifs**. Sans cela, une prestation dont le prestataire a confirmé
la fin serait comptée à la fois « à valider » et « en cours » tant que son créneau n'est pas
écoulé, et le client verrait deux blocs se contredire.

**Le temps y est celui du navigateur**, et c'est assumé : `heure_debut` est une heure locale
française, exacte pour un client en France. Un client à l'étranger verrait l'horaire décalé de
son propre décalage. Côté serveur, la conversion reste obligatoire — Vercel tourne en UTC.

### Ce que `npm run colonnes` a trouvé du premier coup

**Une prestation clôturée sans versement n'apparaissait nulle part.** L'écran « Versements »
filtre sur `payout_status`, or celui de ces prestations vaut `NULL` : le prestataire attendait
un virement que rien n'émettrait, et personne ne pouvait le voir. L'écran les remonte
désormais en tête, avec le montant dû et un bouton « Programmer ».

L'action `programmer_versement` calcule ce montant par `montantsDeCloture` et l'échéance par
`echeanceVersementMs` — **les deux mêmes fonctions que la clôture normale**. C'est aussi la
raison pour laquelle ces reprises ne se font pas par un `UPDATE` en base : le refaire en SQL
en produirait une seconde version, qui divergerait. L'écriture est filtrée sur
`payout_status=is.null`, deux clics ne programment donc pas deux versements.

**Six colonnes manquantes**, relevées le 16/08/2026. Deux d'entre elles bloquaient le
versement aux prestataires depuis le 12/08.

| Colonne | Ce qu'elle cassait |
|---|---|
| `missions.payout_amount` | À la validation par le client, la mise en attente du versement échoue : **aucun virement n'est jamais programmé** |
| `missions.payout_due_at` | Idem. À l'auto-validation, pire : ces colonnes sont écrites dans le **même PATCH** que `status = 'completed'`, donc la prestation n'est même pas clôturée — elle reste `assigned` indéfiniment |
| `missions.cashback_credited` | Le garde-fou d'idempotence du cashback, dans ce même PATCH. Il tombait avec lui |
| `missions.last_validation_reminder_at` | L'horodatage qui empêche de relancer le même client toutes les deux heures. La relance repartait à chaque passage |
| `missions.broadcast_sent_at` | La remise à zéro de la diffusion quand une prestation repart en recherche |
| `bo_logs.details` | **Aucune action du backoffice transportant un détail n'a jamais été journalisée** |

`payout_amount` et `payout_due_at` étaient déclarées dans
`2026-08-12_versement_differe_48h.sql` : ce fichier n'a donc pas été appliqué en entier —
`payout_status` existe, ces deux-là non. Une migration partiellement passée est indiscernable
d'une migration passée, tant que rien ne la vérifie.

**Depuis le 12/08, aucune prestation n'a été auto-validée et aucune rémunération n'a été
programmée.** Le code journalisait pourtant l'échec en erreur, avec le nom du fichier à
appliquer — personne ne lisait les journaux. C'est la limite d'un signalement qui n'a pas de
destinataire.

`bo_logs.details` illustre l'autre moitié du problème : `journaliser()` n'attrapait que les
erreurs **réseau**. Un refus de PostgREST résout normalement, et passait donc inaperçu. Les
actions qui transportent un `details` sont précisément les plus sensibles — la justification
d'une exécution de litige sans accord des parties, le motif d'une suspension. Le résultat est
désormais vérifié.

Réparé par `2026-08-16_colonnes_manquantes.sql`. Ce que la migration ne répare **pas** : les
prestations traitées pendant la panne. Le fichier contient les deux requêtes qui les listent —
elles se reprennent depuis le backoffice, pas par un `UPDATE`, le montant dû dépendant d'un
plafonnement des heures que seul `montantsDeCloture` sait appliquer.

### `npm run colonnes` — l'outil qui aurait trouvé le défaut plus tôt

`missions.cancellation_reason` a été découverte par hasard, en écrivant une requête de
nettoyage. PostgREST refuse l'**intégralité** d'une requête qui mentionne une colonne
inconnue, et l'échec est invisible quand le résultat n'est pas vérifié — le client était
remboursé au prorata pendant que la prestation restait ouverte au montant plein.

`scripts/verifier-colonnes.mjs` relève toutes les colonnes écrites vers PostgREST depuis
`api/` — 16 tables, 130 colonnes — et imprime une requête SQL à passer sur la base. Elle ne
renvoie que les colonnes **absentes**. Attendu : zéro ligne.

À passer **après toute migration** et avant toute mise en production.

Ce n'est **pas** un contrôle de CI et il n'est pas branché sur `npm run coherence` : la
réponse est dans la base, pas dans le code. L'analyse est statique et se lit comme une liste
de candidats.

Le script a demandé quatre passes pour ne plus produire de faux positifs — chacune est
documentée dans le fichier. Il remontait successivement les clés imbriquées dans un JSON de
colonne (`tiers_declaration: { lieu }`), les mots français des commentaires ponctués de
deux-points (`personne`, `disciplinaire`), les accolades des gabarits `${…}` qui faisaient
déborder l'analyse sur le code suivant (`webhook`, `e` — la variable d'un `catch`), et enfin
`error` lorsqu'un corps passé par variable envoyait la recherche d'accolade dans une réponse
HTTP voisine. **Un contrôle qui crie sur du code légitime finit ignoré**, et un garde-fou
ignoré ne protège plus rien : le mettre au point valait mieux que le livrer bruyant.

**Trouvé en chemin** : `profiles.docs_verified` était écrit à la validation d'un document, et
lu nulle part — ni dans `/api`, ni dans `src/`, ni ici. L'échec était explicitement ignoré
« si la colonne n'existe pas encore ». Une écriture que personne ne lit ne prouve rien et ne
protège rien ; l'information exacte vit déjà dans `documents.verified` et
`documents.verified_at`. Supprimée.

### La position du prestataire n'est partageable que dans la fenêtre de la prestation

**Corrigé le 16/08/2026.** Le partage de position n'était borné par rien. Le bouton étant
visible dès l'affectation, un prestataire qui l'activait la veille — ou simplement en avance —
diffusait sa position en direct pendant des heures. C'est-à-dire, la plupart du temps, **son
domicile**.

Une fenêtre d'une heure existait déjà dans le code, mais elle ne gouvernait **que la
notification** « prestataire en route ». Ni le partage lui-même, ni la lecture par le client
n'étaient bornés.

Le rapport avec la prestation est ce qui rend ce traitement légitime : hors de ce rapport, il
n'y a plus de finalité, donc plus de base légale.

`fenetrePartagePosition()` (`api/_temps.js`) ouvre la fenêtre **une heure avant le début** — le
temps du trajet — et la ferme **une heure après la fin**, pour couvrir un dépassement
d'horaire. Elle suit le pointage réel quand la prestation a démarré en retard. Horaire
illisible : la fenêtre est **fermée** — à défaut de savoir si l'on est dans le rapport de la
prestation, on ne diffuse pas la position de quelqu'un.

Le contrôle est posé **trois fois**, et c'est voulu :

| Où | Ce que ça empêche |
|---|---|
| `update_position` | Enregistrer une position hors fenêtre. Ce qui n'est pas stocké ne peut pas fuir |
| `get_position` | Consulter une position légitimement enregistrée, mais après coup — le dernier point est souvent le lieu d'intervention |
| Traitement quotidien | Conserver les positions au-delà de 24 h. `tracking_positions` n'était purgée par rien : à l'échelle de quelques milliers de prestations, la table dessinait les déplacements des prestataires sur des mois |

Côté prestataire, le bouton **attend la réponse du serveur** avant d'annoncer « position
transmise ». Il l'affichait sans regarder le résultat, ce qui ferait croire au prestataire que
le client la voit alors qu'elle vient d'être refusée.

### Le cache figeait la décision, pas seulement le décompte

**Constaté en production le 16/08/2026, quelques minutes après la correction précédente.** Un
secteur venait d'être ouvert de force depuis le backoffice. Le client a réservé, **payé**, et
s'est fait refuser l'affectation — c'est-à-dire exactement le scénario que le contrôle avant
encaissement venait d'être écrit pour empêcher.

La cause : `etatSecteursAvecCache` mettait en cache **la décision complète**, réglages
compris, pendant cinq minutes. Or `/api/stripe-intent` et `/api/missions` sont deux fonctions
serverless **distinctes, chacune avec sa propre mémoire**. Après le changement, l'une avait un
cache frais — secteur ouvert, paiement accepté — et l'autre un cache vieux de quatre minutes —
secteur fermé, affectation refusée.

Deux contrôles portant sur la même règle, répondant le contraire l'un de l'autre, à quelques
secondes d'intervalle. Le client était débité puis remboursé pour rien, et le filet de
sécurité a joué son rôle — ce qui prouve son utilité, mais ne rend pas le défaut acceptable.

**Un réglage change par une décision humaine et doit prendre effet tout de suite ; l'effectif,
lui, bouge au rythme des inscriptions.** Ce sont deux temporalités différentes, et une seule
justifie un cache. Les réglages sont désormais relus à chaque appel — en une seule requête sur
les trois clés — et seul le recensement des comptes, qui est la partie coûteuse, reste en
cache cinq minutes.

Deux tests le verrouillent : les réglages sont relus même quand le décompte est en cache, et
le recensement n'est pas refait tant que le cache est valide.

### Une colonne inexistante annulait tout le PATCH

**Découvert le 16/08/2026**, en écrivant une requête de nettoyage : la base a refusé la
colonne `cancellation_reason`, que `api/missions.js` écrivait depuis longtemps.

PostgREST répond 400 (code `42703`) sur une colonne inconnue et **n'applique rien de la
requête** — pas seulement la colonne fautive. Le résultat du PATCH n'était pas vérifié :
l'échec était donc totalement invisible.

Ce que ça cassait, dans `cancel_in_progress` (interruption d'une prestation déjà commencée) :

1. le client était remboursé au prorata chez Stripe — **cette partie réussissait** ;
2. l'écriture en base — `status = 'cancelled'`, montant recalculé au prorata, motif —
   échouait entièrement.

La prestation restait donc `assigned`, **avec son montant d'origine**. Elle se clôturait
normalement à son terme par l'auto-validation, et le versement au prestataire se calculait
sur le montant complet : ALANE payait au prestataire une somme dont elle venait de rendre une
partie au client.

Deux corrections : la colonne est créée (`2026-08-16_motif_annulation.sql`), et le résultat du
PATCH est vérifié. En cas d'échec, le remboursement étant déjà parti, l'action répond 500 avec
un message qui le dit — « vous avez été remboursé, mais la prestation n'a pas pu être
clôturée » — et journalise le montant en erreur. Mentir serait pire que l'échec lui-même.

**Ce qui reste à surveiller** : 35 appels PATCH/POST vers `missions` ignorent encore leur
résultat. Aucune règle de `npm run coherence` ne les couvre — un contrôle qui crierait sur les
35 finirait ignoré, et beaucoup sont des notifications où l'échec est délibérément toléré. Le
critère utile serait « écriture d'argent ou de statut dont le résultat est jeté », et il reste
à écrire.

### Interrompre une prestation en cours : cinq garde-fous

**Corrigé le 01/10/2026** (audit du domaine « prestations », vérifié en recette, `e2e/44`).
`cancel_in_progress` rembourse au client les heures non travaillées. Trois défauts :

1. **Une prestation pas encore commencée** pouvait être « interrompue » : celle de demain,
   jamais pointée, était facturée comme si elle avait eu lieu en partie. L'action exige
   désormais `started_at` et une date du jour comprise entre `date_debut` et `date_fin`.
   Avant le démarrage, c'est l'annulation ordinaire, avec ses frais, qui s'applique.
2. **Écourter la même journée deux fois** remboursait deux fois les mêmes heures. Le motif
   enregistré porte « Journée du AAAA-MM-JJ écourtée » : une seconde demande pour la même
   journée est refusée (409), sauf pour arrêter le reste de la série — sans recompter les
   heures du jour. La clé d'idempotence Stripe inclut la date et le choix (`jour` / `fin`).
3. **Écourter une journée d'une série échouait toujours** : `date_debut` et `date_fin` sont des
   `timestamptz`, rendus « 2026-09-30 00:00:00+00 ». Le code y collait `T00:00:00Z`, d'où une
   date invalide, des heures perdues à `null`, et un PATCH refusé après le remboursement. On ne
   garde que les dix premiers caractères, côté serveur comme à l'écran.
4. **Les journées suivantes étaient comptées à l'envers** (relecture du 02/10/2026, `e2e/44`).
   La condition, écrite le 07/09/2026, était inversée : « arrêter seulement aujourd'hui »
   remboursait au client **toutes les journées suivantes**, que le prestataire faisait pourtant
   et perdait à la clôture ; « tout arrêter » n'en remboursait **aucune**, et le prestataire
   était payé pour des jours qui n'auraient pas lieu. Le défaut 3 le masquait : dès qu'il a été
   corrigé, le 01/10, ce calcul est devenu actif. Seul « tout arrêter » compte désormais les
   journées restantes. Et le virement de la part due part 48 h après la fin de **la journée en
   cours**, non de la dernière journée prévue — qui n'aura pas lieu.
5. **Deux suites manquaient** (relecture du 03/10/2026, `e2e/44`). Interrompre la séance du
   jour d'une **réservation hebdomadaire** arrêtait toute la série : contrairement à `complete`,
   à la validation automatique et au back-office, l'interruption ne programmait pas la semaine
   suivante (`programmerOccurrenceSuivante`). C'est fait désormais, et **le client choisit**
   (décision d'Alexandre du 04/10/2026) : par défaut la série continue ; la case « Arrêter aussi
   les semaines suivantes » (`arreter_serie: true`) retire la récurrence de la séance interrompue,
   et aucune semaine n'est plus créée ni prélevée. Et après l'arrêt complet d'une série, la date de fin
   prévue reste en base : l'action `dispute` laissait contester jusqu'à cette date + 48 h, sur
   un argent déjà versé. La fenêtre se ferme maintenant au plus tard à `payout_due_at`.

### Report de date par le client

Décision du propriétaire du projet du 23/12/2026 (`api/_report.js`, `e2e/113`, CGPS art. 8.1 bis).
Avant, changer de date imposait d'annuler — frais de service perdus — puis de réserver à nouveau.

- **Qui, quand** : le client, sur une prestation `assigned`, ni pointée ni démarrée, **plus de 24 h**
  avant son début, vers une date à partir de demain et **au plus 30 jours** après la date initiale.
  **Un seul** report par réservation (`reports_faits`). Refusé si des heures ont été ajoutées
  (`porteHeuresAjoutees`) : l'équipe s'en charge.
- **Demande** (`demander_report`) : le créneau du prestataire est vérifié, puis `report_demande`
  `{ date, heure_debut, demande_le, echeance }` est écrit sous condition (aucune autre demande,
  aucun report déjà fait). Le prestataire est prévenu. Échéance : 24 h.
- **Réponse** (`repondre_report`, prestataire seulement) : « accepter » revérifie le créneau et le
  quota du mois où tombent les nouveaux jours (relecture du 25/12/2026) — seulement si un mois
  y **gagne** des jours (`reportAjouteDesJours()`, 30/12/2026 : un report dans le même mois était
  refusé à un compte gratuit dont le quota s'était rempli depuis), puis
  écrit date, heure, période décalée (`periodeDecalee`), `reports_faits + 1` ; « refuser » efface la
  demande. Le client est prévenu dans les deux cas.
- **Sans réponse** : la tâche planifiée (`expirerReports`, toutes les 2 h) efface la demande échue — d'une prestation encore prévue seulement (`status=assigned`) — et
  prévient le client ; la prestation reste à sa date.
- **Argent** : aucun mouvement. À moins de 24 h, pas de report : l'annulation tardive s'applique
  (prix remboursé, frais retenus) — l'équivalent d'un « report avec frais retenus ».
- **Colonnes** `report_demande` et `reports_faits` (§4), lues à part (`lireReports`) : rien ne casse
  avant la migration, la demande répond seulement 503.
### Arrêt par le prestataire en pleine journée

Décision du propriétaire du projet du 23/12/2026 (`e2e/112`). Un prestataire malade ou blessé
n'avait aucun moyen d'arrêter : ni confirmer une fin anticipée, ni annuler une prestation commencée.
Le bouton « ⏹ Je dois arrêter maintenant » appelle `cancel_in_progress` avec `par: "prestataire"`,
qui reprend tout le calcul de l'interruption par le client, avec trois différences :

- les heures du jour sont celles réellement faites, **au quart d'heure inférieur** (l'arrondi à
  l'heure entamée est une règle d'annulation par le client, CGPS 8.1) ;
- le client récupère aussi les **frais de service de la part non faite**, au prorata des heures
  prévues (`fraisRendus`), et `montant_total` baisse d'autant ;
- sur une série, **seule la journée en cours** s'arrête ; les suivantes se signalent comme non
  assurées, et l'arrêt de toute la série passe par l'équipe.

C'est le client qui est prévenu (« Prestation arrêtée par le prestataire »), pas le prestataire.
Règle écrite dans les CGPS, art. 8.2.

### Absence d'une journée sur une prestation de plusieurs jours

**Relecture du 24/12/2026** (`src/tests/api/journees-non-assurees-solidite.test.js`) :
- le client ne signale la journée que **pendant son créneau** (après le seuil, avant la fin) et
  jamais une fois la fin confirmée par le prestataire — sinon c'est un litige ;
- l'écriture est conditionnée à la ligne lue (`heures_perdues`, `montant_total`) : deux journées
  signalées au même instant ne s'écrasent plus ; le retour arrière ne touche que sa propre écriture ;
- un recrédit du portefeuille refusé n'est plus pris pour un recrédit ;
- on annonce ce qui est **réellement** remboursé (plafonné à ce que la carte a payé) ; le manque
  ouvre un ticket « [Interne] Journée non assurée » pour l'équipe ;
- le remboursement Stripe porte `metadata[alane_frais_rendus]` : le dénouement d'un litige
  (`api/_resolution.js`) ne retire plus ces frais une seconde fois ;
- la validation automatique et la validation forcée excluent les journées non assurées du palier de
  cashback, comme la validation par le client.

Règle écrite dans les CGPS (art. 8.2, version du 23/12/2026) : la journée non assurée est remboursée
au client, frais de service correspondants compris ; les autres journées sont maintenues. À l'écran,
on « signale une journée non assurée », jamais une « absence » (`src/tests/vocabulaire-salariat.test.js`).

**23/12/2026, demande d'Alexandre.** Une série ne vérifiait la présence du prestataire que le
premier jour (`started_at`). Absent un autre jour, rien ne le constatait : la journée était
facturée au client, versée au prestataire et portée sur la facture. Le prestataire ne pouvait pas
la déclarer (« la série a commencé : écrivez à direction@alane.fr »), et le client n'avait que
l'interruption, qui compte comme faites les heures écoulées depuis le début de la journée.

**Action `declarer_absence`** (`api/missions.js`, règles et calculs dans `api/_absences.js`) :

| Qui | Quelle journée | Où |
|---|---|---|
| Le prestataire | aujourd'hui ou une journée à venir | « 📅 Signaler une journée non assurée » sur la carte de la prestation (libellé « Déclarer une absence » jusqu'au 23/12/2026 : « traiter les absences » d'un prestataire est un indice de salariat cité par les CGPS art. 10B) |
| Le client | aujourd'hui seulement, passé le délai `seuilAbsenceMin()` (quart de la durée, 20 à 60 min) | « Le prestataire n'est pas venu aujourd'hui », dans le suivi |

Toujours sur une série **démarrée** (`started_at`) de plusieurs jours, et jamais son **premier
jour** : avant le début, le remplacement et l'annulation s'en chargent — et les annulations
d'avant le début calculent leur remboursement sur le montant d'origine, une journée déjà rendue y
serait rendue deux fois. Refusé aussi : une journée passée, déjà absente ou déjà écourtée.

**Ce que fait une absence** : la journée est rendue au client — le prix de ses heures **et sa
part des frais** (frais initiaux ÷ nombre de jours : l'absence n'est pas de son fait, comme
l'annulation par le prestataire, CGPS art. 8.2), ainsi que les prestations supplémentaires
prévues ce jour-là (réglées à part). Ses heures s'ajoutent à `heures_perdues`, que la clôture
déduit du versement et la facture de son montant (« heures non effectuées ») ; les frais rendus
diminuent `montant_total`, comme pour les heures ajoutées remboursées. Le compte tombe juste :
rendu + versé + frais retenus = payé. La journée ne compte ni au quota du prestataire, ni au
palier de cashback du client (`joursAuQuota()` dans les cinq chemins de clôture).

**Garde contre le double remboursement** : l'écriture passe **avant** le remboursement, avec le
filtre `jours_absents=not.cs.[{"jour":…}]` — la base refuse d'inscrire deux fois la même journée.
Si le remboursement échoue, l'inscription est retirée. Clé d'idempotence Stripe
`absence-{mission}-{jour}`.

**L'interruption en tient compte** : une journée absente ne s'interrompt pas (409), et « arrêter
toute la prestation » ne rend pas une seconde fois les journées à venir déjà absentes.

Chacun est prévenu (notification et push). Le prestataire qui conteste un signalement du client
écrit au support. **Pas encore** : le remplacement pour une seule journée.

Tests : `src/tests/api/absences.test.js`, `src/tests/absence-ecrans.test.js`, `e2e/107`.

**La carte du prestataire suit la fin de la série** (23/12/2026). Elle comptait la fin depuis le
démarrage, donc celle du premier jour : dès son soir, elle annonçait « Prestation terminée —
pensez à valider ! » et proposait « Valider », que le serveur refusait (il juge, lui, sur la fin
du dernier jour, `finPrestationMs`). Sur une série, la carte prend désormais cette même fin, et le
minuteur du premier jour cède la place à « Série en cours — jour N sur M »
(`src/tests/serie-fin-carte.test.js`).

**Les cartes affichent toute la période** (23/12/2026). Une série de six jours n'affichait que son
premier jour (« 📅 2026-12-22 »), chez le prestataire comme chez le client. `libellePeriode()`
(`src/lib/periode.js`) écrit « du 22 déc. au 27 déc. » dès que `date_fin` dépasse `date_debut` ;
une prestation d'un jour garde l'affichage de son écran (`src/tests/periode.test.js`).
Côté client, le badge de la liste (`libelleStatut`, `src/lib/statuts.js`) comptait lui aussi la fin
depuis le démarrage : « À valider » dès le deuxième jour d'une série. Il prend désormais la fin du
dernier jour (`finPrestationMs`).

### « Clôturer » une demande ouverte : jamais si elle est payée

**Corrigé le 01/10/2026** (audit « prestations », `e2e/45`). Une prestation affectée par la
plateforme que personne n'accepte repart en diffusion — statut `open` — **avec le paiement du
client conservé**. Le bouton « Clôturer la prestation » (action `close`) la fermait sans rien
rembourser : le client perdait son argent. Le serveur refuse désormais (409 `demande_payee`) de
clore une demande ouverte qui porte un `stripe_payment_intent`, et l'écran n'affiche plus que
« Annuler la prestation », qui rembourse selon la politique d'annulation. Les demandes ouvertes
non payées et les prestations refusées (déjà remboursées) se clôturent comme avant.

### Annulation par le prestataire : seulement la sienne, seulement acceptée

**Corrigé le 01/10/2026** (audit « prestations », `e2e/46`). Dans `presta_cancel` :

- les demandes de remplacement en attente étaient fermées **avant** de vérifier que l'appelant
  était le prestataire de la prestation — n'importe quel compte pouvait fermer celles d'une
  prestation qui n'était pas la sienne. Elles le sont désormais **après** cette vérification et
  **avant** le remboursement (relecture du 02/10/2026) : fermées après, elles laissaient l'accord
  final du client basculer la prestation vers le remplaçant pendant l'appel à Stripe — client
  remboursé, remplaçant payé sur un argent déjà rendu. Cela ne suffisait pas seul (relecture du
  03/10/2026) : l'accord ne revérifiait pas la demande avant de basculer. Il la **réserve**
  désormais d'abord (`en_attente` → `accepte`, écriture conditionnelle) : de l'annulation et de
  l'accord, le premier qui écrit l'emporte. Et si l'annulation échoue avant le remboursement
  (Stripe absent ou refusé), les demandes qu'elle avait fermées sont **rouvertes** (`e2e/47`) ;
- une demande **pas encore acceptée** (`pending_acceptance`) pouvait être « annulée » : client
  remboursé, prestation close, au lieu du refus qui, sur une prestation affectée par la
  plateforme, passe au candidat suivant. Réponse 409 `utiliser_refus` ;
- l'écriture finale est conditionnée à « toujours la sienne, toujours `assigned` ».
- **une série commencée ne s'annule plus en bloc** (relecture du 02/10/2026, `e2e/46`). Depuis
  que la fin d'une série est celle de son dernier jour, le refus « prestation terminée » ne jouait
  plus qu'après la dernière journée : annuler au quatrième jour d'une série de cinq remboursait
  intégralement le client des journées déjà faites, et le prestataire n'était payé de rien. Une
  série dont la première journée est passée, ou déjà pointée, est refusée (409
  `serie_commencee`) : elle se règle avec l'administration.
  Depuis le 23/12/2026, l'écran du prestataire n'affiche plus le bouton « Annuler la prestation »
  dans ce cas (il échouait à chaque fois) : il montre à la place l'adresse direction@alane.fr.
- **une prestation commencée ne s'annule plus, quel que soit le nombre de jours, ni par le
  prestataire ni par le client** (relecture du 03/10/2026, `e2e/60`). Une journée pointée à 8 h
  et annulée à 14 h rendait tout au client et ne payait rien des six heures faites. Côté
  prestataire : 409 `prestation_commencee`. Côté client (`cancel_client`), même refus : l'arrêt
  en cours passe par `cancel_in_progress`, qui paie ce qui a été fait — l'écran ne proposait
  « Annuler » qu'avant le démarrage, mais le serveur ne le vérifiait pas.

### Remplacement : le changement de titulaire vérifie qu'il a eu lieu

**Corrigé le 01/10/2026** (audit « prestations », `e2e/47`). Dans `repondre_remplacement`, la
bascule `prestataire_id` sortant → entrant comptait un tableau **vide** comme un succès : une
prestation reprise ou annulée entre-temps était annoncée « remplacement validé » aux trois
parties sans que rien n'ait changé. L'écriture est désormais conditionnée à « toujours au
sortant, `assigned`, pas démarrée » ; aucune ligne modifiée → la demande passe `expire` et la
réponse est 409. Le refus vérifie aussi son résultat (409 si la demande a été traitée entre-temps).

### Une série finit le dernier jour

**Corrigé le 01/10/2026** (audit « prestations », `e2e/49`). `finPrestationMs()` de
`api/_temps.js` ne lisait que la première date : une prestation sur plusieurs jours « finissait »
le soir de son **premier** jour. Conséquences, reproduites en recette :

- le prestataire pouvait **confirmer la fin** d'une série dès le premier soir (`validate_presta`) ;
- la **validation automatique** clôturait la série entière 24 h après le premier jour, et
  programmait le virement complet — avant que le travail soit fait ;
- le délai de contestation du client (48 h) se refermait pendant la série ;
- la relance de validation partait dès le premier jour.

La fonction rend désormais, pour une série, l'heure de début du **dernier** jour plus `hours`
(la durée d'une journée) ; le pointage du premier jour n'y change rien. La fenêtre de partage de
position, elle, reste celle d'une journée (`fenetrePartagePosition` neutralise `date_fin`) : la
position du prestataire n'a pas à être diffusée la nuit entre deux journées. Une lecture qui
alimente ce calcul doit demander `date_debut,date_fin` — c'est fait pour la clôture, la
validation automatique, la contestation, la relance, l'annulation par le prestataire et
l'invitation à valider envoyée en fin de service (`notify_end`, qui recopiait son propre calcul
sur le seul pointage et invitait le client à valider dès le premier soir), ainsi que l'avis
« prestation terminée » de la tâche planifiée. L'alerte « aucun pointage », elle, se déclenche
toujours dès la fin du premier jour (`date_fin` y est neutralisée).

`validate_presta` n'accepte plus non plus l'horodatage de signature envoyé par le navigateur
(`contrat_presta_signe_at`) : c'est l'heure du serveur.

### Prolongation : pas de refus pendant le paiement, pas d'heures sur une prestation close

**Corrigé le 01/10/2026** (audit « prestations », `e2e/48`). Deux trous dans les heures
supplémentaires :

- le prestataire pouvait **refuser** une prolongation qu'il avait déjà chiffrée
  (`accepte_presta`), pendant que le client la réglait : le paiement, arrivé juste après, ne
  s'appliquait plus — client débité, aucune heure en plus. Le refus n'est accepté que sur une
  demande `pending` (409 sinon) ;
- un paiement de prolongation confirmé **après la clôture** de la prestation (ou son annulation)
  rallongeait ce qui était terminé. `confirmer_heures_supp` exige `status = assigned` ; sinon le
  complément est **remboursé** (clé `refund-heures-supp-{pi}`) et la réponse est 409.

### Un seul chemin d'annulation pour le prestataire

**Retiré le 01/10/2026** (audit « prestations », `e2e/50`). `api/missions.js` gardait une seconde
action de désistement, `cancel_prestataire`, qu'aucun écran n'appelait mais qu'un appel direct
atteignait. Elle avait ses propres règles : une prestation payée passait `needs_replacement`
**en gardant l'argent du client** — contre la décision du 30/09/2026 (annuler et rembourser) —,
sans vérifier que la fin avait été confirmée ni que la prestation était terminée. Elle répond
désormais 410 ; le seul chemin est `presta_cancel`.

### La déclaration d'intervention chez un tiers ne se réécrit pas

**Corrigé le 01/10/2026** (audit « prestations », `e2e/51`). `declarer_tiers` acceptait une
nouvelle déclaration à tout moment, y compris après le paiement et l'affectation. Or elle décide
de ce qu'un refus déclenche — passage au candidat suivant ou remboursement
(`affecteeParLaPlateforme`) — et a valeur de preuve (CGPS art. 10B). Elle n'est plus acceptée
qu'**une fois**, sur une demande non payée (`open` ou `pending_acceptance`), ce qui correspond au seul moment où l'écran
l'envoie (juste après la création, `App.jsx`) ; la condition est aussi dans l'écriture.

### L'écran secondaire d'annulation annonçait ce qui n'avait pas lieu

**Corrigé le 01/10/2026** (audit des écrans). `CancellationScreen` (`src/components/payment.jsx`,
adresse `/cancellation`, aussi présent dans l'onglet « Test » du back-office) — l'annulation
courante passe, elle, par la fiche de la prestation (`handleCancel`, `client-screens.jsx`), qui
lit déjà la réponse du serveur. Ce second écran :

- **ne lisait pas la réponse** de `cancel_client` (`catch { /* ignore */ }`) et enchaînait comme
  si l'annulation avait réussi, même refusée ou sans prestation à annuler ;
- proposait ensuite un **« Remplaçant automatique »** : choisir un prestataire n'appelait rien,
  mais l'écran affichait « Remplaçant confirmé ! X prendra en charge votre prestation » — sur une
  prestation qui venait d'être annulée ;
- annonçait sinon un remboursement **intégral** « sous 3-5 jours », alors que les frais de
  service sont retenus.

Il lit désormais la réponse (erreur affichée telle que le serveur la donne), l'étape de
remplacement est retirée, et l'écran final dit ce qui se passe : montant de la prestation
remboursé, frais de service dus, délai selon la banque.

### Prestataire : un échec de chargement ne se fait plus passer pour une liste vide

**Corrigé le 01/10/2026** (audit des écrans, `e2e/57`). `loadPending` (`presta-screens.jsx`)
avalait l'échec de `my_missions` (`catch { /* ignore */ }`, réponse non vérifiée) : la liste
restait vide et l'écran disait « Aucune prestation en cours » — le prestataire manquait des
demandes en attente sans le savoir. L'échec affiche désormais « Vos prestations n'ont pas pu
être chargées » avec un bouton « Réessayer », et l'état vide n'est plus montré dans ce cas.

### Textes de l'application alignés sur ce qui se passe réellement

**01/10/2026** (audit des écrans) :

- **Prestation « à réassigner »** (`needs_replacement`, `client-screens.jsx`) : l'écran disait
  « Vous avez été intégralement remboursé » et « le paiement est à refaire » quand un
  prestataire se positionne. Faux sur les deux points : dans cet état le paiement est
  **conservé** (`stripe-webhook.js`), et la prestation est annulée et intégralement remboursée à
  son début si personne ne la reprend (tâche planifiée). Et personne ne peut s'y positionner :
  `candidater` et `list_open` ne connaissent que les demandes `open`. Le texte dit désormais ce
  qui se passe. Ce chemin est d'ailleurs **dormant** — le webhook ne reçoit pas l'événement.
- **Deux résumés de l'annulation par le prestataire** (fenêtre « Politique d'annulation » du
  contrat et article 7 du résumé des conditions) promettaient qu'« ALANE recherche un
  prestataire remplaçant » : ni les CGPS (art. 8.2) ni le code (`presta_cancel` : annulation et
  remboursement intégral, décision du 30/09/2026) ne le font. Alignés sur l'article 8.2.
- **FAQ prestataire** : « versée sur votre IBAN après validation… sous 3 à 5 jours ouvrés »
  devient le délai réel — 48 h après la fin de la prestation, puis 2 à 7 jours ouvrés selon la
  banque (CGPS art. 7.2).

Ces résumés ont été remplacés le même jour par un renvoi aux CGPS (voir « Les contrats ne recopient plus les CGPS »).

### « Prestation supplémentaire », jamais « heures supplémentaires »

**22/12/2026, demande d'Alexandre.** « Heures supplémentaires » est le vocabulaire du salariat
(Code du travail) : c'est un indice de subordination de plus, lu par un client, un prestataire,
un contrôleur URSSAF ou un juge. Tout texte affiché, notifié ou envoyé dit désormais « prestation
supplémentaire » — boutons et fenêtres des écrans client et prestataire, les deux FAQ,
notifications, e-mail au prestataire, messages d'erreur, libellé du paiement Stripe et nature du
journal comptable. Les noms internes (`heures_supp`, `extra_hours_*`), les commentaires et les
journaux du serveur ne changent pas. `src/tests/prestation-supplementaire.test.js` le vérifie.
**Reste** : l'article 6.2 des CGPS (« Lorsque le Client demande des heures supplémentaires… »),
à modifier avec la prochaine version des CGPS, déjà en relecture chez l'avocate.

### Vocabulaire du salariat : la suite (22/12/2026)

Relecture de tous les textes lus par les utilisateurs, après les remarques de l'avocate. Une
plateforme est jugée sur son fonctionnement réel, et ses propres textes peuvent être produits
contre elle. Corrigé :
- **une menace de sanction** — le rappel envoyé la veille au prestataire lui demandait d'arriver
  « au moins 10 minutes avant » et ajoutait « un retard impacte votre note et peut limiter votre
  accès aux prochaines prestations ». C'était faux (aucun retard ne touche le classement ni
  l'accès), et c'est précisément le pouvoir de sanction que retient la jurisprudence
  (Take Eat Easy, Uber). Il dit désormais : « pour être sur place à l'heure convenue avec le client » ;
- **« pointage »** (badge du prestataire, notification, SMS, message d'erreur) devient « arrivée
  non signalée » / « signaler son arrivée » ;
- **« Poste »** (rappel de la veille, confirmation de réservation) devient « Prestation » ;
  **« mission »** (titres d'e-mail, contrat affiché, messages) devient « prestation » ;
- **« Candidats » / « candidatures reçues »** (demande diffusée) deviennent « Propositions » ;
- un e-mail interne au support listait « avertissement, exclusion » : « la suite prévue par les CGPS ».

Signalé sans le changer : le métier « Serveur banquet / extra » (le mot « extra » est déconseillé) —
son libellé est enregistré dans les profils et les prestations, le renommer demande une reprise
des données. `src/tests/vocabulaire-salariat.test.js` refuse le retour de ces formules.

### « Prix total affiché avant paiement »

**21/12/2026, décision d'Alexandre.** Le bandeau en haut de chaque page disait « Prix affiché =
Prix réel ». Or la liste montre un tarif horaire, auquel la réservation ajoute les frais de
service : seul le total affiché avant le paiement est le prix payé. Le bandeau, la page
d'accueil, la connexion client et le conseil de réservation (`ui.jsx`) disent désormais « prix
total affiché avant paiement ». Le bandeau dit simplement « ALANE · Prix total affiché avant paiement » :
avec « Tarif transparent », il passait sur deux lignes sur téléphone. Le 22/12/2026, la carte « Prix affiché = prix payé »
et la phrase « nous affichons le vrai prix » de la page d'accueil, ainsi que le message de
parrainage, ont suivi. Les écrans d'abonnement des prestataires gardent « prix affiché =
prix réel » : un abonnement coûte exactement son prix. Le texte du bandeau sert aussi de repère
de chargement à la recette (`ouvrir()` de `e2e/parcours.js`) : les deux changent ensemble.
`src/tests/bandeau-prix-total.test.js` le vérifie.

### FAQ client : aucune promesse contre la requalification

**21/12/2026, sur l'avis d'une avocate transmis par Alexandre.** Deux réponses de la FAQ client
promettaient une sécurité juridique : « Puis-je recourir à un auto-entrepreneur **sans risque
juridique** ? — Oui, dans le cadre d'ALANE » et « **Trois éléments vous protègent** » (le contrat,
la liberté de clientèle, la vérification URSSAF). Or la présomption de non-salariat (art. L. 8221-6
du Code du travail) se renverse sur les conditions réelles d'exécution ; un contrat ne décrète pas
l'indépendance, plusieurs clients ou une attestation de vigilance n'écartent pas la subordination ;
et ces textes pourraient être produits contre ALANE (prestataire, client, URSSAF, pratique
commerciale trompeuse). Elles deviennent « Quelles précautions prendre… » et « Comment préserver
l'indépendance du prestataire ? » : présomption réfragable, outils d'ALANE sans garantie, critères
du juge (direction, contrôle, sanction), précautions concrètes, et rappel du prêt illicite de
main-d'œuvre et du marchandage. `src/tests/faq-requalification-prudente.test.js` refuse le retour
des anciennes formules. Le 22/12/2026, la consigne « assurez les conditions de santé et de
sécurité de son intervention dans vos locaux » est retirée de la liste des précautions : dire
au client qu'il prend en charge la sécurité du prestataire chez lui est un indice de salariat. **Reste à décider par Alexandre** : l'article 4 des CGPS affirme encore
« il n'existe aucun lien de subordination entre les parties ».

### Back-office : gestes d'argent et envois de masse confirmés

**Décision D6 d'Alexandre, 14/10/2026** (`src/tests/backoffice-confirmations.test.js`, `e2e/93`). Chaque
geste d'argent et chaque envoi à un groupe passe par une confirmation qui dit **combien** et **à qui**,
et « Annuler » y arrête tout :

| Geste | Avant | Désormais |
|---|---|---|
| Ajustement du cashback (`adjust_cashback`) | parti au premier clic ; un refus ne s'affichait pas | montant, client et solde avant → après ; un retrait au-delà du solde est refusé ; le refus du serveur s'affiche ; le serveur rend le nouveau solde (`solde`) |
| Annulation d'une prestation payée (`cancel_mission`) | « Rembourser le client en même temps ? » : répondre **Annuler** annulait quand même la prestation, **sans rembourser** | une seule question, « annuler et rembourser intégralement {client} ({montant}) ? » ; « Annuler » ne fait rien |
| Remboursement manuel (`manual_refund`) | seul le motif était demandé | montant et client confirmés, puis le motif |
| Notification à tous (`broadcast_notification`), communication aux prestataires (`send_global_comm`) | partaient au premier clic | confirmation sur la cible ; l'envoi ne se rattrape pas |

L'e-mail à tous les inscrits (`send_info_mail`) confirmait déjà le nombre exact de destinataires.
**Le motif d'une annulation s'ajoute au message** envoyé au client et au prestataire (« Motif : … ») :
il le remplaçait, et le client perdait l'annonce de son remboursement sous 5 à 10 jours.

### Back-office, onglet Support : suppression confirmée, envoi expliqué

**01/10/2026** (audit des écrans, `e2e/58`). « Supprimer » effaçait un ticket — et le message du
client — en un geste, sans confirmation, juste à côté de « Marquer résolu » : il demande
désormais confirmation, comme la suppression d'un avis. Et les boutons « Répondre » restaient
grisés sans explication tant que la case était vide (signalé par Alexandre) : une phrase
l'indique sous les boutons.

### Dénouer un litige — proposition, opposition, accord

**Réécrit le 16/08/2026.** Jusque-là, le backoffice tranchait seul : `resolve_dispute`,
`release_dispute` et `refund_dispute` remboursaient ou validaient dans la seconde, sans que
le client ni le prestataire aient été consultés, et sans qu'aucun des deux puisse s'y opposer.
Un remboursement Stripe partait immédiatement.

Le texte disait déjà autre chose — une « proposition sans caractère contraignant » — puis se
contredisait quelques lignes plus loin en autorisant ALANE à « donner instruction de verser,
de rembourser ou de maintenir les fonds indisponibles ». C'est un pouvoir de décision sur des
fonds qui ne lui appartiennent pas, et c'est précisément ce qu'un examen prudentiel regarde
en premier.

**L'article 17.1 ne connaît plus que trois causes de déblocage :**

| Cause | Qui la constate | Où c'est outillé |
|---|---|---|
| Accord des parties | La proposition notifiée, sans opposition dans les 48 h | `proposer_resolution` puis le traitement automatique |
| Procédures de l'établissement de paiement | Stripe (rétrofacturation, opposition, fraude) | `executer_decision` avec `cause: "psp"` |
| Décision de justice ou d'une autorité | Le juge | `executer_decision` avec `cause: "justice"` |

**Un seul dénouement par litige** (relecture du 11/11/2026). `executer_decision` prend, avant
tout mouvement d'argent, le même verrou que l'accord tacite de la tâche planifiée : écrire
`resolution_executee_cause` sur un litige encore `disputed` dont la cause est vide. Verrou déjà
pris (accord tacite en cours, double clic) : rien n'est exécuté (409) ; exécution en échec **sans
qu'aucun argent ait bougé** : il est relâché. Sans lui, une décision et un accord tacite pouvaient
dénouer le même litige deux fois — client remboursé **et** prestataire payé. Un échec **après** le
remboursement (clôture non écrite) ou une coupure pendant celui-ci renvoie `argentParti` : le
verrou est alors gardé, ici comme dans la tâche planifiée — relâché, il laissait la tâche exécuter
ensuite la proposition en attente (relecture du 12/11/2026). Il est marqué
`<cause>_a_reprendre`, et **seul un remboursement** peut le reprendre : `executerResolution()`
retrouve le remboursement déjà fait à son étiquette et termine la clôture, sans rien rendre deux
fois. Côté back-office, relancer « rembourser le client » avec la **même cause** (le message
d'erreur le dit) — un accord tacite bloqué n'y est pas repris : il aurait été annoncé aux parties
comme une décision de justice. Limite connue : si la tâche planifiée échoue à chaque passage
(paiement contesté chez Stripe, par exemple), l'accord tacite reste bloqué — le message du
back-office le dit, c'est un cas pour la maintenance (essai de reprise par le back-office retiré
le 13/11/2026 : une vraie décision de justice pouvait y être convertie en silence) ; côté tâche planifiée, un accord tacite de remboursement est repris
au passage suivant, toute autre résolution attend une décision. Une reprise qui échoue à son tour
**rend au verrou sa valeur d'avant** (« à reprendre ») : relâché à vide, il effaçait la trace du
remboursement déjà fait, et une décision de verser pouvait passer ensuite (13/11/2026, après-midi).
Cette valeur se lit sur l'**écriture** qui prend le verrou — d'abord « à reprendre », puis vide —,
jamais sur une lecture antérieure : un double clic pouvait marquer « à reprendre » entre les deux.
Un verrou déjà pris répond en disant quoi faire : la cause à choisir pour terminer un remboursement
déjà fait, ou que la tâche planifiée terminera un accord tacite. La décision du back-office est journalisée même dans ce cas, avec sa
justification. Verrouillé sans issue, le litige ne se dénouait plus (relecture du 13/11/2026).

Le parcours normal, celui de l'accord :

1. **`proposer_resolution`** (backoffice) enregistre la proposition, son motif obligatoire,
   la date de notification et l'échéance à +48 h. **Aucun euro ne bouge.** Le client et le
   prestataire reçoivent le *même* texte : la proposition, son motif, la date limite et le
   moyen de s'y opposer. C'est cette notification qui fait courir le délai.
2. **`accepter_resolution`** (`api/missions.js`, client ou prestataire) enregistre une
   acceptation expresse. Elle est **définitive** : on ne s'oppose pas à ce qu'on a accepté,
   sans quoi l'acceptation ne vaudrait rien. Une seule acceptation ne dénoue rien ; quand les
   deux parties ont accepté, l'échéance est ramenée à maintenant et l'exécution suit le chemin
   ordinaire. Ajoutée le 21/08/2026 — jusque-là, celui qui était d'accord attendait deux jours
   un dénouement que les deux parties souhaitaient, et l'écran, avec son unique bouton rouge,
   poussait au conflit. Un accord exprès est en outre bien plus solide à produire qu'un
   silence.
3. **`opposer_resolution`** (`api/missions.js`, client ou prestataire) enregistre une
   opposition. Elle n'a pas à être motivée, et **l'opposition d'une seule des deux parties
   suffit** à faire obstacle au déblocage. L'écriture est atomique
   (`resolution_opposition_at=is.null` en filtre) : deux oppositions simultanées ne se
   marchent pas dessus.
4. **À l'échéance, sans opposition**, le traitement des versements exécute la proposition —
   `verser_prestataire` remet `payout_status` à `pending`, `rembourser_client` rembourse via
   Stripe puis clôt. Le verrou d'exécution porte sur `resolution_executee_cause`, non sur
   `status` : inventer un statut intermédiaire aurait supposé de toucher à la contrainte de
   `missions.status`, et un statut inconnu du reste du code aurait fait disparaître la
   prestation de tous les écrans.

En cas d'opposition, **rien ne se débloque**. Les fonds restent chez Stripe et le différend
se poursuit entre les parties, par la médiation ou par les voies judiciaires.

**Où vit un litige à l'écran** (21/08/2026) : un litige en cours n'est pas de l'histoire, c'est
un dossier ouvert dont le délai de 48 h court. Il était pourtant rangé dans l'onglet
« Historique » du prestataire, parmi les affaires classées. Il vit désormais en tête de
l'onglet « Prestations », et rejoint l'historique une fois dénoué. Côté client, il est épinglé
en tête de liste quel que soit l'onglet — un dossier ouvert ne doit pas dépendre du filtre
choisi.

**`closed` manquait aux deux écrans.** C'est l'état d'une prestation dont le litige s'est
dénoué par un remboursement, et celui d'une prestation clôturée depuis le back-office. Elle
disparaissait de l'historique du prestataire et de l'onglet « Terminées » du client : ni l'un
ni l'autre ne pouvait plus la retrouver.

**Le routage des notifications de litige** (corrigé le 21/08/2026) : elles portaient
`type: "system"` sans référence, et le routeur de l'écran des notifications envoyait alors le
client vers l'écran de **recherche**. On touchait « Proposition de résolution » et on
atterrissait sur la liste des prestataires. Elles portent désormais `type: "mission"` et
`ref_id` = l'identifiant de la prestation, ce qui ouvre la prestation concernée — là où vit le
bloc de proposition. `type: "system"` reste réservé au chat, où `ref_id` désigne un
utilisateur ; une notification système sans référence ne déplace plus personne.

**Le bouton d'opposition est la contrepartie indispensable du délai.** Sans moyen visible de
s'y opposer, l'absence d'opposition ne vaudrait pas accord et la « proposition » resterait
une décision d'ALANE sous un autre nom. Il vit dans `BlocPropositionResolution`
(`src/components/ui.jsx`), partagé entre le client et le prestataire : les deux ont
exactement le même droit, et un bloc recopié finit par diverger — c'est déjà arrivé quatre
fois sur les CGPS.

Corrigé au passage : `disputed` était absent de la liste des prestations du prestataire. Une
prestation contestée disparaissait de son écran — il ne voyait ni le litige, ni la
proposition qu'il avait 48 h pour contester. Un droit qu'on ne voit pas ne s'exerce pas.

Les actions du dénouement ne vivent plus qu'à **un seul endroit**, l'écran « Litiges » du
backoffice. Le gestionnaire de prestations les proposait aussi, en double, avec des libellés
et un comportement déjà divergents.

**Tranché le 16/08/2026 — le remboursement d'un litige ne porte pas sur les frais de
service.** Il portait auparavant sur l'intégralité du `payment_intent`, ce qui faisait une
troisième règle, différente de celle des annulations et de celle des CGPS. `montantRemboursable()`
(`api/_resolution.js`) déduit les frais de `montant_total` via `montantsDeCloture` — les frais
ne sont donc jamais recalculés depuis la grille tarifaire, qui a déjà divergé par le passé.

**Ajouté le 21/08/2026 — le remboursement peut être PARTIEL.** L'écran n'offrait que deux
issues, tout rendre ou ne rien rendre, alors que la plupart des litiges réels sont partiels :
deux heures sur trois faites, une partie du travail à refaire. `proposer_resolution` accepte
donc un champ `montant` facultatif, enregistré dans `missions.resolution_montant` ; laissé
vide, le comportement est inchangé. Le montant saisi est plafonné deux fois — à
`montant_total` au moment de la proposition, puis à ce que la carte a réellement supporté par
`plafonnerRemboursement()` au moment de l'exécution, cashback déduit. Il est repris dans la
notification envoyée aux deux parties : sans lui, l'opposition se déciderait à l'aveugle.

Le montant par défaut **n'est pas recalculé dans le navigateur** : les frais de service se
calculent côté serveur, et une deuxième formule dans le front finirait par diverger. Le champ
est donc laissé vide par défaut, et son absence signifie « remboursement par défaut ».

Quand les frais ne sont pas établissables — `montant_total` absent, tarif ou durée manquants —
la fonction renvoie `null` et l'appelant rembourse la **totalité**. À défaut de savoir ce qui
est dû, on ne retient rien au consommateur.

Le montant retenu est annoncé dans la proposition et dans la notification de clôture. Le taire
ferait découvrir l'écart sur le relevé bancaire, ce qui rouvre le litige qu'on vient de fermer.

**Ce qui a déjà été rendu ne se rend pas deux fois** (étude d'octobre 2026, `e2e/80`,
`litige-deja-rendu.test.js`). Une partie du prix peut avoir été rendue avant le litige — heure de
retard d'un décalage refusé, heures plafonnées à la validation, journée écourtée. Le dénouement
« rembourser le client » l'ignorait. Constaté en recette (8 h à 13 €, 110,98 € payés, une heure de
retard) : avant la validation, il demandait le prix entier, Stripe le plafonnait à ce qui restait —
frais compris —, et le « reliquat » calculé sur le prix entier était versé au prestataire (110,98 €
rendus **et** 6,02 € versés) ; après la validation, `montant_total` ayant été ramené au dû, les frais
n'étaient plus reconnus et partaient avec le reste. `soldeDuLitige()` (`api/_resolution.js`) part
désormais de ce que le client a **encore** réglé : clôturée (`payout_amount` figé), `montant_total`
(le dû, déjà net) et des frais égaux à `montant_total − payout_amount` ; pas encore, le prix payé
moins ce que Stripe a déjà rendu sur le paiement, relu avant d'exécuter (illisible : rien n'est
exécuté). Le partage avec le prestataire (`resteAuPrestataire()`) part de la même base.

**Relance des litiges sans décision** (23/12/2026, `api/_litiges.js`). Une fois une décision
proposée, tout est automatique ; mais rien n'obligeait à en proposer une, et un litige oublié gardait
le paiement bloqué sans limite. Chaque jour (tâche `documents`, 7 h UTC), l'administration reçoit
la liste des litiges qui attendent une décision depuis plus de **48 h** — sans proposition, ou
proposition frappée d'opposition — signalés 🔴 au-delà des **72 h** promises au client. La relance
ne tranche jamais. La date d'ouverture est écrite dans `bo_logs` (action `litige_ouvert`) par
`dispute` ; pour un litige plus ancien, la fin prévue de la prestation la remplace, et l'e-mail le dit.

### Une prestation faite ne s'annule plus

**Corrigé le 21/08/2026.** `presta_cancel` ne filtrait que sur le statut — `assigned` ou
`pending_acceptance`. Or une prestation reste `assigned` jusqu'à la validation du **client**,
c'est-à-dire bien après que le travail a été exécuté et confirmé par le prestataire.

Le bouton « Annuler la prestation » restait donc affiché sous « Validé — en attente client ».
L'utiliser remboursait intégralement un client qui avait reçu son service, et privait le
prestataire de son dû. Moins une possibilité qu'un piège.

Deux refus, aux deux moments où la question ne se pose plus : `validation_prestataire` est
vrai, ou `finPrestationMs` est dépassée. La borne est la même que celle du pointage et des
heures supplémentaires, pour que les trois ne divergent pas.

Le bouton est masqué **et** le serveur refuse : masquer ne protège de rien si l'action reste
possible par un autre chemin.

### Se faire remplacer

Un prestataire empêché a deux issues : annuler, ou **se faire remplacer** par un confrère
indépendant (CGPS art. 9). La seconde n'existait que dans le texte des CGPS jusqu'au
06/08/2026 — un droit écrit mais jamais exerçable se lit, devant un contrôle, comme de
l'habillage contractuel. C'est aussi l'indice d'indépendance le plus net : un salarié ne
peut jamais envoyer quelqu'un à sa place, parce que son contrat porte sur sa personne.

Quatre actions de `api/missions.js` :

| Action | Appelant | Rôle |
|---|---|---|
| `remplacants_possibles` | prestataire assigné | Liste **fermée** de confrères éligibles — il choisit dedans, il ne saisit pas d'identifiant |
| `proposer_remplacant` | prestataire assigné | Ouvre la demande, notifie le remplaçant **et** le client |
| `repondre_remplacement` | client **ou** remplaçant | Accord ou refus. Le rôle découle de l'identité de l'appelant, jamais du corps de la requête |
| `annuler_remplacement` | prestataire sortant | Retire sa demande |
| `mes_remplacements` | les trois | Demandes ouvertes le concernant |

**Les deux accords sont requis.** Le remplaçant est indépendant : il ne peut pas être
volontaire d'office. Le client reçoit quelqu'un chez lui, ou chez son propre client : son
accord préalable a été retenu comme condition. Tant qu'il en manque un, le sortant reste
titulaire et engagé — un refus n'annule rien, il laisse la prestation à son titulaire.

Contraintes appliquées par le serveur, jamais par le navigateur : le remplaçant est
recalculé éligible au moment de la demande (`candidatsPourMission`) puis revérifié libre au
moment de la bascule, le premier accord pouvant dater de plusieurs heures ; la demande doit
arriver **au moins 2 h avant le début**, sinon le client n'a aucun délai réel pour se
prononcer ; une prestation déjà commencée ne change plus de titulaire.

L'exécution se réduit à basculer `missions.prestataire_id`. Le virement de fin de prestation
lit ce champ : le remplaçant est payé de ce qu'il a réellement fait et facture en son nom,
ce qui est aussi ce qu'attend l'URSSAF. Aucun code de paiement n'a été modifié.

Une annulation par le prestataire (`presta_cancel`) clôt toute demande encore ouverte : sans
cela, le client pourrait accepter un remplaçant pour une prestation qui n'existe plus.

### Paiement

Le client paie via Stripe ; l'application rattache aussitôt le paiement à la prestation
(`assign_after_payment`, ou `affecter_tiers` chez un tiers), qui passe en `pending_acceptance`
jusqu'à la réponse du prestataire. Le webhook n'y prend aucune part : `payment_intent.succeeded`
n'est pas abonné (voir « Le webhook Stripe »). Ce paragraphe disait le contraire jusqu'au
13/10/2026. À la validation finale, le versement du prestataire est programmé (48 h) et le cashback
client est crédité.

#### Le versement au prestataire

Le virement ne part **pas** à la validation. La clôture — quel que soit son chemin — se
contente d'inscrire sur la prestation :

| Colonne | Contenu |
|---|---|
| `payout_status` | `pending` |
| `payout_amount` | le montant exact dû, **figé** |
| `payout_due_at` | fin effective de la prestation + 48 h |

`api/cron-reset-monthly.js` repasse **toutes les deux heures** (route `?action=reminders`) et
émet les virements dont l'échéance est atteinte, à la seule condition que la prestation soit
toujours `completed` — un litige la fait passer en `disputed` et l'exclut d'office. Le verrou
est atomique (`pending` → `processing` avant l'appel Stripe) et la clé d'idempotence
`payout-<id>` interdit tout double virement.

Juste avant d'émettre, le paiement de la réservation est relu chez Stripe
(`paiementRembourseEnEntier()`, `api/_virement.js`, 24/12/2026) : **remboursé en entier**, le
virement ne part pas et le versement passe en `held`, sans motif (« Retenu, sans motif
enregistré » au back-office), avec une alerte dans le journal. Un remboursement fait à la main
dans le tableau de bord Stripe ne prévenait personne, et le prestataire était payé sur de
l'argent déjà rendu au client. Un remboursement **partiel** ne bloque rien (décalage, journée
non assurée : déjà comptés dans le montant) ; un paiement illisible non plus. Levé au
back-office, le versement **part** au passage suivant : la retenue est journalisée
(`bo_logs`, `retenue_paiement_rembourse`) et une levée (`lever_retenue`) postérieure vaut décision
de l'administrateur — la levée est journalisée **avant** d'être appliquée, et refusée (503) si le
journal ne s'écrit pas (31/12/2026) ; si la levée elle-même échoue ensuite (retenue introuvable,
écriture refusée), `lever_retenue_sans_effet` la contredit et elle ne compte pas (01/01/2027) —
chaque contre-écriture n'annule que la levée qui la précède : un second clic sur une retenue déjà
levée ne fait pas oublier la levée réussie (02/01/2027) (`retenueLeveeApresControle()`, `cron-reset-monthly.js`). Jusqu'au 30/12/2026,
le même remboursement était retrouvé et le versement retenu de nouveau, sans fin — le
prestataire, prévenu d'un virement, n'était jamais payé. Sur une réservation réglée en partie
en cashback (`cashback_applique > 0`), la carte n'a porté qu'une part du prix : un remboursement
légitime plafonné à ce qu'elle a payé peut la vider alors qu'une part reste due (relecture du
25/12/2026). Seul y échappe alors un remboursement d'ALANE **qui laisse une
part due au prestataire** (`laisseUnePartDue()` : litige tranché `resolution-…`, journée non assurée
`absence-…`, arrêt en cours `arret-…`, heures non faites après un décalage `motif=heures_non_faites`).
Tout autre remboursement retient le versement : fait à la main dans Stripe, ou remboursement
complet d'ALANE (back-office, annulation) — après lui, rien n'est dû (relecture du 28/12/2026 ; du
26 au 28/12, tout remboursement étiqueté était écarté, y compris le remboursement complet du
back-office). Chaque remboursement créé par ALANE porte `metadata[alane_operation]` (un test le
vérifie sur tout `api/`), et seuls comptent les remboursements réussis ou en cours. **Deux appels
qui partagent une clé d'idempotence envoient exactement le même corps** — sinon Stripe refuse le
second (`idempotency_error`) : `refund-heures-supp-…` porte `heures-supp`, `refund-nonhonoree-…`
porte `remboursement-non-honoree`, sur tous leurs chemins (testé). **Rembourser se fait depuis le
back-office d'ALANE, jamais depuis Stripe.**

#### Retenue (art. 7.4) et sommes dues (art. 8B.3)

Ces deux articles décrivaient des mécanismes que rien n'exécutait. Outillés le 14/08/2026.

**Retenue** — un cinquième état du versement, `held`. Il sort la prestation du traitement
automatique sans la marquer en échec : un `failed` signifie « Stripe a refusé », pas « ALANE
a décidé de retenir ». Le motif est pris dans l'énumération limitative de l'article
(`missions_payout_hold_reason_check`) : une retenue pour un motif non prévu au contrat serait
une retenue sans fondement. La notification écrite au prestataire — motif et montant — part
avec la retenue, parce que l'article en fait une condition et non une politesse. La retenue
se lève d'elle-même à `payout_hold_until` (90 jours au plus), sans qu'un humain ait à y penser.

**Sommes dues** — `creances_prestataires`, avec `compensations_versements` en journal. Créées
depuis l'écran Versements du back-office (`creer_creance`), notifiées au prestataire (notification
et e-mail) et visibles dans son onglet Revenus. **Aucune compensation n'est faite sur les
versements** : depuis le 06/10/2026, l'article 8B.3 des CGPS l'interdit sans l'accord exprès et
écrit du prestataire (montant, échéancier, révocable). Le calcul de `api/_creances.js` (moitié de
chaque versement au plus) date de l'ancienne rédaction et **n'est appelé par aucun traitement** —
c'est conforme ; ne pas le brancher sans recueillir cet accord. Jusqu'au 13/10/2026, la
notification et l'e-mail de la créance annonçaient pourtant une retenue de la moitié de chaque
versement, contre le contrat et contre l'écran du prestataire, qui disait l'inverse : alignés sur
l'article (étude du 13/10/2026).

> **À savoir** : une somme due **active ou contestée** bloque la suppression du compte
> (`creancesOuvertes()`, 14/10/2026). Et depuis la migration
> `2026-10-14_conserver_creances_et_rechargements_apres_suppression` (**appliquée en recette et en
> production le 14/10/2026**, vérifiée des deux côtés), `creances_prestataires.prestataire_id` est en
> `ON DELETE SET NULL` (et non plus `CASCADE`) :
> une créance réglée survit au compte, sans lien vers lui. Même règle pour
> `wallet_topups.user_id`. Avant, la suppression effaçait la dette et le registre. Éprouvé par
> `e2e/83` et `e2e/84`.

**Une contestation bancaire retient le versement** (décision d'Alexandre du 30/09/2026, CGPS
art. 7.4). À la réception de `charge.dispute.created`, `stripe-webhook.js` passe un versement
encore à venir (`pending` ou `failed`) en `held`, motif `opposition_bancaire`, quatre-vingt-dix
jours au plus, et prévient le prestataire — les deux conditions de l'article. Sans cela, une
contestation arrivée pendant les 48 h laissait partir le virement alors que la banque reprenait
l'argent au client. Un versement déjà parti n'est pas touché. Si la contestation est gagnée, le
webhook lève lui-même la retenue (voir « Issue de l'opposition ») — sauf une retenue convertie,
qui retrouve son ancien motif : ne pas la lever à la main dans Versements. **Un versement déjà retenu pour un autre motif** (réclamation…)
n'était pas marqué : la levée de cette retenue, ou son terme, payait le prestataire pendant la
contestation. Depuis le 18/11/2026, le motif devient `opposition_bancaire`, au terme le plus
tardif des deux. Depuis le 19/11/2026, l'ancienne retenue est d'abord **tracée** (`bo_logs`,
action `retenue_convertie_opposition`, motif et terme précédents dans `details`) — sans trace,
rien n'est converti et le ticket le signale —, la conversion porte sur la retenue lue, le
prestataire est prévenu du nouveau motif et du nouveau terme, et une **opposition gagnée rétablit
l'ancien motif et son terme** au lieu de libérer le versement : elle ne tranche pas ce motif-là. Le 20/11/2026 : la trace porte l'instant de la conversion
(`details.conversion_at`, égal au `payout_hold_at` qu'elle écrit — pour une trace du 19/11
écrite sans lui, sa date d'écriture, à moins de 30 secondes de ce `payout_hold_at`, dans un sens
ou dans l'autre — l'heure du serveur, lue avant la trace, la précède presque toujours, 22/11/2026) et n'est
rétablie que pour **cette** retenue — une trace d'une conversion plus ancienne, levée depuis, ne ressuscite plus son
motif ; le prestataire est prévenu du rétablissement ; un même événement livré deux fois ne lève
plus d'alerte « à convertir à la main » ; et le courriel à l'administrateur dit de ne pas lever la
retenue convertie à la main.

**Contestation reçue avant la clôture** (décision d'Alexandre du 01/10/2026) : il n'existe pas
encore de versement à retenir. Le webhook **inscrit** la retenue (`payout_hold_reason`,
`payout_hold_at`, `payout_hold_until`, `payout_status` laissé vide), et c'est le traitement des
versements — seul endroit d'où part un virement — qui la fait jouer : à l'échéance, le versement
passe en `held` au lieu d'être émis, et le prestataire est prévenu. Quelle que soit la clôture
(client, validation automatique, « Valider de force », litige), aucune ne peut l'oublier. Passé
son terme de 90 jours, elle ne retient plus rien. Éprouvé par `e2e/40` et
`contestation-bancaire.test.js`.

**Issue de l'opposition** (relecture du 23/10/2026, CGPS art. 7.4 : la retenue « se prolonge
jusqu'à l'issue » d'une opposition bancaire). À `charge.dispute.closed`, le webhook lève la
retenue si l'opposition est **gagnée** (`won`, `warning_closed` : versement remis en `pending`,
prestataire prévenu — sauf retenue convertie, qui retrouve son ancien motif, voir plus haut) ; si elle est **perdue** (`lost`), il vide `payout_hold_until` : la
retenue garde son motif, n'a plus de terme, et plus rien ne la lève seul — ni la levée d'office
des 90 jours (`payout_hold_until=lte.`), ni le traitement des versements, qui retient une
retenue sans terme. L'administrateur est prévenu par courriel ; le back-office décide
(« Lever la retenue », ou recouvrement selon l'article 9B). La prestation est retrouvée par le
paiement de la réservation **ou** celui d'une prolongation (`extra_hours_payment_intent`), à
l'ouverture comme à l'issue. Sont visés les versements pas encore partis : vides (retenue inscrite avant la
clôture), en attente, retenus ou en échec — `payout_status=not.in.(…)` écartait le vide, NULL
n'étant jamais « hors liste » en SQL (24/10/2026). Une opposition gagnée ne lève la retenue que si
l'**autre** paiement de la prestation n'a pas d'opposition ouverte **ou perdue** (`oppositionBloquante()`,
25/10/2026 : une opposition perdue comptait comme close). Chaque écriture vise la prestation **dans
l'état lu** et vérifie qu'elle a écrit ; sinon 500, et Stripe réémet. Les oppositions de **ce même** paiement sont
aussi consultées (26/10/2026), et une retenue maintenue parce qu'une autre opposition reste ouverte ou
perdue perd son terme : les 90 jours posés par la première pouvaient échoir avant l'issue. Des
oppositions **illisibles** chez Stripe ne tranchent plus rien : 500, et Stripe réémet — comptées
« bloquantes », elles effaçaient le terme de la retenue sur une simple panne, et plus rien ne la
levait (27/10/2026). Seulement sur une panne passagère (429, 5xx, réseau) : un refus durable (clé
absente ou révoquée, 401) garde la retenue sans terme — réémettre sans fin ferait désactiver le
webhook, paiements compris (28/10/2026) — et **l'équipe est prévenue par courriel** (`ADMIN_EMAIL`),
puisque rien ne lèvera cette retenue seul (29/10/2026). Côté
traitement des versements, le passage en « retenu » exige que le motif soit toujours là. Une
retenue sans terme n'annonce plus de date au prestataire (« 1 janvier 1970 »). `src/tests/api/contestation-bancaire.test.js`.

**Abonnement chez Stripe** : `charge.dispute.created` et `charge.dispute.closed` ont été ajoutés
au point de terminaison `/api/stripe-webhook` par Alexandre le 23/10/2026, en mode test et en mode
réel (relu en mode test le même jour). Jusque-là, toute la retenue sur opposition était dormante.

**Abonnement dont le renouvellement échoue** : retour au gratuit tout de suite, sans attendre la
fin des nouvelles tentatives de Stripe, et retour de la formule dès qu'un paiement aboutit
(décision d'Alexandre du 30/09/2026). La notification le dit ; elle annonçait « pour conserver
votre accès » un accès déjà retiré.
L'abonnement en impayé **garde sa référence** (`stripe_subscription_id`, étude d'octobre 2026,
`abonnement-reference.test.js`) : le webhook l'effaçait dès l'impayé, que Stripe continue pourtant de
relancer, et ne la rétablissait pas au paiement suivant. Le prestataire redevenait abonné sans
référence : supprimer son compte ne résiliait plus l'abonnement (prélevé ensuite chaque mois),
changer de formule en ouvrait un second, « Résilier » répondait « aucun abonnement ».
`ecritureAbonnement()` (`api/stripe-webhook.js`) ne l'efface que sur un abonnement mort (supprimé,
`canceled`, `incomplete_expired`) et la réinscrit quand il redevient actif. Aucun profil de production
n'était dans ce cas (lecture seule, 14/10/2026).

**Un refus de virement n'est plus définitif d'office** (30/09/2026). Le virement puise dans le
solde *disponible* d'ALANE, où un paiement par carte n'entre qu'après quelques jours : à 48 h, un
refus `balance_insufficient` est probable. Il passait le versement en `failed` pour toujours, sans
réessai ni bouton. Un refus passager (`refusPassager()` : solde insuffisant, limite de débit, panne)
remet désormais le versement en `pending` pour le passage suivant ; tout autre refus le laisse en
`failed`, et le bouton **Relancer** de l'écran Versements (`relancer_versement`) le remet en attente
une fois la cause réglée.

**Chaque essai a sa propre clé d'idempotence** (`api/_virement.js`, relecture du 01/10/2026).
La clé était fixe, `payout-{mission}` : Stripe conserve 24 h la réponse d'une clé, **erreur
comprise**, et la rejoue. Les réessais et le bouton Relancer recevaient donc le premier refus
pendant une journée, sans que Stripe tente rien. La clé change désormais d'une heure à l'autre
(`cleVersement()`) ; contre le double paiement, `virementDejaEmis()` demande d'abord à Stripe si
un virement non repris existe déjà pour la prestation (`metadata[mission_id]`, posé sur tous les
virements) — il est alors inscrit, pas refait. **Si cette lecture échoue** (clé Stripe sans le
droit « Transfers : Read », panne), le virement part avec l'**ancienne clé fixe**
`payout-{mission}` : ni blocage ni double paiement, seulement le réessai retardé de 24 h d'avant,
et une ligne d'erreur dans le journal qui le dit.

L'écran **Versements** du backoffice (`BOVersements`) montre les versements en attente,
retenus, échoués, et signale ceux dont l'échéance est dépassée de plus de six heures — le
symptôme d'un cron qui ne tourne plus.

Le montant est **figé à la clôture et jamais recalculé** : la clôture plafonne les heures
quand le client n'a jamais arbitré un décalage d'horaire. Depuis le 30/09/2026 elle inscrit ce
plafond dans `actual_hours` (la facture du prestataire le lit), et le recalcul retrouve le même
montant ; le figer reste la règle : un traitement différé ne doit pas refaire le calcul.

Il n'existe **qu'un seul chemin d'émission**. `account.updated` dans `stripe-webhook.js` en
émettait un second, avec son propre calcul et sans regarder `payout_due_at` : un prestataire
qui activait son compte Stripe pendant la fenêtre était payé aussitôt. Ce bloc a été retiré
le 14/08/2026 — le cron reprend seul les prestations restées en attente.

**Ce que reçoit le prestataire** (décision du 30/07/2026) : `tarif_horaire × heures × jours`,
soit la part horaire seule. Les frais de service restent acquis à ALANE — c'est sa
rémunération, et c'est ce qu'annonce le contrat signé par les deux parties (« Montant net dû
au Prestataire »). Les heures retenues sont les heures réelles (`actual_hours`) quand elles
existent, sinon les heures prévues.

**Une prestation prolongée porte DEUX tarifs.** Le prestataire annonce son prix pour les heures
supplémentaires (CGPS art. 6.2), et ce prix doit suivre jusqu'au versement. `partHoraire()` dans
`api/_cloture.js` scinde la durée :

    part = (heures − extra_hours_appliquees) × tarif_horaire
         +  extra_hours_appliquees          × extra_hours_tarif

`extra_hours_appliquees` (migration `2026-08-18_heures_supp_tarif_au_versement.sql`) porte le
nombre d'heures réellement ajoutées et réglées. Sans elle, la clôture recalculait tout au tarif
de base : une heure vendue 17 € sur une prestation à 15 € était versée 15 €, et les frais de
service paraissaient valoir 2 € de plus que ce qui avait été encaissé. Constaté le 18/08/2026,
au premier parcours complet de la prolongation payante.

Le plafonnement pour décalage d'horaire réduit **la part de base en premier** : le retard
concerne le début de la prestation, pas la prolongation acceptée en cours de route.

Trois endroits appellent ce calcul et doivent rester alignés : la clôture, `api/invoice.js`
(la facture montre les deux lignes, jamais un tarif moyen qui n'a jamais été convenu), et
`montantPrestataire()` dans `presta-screens.jsx`.

**Côté interface, `montantPrestataire()` dans `presta-screens.jsx` calcule la même chose** et
doit rester alignée : six copies d'une formule privilégiant `montant_total` surévaluaient tous
les montants montrés au prestataire — revenu du mois, fiche de fin de prestation, historique,
totaux et export comptable. Une prestation d'1 h à 15 €/h s'affichait « 19,90 € gagnés ».

Le calcul lui-même vit dans **`api/_cloture.js`** (`montantsDeCloture`), et nulle part
ailleurs. Il en existait quatre copies divergentes, toutes fausses à leur façon :
`api/missions.js` omettait le nombre de jours, `api/stripe-webhook.js` versait
`montant_total` frais compris, et l'auto-validation de `api/cron-reset-monthly.js` cumulait
l'oubli des jours, l'écrasement de `montant_total` par la seule part horaire — effaçant les
frais encaissés, donc la trace de ce que le client avait payé — et l'absence de plafonnement
des heures en cas de décalage non arbitré. Surtout, **elle ne programmait aucun virement** :
la prestation était clôturée, le prestataire recevait un e-mail lui annonçant un paiement
« sous 3 à 5 jours ouvrés », et rien n'était jamais émis.

La quatrième copie était `force_complete_mission` dans `api/bo-action.js` : mêmes défauts,
plus un cashback calculé sur le total frais compris, et là encore aucun virement programmé. Depuis
le 18/11/2026, sa clôture est conditionnée au prestataire lu (une cascade pouvait confier la
prestation à un autre entre la lecture et l'écriture), et un cashback que la base n'a pas crédité
n'est plus annoncé au client : le back-office le signale (« cashback NON enregistré pour le client
— à corriger à la main »). Le 20/11/2026 : une fiche du client illisible ne fait plus créditer un
cashback calculé au palier d'un premier achat (trop bas, sans trace) — rien n'est crédité, c'est
signalé ; et le signalement vaut pour tout échec, même à 0 €.
L'exécution d'une résolution remet `payout_status` à `pending` — sans quoi une prestation dont
le virement avait échoué avant le litige restait `failed`, le backoffice annonçant « fonds
libérés » au prestataire sans que rien ne reparte. Corrigé le 14/08/2026.

**La facture** (`api/invoice.js`) est celle du prestataire au client — **le nom de la plateforme
n'y apparaît pas** (décision d'Alexandre du 29/10/2026) : l'en-tête porte le nom (ou la raison
sociale) et le SIRET du prestataire, émetteur, là où un logo ALANE la faisait passer pour le vendeur
de la prestation ; le mandat de facturation reste mentionné sans nommer le mandataire (« établie par
le mandataire de facturation du prestataire, en son nom et pour son compte », art. 289, I-2 du CGI),
et le récapitulatif parle des « frais de service de la plateforme »
(`src/tests/api/facture-sans-nom-plateforme.test.js`). Son montant HT est
donc le même que ce qui lui est versé, `tarif_horaire × heures × jours`, **moins les heures non
effectuées** (`heures_perdues` d'une journée écourtée, retard d'une journée d'une série), en ligne
distincte. Elle les ignorait jusqu'au 13/10/2026 : après une journée écourtée, elle annonçait plus
que le versement (aucune facture de production concernée, vérifié en lecture seule).

Les frais de service **n'entrent pas dans ce total** et ne doivent jamais y entrer : le
prestataire ne les encaisse pas, et les porter sur sa facture gonflerait son chiffre
d'affaires déclaré — donc ses cotisations URSSAF et son plafond de micro-entreprise — sur un
argent qu'il n'a jamais reçu. Ils apparaissent dans un bloc distinct, « Récapitulatif de
votre paiement », qui montre au client la prestation, les frais et le total réglé. Ce bloc
**ne vaut pas facture** pour les frais : leur facturation par ALANE suppose son SIRET et son
adresse, encore absents (voir §8, `VITE_ALANE_SIRET`). Les frais y sont déduits de
`montant_total` moins le TTC de la prestation ; un écart aberrant n'affiche rien plutôt qu'un
chiffre faux, et le journalise.

**Le numéro n'est tiré que si le prestataire a accepté le mandat de facturation**
(`profiles.mandat_facturation_at`, CGPS art. 6.3, art. 289 I-2 du CGI). Sans mandat, le
document reste une *attestation de prestation* sans numéro : tirer un numéro sans mandat
entamerait une numérotation qu'on ne pourrait plus justifier. Un numéro déjà attribué est en
revanche conservé — une numérotation continue ne se rétracte pas. Le prestataire peut
contester une facture émise en son nom (`missions.facture_contestee_at`), ce que le mandat
suppose.

`missions.invoice_number` conserve le numéro **attribué une seule fois**, à la première
consultation. La facture étant produite à la volée, un numéro était auparavant tiré à chaque
affichage : la même prestation en changeait à chaque ouverture et le compteur grimpait à
chaque coup d'œil, ce qu'interdit l'article 242 nonies A de l'annexe II au CGI (numérotation
continue et sans rupture).

`montant_total` porte **ce que le client a payé**, frais de service inclus. `complete` le
recalcule si la durée réelle diffère de la durée prévue, en conservant les frais d'origine.
Ne jamais y écrire la part du prestataire : la facture, le cashback et les remboursements en
dépendent.

Le **portefeuille prépayé est fermé depuis le 16/08/2026**, et **`api/wallet.js` est supprimé
depuis le 23/09/2026**, après vérification sur la base qu'aucun solde prépayé ni aucune recharge
non remboursée ne subsistait. Aucun écran ne l'appelait plus, mais le fichier restait en ligne :
son action `rembourser_solde` émettait de vrais remboursements Stripe, hors du back-office et
sans que personne ne la surveille. Le tunnel ne propose que la carte et Apple Pay.

> Reste un cas théorique : une prestation payée par portefeuille **avant le 16/08** et annulée
> aujourd'hui recréditerait le solde (`rembourserPrestation`, `api/missions.js`, intentions
> `wallet_…`). Ce solde ne pourrait plus être retiré par le client. L'action back-office
> `soldes_a_rembourser` le ferait apparaître ; le remboursement se ferait alors à la main,
> depuis Stripe.

**Le cashback s'impute en réduction du paiement par carte** (`api/_cashback.js`, migration
`2026-08-17_cashback_en_reduction.sql`). Il l'était auparavant par `pay_mission`, seul code qui
le consommait : à la fermeture du portefeuille, il est devenu crédité, affiché, et dépensable
nulle part — alors que l'article 5B.1 des CGPS promet un crédit « utilisable pour le paiement
total ou partiel de futures Prestations ».

**`increment_cashback` échouait à chaque appel du 27/08 au 28/09/2026** (« column reference
"cashback_balance" is ambiguous » : les noms de sortie de `RETURNS TABLE` masquaient les
colonnes). Seule la validation par le client créditait, par un PATCH de secours. Ni la
validation automatique, ni « Valider de force » ou « Ajuster le cashback » au back-office, ni
aucune restitution après remboursement ne fonctionnaient — sans le dire. Réparée par
`2026-09-28_reparer_increment_cashback.sql` (`#variable_conflict use_column`, même signature) ;
les appelants lisent désormais son résultat, et `restituerCashback` est aussi appelé par
l'annulation automatique de la tâche planifiée. Éprouvé par `e2e/20`.

**Restitution et débit, revus le 29/09/2026.**
- **`cashback_applique` n'est plus jamais réécrit après le paiement.** Il porte ce que la carte
  n'a pas payé et borne les remboursements. Le ramener au montant réellement débité — à 0 quand
  le solde était illisible — faisait dépasser ce plafond : Stripe refusait alors le remboursement
  après l'annulation. Un solde illisible ne fait plus rien débiter ni marquer ; un débit nul ne
  marque plus la prestation « débitée ».
- **`restituerCashback()` prend la restitution avant de créditer** (`cashback_debite` true →
  false, écriture conditionnelle), et la rétablit si le crédit échoue : deux chemins de
  remboursement concurrents ne peuvent plus la rendre deux fois. Une **coupure pendant le crédit**
  (aucune réponse) ne rétablit pas le marquage — le crédit a pu aboutir, un second passage le
  doublerait : le journal dit de vérifier le solde du client avant tout crédit à la main
  (20/11/2026 ; il ne disait que « restitution impossible »).
- **On ne rend que ce qui a été débité** (30/09/2026). Un débit plafonné — solde devenu
  insuffisant entre deux réservations simultanées — laisse `cashback_applique` à la réduction
  promise (elle borne Stripe), mais la restitution rendait cette réduction entière : le client
  gagnait la différence. `missions.cashback_debite_montant` (migration
  `2026-09-30_cashback_montant_debite.sql`) note ce qui a quitté le solde, et c'est lui que rend
  `restituerCashback()`. NULL (lignes antérieures) → la réduction, comme avant.
- **Le back-office la déclenche aussi** : « Remboursement manuel » et « Annuler avec
  remboursement » rendaient la carte, jamais le cashback.

**Le client décide** (décision d'Alexandre, 28/09/2026). Le tunnel propose la case « 💰
Utiliser mon cashback », décochée par défaut, et envoie `utiliser_cashback` à
`stripe-intent`. Sans `true`, la réduction vaut 0 et le solde reste intact. Le navigateur ne
peut que renoncer : le montant de la réduction reste calculé par le serveur, sur le solde lu
en base. Apple Pay / Google Pay suit le même choix (montant de la feuille mis à jour).
Éprouvé par `e2e/20`, dans les deux sens.

Trois règles gouvernent cette imputation, et il faut les trois :

- **`montant_total` ne bouge pas.** Il porte le PRIX de la prestation. `cashback_applique`
  porte la part réglée en cashback, et la différence est ce que la carte a supporté. Écrire la
  réduction dans `montant_total` aurait fait baisser la facture du prestataire, les frais de
  service constatés et le cashback de la prestation suivante — une remise commerciale d'ALANE
  serait devenue une baisse du prix de vente.
- **Le solde est débité à la CONFIRMATION du paiement**, jamais à la création de l'intention —
  `debiterCashback()`, appelé par `assign_after_payment`, par `affecter_tiers` (réservation chez
  un tiers — oublié jusqu'au 04/10/2026 : le webhook ne le fait pas faute de prestataire dans le
  paiement, et le solde se réutilisait à chaque réservation, `e2e/20`) **et** par le webhook
  Stripe, le drapeau `cashback_debite` rendant tout appel suivant sans effet. Ce drapeau est désormais posé **avant**
  le débit, par une écriture conditionnée à « pas encore débitée » (relecture du 04/10/2026) :
  posé après, le webhook et `assign_after_payment` arrivés ensemble débitaient chacun la
  réduction. Toute sortie sans débit le rend. Le second appel trouvant la prestation prise
  s'arrête pour de bon : le débit du solde (compare-and-swap) est donc **réessayé jusqu'à trois
  fois**, relecture comprise — un crédit arrivé entre la lecture et l'écriture laissait sinon le
  solde intact pour toujours (05/10/2026). Réserver puis restituer aurait
  imposé une restitution sur une douzaine de chemins d'annulation : en oublier un aurait fait
  disparaître le cashback d'un client en silence.
- **Tout remboursement partiel est plafonné** à `montant_total − cashback_applique`
  (`plafonnerRemboursement()`). Stripe refuse de rendre plus qu'il n'a prélevé, et ce refus
  arriverait APRÈS l'annulation de la prestation. **Et à ce qui reste remboursable** sur le
  paiement d'après Stripe (encaissé − déjà remboursé, 06/10/2026) : chaque remboursement était
  plafonné seul, et deux remboursements partiels — un décalage puis un litige — pouvaient ensemble
  dépasser le prélevé ; Stripe refusait le second. Stripe muet : le premier plafond seul.
- **Les frais retenus se calculent sur le PRIX**, jamais sur ce que la carte a payé. Quand
  `montant_total` est vide, `cancel_client` relit le montant chez Stripe — celui de la carte,
  cashback déduit — et en déduisait les frais : avec 5 € de cashback, il rendait 5 € de trop
  (constaté en recette le 01/10/2026, 104,00 € rendus au lieu de 99,00 €). Le cashback est
  rajouté avant le calcul.

Les helpers **relisent eux-mêmes** les deux colonnes quand le `select` de l'appelant les a
omises (`completerCashback`). Une douzaine de requêtes lisent `missions` pour rembourser :
exiger de chacune qu'elle pense à deux colonnes de plus, c'est accepter qu'une l'oublie — et
l'oubli serait silencieux.

Le cashback consommé est **restitué seulement si toute la prestation est annulée avant
d'avoir démarré** (décision d'Alexandre, 29/09/2026) : annulation par le client
(`cancel_client`), refus ou expiration (`rembourserPrestation`), clôture faute de prestataire,
annulation ou remboursement au back-office, résolution d'un litige où le prestataire n'est
jamais venu. **Une fois la prestation démarrée, il est perdu** — interruption
(`cancel_in_progress`), remboursement partiel ou total après le pointage, litige sur une
prestation réalisée.

La règle vit dans `restituerCashback()` et non chez les appelants : la fonction relit
elle-même `started_at` et `status`. Démarrée = pointage enregistré, ou statut `completed` /
`closed`. Lecture impossible → réputée démarrée, rien n'est rendu. Éprouvé par `e2e/20`,
dans les deux sens. La règle est écrite dans les CGPS, article 5B.1 (version du
29/09/2026) : l'une ne change pas sans l'autre.

---

### Le vocabulaire des états, côté client

**Unifié le 21/08/2026** dans `src/lib/statuts.js`. Le même état portait deux noms selon
l'écran : `assigned` s'affichait « Confirmée » sur la fiche d'une prestation et « Assignée »
dans l'historique.

Deux principes :

- **Un libellé décrit ce que le client vit, jamais l'état interne.** `completed` et `closed`
  sont distincts en base — validé des deux côtés, puis clos après versement — mais pour lui
  c'est la même chose : la prestation a eu lieu. Un seul mot, « Terminée ».
- **Un état inconnu rend son nom brut**, jamais un libellé inventé. Mieux vaut un mot étrange
  qu'un mot rassurant et faux.

| État en base | Ce que lit le client |
|---|---|
| `open` | Recherche en cours |
| `pending_acceptance` | Réponse attendue |
| `assigned` | Confirmée |
| `assigned`, fin dépassée, `validation_client` faux | **À valider** |
| `needs_replacement` | Remplaçant recherché |
| `completed`, `closed` | Terminée |
| `cancelled` | Annulée |

**L'écran de suivi n'affiche « En route » que sur une position reçue** (25/09/2026). Il
l'affichait dès l'acceptation, même pour une prestation dans trois jours. Avant le premier
partage de position — que le serveur n'accepte que dans la fenêtre de la prestation, et qui
déclenche aussi la notification « en route » — l'écran dit « Prestation confirmée ».
| `disputed` | Litige en cours |
| `refused`, `rejected` | Refusée |

**« À valider » n'existait pas.** Une prestation finie mais non validée reste `assigned` et
s'affichait « Confirmée », comme une prestation à venir — alors que c'est le seul moment où une
action est demandée au client, et que de cette action dépend le versement du prestataire. Elle
est la seule à porter une couleur d'appel.

La fin est calculée sur le pointage réel quand il existe, sinon sur l'horaire prévu : une
prestation démarrée en retard tourne encore quand l'horaire prévu est dépassé.

---

## 7. Navigation et URLs

**`/onboarding/client` n'existe plus** (22/12/2026). Cet écran (`ClientOnboarding`) était une
fausse inscription restée des premières maquettes : il demandait e-mail, mot de passe, société,
SIRET, adresse de facturation et mode de paiement, affichait « Créer mon compte »… et
n'enregistrait rien. Il n'était joignable qu'en tapant son adresse, ou par « C'est parti ! » de
`/how-it-works/client`, qui mène désormais à la vraie inscription (`auth_client`).
`src/tests/fausse-inscription-pro.test.js` le vérifie.

**`/reference` — la page de réponse d'une référence** (09/11/2026) : `public/reference.html` et
`public/reference.js`, **hors de l'application** — la personne citée n'a pas de compte, et
l'écran n'entre donc ni dans `SCREEN_TO_PATH` ni dans les contrôles de rôle. Le script est un
fichier à part : la politique de sécurité (`script-src 'self'`) refuse le JavaScript écrit dans la
page. Tout le texte affiché passe par `textContent`. Le lien porte un jeton à usage unique
(`?t=…`), valable 30 jours ; voir `api/references.js`.

**La barre du bas reste sur les écrans secondaires du prestataire** (13/10/2026, décision
d'Alexandre) : Abonnement, Modifier mon profil, Dépôt d'un document, Micro-entreprise, Messagerie,
Réglages. L'onglet d'origine reste allumé (`ONGLET_PARENT_PRESTA`, `App.jsx`), et la zone qui
défile réserve la hauteur de la barre (`paddingBottom` de `ResponsiveLayout`).

**« Disponible maintenant »** (accueil du prestataire, `user_metadata.dispo_immediat`) : absent
vaut **disponible**, partout. L'interrupteur l'affichait ainsi (`!== false`), mais
`/api/prestataires` rendait `false` pour un compte qui ne l'avait jamais touché : le prestataire
se croyait disponible et apparaissait indisponible aux clients (corrigé le 13/10/2026). L'écriture
de l'interrupteur est vérifiée : en cas d'échec, il revient en arrière et le dit.

**L'accueil du client le reprend** (étude du 13/10/2026, `e2e/79`). Le bandeau « pros dispo
maintenant » et la rubrique « Dispo maintenant » lisaient `dispo_immediat`, que la fiche du
catalogue (`mapperPrestataires()`, `client-screens.jsx`) ne reprenait pas : 0 affiché, rubrique
jamais montrée, alors que l'écran d'un secteur annonçait 1 330 disponibles en recette. La fiche le
reprend ; la rubrique montre douze cartes au plus, le badge donne le total. « Prestations
réalisées » comptait les prestations **du client** — la base ne lui montre que les siennes depuis
le 01/10/2026 — soit 0 pour tout nouveau client, présenté comme un chiffre de la plateforme. Il
vient désormais du serveur (`realisees` de `/api/prestataires?action=demandes_ouvertes` : les
prestations `completed`, comme le compteur du catalogue) ; illisible, l'écran affiche « — ».
Il comptait aussi les `closed` jusqu'au 15/10/2026 — qui ne sont jamais des prestations faites :
demande close sans prestataire ni paiement, prestation ou litige remboursés. 39 de trop en
recette, dont 7 sans aucun prestataire (`src/tests/api/accueil-realisees.test.js`, `e2e/79`).
Le même jour, « pros dispo maintenant » est calculé **à l'affichage**, depuis le catalogue,
comme la rubrique : gardé dans l'état de l'écran, il valait le catalogue au moment où le
comptage du serveur répondait — souvent encore vide — et la case affichait « 0 » pendant que
la rubrique montrait déjà les prestataires.

**Réglages › Notification de test** (13/10/2026) : ligne affichée quand les notifications sont
activées, pour clients et prestataires. Elle envoie une notification à ses propres appareils cinq
secondes après l'appui et dit ce que le service de notification a répondu (§4, `push_subscriptions`).

**Thème clair** (Réglages) : `src/lib/theme.js`, réappliqué au démarrage (`main.jsx`). Il ne
marchait pas : l'inversion des couleurs était posée sur `body` et sur `#root`, donc appliquée deux
fois — l'écran restait sombre — et le choix n'était pas relu à l'ouverture. Elle vit sur `<html>`
seul, le seul élément où un filtre ne décroche pas les éléments fixes.

**Téléphone : la barre du bas, le zoom** (13/10/2026, signalé par Alexandre). La mise en page
mobile (barre du bas) ou ordinateur (menu latéral) se décide par `estMobile()`
(`src/hooks/useResponsive.js`), une requête média sur la largeur de mise en page — et non plus
`innerWidth`, qui suit le zoom sur iPhone : un grand téléphone à l'horizontale ou une page
zoomée passaient en mise en page d'ordinateur, sans barre du bas. Un écran tactile de moins de
500 px de haut reste un téléphone. Sur iOS, les champs de saisie sont forcés à 16 px
(`src/index.css`) : en dessous, Safari zoome à la saisie et ne dézoome pas ensuite. Le conteneur
mobile prend `100dvh` (la hauteur visible, barre d'adresse comprise). Enfin, toute fenêtre plein
écran (`position:"fixed"`, `inset:0`) se centre en `safe center` et défile : centrée sans cela,
une fenêtre plus haute que l'écran en perdait le haut et le bas — le tutoriel prestataire cachait
« Passer le tutoriel » sur un petit iPhone. `src/tests/affichage-mobile.test.js` le vérifie.

L'application n'utilise pas de bibliothèque de routage. L'écran affiché vient d'un état
`screen` dans `App.jsx`, et [`src/lib/routes.js`](src/lib/routes.js) le reflète dans l'URL,
dans les deux sens.

Principales adresses :

| URL | Écran |
|---|---|
| `/` | Accueil |
| `/auth/signin` | Choix du profil, puis `/auth/signin/client` ou `/auth/signin/provider` |
| `/dashboard` | Espace client |
| `/provider/dashboard` | Espace prestataire — Accueil |
| `/provider/missions` | Prestations du prestataire (en cours, terminées, clients) |
| `/provider/calendar` | Planning du prestataire |
| `/provider/earnings` | Revenus du prestataire (mandats, versements, factures) |
| `/provider/account` | Profil du prestataire (profil, documents, abonnement, réglages) |
| `/provider/invite-clients` | « Invitez vos clients » : le lien personnel du prestataire, ses conditions et son bilan (02/11/2026). Écran réservé aux prestataires (`PRESTA_SCREENS`) |
| `/providers` | Catalogue |
| `/missions` | Historique des prestations |
| `/booking` | Réservation |
| `/settings`, `/notifications`, `/support` | Communs aux deux espaces |
| `/legal` | Conditions générales (CGU par défaut) |
| `/mentions-legales` | Mentions légales — **publique, atteignable sans compte** |
| `/admin` | Backoffice |

**L'accueil public explique ALANE avant l'inscription** (02/11/2026, retour d'un visiteur :
« qui sommes-nous ? pourquoi nous choisir ? — si tu comprends pas, tu crées pas »). Sous le premier
écran, inchangé, `src/components/accueil-sections.jsx` présente : comment ça marche, pourquoi nous
choisir, l'offre aux indépendants, qui sommes-nous, quatre questions fréquentes — et, en tête, « Pourquoi ALANE, et pas un autre ? » (quatre engagements : 100 % du tarif à l'indépendant, remboursement si personne n'accepte, titre vérifié métier par métier, un seul endroit pour particuliers et entreprises ; aucun concurrent nommé, art. L122-1 du code de la consommation) (lien vers `/faq`,
publique ; son retour mène à l'accueil pour un visiteur sans compte). Le didacticiel, lui, ne venait
qu'après le choix du rôle. **Chaque phrase doit rester vraie** : les chiffres (métiers réglementés,
taux de cashback) sont lus dans les constantes, et une promesse qui ne correspond plus au service
est une pratique trompeuse (art. L121-2 du code de la consommation). Le titre s'adresse aussi aux
particuliers (« pour votre entreprise et chez vous » depuis le 05/12/2026, demande d'Alexandre), `index.html` compris. **Une page plus conviviale (05/12/2026)** : « Comment ça marche » s'illustre par une démonstration animée (`DemoApplication`) — un cadre de téléphone qui fait défiler trois VRAIS écrans de l'application (`public/accueil/etape-*.jpg`, capturés en recette sur une réservation fictive et recadrés pour n'y laisser aucun chiffre de la base de test), à l'arrêt pour qui réduit les animations ; une section « Les secteurs » présente les sept secteurs en vignettes avec quelques métiers de chacun (lus dans `METIERS`, aucune disponibilité annoncée), illustrées depuis le 05/12/2026 d'une photo par secteur (`PHOTOS_SECTEURS`, `public/accueil/secteur-*.jpg`) : images générées par IA à la demande d'Alexandre, sans marque ni texte lisible, 800 × 600, environ 60 Ko chacune, sans mention « Images d'illustration » (retirée à la demande d'Alexandre le 05/12/2026) ; les cadres suivent les proportions des photos (`aspect-ratio`), pour ne pas couper les têtes sur une largeur intermédiaire. En haut de la page, une grande photo change seule toutes les 3 secondes, secteur et métier écrits dessus (`CarrouselAccueil`, proposition B choisie par Alexandre : en tête de la carte du bouton, à droite, sur ordinateur, juste sous le bouton « Commencer » sur téléphone ; arrêtée pour qui réduit les animations ; depuis le 06/12/2026, elle commence par les photos les plus naturelles et ne montre ni le serveur ni l'agent de sécurité, trop « photo de catalogue » en grand — ils restent dans les vignettes). Sur la vitrine seulement, « Commercial » devient « Commerce et vente » et « Divers » « Sécurité, accueil et services » (`LIBELLES_SECTEURS`) ; l'application garde ses libellés courts. Sur téléphone, la présentation et les pastilles passent sous le bouton « Commencer », qui tient désormais dans le premier écran. Vérifié par `src/tests/accueil-images.test.js`. Le cadre principal de l'accueil, masqué (`overflow: hidden`), se remet à zéro dès qu'un défilement le décale (`onScroll`) : un défilement automatique le décalait parfois de 41 px à gauche et 52 px en haut, et le texte collait au bord (recette du 07/12/2026, `e2e/102`). Sur ordinateur (`useEcranLarge`, `src/lib/ecran-large.js` : 900 px et plus, **jamais un téléphone**, même tenu à l'horizontale — même mesure que `useResponsive`), la page prend toute la largeur : titre et bouton côte à côte, cartes en grille (03-04/11/2026). Sous « Commencer », deux cases (`CasesRoles`, 09/11/2026, demande d'Alexandre) mènent chacune au
texte qui la concerne : « Vous cherchez un prestataire ? » à `#pour-les-clients` (comment ça
marche), « Vous êtes indépendant ? » à `#pour-les-independants`. Le défilement passe par
`defilerVers()` (`src/lib/defiler.js`), **jamais `scrollIntoView`** : celui-ci fait aussi défiler
le cadre décoratif de l'accueil (`overflow: hidden`, plus large que l'écran), et la page se
décalait sur téléphone — texte collé au bord. « Découvrir ALANE ↓ » l'utilise aussi. Depuis le 09/11/2026, **l'application n'a plus aucun `scrollIntoView`** (un test le vérifie) : le catalogue (secteur choisi, amené sous la barre collante des secteurs, qui le recouvrait) et la messagerie (dernier message, `defilerEnBas()`) passent aussi par `src/lib/defiler.js`. Recette `e2e/102` : sur l'écran d'un téléphone, aucun cadre masqué ne doit avoir défilé — elle échoue sur l'ancienne version (cadre décalé de 52 px).

**Les mentions légales ont leur propre adresse** (07/09/2026). L'article 6-III de la loi pour
la confiance dans l'économie numérique exige qu'elles soient accessibles « de manière directe
et permanente », donc à un visiteur qui n'a pas de compte. Elles n'existaient que dans le menu
d'un compte client : `/legal` retombe toujours sur les CGU, le type de document n'étant porté
que par la mémoire de l'application. Elles sont désormais liées depuis l'accueil public, le
menu client et l'espace prestataire — qui n'en avait aucun.

**L'identité de l'éditeur vit dans [`src/constants/editeur.js`](src/constants/editeur.js)**, et
nulle part ailleurs : mentions légales, factures et conditions doivent porter la même, et
recopiée d'un écran à l'autre elle finirait par diverger — c'est ce qui est arrivé aux CGPS.
Le drapeau `IMMATRICULEE` y commande deux états, sans intermédiaire : tant qu'il vaut `false`,
la page annonce explicitement que la société est en cours de constitution. Elle affichait
auparavant des marqueurs `[À REMPLIR]`, tels quels, à l'utilisateur. Le jour de
l'immatriculation : remplir les champs, passer le drapeau à `true`, et le test
`src/tests/mentions-legales.test.js` échoue tant qu'un champ obligatoire manque. Voir
[IMMATRICULATION.md](IMMATRICULATION.md) pour ce qui ne se trouve pas dans ce fichier.

**Une seule barre de navigation par espace** (12/10/2026, constat d'Alexandre). Côté prestataire,
Accueil, Prestations et Profil ouvraient le même écran (`PrestaDashboard`), doublé d'une seconde
barre d'onglets sous la photo (Prestations · Profil · Docs · Revenus · Historique · Clients) :
« Accueil » et « Prestations » ne différaient que par un titre. Désormais :

- **prestataire** — Accueil · Prestations · Planning · Revenus · Profil (`PrestaNav`). L'accueil
  résume ce qui attend une action (`ResumeDuJour` : demandes à accepter, prochaine prestation,
  litiges) ; la liste détaillée est dans Prestations, avec un sélecteur En cours · Terminées ·
  Clients ; le Profil a un sélecteur Mon profil · Documents, et y range l'abonnement et les
  réglages, qui avaient chacun un onglet. Le guide de première connexion montre la barre du bas
  (`ONGLETS_PRESTA_GUIDE`, aligné sur `PrestaNav`). **Une seule liste** (`PMissionsTab`) est montée
  tant que le tableau de bord l'est — Accueil, Prestations, Revenus, Profil — et n'est visible que
  dans Prestations › En cours : elle porte la détection d'arrivée (pointage automatique) et
  alimente le résumé de l'accueil (`onResume` : demandes à accepter, remplacements proposés,
  demandes ouvertes du métier, prochaine prestation — `prochainePrestation()`,
  `src/lib/prochaine-prestation.js`, qui range une série commencée à aujourd'hui). Le résumé lisait
  d'abord `my_missions` lui-même, en double de la liste ; or cette action expire les demandes
  échues et prévient le client, qui l'était deux fois. L'expiration est en outre conditionnée
  (`prestataire_id` et `pending_acceptance` encore en place) : seule la requête qui détache
  réellement le prestataire prévient le client (relecture du 13/10/2026). Les avertissements à
  lire avant d'accepter (IBAN manquant, quota du mois) sont aussi dans Prestations ; le retour
  d'une facture ramène à l'écran d'où elle a été ouverte, celui du dépôt de pièces à Documents.
  Le Planning s'affiche dans le tableau de bord depuis le 13/10/2026 (`VUE_PAR_ECRAN.calendar`,
  écran passé par `planning`) : affiché à part, il démontait la liste, et le pointage automatique
  s'arrêtait sur un onglet principal de la barre ;
  il range chaque prestation sur **toutes ses journées** (`prestationsDuMois()`,
  `src/lib/planning.js`, qui suit `joursCouverts()`). Il ne lisait que `date_debut`, rempli
  pour les seules prestations sur plusieurs jours : une prestation d'un jour n'y apparaissait
  jamais (232 sur 303 en recette le 13/10/2026), et son erreur de lecture était ignorée ;
  la même erreur ignorée vidait sans un mot le tableau de bord prestataire (chiffres, historique,
  litiges, revenus), l'onglet Clients et le portefeuille cashback du client : chacun le dit
  désormais (bandeau ou message) ;
- **client** — Accueil · Chercher · Prestations · Compte (`ClientNav`). « Réglages » faisait
  doublon avec « Compte », qui le proposait déjà ; le raccourci « Mes prestations » de Compte
  doublait l'onglet voisin. L'onglet Prestations faisait en outre disparaître la barre
  (`mission_history` manquait à la liste des écrans qui la portent). Sa flèche de retour vers
  l'accueil, en doublon de la barre, a été retirée le 13/10/2026.

Trois gardes s'appliquent automatiquement : sans session sur un écran protégé, on est renvoyé
vers `/auth/signin` ; avec une session sur un écran de connexion, vers son espace ; et un
compte non validé est renvoyé vers l'écran d'attente.

Certains écrans reçoivent un objet en mémoire (le prestataire, la mission). Ils ont une URL et
alimentent l'historique du navigateur, mais **ouvrir leur lien directement ramène à l'accueil** :
un identifiant dans l'URL ne suffit pas encore à les reconstruire. C'est une évolution
identifiée, pas un bug.

---

## 8. Variables d'environnement

Toutes configurées dans Vercel. **Attention** : elles contiennent des espaces invisibles, tout
fichier `/api` doit les nettoyer (CLAUDE.md §1.4).

| Variable | Usage |
|---|---|
| `VITE_SUPABASE_URL` | URL du projet Supabase |
| `VITE_SUPABASE_ANON_KEY` | Clé publique — exposée au navigateur |
| `SUPABASE_SERVICE_ROLE_KEY` | Clé privilégiée — `/api` uniquement |
| `VITE_STRIPE_PUBLIC_KEY` | Clé publique Stripe |
| `STRIPE_SECRET_KEY` | Clé secrète Stripe |
| `STRIPE_WEBHOOK_SECRET` | Signature du webhook Stripe |
| `STRIPE_WEBHOOK_SECRET_V2` | Signature de la destination d'événements v2 (comptes Connect v2) — facultatif : sans lui, l'état des comptes est relu par l'application et la tâche planifiée |
| `VITE_SENTRY_DSN` | Remontée d'erreurs — si absente, Sentry est désactivé |
| `STRIPE_PRICE_PREMIUM_MONTHLY` | Identifiant du tarif Stripe (`price_…`). **Le nom hérité `STRIPE_PREMIUM_MONTHLY`, sans `PRICE_`, est aussi accepté** — c'est celui posé dans Vercel. Ces variables étant « Sensitive », donc illisibles après enregistrement, le code s'adapte plutôt que d'imposer une renomination |
| `STRIPE_PRICE_PREMIUM_YEARLY` | idem, abonnement annuel |
| `STRIPE_PRICE_ELITE_MONTHLY` | idem, plan Elite |
| `STRIPE_PRICE_ELITE_YEARLY` | idem |
| `VITE_VAPID_PUBLIC_KEY` | Contrepartie navigateur des clés VAPID, requise pour l'abonnement push |
| ~~`VITE_ALANE_SIRET`~~ | **Plus lue par aucun code depuis le 18/08/2026.** Elle n'alimentait que l'écran de facture « dans l'app », supprimé ce jour-là. La facture serveur (`api/invoice.js`) n'a jamais affiché les mentions d'ALANE : elle porte celles du prestataire et du client, ALANE n'étant pas l'émetteur — et depuis le 29/10/2026, plus même son nom. À rebrancher le jour où ALANE facturera ses frais de service en son nom propre |
| ~~`VITE_ALANE_ADRESSE`~~ | idem |
| ~~`VITE_ALANE_FORME`~~ | idem |
| `RESEND_API_KEY` | Envoi d'emails |
| `RESEND_FROM` | Expéditeur — **contient une espace significative**. Le nom affiché doit être `ALANE`, comme le contenu des emails et le domaine : un nom d'expéditeur qui ne correspond ni au domaine ni à la marque est lu comme une tentative d'usurpation par les filtres anti-spam. |
| `RESEND_REPLY_TO` | Adresse de réponse (`support@alane.fr`). Facultative, mais son absence combinée à un expéditeur `no-reply@` pénalise la délivrabilité. Si elle n'est pas renseignée, aucun `Reply-To` n'est envoyé. |
| `ADMIN_EMAIL` | Destinataire des tickets support |
| `BREVO_API_KEY` | SMS et emails de relance |
| `BO_PASSWORD` | Accès au backoffice |
| `BO_SESSION_SECRET` | Signature des sessions backoffice, des boutons de l'e-mail au prestataire, et (par dérivation) des liens de réinitialisation du mot de passe — doit être aléatoire. Absente : les boutons de l'e-mail sont désactivés ; la réinitialisation dérive son secret de la clé service role |
| `BO_ALLOWED_IPS` | Filtrage IP du backoffice (optionnel) |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Notifications push |
| `CRON_SECRET` | Protection des tâches planifiées |
| `APP_URL` | URL publique |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | Limitation de débit (optionnel) |

**`APP_URL` doit porter son schéma.** Le 26/08/2026, un prestataire lit « Stripe a refusé le
lien de configuration : Redirect urls must begin with HTTP or HTTPS » : la variable contenait
`www.alane.fr` au lieu de `https://www.alane.fr`. Les dix-huit endroits qui la lisaient
portaient pourtant un repli sur l'adresse par défaut — mais ce repli ne joue que si la variable
est **vide** ; renseignée et mal formée, elle passait telle quelle.

Stripe, au moins, refuse et le dit. Les e-mails ne disaient rien : un `href` sans schéma est lu
comme un chemin **relatif** par les clients de messagerie. Étaient donc cassés le lien « Accéder
à ALANE » de l'e-mail de bienvenue, la réinitialisation de mot de passe, le rappel de panier
abandonné, et surtout **les boutons Accepter et Refuser** envoyés au prestataire à chaque
proposition de prestation.

`api/_url.js` — `appUrl()` est désormais la seule lecture de cette variable : elle nettoie,
ajoute le schéma s'il manque, retire la barre finale, et **journalise quand elle corrige**,
parce qu'une variable mal renseignée doit être réparée à la source. Éprouvée par
`src/tests/api/url.test.js`.

**La production encaisse en mode TEST de Stripe — c'est voulu** (confirmé par Alexandre le
23/09/2026). Le compte Stripe ne peut être validé pour Stripe Connect qu'au nom de la société,
qui n'est pas encore immatriculée. D'ici là, `VITE_STRIPE_PUBLIC_KEY` et `STRIPE_SECRET_KEY`
de production sont des clés `pk_test_` / `sk_test_` : **aucun paiement réel n'est encaissé**.
La bascule en clés `live` fait partie de la bascule du compte Stripe décrite dans
[IMMATRICULATION.md](IMMATRICULATION.md) §7. Ne jamais passer une seule des deux clés en
`live` : clé publique et clé secrète doivent être du même mode, sinon le paiement échoue.

**Production et Preview n'ont pas les mêmes valeurs** (réglé le 23/09/2026). Chaque variable
sensible existe en deux lignes dans Vercel : l'une cochée **Production** seule, l'autre
**Preview** seule. Avant ce réglage, les Preview recevaient la vraie clé Stripe (un essai
pouvait débiter une vraie carte) mais aucune variable Supabase.

| Variable | En Preview |
|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | projet de **recette** (voir §9) |
| `VITE_STRIPE_PUBLIC_KEY`, `STRIPE_SECRET_KEY` | clés Stripe **de test**. La clé secrète est une **clé restreinte** `rk_test_…` nommée `recette-alane` (modèles « paiements ponctuels », « abonnements » et « plateformes »), créée le 24/09/2026 : la production encaissant en mode test sur le même compte, une clé propre à la recette se supprime sans toucher la production. L'ancienne clé `…KGVj` était refusée par Stripe |
| `APP_URL` | `https://alane-recette.vercel.app` |
| `BO_PASSWORD`, `BO_SESSION_SECRET`, `CRON_SECRET` | valeurs propres à la recette — un secret de session partagé rendrait une session de recette valable en production |
| `RESEND_API_KEY`, `BREVO_API_KEY` | **absentes** : aucun e-mail ni SMS ne part vers les faux comptes |
| `BO_ALLOWED_IPS`, `UPSTASH_*`, `VITE_SENTRY_DSN` | **absentes** |
| `STRIPE_WEBHOOK_SECRET`, prix d'abonnement | **à poser** : webhook et produits de test pas encore créés |

Pour modifier une variable sans toucher l'autre environnement : décocher l'environnement sur
l'ancienne ligne, puis « Add New » sur l'autre. Vercel refuse deux lignes du même nom sur un
même environnement. Piège constaté : une variable `VITE_` enregistrée en type « Secret » ne
peut plus être modifiée — il faut la supprimer et la recréer en type « Config ».

**`CRON_SECRET` : Vercel refuse de construire si la valeur porte une espace.** Le 23/09/2026,
deux constructions de Preview ont échoué en deux secondes (« contains leading or trailing
whitespace, which is not allowed in HTTP header values ») : la valeur avait été collée depuis
un iPhone avec un retour à la ligne final. Le nettoyage du code (`.replace(/\s/g, "")`) n'y
peut rien, le contrôle a lieu avant. Le même jour, la ligne de production de `CRON_SECRET` a
été supprimée par erreur au lieu d'être décochée : les tâches planifiées de production auraient
été refusées dès la mise en ligne suivante. Elle a été recréée avec une valeur neuve.

`alane-recette.vercel.app` est rattaché à une branche Preview (Settings → Domains), et
protégé par la connexion Vercel. Les tests automatiques passent avec l'en-tête
`x-vercel-protection-bypass` (secret « Protection Bypass for Automation »).

Les variables préfixées `VITE_` sont **embarquées dans le code envoyé au navigateur** : elles
sont publiques par construction. N'y mettre aucun secret. Les autres ne sont lisibles que
depuis `/api`.

À ce jour `VITE_ALANE_SIRET` et `VITE_ALANE_ADRESSE` ne sont pas renseignées : les factures
sont donc émises **sans SIRET ni adresse d'émetteur**, ce qui ne satisfait pas les mentions
légales obligatoires d'une facture française. Les renseigner dans Vercel suffit à les faire
apparaître, aucun changement de code n'est nécessaire.

---

## 9. Développement en local

```bash
npm install
npm run dev      # http://localhost:5173
npm run lint     # doit rester à 0 erreur
npm run build
```

Le développement local nécessite un fichier `.env.local` contenant au minimum
`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` et `VITE_STRIPE_PUBLIC_KEY`. Ce fichier est
ignoré par git.

Les fonctions `/api` ne s'exécutent pas avec `npm run dev` — elles n'existent qu'une fois
déployées sur Vercel, ou via la commande `vercel dev`.

Tout push sur `main` déclenche un déploiement en production.

### La recette

Une seconde base Supabase sert aux essais, pour ne plus jamais tester sur la production.

| | Production | Recette |
|---|---|---|
| Projet | `dezxefweqesurqbqxsta` (West EU, Irlande) | `qoizrysxwjmhqwuteajj` « Alane recette » (West EU, Paris) |
| Organisation | celle d'Alexandre | « Alane Recette », offre gratuite |
| Données | réelles | aucune : structure et réglages seulement |

**Copiée le 23/09/2026** avec `node scripts/recette.mjs copier` : tables, contraintes, index,
fonctions, déclencheurs (dont `on_auth_user_created` sur `auth.users`), RLS et ses 29 règles,
droits des tables, des colonnes et des fonctions, bucket privé `Documents` (sans fichiers),
publication realtime (`missions`, `notifications`), et les douze clés de `platform_settings` —
`invoice_sequence` remise à 0 pour que les factures d'essai ne suivent pas la numérotation
réelle.

**`node scripts/recette.mjs comparer`** confronte les deux bases, rubrique par rubrique. À
passer après chaque migration : une migration jouée en production doit l'être aussi en
recette, sinon les essais portent sur une base qui n'existe plus. Le script ne lit la
production que par l'endpoint `read-only`, et refuse de viser la production en écriture.

**Réglages Auth reportés** : `mailer_autoconfirm` à `true`, comme en production (voir plus
bas). Liste des redirections autorisées : `https://*.vercel.app/**` et
`http://localhost:5173/**`. `site_url` : `https://alane-recette.vercel.app`. Les modèles
d'e-mail n'ont **pas** pu être copiés — l'offre gratuite l'interdit sans SMTP personnalisé —
mais ceux de la production ne sont que les modèles anglais d'origine de Supabase.

**Les jetons** (variables de l'environnement Claude Code, pas de Vercel) :
- `SUPABASE_ACCESS_TOKEN` — limité au projet de recette, lecture et écriture ;
- `SUPABASE_PROD_READ_TOKEN` — limité à la production, dit « lecture seule ». **Il ne l'est
  pas entièrement** (constaté le 23/09/2026) : le verrou SQL se lève d'un
  `set transaction read write`, et le jeton peut lire la liste des clés API du projet. Seul
  l'usage de l'endpoint `read-only` garantit qu'on n'écrit pas ;
- `STRIPE_TEST_SECRET_KEY` — **inutilisable** (constaté le 24/09/2026) : c'est l'ancienne clé
  `sk_test_…KGVj`, que Stripe refuse (« Invalid API Key »). La clé qui fonctionne dans
  l'environnement Claude est `STRIPE_SECRET_KEY`, la clé restreinte `rk_test_` de la recette ;
  elle vit sur le même compte Stripe que la production (qui encaisse en mode test), elle peut
  donc **lire** les paiements de la production — à n'utiliser qu'en lecture ;
- `VERCEL_AUTOMATION_BYPASS_SECRET` — ouvre la protection des Preview aux scénarios ;
- `RECETTE_BO_PASSWORD` — mot de passe du back-office de recette. Il doit être identique à
  `BO_PASSWORD` (ligne **Preview**) dans Vercel, sans quoi `bo()` de `e2e/fabrique.js` ne peut
  préparer aucun prestataire. Désynchronisé puis corrigé des deux côtés le 24/09/2026. **Piège :
  un changement dans les réglages de l'environnement Claude ne vaut que pour les sessions
  ouvertes APRÈS** ; et côté Vercel, il faut redéployer la Preview ;
- `RECETTE_CRON_SECRET` — déclenche les tâches planifiées de la Preview.

**Les scénarios** (`npm run e2e`, ou `npx playwright test e2e/08`) :

| Fichier | Ce qui est éprouvé |
|---|---|
| `01` à `04` | accueil, inscription client et prestataire, back-office |
| `05` | prestataire opérationnel : approbation, mandats, dossier, accès, compte de virement |
| `06` | réservation et paiement par l'écran, montant du serveur, carte refusée |
| `07` | affectation : paiement vérifié chez Stripe, identifiants inventés ou `wallet_` refusés, délai fixé par le serveur |
| `08` | réponse du prestataire : acceptation, refus remboursé, délai dépassé (tâche planifiée et écran client) |
| `09` | annulation client à plus et à moins de 24 h : prix remboursé, frais de service retenus, pas de double remboursement |
| `10` | versement 48 h après la fin, bloqué par un litige, contestation refusée après 48 h |
| `11` | changement de mois (compteurs, abonnements expirés), délai URSSAF de 60 jours et délai minimal de 15 jours |
| `12` | ce que la base refuse à la création d'une prestation (`missions_creation_guard`) : sept fraudes, et les deux créations légitimes |
| `13` | inscription sans session (confirmation d'e-mail) : écran « vérifiez votre boîte mail », profil complet en base, parrainage ; IBAN saisi dans les Paramètres, rangé dans `profiles.rib` |
| `14` | back-office, documents : dépôt par le prestataire, validation (avec et sans date de validité), refus motivé (ligne, fichier, notification), auto-validation refusée, remplacement remis en attente — y compris un fichier écrasé directement dans le bucket |
| `15` | le prestataire est prévenu par le serveur, une fois, avec le vrai délai (4 h, 20 min en urgence) ; chez un tiers, le choisi puis le suivant de la cascade, délai urgent repris ; client pro dans ses locaux : refus et délai dépassé remboursés |
| `16` | à l'écran : prix urgent = tarif du prestataire + `urgency_surcharge`, identique sur l'écran d'urgence, la réservation et en base, 20 min pour répondre ; suivi « Prestation confirmée » puis « En route vers vous » à la première position ; abonnement annuel au centime (« soit 287,90 € facturés une fois par an ») |
| `17` | série hebdomadaire : case à l'écran et accord exprès ; semaine suivante créée, débitée seule (Stripe), proposée au même prestataire, après validation par le client ou automatique ; refus remboursé et fin de série ; arrêt par le client |
| `18` | demande diffusée par l'écran (client) ; « Je suis disponible » par l'écran (prestataire) ; choix, réservation pré-remplie, paiement ; demande fermée et autres candidats prévenus ; droits (adresse jamais montrée, une seule proposition, métier, client) ; retrait par le client |
| `19` | messagerie : participants posés par le serveur, lecture limitée aux deux participants, aucune écriture depuis le navigateur, « lu » posé par le seul destinataire |
| `20` | cashback : utilisé seulement si le client l'accepte ; rendu si toute la prestation est annulée avant son début (faute de prestataire, back-office, client), perdu une fois démarrée |
| `21` | catalogue public en « Prénom I. », nom complet au seul client de la prestation |
| `22` | pointage localisé : sur place, éloigné (enregistré quand même), sans position ; constat fermé à l'écriture depuis le navigateur |
| `23` | CV obligatoire : activation refusée sans CV, ouverte sans expérience du métier mais le back-office averti, CV lu depuis `profiles` — par un client connecté seulement, le catalogue public ne disant que s'il existe |
| `24` | métier réglementé ajouté après l'activation : fermé sans titre (liste, candidature, catalogue), les autres métiers ouverts, ouvert une fois vérifié ; aucune écriture du navigateur dans `documents` |
| `25` | back-office : un clic valide le profil de tous les prestataires en attente, accès aux prestations fermé ; la liste des comptes dépasse 1 000 |
| `26` | accusé de réception de l'inscription : sans service d'envoi (recette), rien n'est marqué et l'envoi reste à faire ; un compte déjà validé n'est jamais pris ; les inscrits d'avant le 29/09 restent marqués. Le succès de l'envoi est couvert par `src/tests/api/accuse-inscription.test.js` |
| `27` | Seule la photo validée par ALANE est montrée aux clients |
| `28` | Remboursements d'une prestation réglée en partie en cashback |
| `29` | Démarrage décalé : les heures non faites reviennent au client |
| `30` | Back-office : rembourser, annuler, valider de force |
| `31` | Un versement « échoué » se relance depuis le back-office (30/09/2026) |
| `32` | Réessayer un paiement après avoir coché « mémoriser ma carte » (30/09/2026) |
| `33` | Pas de facture pour une prestation qui n'a pas eu lieu |
| `34` | Litige ouvert avant la validation, tranché « verser au prestataire » (30/09/2026) |
| `35` | Suppression de compte |
| `36` | Ouvrir l'accès aux prestations suppose les pièces obligatoires VALIDÉES |
| `37` | Une pièce d'identité purgée (CGPS 14.4), puis redéposée : la nouvelle pièce doit à son tour être purgée |
| `38` | Prestation jamais pointée |
| `39` | Suspension d'un prestataire : ses prestations à venir |
| `115` | Suspension d'un client : ses réservations à venir |
| `116` | Reprise du cashback gagné sur une prestation remboursée — demande la migration `2026-12-24_missions_cashback_gagne.sql` |
| `117` | Avis refusé sur une prestation remboursée avant d'avoir commencé |
| `118` | Versement retenu sur un paiement remboursé en entier hors d'ALANE |
| `40` | Contestation bancaire reçue AVANT la clôture |
| `41` | Courriel de confirmation de réservation |
| `42` | Retrouver un compte par son adresse |
| `43` | Prolongation d'une prestation : quel paiement la règle |
| `44` | Interrompre une prestation « en cours » |
| `45` | « Clôturer » une demande ouverte déjà payée |
| `46` | Annulation par le prestataire |
| `47` | Exécution d'un remplacement |
| `48` | Prolongation : refus tardif et prestation close |
| `49` | Une prestation sur plusieurs jours finit le DERNIER jour |
| `50` | L'ancien désistement `cancel_prestataire` est fermé |
| `51` | La déclaration d'intervention chez un tiers ne se réécrit pas |
| `52` | Mot de passe oublié : une demande au plus toutes les dix minutes |
| `53` | Alerte « nouvelle inscription » envoyée à la direction |
| `54` | Accès direct à la table `missions` depuis le navigateur |
| `55` | La signature du contrat par le client est enregistrée |
| `56` | `/api/upload-document` (fonction en sursis) : jeton vérifié, type de pièce borné |
| `57` | Prestataire : un échec du chargement de ses prestations se voit |
| `58` | Onglet Support du back-office |
| `59` | Première connexion : une seule fenêtre à la fois |
| `60` | Une prestation commencée ne s'annule plus avec remboursement intégral |
| `61` | Suivi GPS du prestataire quand le navigateur refuse d'enregistrer l'accord (navigation privée) — relecture du 03/10/2026 |
| `62` | Le passage mensuel ne déclare plus « remboursée » une demande qu'il n'a pas remboursée |
| `63` | Une réservation déjà payée n'accepte pas un second paiement |
| `64` | La validation automatique ne clôture pas une prestation sans paiement |
| `65` | Réservation payée mais jamais affectée : remboursée, pas annulée en silence |
| `66` | Réservation chez un tiers restée sans réponse : la tâche planifiée passe au candidat suivant au lieu de rembourser |
| `67` | Réaffectation d'une prestation au back-office |
| `68` | Toutes les factures du mois en un seul document (04/10/2026) |
| `69` | Double clic sur « accepter » une candidature : jamais d'affectation sans paiement (relecture du 05/10/2026). Les appels simultanés portent la même clé d'idempotence ; Stripe répond aux suivants « requête en cours » sans paiement, |
| `70` | Heures supplémentaires sur plusieurs jours, et modification de la commande (06/10/2026) |
| `71` | Réservation sur plusieurs jours par l'écran |
| `72` | Un prestataire ne peut pas être réservé deux fois au même moment — journée par journée (06/10/2026) |
| `73` | Notifications : seuls les services des navigateurs, et un bouton de test (14/10/2026) |
| `74` | Deux paiements pour une réservation : le second n'est pas créé, ou il est remboursé à l'affectation |
| `75` | Le tarif d'une prolongation déjà payée ne se réécrit pas |
| `76` | Somme due par un prestataire : notifiée sans promettre de retenue |
| `77` | La date d'inscription ne se réécrit pas depuis le navigateur |
| `78` | Décalage refusé, puis interruption ou prolongation : l'heure n'est rendue qu'une fois |
| `79` | Accueil client sur petit iPhone : prestataires disponibles, prestations réalisées de la plateforme |
| `82` | Espace prestataire : pas de bandeau « IBAN manquant » quand l'IBAN est enregistré, pas d'offre de lancement épuisée |
| `80` | Litige remboursé après un premier remboursement partiel : frais retenus, rien versé au prestataire |
| `81` | Interruption d'une prestation commencée en retard : le retard n'est pas facturé comme du travail fait |
| `83` | Suppression d'un compte refusée tant qu'une somme due à ALANE est active ou contestée |
| `84` | Compte supprimé : la somme due réglée et le rechargement restent au registre, sans lien vers le compte |
| `85` | Le SIRET ne se réécrit pas depuis le navigateur (client comme prestataire) |
| `86` | Réservation payée que personne n'a reprise (`open`, `needs_replacement`) : le client annule, prix et frais de service lui sont rendus |
| `87` | Compte suspendu : plus de carte, de paiement ni d'abonnement par un appel direct ; le support, la suppression et les pièces restent ouverts |
| `88` | Réservation à 0 €/h payée : non affectée, client remboursé |
| `89` | Décalage refusé, puis démarrage plus tardif encore : l'écart est déduit et rendu, la question n'est pas rouverte |
| `90` | Prestation validée automatiquement : elle compte au quota mensuel du prestataire |
| `91` | Back-office : supprimer un compte dont une prestation a commencé est refusé, rien n'est remboursé |
| `92` | Messagerie : le destinataire est prévenu du message enregistré ; `chat_notify` au texte fabriqué n'envoie plus rien |
| `93` | Back-office : annuler une prestation payée avec un motif — le client lit son remboursement ET le motif |
| `94` | Liste anti-recréation : un compte recréé est reconnu par l'IBAN saisi après l'inscription, et par son téléphone écrit autrement ; un compte dont la suppression a échoué garde son quota gratuit |
| `95` | Litige remboursé, clôture manquée puis reprise : un seul remboursement chez Stripe, frais de service retenus, litige clos |
| `96` | Clôtures hors validation : validation forcée (chaque journée), série arrêtée en cours (les journées faites), litige versé au prestataire — toutes comptent au quota du mois |

**Les tutoriels de l'accueil client** s'ouvrent au premier passage, avec un temps de retard, par-dessus
l'écran : un clic prévu dessous échoue au bout de quatre minutes, sans rapport avec ce qu'on teste.
`sansTutoriel()` de `e2e/16` les déclare vus et les ferme s'ils apparaissent (`addLocatorHandler`).

**Une seule fenêtre à la fois à la première connexion** (02/10/2026, décision d'Alexandre,
`e2e/59`). Trois fenêtres pouvaient s'empiler, et c'est ce qui bloquait `e2e/07` et `e2e/18` :

| Fenêtre | Avant | Désormais |
|---|---|---|
| Accueil (`OnboardingScreen`, App.jsx) — clé `alane_onboarded_{id}` | s'ouvre au premier passage | inchangé : c'est le tutoriel de référence |
| Second tutoriel client (`ClientTour`, « Bienvenue sur ALANE ! ») — `alane_tour_done_{id}` | par-dessus l'accueil, même contenu en moins juste | **supprimé** ; la clé n'est plus lue (elle reste effacée par `?tutoriel=reset`) |
| Guide des onglets prestataire (`PrestaTour`) — `alane_presta_tour_done_{id}` | en même temps que l'accueil | **après** : il attend que l'accueil soit vu, ou le signal `alane:accueil-termine` qu'App.jsx émet en le refermant |
| Demande de géolocalisation du prestataire — `alane_gps_consent_{id}` | dès la première connexion, sans prestation | seulement quand il a une prestation **acceptée** (`assigned`), **et une fois l'accueil et le guide refermés** (signal `alane:guide-termine`, 03/10/2026) ; relue à chaque changement d'écran tant qu'elle n'a pas été posée, une seule fois par session. Le « oui » démarre le suivi même si le navigateur refuse de l'enregistrer (navigation privée, `e2e/61`) |

**Le temps se simule en base, jamais en attendant.** On recule une date
(`acceptance_deadline`, `date`, `payout_due_at`, `profiles.created_at`) par `sql()`, puis on
déclenche la tâche planifiée par `tachePlanifiee()` (secret `RECETTE_CRON_SECRET`) — Vercel ne
lance pas les tâches planifiées sur les Preview.

**`reservationPayee()`** crée une prestation payée et affectée par les mêmes points d'entrée que
l'application (insertion avec le jeton du client, paiement Stripe de test, affectation) sans
rejouer le tunnel d'écran, déjà couvert par `06`. **`paiementStripe()`** lit le paiement chez
Stripe : un remboursement se vérifie là, au centime, pas seulement en base.

**Le modèle de l'e-mail de confirmation** vit dans Supabase (Authentication → Emails →
Templates → *Confirm signup*), pas dans le code. Sa référence est
`emails/supabase-confirmer-inscription.html`, au même habillage que les e-mails de `/api`
(`emailHtml` de `api/_email.js`) : le recoller depuis ce fichier après toute modification, et
modifier ce fichier d'abord.

**La confirmation d'adresse e-mail** (`mailer_autoconfirm`) était désactivée en production :
on pouvait s'inscrire avec l'adresse de quelqu'un d'autre. Décidé le 24/09/2026 : l'activer.
L'application y est prête (voir « La base enregistre le profil complet à la création du
compte »). La migration `2026-09-24_inscription_profil_a_la_creation.sql` est **appliquée en
production depuis le 25/09/2026** (vérifié en lecture seule). **La confirmation est active en
production depuis le 25/09/2026**, avec le SMTP Resend branché dans Supabase — le service
intégré n'envoie que quelques messages par heure, et qu'aux membres de l'organisation — et les
adresses de production dans les redirections autorisées : le premier e-mail « Confirmez votre
adresse e-mail — ALANE » est arrivé et a confirmé le compte. **La recette
la garde désactivée** : ses comptes d'essai (`@recette.alane.test`) n'ont pas de boîte mail.
Le cas « sans session » y est reproduit par `e2e/13`, qui retire la session de la réponse
d'inscription exactement comme le fait Supabase quand la confirmation est active.
