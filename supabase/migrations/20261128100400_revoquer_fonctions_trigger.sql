-- =====================================================================
-- PNDA-Cultura — Migration 5 : fonctions de trigger hors de l'API
-- ---------------------------------------------------------------------
-- Correction signalée par Supabase Advisors (lints 0028 / 0029) :
-- les fonctions de trigger étaient exposées en /rest/v1/rpc/…
-- Elles ne servent qu'aux triggers : personne ne doit pouvoir les appeler.
-- Les triggers continuent de s'exécuter normalement.
-- =====================================================================

revoke execute on function
  public.creer_profil_utilisateur(),
  public.ajouter_createur_comme_proprietaire(),
  public.definir_horodatage(),
  public.proteger_champs_sensibles_profil(),
  public.empecher_retrait_dernier_proprietaire()
from public, anon, authenticated;
