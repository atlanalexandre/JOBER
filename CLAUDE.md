# CLAUDE.md — Règles de travail sur JOBER / ALANE

Ce fichier est lu automatiquement par Claude Code à chaque session. Il définit **comment**
travailler sur ce projet. La description du projet lui-même est dans [DOCUMENTATION.md](DOCUMENTATION.md).

> ## ⚠️ À FAIRE EN PREMIER, À CHAQUE SESSION
>
> **Lis [DOCUMENTATION.md](DOCUMENTATION.md) avant toute chose.** Ce fichier-ci ne contient
> que des règles ; la documentation contient le schéma des tables, la logique Supabase, les
> parcours utilisateur et les pièges de structure. Travailler sans l'avoir lue, c'est
> reproduire les erreurs qu'elle documente : interroger une table qui n'existe pas, écrire
> dans une table morte, ou se tromper sur l'emplacement d'une donnée.
>
> Et **tiens-la à jour** dès que tu modifies la base — voir la règle 1.8.

> **Contexte important** : le propriétaire du projet (Alexandre) n'est pas développeur.
> Les demandes arrivent en langage courant. Ta responsabilité est donc double : faire ce qui
> est demandé, **et** protéger le projet des dégâts qu'une demande imprécise pourrait causer.
> Quand une demande est ambiguë ou risquée, pose la question avant d'agir.

---

## 1. Les règles non négociables

Ces règles viennent toutes de pannes réelles survenues en production. Chacune a coûté des
heures de diagnostic. Ne les enfreins pas, même si ça paraît plus simple sur le moment.

### 1.1 Ne jamais stocker de données volumineuses dans `user_metadata`

`user_metadata` (Supabase Auth) est **encodé dans le jeton d'authentification**, envoyé en
en-tête HTTP à chaque requête. Cloudflare plafonne les en-têtes à 16 Ko.

Une photo de profil y avait été stockée en base64 : 60 Ko. Résultat, **toutes** les requêtes
du compte étaient rejetées avec une erreur 520, y compris la déconnexion. Le compte était
totalement inutilisable, et l'erreur affichée dans la console parlait de CORS — sans aucun
rapport avec la vraie cause.

- `user_metadata` : uniquement des valeurs courtes (nom, ville, préférences). Vise < 2 Ko.
- Fichiers, images, documents → **Supabase Storage**, et on ne garde que le chemin.
- Une photo de profil va dans le bucket `Documents`, comme pièce `photo` — jamais dans
  `user_metadata`. `profiles.avatar_url` n'est plus utilisé depuis le 30/09/2026 : seule la
  photo validée par le back-office est montrée aux clients (`api/_photos.js`).

### 1.2 Ne jamais avaler une erreur en silence

C'est le défaut le plus coûteux de ce projet. Un `catch {}` vide transforme une panne franche
en comportement dégradé invisible, impossible à diagnostiquer.

Exemples réels : la suppression de compte ne supprimait aucun fichier (mauvaise casse dans un
nom de dossier, échec avalé) ; une liste restait vide parce qu'elle interrogeait une table
inexistante ; l'envoi d'un document échouait en laissant le bouton bloqué sur « Envoi… ».

```js
// ❌ jamais
try { await faireQuelqueChose(); } catch {}

// ✅ toujours : soit on remonte à l'utilisateur, soit on journalise avec le contexte
try {
  await faireQuelqueChose();
} catch (err) {
  console.error("[contexte] échec de X :", err.message);
  throw new Error("Message clair pour l'utilisateur");
}
```

Si un `catch` doit vraiment rester vide (cas légitime : `localStorage` indisponible en
navigation privée), **écris un commentaire expliquant pourquoi**. Sinon eslint le refuse.

### 1.3 Ne jamais appeler Supabase depuis `onAuthStateChange`

supabase-js détient un verrou pendant l'exécution de ce callback. Toute requête lancée
dedans part **sans en-tête d'authentification**, donc en rôle anonyme, et la RLS la rejette.

C'était la cause de la déconnexion à chaque rechargement de page.

```js
// ✅ sortir du callback
supabase.auth.onAuthStateChange((event, session) => {
  if (event === "INITIAL_SESSION" && session?.user) {
    setTimeout(() => { supabase.from("profiles").select(/* … */); }, 0);
  }
});
```

