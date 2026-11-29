-- =====================================================================
-- PNDA-Cultura — Tests pgTAP : sécurité (RLS), intégrité, GPS, IA
-- Compatible « supabase test db » et scripts/test-db/run.sh
-- =====================================================================
begin;
select * from no_plan();

-- Utilisateurs de test (exécuté en tant que postgres)
insert into auth.users (id, email, phone, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'alice@test.cd',   '+243810000001', '{"nom_complet":"Alice Producteur","role":"admin"}'),
  ('00000000-0000-0000-0000-00000000000b', 'bob@test.cd',     null,            '{"nom_complet":"Bob Producteur"}'),
  ('00000000-0000-0000-0000-00000000000c', 'chantal@test.cd', null,            '{"nom_complet":"Chantal Agent"}'),
  ('00000000-0000-0000-0000-00000000000d', 'sup@test.cd',     null,            '{}');

-- 1. Profil créé à l'inscription, rôle jamais lu dans les métadonnées
select is(
  (select role from public.profils where id = '00000000-0000-0000-0000-00000000000a'),
  'producteur',
  'Le rôle « admin » des métadonnées client est ignoré'
);
select is(
  (select nom_complet from public.profils where id = '00000000-0000-0000-0000-00000000000a'),
  'Alice Producteur',
  'Le nom vient des métadonnées d''inscription'
);

-- Contexte serveur (auth.uid() nul) : peut définir un superviseur
update public.profils set role = 'agent' where id = '00000000-0000-0000-0000-00000000000c';
update public.profils set role = 'superviseur', province_supervision = 'Kwilu'
 where id = '00000000-0000-0000-0000-00000000000d';


-- ---------------------------------------------------------------------
-- Alice crée sa ferme et ses données
-- ---------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);

select lives_ok(
  $$insert into public.fermes (id, nom, province, territoire)
    values ('10000000-0000-0000-0000-000000000001', 'Ferme Kalonji', 'Kwilu', 'Bulungu')
    returning id$$,
  'Un producteur crée sa ferme (INSERT … RETURNING)'
);
select is(
  (select role_membre from public.ferme_membres
    where ferme_id = '10000000-0000-0000-0000-000000000001'
      and user_id = '00000000-0000-0000-0000-00000000000a'),
  'proprietaire',
  'Le créateur devient propriétaire'
);
select throws_ok(
  $$insert into public.fermes (nom, created_by) values ('Usurpation', '00000000-0000-0000-0000-00000000000b')$$,
  '42501', null,
  'Impossible de créer une ferme au nom d''un autre'
);

select lives_ok(
  $$insert into public.parcelles (id, ferme_id, code, nom, surface_ha, culture, position, gps_precision_m, gps_capture_le)
    values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
            'A1', 'Champ Nord', 2.0, 'Maïs',
            extensions.st_setsrid(extensions.st_makepoint(18.83, -5.05), 4326), 6.5, now())$$,
  'Parcelle avec point GPS valide'
);
select throws_ok(
  $$insert into public.parcelles (ferme_id, nom, position, gps_capture_le)
    values ('10000000-0000-0000-0000-000000000001', 'Lat impossible',
            extensions.st_setsrid(extensions.st_makepoint(18.8, 95), 4326), now())$$,
  '23514', null,
  'Latitude hors [-90, 90] refusée'
);
select throws_ok(
  $$insert into public.parcelles (ferme_id, nom, position)
    values ('10000000-0000-0000-0000-000000000001', 'Sans horodatage',
            extensions.st_setsrid(extensions.st_makepoint(18.8, -5.0), 4326))$$,
  '23514', null,
  'Position GPS sans date de capture refusée'
);
select throws_ok(
  $$insert into public.parcelles (ferme_id, nom, position, gps_capture_le)
    values ('10000000-0000-0000-0000-000000000001', 'Mauvais SRID',
            extensions.st_setsrid(extensions.st_makepoint(500000, 9440000), 32733), now())$$,
  '22023', null,
  'Coordonnées dans un autre système (SRID) refusées'
);
select lives_ok(
  $$insert into public.parcelles (id, ferme_id, nom, contour, gps_capture_le)
    values ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', 'Contour carré',
            'SRID=4326;MULTIPOLYGON(((18.8 -5.0, 18.8009 -5.0, 18.8009 -5.0009, 18.8 -5.0009, 18.8 -5.0)))', now())$$,
  'Contour envoyé par l''application (EWKT MULTIPOLYGON) accepté'
);
select ok(
  (select abs(extensions.st_area(contour::extensions.geography) / 10000 - 1.0) < 0.05
     from public.parcelles where id = '20000000-0000-0000-0000-000000000003'),
  'Surface du contour ≈ 1 ha (calcul PostGIS)'
);
select throws_ok(
  $$insert into public.parcelles (ferme_id, nom, contour, gps_capture_le)
    values ('10000000-0000-0000-0000-000000000001', 'Tracé croisé',
            'SRID=4326;MULTIPOLYGON(((18.8 -5.0, 18.801 -5.001, 18.801 -5.0, 18.8 -5.001, 18.8 -5.0)))', now())$$,
  '23514', null,
  'Contour qui se croise (en papillon) refusé'
);
select throws_ok(
  $$insert into public.parcelles (ferme_id, nom, surface_ha)
    values ('10000000-0000-0000-0000-000000000001', 'Surface nulle', 0)$$,
  '23514', null,
  'Surface ≤ 0 refusée'
);

