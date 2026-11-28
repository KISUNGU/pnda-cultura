-- =====================================================================
-- PNDA-Cultura — Migration 3 : activités de la ferme
-- ---------------------------------------------------------------------
-- Tables alignées sur les saisies que l'application enregistre déjà
-- dans le localStorage (app.js) :
--   journal          → journal_entrees
--   sales            → ventes
--   harvests         → recoltes
--   calendar_events  → evenements_calendrier
--   tasks            → taches
--
-- Hors ligne : l'identifiant (uuid) peut être généré par le téléphone,
-- ce qui permet de renvoyer une saisie sans créer de doublon (upsert).
-- Synchronisation : le client récupère les lignes dont updated_at est
-- postérieur à sa dernière synchronisation (index *_sync_idx).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Journal de terrain
-- ---------------------------------------------------------------------
create table public.journal_entrees (
  id            uuid primary key default gen_random_uuid(),
  ferme_id      uuid not null references public.fermes (id),
  parcelle_id   uuid,
  date_activite date not null default current_date,
  heure         time,
  type_activite text check (char_length(type_activite) <= 60),
  lieu          text check (char_length(lieu) <= 120),
  titre         text not null check (char_length(trim(titre)) between 1 and 200),
  description   text not null check (char_length(trim(description)) between 1 and 5000),
  created_by    uuid not null default auth.uid() references auth.users (id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz,
  foreign key (parcelle_id, ferme_id) references public.parcelles (id, ferme_id)
);


-- ---------------------------------------------------------------------
-- Ventes
-- Montants : numeric exact (jamais float). Devise ISO : CDF (affiché « FC ») ou USD.
-- ---------------------------------------------------------------------
create table public.ventes (
  id             uuid primary key default gen_random_uuid(),
  ferme_id       uuid not null references public.fermes (id),
  produit        text not null check (char_length(trim(produit)) between 1 and 80),
  quantite       numeric(14, 3) not null check (quantite > 0),
  unite          text not null default 'kg' check (char_length(unite) <= 20),
  prix_unitaire  numeric(14, 2) not null check (prix_unitaire >= 0),
  devise         text not null default 'CDF' check (devise in ('CDF', 'USD')),
  montant_total  numeric(16, 2) generated always as (round(quantite * prix_unitaire, 2)) stored,
  acheteur       text check (char_length(acheteur) <= 150),
  date_vente     date not null default current_date,
  mode_paiement  text check (char_length(mode_paiement) <= 40),
  notes          text check (char_length(notes) <= 2000),
  created_by     uuid not null default auth.uid() references auth.users (id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  deleted_at     timestamptz
);


-- ---------------------------------------------------------------------
-- Récoltes stockées
-- ---------------------------------------------------------------------
create table public.recoltes (
  id            uuid primary key default gen_random_uuid(),
  ferme_id      uuid not null references public.fermes (id),
  parcelle_id   uuid,
  produit       text not null check (char_length(trim(produit)) between 1 and 80),
  quantite      numeric(14, 3) not null check (quantite > 0),
  unite         text not null default 'kg' check (unite in ('kg', 'tonnes', 'unités', 'litres')),
  date_recolte  date not null,
  etat          text check (char_length(etat) <= 60),
  lieu_stockage text check (char_length(lieu_stockage) <= 120),
  notes         text check (char_length(notes) <= 2000),
  created_by    uuid not null default auth.uid() references auth.users (id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz,
  foreign key (parcelle_id, ferme_id) references public.parcelles (id, ferme_id)
);


-- ---------------------------------------------------------------------
-- Calendrier agricole
-- ---------------------------------------------------------------------
create table public.evenements_calendrier (
  id              uuid primary key default gen_random_uuid(),
  ferme_id        uuid not null references public.fermes (id),
  parcelle_id     uuid,
  titre           text not null check (char_length(trim(titre)) between 1 and 200),
  date_evenement  date not null,
  heure           time,
  type_evenement  text check (char_length(type_evenement) <= 60),
  lieu            text check (char_length(lieu) <= 120),
  notes           text check (char_length(notes) <= 2000),
  created_by      uuid not null default auth.uid() references auth.users (id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  foreign key (parcelle_id, ferme_id) references public.parcelles (id, ferme_id)
);


-- ---------------------------------------------------------------------
-- Tâches
-- ---------------------------------------------------------------------
create table public.taches (
  id           uuid primary key default gen_random_uuid(),
  ferme_id     uuid not null references public.fermes (id),
  parcelle_id  uuid,
  titre        text not null check (char_length(trim(titre)) between 1 and 200),
  echeance     date,
  priorite     text check (priorite in ('urgent', 'important', 'planifie')),
  terminee     boolean not null default false,
  terminee_le  timestamptz,
  created_by   uuid not null default auth.uid() references auth.users (id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  constraint taches_terminee_coherente check (terminee or terminee_le is null),
  foreign key (parcelle_id, ferme_id) references public.parcelles (id, ferme_id)
);


-- ---------------------------------------------------------------------
-- Index, triggers et RLS communs aux cinq tables
-- (même règle d'accès partout : la ferme de la ligne)
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['journal_entrees', 'ventes', 'recoltes', 'evenements_calendrier', 'taches']
  loop
    execute format('create index %1$s_sync_idx on public.%1$I (ferme_id, updated_at)', t);

    execute format(
      'create trigger %1$s_horodatage before update on public.%1$I
         for each row execute function public.definir_horodatage()', t);

    execute format('alter table public.%I enable row level security', t);

    execute format(
      'create policy %1$s_lecture on public.%1$I for select to authenticated
         using (public.peut_lire_ferme(ferme_id))', t);

    execute format(
      'create policy %1$s_creation on public.%1$I for insert to authenticated
         with check (public.peut_ecrire_ferme(ferme_id) and created_by = auth.uid())', t);

    execute format(
      'create policy %1$s_modification on public.%1$I for update to authenticated
         using (public.peut_ecrire_ferme(ferme_id))
         with check (public.peut_ecrire_ferme(ferme_id))', t);

    -- Pas de politique DELETE : suppression logique via deleted_at uniquement.
    execute format('revoke all on table public.%I from anon', t);
  end loop;
end;
$$;

create index ventes_date_idx on public.ventes (ferme_id, date_vente);
create index recoltes_date_idx on public.recoltes (ferme_id, date_recolte);
create index evenements_date_idx on public.evenements_calendrier (ferme_id, date_evenement);