### 1.4 Toujours nettoyer les variables d'environnement

Les variables Vercel de ce projet contiennent des espaces invisibles (collés depuis un iPad).
Un en-tête HTTP ne peut pas contenir de retour à la ligne : `fetch` lève une exception **avant
même d'émettre la requête**. Symptômes constatés : 401 sur `/api/missions`, 500 sur
`/api/prestataires`, le tout sans message exploitable.

```js
// ✅ dans TOUT nouveau fichier /api
const SUPABASE_URL     = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
const SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
```

Exception : `RESEND_FROM` et `ADMIN_EMAIL` contiennent des espaces **significatifs**
(`ALANE <no-reply@…>`). Ne jamais leur appliquer ce nettoyage.

L'exemple portait `JOBER`, l'ancien nom du projet. Ce n'était qu'un exemple, mais il entretenait
le doute sur la valeur réellement posée dans Vercel — et le nom d'expéditeur, lui, s'affiche
dans la boîte de réception de chaque client et de chaque prestataire. Il doit valoir `ALANE`,
comme le domaine et le contenu des messages : un expéditeur qui ne correspond ni à l'un ni à
l'autre est lu comme une usurpation par les filtres anti-spam (voir DOCUMENTATION.md §8).

### 1.5 La clé service role ne sort jamais du dossier `/api`

`SUPABASE_SERVICE_ROLE_KEY` contourne toute la sécurité RLS. Elle n'apparaît que dans
`/api/*.js` (fonctions serverless). Jamais dans `src/`, jamais dans un composant, jamais
dans une variable préfixée `VITE_` (qui serait embarquée dans le bundle public).

### 1.6 Avant d'ajouter une contrainte, relever TOUTES les valeurs utilisées

Une contrainte `CHECK` sur `documents.type` avait été ajoutée en oubliant `photo`,
`diplomes` et `tva`. Conséquence : la photo de profil montait bien dans le storage, mais son
enregistrement en base était rejeté — sans message.

Avant tout `CHECK` ou `NOT NULL` : cherche dans `src/` **et** `api/` toutes les valeurs
réellement écrites. Une contrainte trop étroite casse la production silencieusement.

### 1.7 Une modification de schéma passe par une migration

Utilise l'outil de migration Supabase, jamais des modifications manuelles depuis le dashboard.
Les migrations sont tracées et relisables ; une modification manuelle est invisible et
irrattrapable. Nomme-les en français, explicitement :
`secu_fermer_documents_presta_insert`, `perf_index_fk_et_nettoyage`.

### 1.8 Toute modification de la base met à jour la documentation

Une migration n'est **pas terminée** tant que [DOCUMENTATION.md](DOCUMENTATION.md) ne
correspond pas au nouvel état. C'est dans le même travail, pas « plus tard ».

Ce fichier est la seule référence lisible du projet : s'il ment, la session suivante
construira sur des informations fausses. Le `CLAUDE.md` précédent décrivait un schéma qui
n'existait plus depuis longtemps — c'est précisément ce qu'il faut éviter.

**Déclenche une mise à jour** toute modification de :

| Modification | À mettre à jour dans DOCUMENTATION.md |
|---|---|
| Table créée, supprimée, renommée | §4 « La base de données » |
| Colonne ajoutée ou supprimée | §4, et §4 « Où vivent les données » si ça déplace une donnée |
| Valeurs autorisées d'un statut ou d'un type | §4 (liste des statuts) et §6 (cycle de vie) |
| Règle RLS, droits de lecture ou d'écriture | §5 « La logique Supabase » |
| Réglage `platform_settings` ajouté ou retiré | §4 (liste des clés) |
| Fonction `/api` créée ou supprimée | §5 (tableau des fonctions) |
| Écran ajouté, URL modifiée | §7 « Navigation et URLs » |
| Variable d'environnement | §8 |

Corrige aussi ce qui devient **faux ailleurs dans le fichier**, pas seulement la section
concernée. Une table supprimée peut être citée dans un parcours utilisateur.

Si le changement rend une règle de ce `CLAUDE.md` obsolète, mets à jour ce fichier aussi.

Et si tu découvres en travaillant que la documentation est déjà fausse : **corrige-la**, même
si ça ne fait pas partie de la demande, et signale-le dans ta réponse.