select lives_ok(
  $$insert into public.ventes (id, ferme_id, produit, quantite, unite, prix_unitaire, acheteur, mode_paiement)
    values ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
            'Maïs', 50, 'kg', 350, 'Mutombo Trading', 'Espèces')$$,
  'Vente enregistrée'
);
select is(
  (select montant_total from public.ventes where id = '30000000-0000-0000-0000-000000000001'),
  17500.00::numeric,
  'Montant total calculé par la base (50 × 350)'
);
select is(
  (select devise from public.ventes where id = '30000000-0000-0000-0000-000000000001'),
  'CDF',
  'Devise par défaut : CDF (FC)'
);
select throws_ok(
  $$insert into public.ventes (ferme_id, produit, quantite, prix_unitaire, devise)
    values ('10000000-0000-0000-0000-000000000001', 'Maïs', 1, 1, 'FCFA')$$,
  '23514', null,
  'Devise hors CDF/USD refusée'
);
select throws_ok(
  $$insert into public.ventes (ferme_id, produit, quantite, prix_unitaire)
    values ('10000000-0000-0000-0000-000000000001', 'Maïs', 0, 350)$$,
  '23514', null,
  'Quantité nulle refusée'
);

select lives_ok(
  $$insert into public.journal_entrees (ferme_id, parcelle_id, titre, description)
    values ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
            'Traitement insecticide', 'Pyréthrine contre chenilles')$$,
  'Entrée de journal liée à une parcelle de la ferme'
);
select lives_ok(
  $$insert into public.recoltes (ferme_id, produit, quantite, unite, date_recolte)
    values ('10000000-0000-0000-0000-000000000001', 'Manioc', 250, 'kg', '2026-05-05')$$,
  'Récolte enregistrée'
);
select lives_ok(
  $$insert into public.evenements_calendrier (ferme_id, titre, date_evenement, type_evenement)
    values ('10000000-0000-0000-0000-000000000001', 'Semis riz', '2026-12-01', 'Semis')$$,
  'Événement de calendrier enregistré'
);
select lives_ok(
  $$insert into public.taches (ferme_id, titre, priorite, echeance, heure, categorie, notes)
    values ('10000000-0000-0000-0000-000000000001', 'Arroser parcelle A1', 'critique',
            '2026-12-01', '08:00', 'Culture', 'Avant la chaleur')$$,
  'Tâche enregistrée avec les champs du formulaire'
);
select throws_ok(
  $$insert into public.taches (ferme_id, titre, priorite)
    values ('10000000-0000-0000-0000-000000000001', 'x', 'planifie')$$,
  '23514', null,
  'Priorité hors liste du formulaire refusée'
);

-- Champs d'audit protégés
update public.ventes set created_by = '00000000-0000-0000-0000-00000000000b', created_at = '2000-01-01'
 where id = '30000000-0000-0000-0000-000000000001';
select is(
  (select created_by from public.ventes where id = '30000000-0000-0000-0000-000000000001'),
  '00000000-0000-0000-0000-00000000000a'::uuid,
  'created_by ne peut pas être réécrit'
);
select isnt(
  (select created_at::date from public.ventes where id = '30000000-0000-0000-0000-000000000001'),
  '2000-01-01'::date,
  'created_at ne peut pas être réécrit'
);

