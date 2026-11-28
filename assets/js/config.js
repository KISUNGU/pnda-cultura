/* ============================================
   PNDA-Cultura — Configuration du backend
   --------------------------------------------
   La clé « publishable » est PUBLIQUE par conception : elle identifie le
   projet, elle ne donne aucun droit. Les accès sont contrôlés par la
   connexion de l'utilisateur et les règles RLS de la base.
   Ne JAMAIS mettre ici la clé « secret » / service_role ni la clé Anthropic.
   ============================================ */
window.PNDA_CONFIG = {
  supabaseUrl: 'https://hxnidhownajcfqcllywv.supabase.co',
  supabaseKey: 'sb_publishable_Llu6Q9fgm7xtqKEmj-0kGg_dlGaFvJw'
};