---

## 2. Comment on travaille

### 2.1 Toujours vérifier avant d'affirmer

Ne dis jamais « c'est corrigé » sans preuve. Les vérifications attendues, selon le cas :

- **Base** : rejouer une requête qui confirme l'état attendu.
- **API** : appeler l'endpoint et lire le code HTTP réel.
- **Front** : lancer le serveur local et regarder la page, ou vérifier que le bundle déployé
  contient bien la correction.
- **Déploiement** : attendre que Vercel passe au vert, et le confirmer.

Si une vérification est impossible, **dis-le explicitement** plutôt que de laisser croire que
c'est validé.

### 2.2 Diagnostiquer avant de corriger

Ce projet a beaucoup souffert de correctifs appliqués sur des symptômes. Un exemple : une
policy de sécurité a été ouverte en grand (`WITH CHECK (true)`) pour contourner un bug de
session — la faille est restée des semaines, et le vrai bug n'était pas corrigé.

Face à un symptôme : cherche la cause, prouve-la, corrige la cause. Si tu dois contourner
temporairement, écris-le en commentaire avec la raison et ce qu'il faudra faire ensuite.

### 2.3 Ne pas élargir le périmètre sans le dire

Si tu repères un problème en dehors de la demande, deux cas :
- **c'est bloquant ou dangereux** → corrige-le, et signale-le clairement dans ta réponse ;
- **sinon** → signale-le, et laisse Alexandre décider.

Ne fais jamais de refonte non demandée.

### 2.4 Actions destructrices : demander avant

Suppression de tables, de colonnes, de données, de fichiers du storage, ou toute modification
du schéma `auth` : **demander confirmation**, même si ça semble découler de la demande.

Sauvegarde d'abord quand c'est possible (exemple : copier une photo dans `profiles.avatar_url`
avant de la retirer de `user_metadata`).

### 2.5 Git et déploiement

- Une branche par sujet, jamais de commit direct sur `main` sans raison explicite.
- Messages de commit **en français**, expliquant le *pourquoi* et pas seulement le *quoi*.
- Un push sur `main` déclenche un déploiement en production. Vérifie que la CI est verte.
- `npm run lint` doit rester à **0 erreur**. La CI a été rouge en permanence pendant des
  semaines, ce qui l'a rendue inutile : ne recommence pas.

### 2.6 Répondre à un non-développeur

- Explique en français courant ce que tu as fait et pourquoi c'était cassé.
- Donne le résultat concret (« la photo s'affiche à nouveau »), pas seulement la technique.
- Quand une action lui revient (réglage dans un dashboard), donne le chemin exact des clics.
- Signale les décisions qui lui appartiennent (produit, argent, données personnelles).

### 2.7 Jamais le nom du propriétaire dans ce que lit un utilisateur

Décision du 13/11/2026 : son nom n'apparaît **nulle part** côté utilisateurs — site, e-mails,
SMS, notifications, textes préparés pour lui (messages à envoyer, publications LinkedIn), ni dans
le code source d'un e-mail (un commentaire HTML s'y lit par « afficher la source »). On signe
**« L'équipe ALANE »**, jamais d'un prénom. `src/tests/api/nom-proprietaire.test.js` le vérifie
sur `src/`, `api/` et `public/`. Les commentaires internes du code, qui ne quittent pas le dépôt,
ne sont pas visés.

---

## 3. Conventions de code

### 3.1 Style

- React avec hooks, **styles en ligne** (pas de Tailwind, pas de CSS modules).
- Pas de TypeScript. Pas de nouvelle dépendance sans validation préalable.
- Nommage et commentaires **en français**, comme le reste du projet.
- On suit le style du fichier qu'on modifie, même s'il diffère de ses préférences.

### 3.2 Ajouter un écran

L'application n'a pas de routeur : l'écran affiché vient d'un état `screen` dans `App.jsx`,
et [`src/lib/routes.js`](src/lib/routes.js) le reflète dans l'URL.

Pour ajouter un écran, il faut **toujours** :
1. ajouter l'entrée dans `SCREEN_TO_PATH` (URL en anglais, minuscules, tirets) ;
2. le classer : `PUBLIC_SCREENS` s'il est accessible sans compte, `NEEDS_DATA` s'il reçoit un
   objet via `navigate(to, data)` ;