-- Pas de suppression physique depuis l'application
delete from public.ventes where id = '30000000-0000-0000-0000-000000000001';
select is(
  (select count(*)::int from public.ventes where id = '30000000-0000-0000-0000-000000000001'),
  1,
  'DELETE sans effet : la vente est conservée'
);
select lives_ok(
  $$update public.ventes set deleted_at = now() where id = '30000000-0000-0000-0000-000000000001'$$,
  'Suppression logique (deleted_at) autorisée'
);
update public.ventes set deleted_at = null where id = '30000000-0000-0000-0000-000000000001';

-- Rôle non modifiable par l'utilisateur
select throws_ok(
  $$update public.profils set role = 'admin' where id = '00000000-0000-0000-0000-00000000000a'$$,
  '42501', null,
  'Un utilisateur ne peut pas s''attribuer le rôle admin'
);
select lives_ok(
  $$update public.profils set nom_complet = 'Alice K.' where id = '00000000-0000-0000-0000-00000000000a'$$,
  'Un utilisateur modifie son nom'
);

-- Ne pas retirer le dernier propriétaire
select throws_ok(
  $$delete from public.ferme_membres
     where ferme_id = '10000000-0000-0000-0000-000000000001'
       and user_id = '00000000-0000-0000-0000-00000000000a'$$,
  '23514', null,
  'Le dernier propriétaire ne peut pas être retiré'
);

-- Alice ajoute Chantal comme agent de terrain
select lives_ok(
  $$insert into public.ferme_membres (ferme_id, user_id, role_membre)
    values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c', 'agent')$$,
  'Le propriétaire ajoute un agent'
);

-- Contrôle GPS : point (0,0) signalé
insert into public.fermes (id, nom, position, gps_capture_le)
values ('10000000-0000-0000-0000-000000000009', 'Ferme GPS douteux',
        extensions.st_setsrid(extensions.st_makepoint(0, 0), 4326), now());
select is(
  (select hors_emprise_rdc from public.v_controle_gps where objet_id = '10000000-0000-0000-0000-000000000009'),
  true,
  'Point (0,0) signalé hors emprise RDC'
);
select is(
  (select hors_emprise_rdc from public.v_controle_gps where objet_id = '20000000-0000-0000-0000-000000000001'),
  false,
  'Parcelle au Kwilu non signalée'
);

-- IA : limitation de fréquence et journal en lecture seule
select ok(
  public.ia_ouvrir_requete('parcelles', 120, 'modele-test') is not null,
  'Première requête IA acceptée'
);
select throws_ok(
  $$select public.ia_ouvrir_requete('parcelles', 120, 'modele-test')$$,
  'PT429', null,
  'Deuxième requête IA dans les 10 s refusée (HTTP 429)'
);
select lives_ok(
  $$select public.ia_fermer_requete((select id from public.ia_requetes limit 1), 'succes', 300)$$,
  'Requête IA clôturée'
);
select is(
  (select statut from public.ia_requetes limit 1),
  'succes',
  'Statut de la requête IA mis à jour'
);
select throws_ok(
  $$insert into public.ia_requetes (user_id) values ('00000000-0000-0000-0000-00000000000a')$$,
  '42501', null,
  'Écriture directe dans ia_requetes interdite'
);


-- ---------------------------------------------------------------------
-- Bob (autre producteur) : isolement total
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);

select is((select count(*)::int from public.fermes), 0, 'Bob ne voit pas la ferme d''Alice');
select is((select count(*)::int from public.ventes), 0, 'Bob ne voit pas les ventes d''Alice');
select is((select count(*)::int from public.ia_requetes), 0, 'Bob ne voit pas le journal IA d''Alice');
select is((select count(*)::int from public.profils), 1, 'Bob ne voit que son propre profil');
select throws_ok(
  $$insert into public.ventes (ferme_id, produit, quantite, prix_unitaire)
    values ('10000000-0000-0000-0000-000000000001', 'Maïs', 1, 1)$$,
  '42501', null,
  'Bob ne peut pas écrire dans la ferme d''Alice'
);
update public.ventes set prix_unitaire = 1 where id = '30000000-0000-0000-0000-000000000001';

insert into public.fermes (id, nom, province) values ('10000000-0000-0000-0000-000000000002', 'Ferme Bob', 'Kasaï');
insert into public.parcelles (id, ferme_id, nom) values ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'Parcelle Bob');


-- ---------------------------------------------------------------------
-- Alice : intégrité inter-fermes
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);

