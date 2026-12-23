-- ═══════════════════════════════════════════════════════════════════════════
-- Journées absentes d'une prestation de plusieurs jours (23/12/2026)
-- ═══════════════════════════════════════════════════════════════════════════
--
-- POURQUOI
--
-- Demande d'Alexandre du 23/12/2026. Sur une série de plusieurs jours, la
-- présence du prestataire n'était vérifiée que le premier jour : absent un
-- mercredi, la journée était facturée au client, versée au prestataire et
-- portée sur la facture. Une journée peut désormais être déclarée absente —
-- par le prestataire, ou signalée par le client le jour même —, et elle est
-- rendue au client (api/_absences.js, action `declarer_absence`).
--
-- CE QUE FAIT CETTE MIGRATION
--
-- Une colonne `missions.jours_absents` (jsonb, liste vide par défaut) : une
-- entrée par journée — { jour, par, prix, frais, ajouts, le }. Le serveur
-- refuse d'y inscrire deux fois la même journée (filtre `not.cs` sur la mise à
-- jour) : c'est ce qui empêche de la rembourser deux fois.
--
-- Écrite uniquement par le serveur (service role) : le navigateur n'a aucun
-- droit de modification sur `missions`. Il peut la LIRE, comme les autres
-- colonnes de ses propres prestations (droit de lecture sur la table et règles
-- RLS existantes), pour afficher les journées absentes.
--
-- COMPATIBILITÉ
--
-- Ancien code : ignore la colonne. Nouveau code : sans elle, la déclaration
-- répond « pas encore disponible » (503) et la clôture compte toutes les
-- journées, comme avant (`lireJoursAbsents`). Rien ne casse dans un sens ni
-- dans l'autre.
--
-- À PASSER : d'abord sur la recette, puis en production après la recette.

alter table public.missions
  add column if not exists jours_absents jsonb not null default '[]'::jsonb;

comment on column public.missions.jours_absents is
  'Journées d''une série déclarées absentes (api/_absences.js) : [{ jour, par, prix, frais, ajouts, le }]. Écrite par le serveur seulement.';

-- Vérification : doit rendre une ligne, type jsonb, défaut '[]'.
select column_name, data_type, column_default
  from information_schema.columns
 where table_schema = 'public' and table_name = 'missions' and column_name = 'jours_absents';
