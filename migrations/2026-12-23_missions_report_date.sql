-- ═══════════════════════════════════════════════════════════════════════════
-- Report de date d'une prestation par le client (23/12/2026)
-- ═══════════════════════════════════════════════════════════════════════════
--
-- POURQUOI
--
-- Décision du propriétaire du projet du 23/12/2026. Un client qui voulait
-- changer la date d'une prestation réservée devait l'annuler — en perdant les
-- frais de service — puis réserver à nouveau. Il peut désormais demander UN
-- report, plus de 24 h avant le début, vers une date située dans les 30 jours
-- suivant la date initiale. Le report est gratuit et ne vaut qu'une fois
-- accepté par le prestataire ; sinon la prestation reste à sa date
-- (api/_report.js, actions `demander_report` et `repondre_report`).
--
-- CE QUE FAIT CETTE MIGRATION
--
-- Deux colonnes sur `missions` :
--   • `report_demande` (jsonb, vide par défaut) : la demande en attente de
--     réponse — { date, heure_debut, demande_le, echeance } ;
--   • `reports_faits` (entier, 0 par défaut) : un seul report par réservation.
--
-- Écrites uniquement par le serveur (service role) : le navigateur n'a aucun
-- droit de modification sur `missions`. Il peut les LIRE sur ses propres
-- prestations (règles RLS existantes), pour afficher la demande en cours.
--
-- COMPATIBILITÉ
--
-- Ancien code : ignore les colonnes. Nouveau code : sans elles, la demande de
-- report répond « pas encore disponible » (503), et rien d'autre ne change.
--
-- À PASSER : d'abord sur la recette, puis en production après la recette.

alter table public.missions
  add column if not exists report_demande jsonb,
  add column if not exists reports_faits integer not null default 0;

comment on column public.missions.report_demande is
  'Demande de report en attente de réponse du prestataire (api/_report.js) : { date, heure_debut, demande_le, echeance }. Écrite par le serveur seulement.';
comment on column public.missions.reports_faits is
  'Nombre de reports acceptés (un seul autorisé). Écrite par le serveur seulement.';

-- Vérification : doit rendre deux lignes (jsonb, integer).
select column_name, data_type, column_default
  from information_schema.columns
 where table_schema = 'public' and table_name = 'missions' and column_name in ('report_demande', 'reports_faits');
