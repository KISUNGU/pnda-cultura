-- =====================================================================
-- PNDA-Cultura — Migration 7 : relevés de prix du marché
-- ---------------------------------------------------------------------
-- Aucune API publique fiable n'existe pour les prix des marchés en RDC :
-- les prix sont relevés et saisis par un agent de terrain ou un admin,
-- avec leur SOURCE et leur DATE obligatoires (traçabilité).
-- Données partagées : tout utilisateur connecté peut les lire.
-- =====================================================================

create table public.prix_marche (
  id           uuid primary key default gen_random_uuid(),
  produit      text not null check (char_length(trim(produit)) between 1 and 80),
  marche       text not null check (char_length(trim(marche)) between 1 and 120),
  province     text check (char_length(province) <= 80),
  territoire   text check (char_length(territoire) <= 80),
  unite        text not null check (char_length(trim(unite)) between 1 and 20),
  prix         numeric(14, 2) not null check (prix > 0),
  devise       text not null default 'CDF' check (devise in ('CDF', 'USD')),
  date_releve  date not null check (date_releve <= current_date + 1),
  source       text not null check (char_length(trim(source)) between 2 and 200),
  notes        text check (char_length(notes) <= 1000),
  created_by   uuid not null default auth.uid() references auth.users (id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz
);

comment on table public.prix_marche is
  'Relevés de prix saisis par les agents/admins. Source et date obligatoires. Lecture : tous les connectés.';

create index prix_marche_produit_date_idx on public.prix_marche (produit, date_releve desc);
create index prix_marche_province_idx on public.prix_marche (province);
create index prix_marche_sync_idx on public.prix_marche (updated_at);

create trigger prix_marche_horodatage
  before update on public.prix_marche
  for each row execute function public.definir_horodatage();

-- Qui peut saisir des prix : agents de terrain et administrateurs.
create or replace function public.peut_saisir_prix()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profils
    where id = auth.uid() and role in ('agent', 'admin')
  );
$$;

revoke execute on function public.peut_saisir_prix() from public, anon;
grant execute on function public.peut_saisir_prix() to authenticated, service_role;

alter table public.prix_marche enable row level security;

create policy prix_marche_lecture on public.prix_marche
  for select to authenticated
  using (true);

create policy prix_marche_creation on public.prix_marche
  for insert to authenticated
  with check (public.peut_saisir_prix() and created_by = auth.uid());

-- Correction : par l'auteur du relevé (s'il a encore le droit de saisir) ou un admin.
create policy prix_marche_modification on public.prix_marche
  for update to authenticated
  using ((created_by = auth.uid() and public.peut_saisir_prix()) or public.est_admin())
  with check ((created_by = auth.uid() and public.peut_saisir_prix()) or public.est_admin());

-- Pas de DELETE : suppression logique (deleted_at).
revoke all on table public.prix_marche from anon;
