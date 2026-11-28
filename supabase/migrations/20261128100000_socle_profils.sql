-- =====================================================================
-- PNDA-Cultura — Migration 1 : socle commun et profils utilisateurs
-- ---------------------------------------------------------------------
-- Contenu :
--   * extension PostGIS (données géographiques des fermes et parcelles)
--   * fonction de trigger commune (updated_at, champs d'audit protégés)
--   * table public.profils, créée automatiquement à l'inscription
--   * protection du rôle : un utilisateur ne peut pas s'attribuer un rôle
--
-- HYPOTHÈSE À VALIDER (règle métier PNDA non documentée) :
--   rôles = producteur | agent | superviseur | admin
--   - producteur  : gère sa propre ferme
--   - agent       : agent de terrain, saisit pour les fermes qui l'ont ajouté
--   - superviseur : lecture seule des fermes de sa province de supervision
--   - admin       : administration complète
-- =====================================================================

create extension if not exists postgis with schema extensions;


-- ---------------------------------------------------------------------
-- Trigger commun : horodatage et champs d'audit non modifiables
-- ---------------------------------------------------------------------
create or replace function public.definir_horodatage()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    -- Les champs d'audit ne peuvent pas être réécrits par un client.
    new.created_at := old.created_at;
    if to_jsonb(new) ? 'created_by' then
      new := jsonb_populate_record(new, jsonb_build_object('created_by', to_jsonb(old)->'created_by'));
    end if;
  end if;
  return new;
end;
$$;


-- ---------------------------------------------------------------------
-- Profils
-- ---------------------------------------------------------------------
create table public.profils (
  id                   uuid primary key references auth.users (id) on delete cascade,
  nom_complet          text check (char_length(nom_complet) <= 150),
  telephone            text check (telephone ~ '^\+?[0-9 ]{6,20}$'),
  role                 text not null default 'producteur'
                         check (role in ('producteur', 'agent', 'superviseur', 'admin')),
  -- Lieu de résidence déclaré (modifiable par l'utilisateur)
  province             text check (char_length(province) <= 80),
  territoire           text check (char_length(territoire) <= 80),
  -- Périmètre d'un superviseur (protégé comme le rôle)
  province_supervision text check (char_length(province_supervision) <= 80),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

comment on table public.profils is
  'Un profil par compte Supabase Auth. Rôle et province de supervision modifiables uniquement par un admin ou côté serveur.';

create trigger profils_horodatage
  before update on public.profils
  for each row execute function public.definir_horodatage();


-- Est-ce que l'utilisateur courant est administrateur ?
-- SECURITY DEFINER : lit profils sans repasser par la RLS (évite la récursion).
create or replace function public.est_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profils
    where id = auth.uid() and role = 'admin'
  );
$$;


-- Création automatique du profil à l'inscription.
-- Le rôle n'est JAMAIS lu dans les métadonnées : elles sont fournies par le client.
create or replace function public.creer_profil_utilisateur()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profils (id, nom_complet, telephone)
  values (
    new.id,
    left(nullif(trim(new.raw_user_meta_data ->> 'nom_complet'), ''), 150),
    nullif(coalesce(new.phone, ''), '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger auth_users_creer_profil
  after insert on auth.users
  for each row execute function public.creer_profil_utilisateur();


-- Le rôle et la province de supervision ne changent que par un admin
-- ou un contexte serveur (service_role, éditeur SQL : auth.uid() est nul).
create or replace function public.proteger_champs_sensibles_profil()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null and not public.est_admin() then
    if new.role is distinct from old.role
       or new.province_supervision is distinct from old.province_supervision then
      raise exception 'Modification du rôle ou de la province de supervision réservée à un administrateur'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger profils_proteger_champs_sensibles
  before update on public.profils
  for each row execute function public.proteger_champs_sensibles_profil();


alter table public.profils enable row level security;

create policy profils_lecture on public.profils
  for select to authenticated
  using (id = auth.uid() or public.est_admin());

create policy profils_modification on public.profils
  for update to authenticated
  using (id = auth.uid() or public.est_admin())
  with check (id = auth.uid() or public.est_admin());

-- Pas d'INSERT client (fait par le trigger) ni de DELETE (suppression du compte Auth).
revoke all on table public.profils from anon;
