-- =====================================================================
-- PNDA-Cultura — Migration 6 : aligner « taches » sur le formulaire
-- ---------------------------------------------------------------------
-- Le formulaire « Nouvelle tâche » (index.html, s-taches-new) propose :
--   priorité : Normale | Important | Urgent | Critique
--   heure, catégorie, notes
-- La migration 3 n'acceptait que urgent/important/planifie, sans ces champs.
-- Table vide au moment de la correction : aucune donnée à convertir.
-- =====================================================================

alter table public.taches drop constraint if exists taches_priorite_check;

alter table public.taches
  add constraint taches_priorite_check
    check (priorite in ('normale', 'important', 'urgent', 'critique')),
  add column heure     time,
  add column categorie text check (char_length(categorie) <= 40),
  add column notes     text check (char_length(notes) <= 2000);