3. l'ajouter à `PRESTA_SCREENS` ou `CLIENT_SCREENS` dans `App.jsx` s'il est réservé à un rôle.

Oublier l'étape 3 crée une faille : l'URL contourne le contrôle de rôle.

### 3.3 Requêtes vers la base

- Depuis le front : `supabase.from(...)` avec la clé anonyme. **La RLS est la sécurité.**
- Depuis `/api` : `fetch` sur l'API REST avec la clé service role, après vérification de
  l'appelant via `verifyUser` (voir `api/_auth.js`).
- Toute opération sensible (argent, statut de mission, cashback) passe **obligatoirement**
  par `/api`. Jamais directement depuis le front.

### 3.4 Documents et fichiers

- Bucket unique : **`Documents`** — avec une majuscule, la casse compte. Une erreur de casse
  a empêché toute suppression de fichier pendant des mois.
- Chemin : `{user_id}/{type}` — **nom stable, sans horodatage ni extension**. Un remplacement
  écrase l'ancien fichier au lieu d'en accumuler.
- En base : un seul document par `(prestataire_id, type)`, garanti par une contrainte unique.
  **La ligne est écrite par le serveur** (`/api/notify-doc`, via `enregistrerDocument()` de
  `src/lib/documents.js`), jamais par un `upsert` du navigateur : la base le refuse, faute du
  droit de modifier `prestataire_id` et `verified` — et c'est voulu. Les cinq écrans de dépôt
  étaient cassés ainsi, en silence (constaté en recette le 25/09/2026). Depuis le 29/09/2026,
  le navigateur n'a plus **aucun** droit d'écriture sur `documents` : il y créait une pièce
  déjà « vérifiée ». Ne jamais le lui rendre.
- Le bucket est **privé** : la lecture passe par une URL signée générée côté `/api`.

---

## 4. Pièges connus de ce projet