select is(
  (select prix_unitaire from public.ventes where id = '30000000-0000-0000-0000-000000000001'),
  350.00::numeric,
  'La tentative de modification de Bob n''a eu aucun effet'
);
select throws_ok(
  $$insert into public.journal_entrees (ferme_id, parcelle_id, titre, description)
    values ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'x', 'y')$$,
  '23503', null,
  'Une entrée ne peut pas référencer la parcelle d''une autre ferme'
);


-- ---------------------------------------------------------------------
-- Chantal (agent) : saisit pour la ferme d'Alice, ne gère pas les membres
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}', true);

select is((select count(*)::int from public.ventes), 1, 'L''agent voit les ventes de la ferme');
select lives_ok(
  $$insert into public.journal_entrees (ferme_id, titre, description)
    values ('10000000-0000-0000-0000-000000000001', 'Visite terrain', 'Contrôle levée maïs')$$,
  'L''agent saisit dans le journal de la ferme'
);
select throws_ok(
  $$insert into public.ferme_membres (ferme_id, user_id, role_membre)
    values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'agent')$$,
  '42501', null,
  'L''agent ne peut pas ajouter de membre'
);


-- ---------------------------------------------------------------------
-- Superviseur Kwilu : lecture seule de sa province
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000d","role":"authenticated"}', true);

select is(
  (select array_agg(nom order by nom) from public.fermes),
  array['Ferme Kalonji'],
  'Le superviseur Kwilu voit la ferme du Kwilu, pas celle du Kasaï'
);
select is((select count(*)::int from public.ventes), 1, 'Le superviseur lit les ventes de sa province');
select throws_ok(
  $$insert into public.ventes (ferme_id, produit, quantite, prix_unitaire)
    values ('10000000-0000-0000-0000-000000000001', 'Maïs', 1, 1)$$,
  '42501', null,
  'Le superviseur ne peut pas écrire'
);
select throws_ok(
  $$update public.profils set province_supervision = 'Kasaï' where id = '00000000-0000-0000-0000-00000000000d'$$,
  '42501', null,
  'Le superviseur ne peut pas élargir lui-même son périmètre'
);


-- ---------------------------------------------------------------------
-- Prix du marché : saisis par agent/admin, lus par tous les connectés
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}', true);
select lives_ok(
  $$insert into public.prix_marche (id, produit, marche, province, unite, prix, date_releve, source)
    values ('40000000-0000-0000-0000-000000000001', 'Maïs', 'Marché central de Bulungu', 'Kwilu', 'kg', 350, current_date, 'Relevé agent')$$,
  'Un agent saisit un prix'
);
select throws_ok(
  $$insert into public.prix_marche (produit, marche, unite, prix, date_releve, source)
    values ('Maïs', 'X', 'kg', 350, current_date, ' ')$$,
  '23514', null,
  'Prix sans source refusé'
);
select throws_ok(
  $$insert into public.prix_marche (produit, marche, unite, prix, date_releve, source)
    values ('Maïs', 'X', 'kg', 0, current_date, 'Relevé')$$,
  '23514', null,
  'Prix nul refusé'
);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
select is((select count(*)::int from public.prix_marche), 1, 'Un producteur lit les prix');
select throws_ok(
  $$insert into public.prix_marche (produit, marche, unite, prix, date_releve, source)
    values ('Maïs', 'X', 'kg', 10, current_date, 'Moi')$$,
  '42501', null,
  'Un producteur ne peut pas saisir de prix'
);
update public.prix_marche set prix = 1 where id = '40000000-0000-0000-0000-000000000001';
select is((select prix from public.prix_marche where id = '40000000-0000-0000-0000-000000000001'), 350.00::numeric,
  'Un producteur ne peut pas modifier un prix');

-- ---------------------------------------------------------------------
-- Visiteur non connecté (anon) : aucun accès
-- ---------------------------------------------------------------------
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select throws_ok($$select count(*) from public.fermes$$, '42501', null, 'anon : lecture des fermes interdite');
select throws_ok($$select count(*) from public.ventes$$, '42501', null, 'anon : lecture des ventes interdite');
select throws_ok($$select public.ia_ouvrir_requete('x', 1, 'x')$$, '42501', null, 'anon : appel IA interdit');
select throws_ok($$select public.creer_profil_utilisateur()$$, '42501', null, 'anon : fonction de trigger non appelable');
select throws_ok($$select count(*) from public.prix_marche$$, '42501', null, 'anon : lecture des prix interdite');

reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
select throws_ok($$select public.ajouter_createur_comme_proprietaire()$$, '42501', null, 'authenticated : fonction de trigger non appelable');

reset role;
select * from finish();
rollback;
