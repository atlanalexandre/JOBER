-- ═══════════════════════════════════════════════════════════════════════════
-- Cashback gagné, retenu sur chaque prestation (24/12/2026)
-- ═══════════════════════════════════════════════════════════════════════════
--
-- POURQUOI
--
-- Décision du propriétaire du projet du 24/12/2026 (revue « vraie vie »). Le
-- cashback est crédité au client à la validation d'une prestation. Si elle est
-- ensuite remboursée — litige tranché pour le client, remboursement par le
-- back-office —, le client gardait ce cashback, calculé sur une somme qui lui
-- est rendue. Il est désormais repris dans la même proportion, sans jamais
-- rendre le solde négatif (CGPS 5B.1, api/_reprise_cashback.js).
--
-- Pour reprendre, il faut savoir combien la prestation a rapporté : rien ne le
-- retenait jusqu'ici.
--
-- CE QUE FAIT CETTE MIGRATION
--
-- Une colonne sur `missions` : `cashback_gagne` (euros, 0 par défaut), écrite
-- par le serveur à la validation, diminuée à la reprise. Le navigateur n'a
-- aucun droit de modification sur `missions`.
--
-- COMPATIBILITÉ
--
-- Additive. Ancien code : ignore la colonne. Nouveau code sans elle : rien
-- n'est retenu ni repris, et le journal le dit — rien d'autre ne change.
-- Les prestations validées avant la migration valent 0 : leur cashback ne sera
-- pas repris (on ne le reconstitue pas, le palier du moment étant inconnu).
--
-- À PASSER : d'abord sur la recette, puis en production après la recette.

alter table public.missions
  add column if not exists cashback_gagne numeric(10,2) not null default 0;

comment on column public.missions.cashback_gagne is
  'Cashback crédité au client pour cette prestation, repris en cas de remboursement (api/_reprise_cashback.js). Écrite par le serveur seulement.';

-- Vérification : doit rendre une ligne « cashback_gagne | numeric | 0 ».
-- select column_name, data_type, column_default from information_schema.columns
--  where table_schema = 'public' and table_name = 'missions' and column_name = 'cashback_gagne';