| Piège | Ce qu'il faut retenir |
|---|---|
| Bucket `Documents` | Majuscule obligatoire |
| `date_debut` / `date_fin` | Des `timestamptz` : la base rend « 2026-09-30 00:00:00+00 ». Toujours `.slice(0, 10)` avant d'y ajouter `T00:00:00Z` — sinon la date est invalide (NaN), et l'écriture qui en dépend échoue. L'interruption d'une journée d'une série a échoué ainsi jusqu'au 01/10/2026 |
| `heure_debut` | Heure **locale française**, Vercel tourne en **UTC**. Passer par `api/_temps.js`, jamais recopier la formule de décalage |
| Table des prestations | C'est `missions`, il n'existe pas de table `prestations` |
| Variables Vercel | Contiennent des espaces invisibles, toujours les nettoyer |
| `user_metadata` | Encodé dans le jeton, limite ~16 Ko |
| `onAuthStateChange` | Aucun appel Supabase à l'intérieur |
| `platform_settings` | Lecture restreinte par clé ; une clé absente provoque une erreur 406 |
| Réécriture Vercel | La destination doit être `/` et non `/index.html` (à cause de `cleanUrls`) |
| CGPS | Source unique : `src/constants/cgps.js`. Ne jamais recopier un extrait dans un écran — quatre copies divergentes, dont deux fausses sur l'argent, étaient présentées à l'inscription. Après modification : `npm run cgps` |
| Notification sans push | Une notification dans l'application doit se doubler d'une push. Le passage obligé est `notifier()` de `api/_push.js`, qui écrit les deux. Le dépôt comptait 86 insertions pour 20 push le 18/08/2026 : l'écart n'avait été décidé par personne. `npm run coherence` le refuse désormais |
| CI eslint | Doit rester à 0 erreur |
| Contrôle de cohérence | `npm run coherence` vérifie automatiquement les règles ci-dessus. Il bloque la CI. Avant d'ajouter une exception, se demander si ce n'est pas le code qui a tort |
| 1 000 lignes au plus | PostgREST ne rend jamais plus de 1 000 lignes, même avec `limit=5000` — et sans le dire. Des prestataires en règle étaient suspendus faute d'avoir été lus (30/09/2026). Une lecture qui doit être complète passe par `lireTout()` de `api/_lignes.js` |
| Colonne inexistante | PostgREST refuse **toute** la requête, pas seulement la colonne fautive — et en silence si le résultat n'est pas vérifié. `npm run colonnes` produit la requête qui confronte le code à la base : à passer après chaque migration |
| Écriture après un paiement | Toute écriture qui SUIT un mouvement d'argent doit vérifier son résultat. Un `.catch()` n'attrape que les erreurs réseau ; un refus de PostgREST résout normalement. `npm run ecritures` liste les candidates — à relire, pas à corriger en bloc |
| Valeur refusée par une contrainte | Le pendant de la ligne précédente : la colonne existe, mais la valeur écrite est hors de la `CHECK`. PostgREST rejette là aussi **toute** la requête. Trois contraintes de `missions` étaient en retard sur le code le 18/08/2026, dont une qui faisait échouer le pointage en cas de retard. `npm run contraintes` met les valeurs du code en regard des contraintes de la base |
| Application installée non fermée | Le service worker met à jour les fichiers, mais l'onglet ouvert continue d'exécuter le JavaScript du premier jour. Le back-office affichait encore, le 27/08/2026, un bouton supprimé le 14/08. Le build écrit `dist/version.json` et injecte `__BUILD_ID__` : `src/lib/version.js` compare les deux et propose un rechargement. **Ne jamais recharger d'autorité** — cela ferait perdre une réservation en cours. Et avant de conclure qu'un correctif ne marche pas : vérifier que la version testée est bien la version déployée |
| Appellation courante ≠ libellé | « Femme de ménage » ne renvoyait rien, alors que c'est le terme le plus employé du premier secteur de la plateforme. Idem « enseignant », « vigile ». `ALIAS_METIERS` dans `src/constants/data.js` rattache ces mots à leur métier. **On rapproche, on n'élargit pas** : un mot dont le métier n'existe pas — « plombier », « serrurier » — doit rester sans résultat, et c'est testé (« nounou » en sortait jusqu'au 09/11/2026, date où la garde d'enfants est entrée au catalogue) |
| Écriture inclusive et recherche | Vingt métiers portent une terminaison entre parenthèses — « Gouvernant(e) d'étage », « Hôte(sse) de caisse ». Un `includes` sur le libellé brut ne trouve **ni** « gouvernant » **ni** « gouvernante ». Toute recherche sur un libellé métier passe par `correspondRecherche()` de `src/constants/data.js`, jamais par `toLowerCase().includes()` |
| Montant affiché | Jamais `${x} €` ni `x.toFixed(2)` dans un texte : « 20.2 € », « 29.99 €/mois » et « 11.5 – 13.5 €/h » s'affichaient encore le 25/09/2026. Côté écran `formatMontant()` (`src/constants/plans.js`), côté e-mail et notification `euros()` (`api/_email.js`) — « 20,20 € » |
| Retrouver un compte par son e-mail | `/auth/v1/admin/users?email=…` **ne filtre pas** : le paramètre est ignoré et la réponse commence par le compte le plus récent. La réinitialisation du mot de passe changeait ainsi celui du dernier inscrit (01/10/2026). Toujours `utilisateurParEmail()` de `api/_auth.js`, qui compare l'adresse |
| Lister tous les comptes | `/auth/v1/admin/users?per_page=10000` ne rend **jamais plus de 1 000 comptes**, sans le dire. Neuf écrans et tâches lisaient ainsi une liste tronquée au-delà de 1 000 inscrits (26/10/2026). Toujours `lireComptesAuth()` de `api/_auth.js`, qui lit page par page et lève une erreur sur une page refusée |
| `current_user` dans une fonction `SECURITY DEFINER` | Vaut **toujours** le propriétaire (`postgres`). Une garde qui exempte « `current_user = 'service_role'` » laisse tout passer — c'était le cas de `missions_creation_guard`, puis de `profiles_privileges_guard` jusqu'au 01/10/2026. Lire le rôle du jeton : `auth.role()` |
| Règles RLS | Elles vivent dans la base : aucun contrôle du dépôt ne les voit. `npm run rls` imprime les sept requêtes de relecture — à passer avant toute mise en production |
| Fenêtre plein écran sur téléphone | Toute fenêtre `position:"fixed"` + `inset:0` se centre en `"safe center"` et porte `overflowY:"auto"` : centrée sans `safe`, une fenêtre plus haute que l'écran perd son haut et son bas, sans défilement — il fallait dézoomer (13/10/2026). Et un champ de saisie sous 16 px fait zoomer l'iPhone : `src/index.css` les force à 16 px sur iOS, ne pas l'enlever. `src/tests/affichage-mobile.test.js` le vérifie |
| SMS ou e-mail au nom d'ALANE | Jamais un texte, un nom ou un libellé fourni par le navigateur : `chat_notify` envoyait par SMS, à notre nom et sans limite, le texte de son choix (14/10/2026). Le serveur construit le message depuis ce qu'il a enregistré et lu lui-même, et plafonne les envois — voir `api/_messagerie.js` |
| Adresse d'un abonnement aux notifications | Le serveur envoie chaque notification à l'adresse que le navigateur a déclarée. Seuls les services des navigateurs (Apple, Google, Mozilla, Microsoft) sont acceptés, à l'abonnement et à l'envoi : `serviceDeNotificationReconnu()` de `api/_push.js`. Toute adresse en https passait, ce qui permettait de faire envoyer par ALANE des requêtes vers n'importe quel site (13/10/2026). Ne jamais contacter une adresse d'abonnement sans ce contrôle |

---

## 4bis. La surveillance automatique

Deux niveaux, volontairement séparés.

**`npm run coherence`** — déterministe, gratuit, bloquant en CI. Il vérifie dix règles de
ce fichier, toutes nées de pannes réelles : `catch` vides dans `/api` (y compris `.catch(() => {})`), variables
d'environnement non nettoyées, clé service role hors `/api`, appel Supabase dans
`onAuthStateChange`, casse du bucket `Documents`, conversion de fuseau sur `heure_debut`,
champ de diagnostic dans une réponse HTTP, script tiers dans le CSP, écran de rôle non
classé, et jeton décodé sans vérification de signature (y compris quand le décodage suit le
découpage sur la ligne d'après — cas d'`upload-document` jusqu'au 01/10/2026).

Il ne signale que ce qu'il peut prouver. **Un contrôle qui produit des faux positifs finit
ignoré, et un garde-fou ignoré ne protège plus rien** : avant d'élargir une règle, vérifier
qu'elle ne crie pas sur du code légitime.

**La relecture quotidienne** — une session Claude Code planifiée chaque jour à **6 h (Paris)**
(Routine « Relecture quotidienne ALANE »), qui remplace depuis le 28/09/2026 la relecture IA
de `.github/workflows/veille.yml`, jugée inutile par Alexandre. Elle relit en profondeur les
changements de la veille et les chemins d'argent, rejoue la recette complète (`e2e/`), corrige
ce qu'elle trouve — une pull request par sujet — et envoie un résumé à Alexandre.

**Chaque jour**, elle fait aussi une veille de la législation des plateformes (demande d'Alexandre du
11/12/2026) : précompte des cotisations URSSAF par les plateformes, directive européenne sur le travail
via plateforme et sa transposition, obligations déclaratives (art. 242 bis CGI, DAC7), droit de la
consommation. Sources officielles citées ; « rien de nouveau » en une ligne sinon. Elle ne modifie ni les
CGPS ni le code pour une loi sans l'accord d'Alexandre.

**Le jeudi**, elle prépare aussi la publication LinkedIn de la semaine (décision d'Alexandre du
15/10/2026) : image et texte prêts à coller, envoyés avec le résumé. Alexandre la publie lui-même.
Mode d'emploi, règles de contenu et calendrier : [marketing/linkedin/README.md](marketing/linkedin/README.md).

Elle **fusionne d'elle-même les pull requests qui ne demandent aucun SQL** (décision
d'Alexandre du 08/10/2026, qui remplace celle du 28/09/2026 : « ne jamais fusionner »), à
quatre conditions réunies : aucune migration à passer, CI verte sur le dernier commit, recette
concernée verte sur sa Preview, aucun conflit. Avant d'en fusionner plusieurs, elle vérifie
localement que leur combinaison passe lint, tests, cohérence et build, puis contrôle que le
déploiement de production est au vert.

**Le samedi, Alexandre ne touche pas son téléphone** (Shabbat, décision du 09/10/2026). Ce jour-là
**uniquement**, toute session — la relecture comme une autre — agit sans attendre son accord : elle
ne lui pose aucune question, prend la décision la plus judicieuse et la plus prudente, la note avec
sa raison dans la PR et dans son résumé, et lui **envoie le résumé en notification**, qu'il lira
après Shabbat. **Le SQL, la session le passe elle-même quand elle le peut** (précision du même
jour) : sur la **recette**, par l'accès dont elle dispose, après relecture, et seulement une
migration qui ajoute ou corrige sans rien détruire — puis elle le vérifie. La **production** lui
reste inaccessible en écriture (son accès y est en lecture seule) : le SQL de production attend
son retour, prêt à coller, et la PR qui en dépend reste ouverte. Toujours interdit : toute action
nuisible ou destructrice irréversible (règle 2.4) — suppression de données, de comptes, de
fichiers. Les autres jours, les règles ordinaires s'appliquent.

Une PR qui demande du SQL **reste ouverte** : la routine donne le SQL et les clics exacts, à passer
d'abord sur la recette, puis en production après son test. Alexandre valide. La raison de la
prudence d'origine tient toujours, et c'est pourquoi la relecture reste exigeante : le correctif
évident de la carte enregistrée aurait ouvert une faille permettant de débiter la carte
d'autrui, parce qu'un paramètre voisin était lu depuis le navigateur. Sur une application qui
manipule de l'argent, une PR fusionnée sans relecture humaine doit avoir été prouvée par un
test, puis par la recette. Elle n'écrit jamais en production, ni dans une base, ni dans un
dashboard.

---

## 5. Ce qui reste ouvert

**L'audit avant ouverture de décembre 2026 est dans [AUDIT-2026-12.md](AUDIT-2026-12.md)** : les
décisions et les vérifications qui reviennent à Alexandre avant d'ouvrir au public.

**L'étude complète d'octobre 2026 est dans [AUDIT-2026-10.md](AUDIT-2026-10.md)** : ce qui a
été vérifié dans chaque domaine (argent, comptes, prestations, sécurité, écrans), ce qui a été
corrigé, le SQL de production en attente et les décisions qui reviennent à Alexandre. La lire
avant de reprendre un de ces sujets.

Voir [AUDIT-2026-07-28.md](AUDIT-2026-07-28.md) pour l'audit précédent. En résumé :

- **S-06 est clos** (29/07/2026). Les trois insertions de notifications que le front faisait
  pour autrui passent par `/api`, et la policy est fermée — vérifié le 21/08/2026 : `src/`
  ne contient plus aucun `insert` sur `notifications`. Ce fichier annonçait encore le
  contraire deux lignes plus haut, et attribuait par erreur le numéro S-06 à la suppression
  des tables mortes ci-dessous.
- **Les six tables mortes** (`prestataires`, `metiers`, `disponibilites`,
  `abonnements`, `bookings`, `mission_responses`) ont été **supprimées le 05/08/2026** après
  vérification : zéro ligne, aucune référence dans le code, aucune clé étrangère venue de
  l'extérieur. Elles portaient à elles seules **25 règles RLS que plus personne ne relisait**,
  dont une, sur `prestataires`, ouverte au rôle `public`. Une table oubliée avec une policy
  permissive n'encombre pas : elle expose.
- **L'immatriculation de la société** conditionne une dizaine de points du produit —
  mentions légales, identification dans les CGPS, médiateur de la consommation, TVA sur les
  frais de service, facture des frais, bascule du compte Stripe. Ils sont inventoriés dans
  [IMMATRICULATION.md](IMMATRICULATION.md), établi par relecture du code : **le lire avant d'y
  toucher**, plusieurs de ces points ne se découvrent pas autrement.
- **`messages`** a un vrai modèle de participants depuis le 28/09/2026 (`client_id`,
  `prestataire_id`, `lu_at`) : la lecture ne cherche plus un identifiant dans une chaîne. Voir
  DOCUMENTATION.md §5 « Messagerie : des participants explicites ».
- **Les trois fichiers de schéma SQL** divergents de la racine ont été retirés le 28/09/2026.
  **La référence, c'est la base** ; un changement de schéma passe par `migrations/` (règle 1.7).
