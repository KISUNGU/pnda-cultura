-- =====================================================================
-- PNDA-Cultura — Migration 2 : fermes, membres, parcelles (GPS)
-- ---------------------------------------------------------------------
-- Principe d'accès : une donnée appartient à une FERME. On y accède si
-- l'on est membre de la ferme (propriétaire ou agent), superviseur de
-- sa province (lecture seule) ou admin.
--
-- Coordonnées : WGS 84 (SRID 4326), le système natif des GPS de téléphone.
-- Suppression : logique (deleted_at), jamais physique depuis l'application.
--
-- HYPOTHÈSES À VALIDER :
--   * province / territoire en texte libre : à remplacer par le référentiel
--     administratif officiel (codes) dès qu'il est fourni par le SII.
--   * pas encore d'identifiant bénéficiaire PNDA : colonne à ajouter quand
--     le format officiel est connu (ne pas l'inventer).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Fermes (exploitations)
-- ---------------------------------------------------------------------
create table public.fermes (
  id              uuid primary key default gen_random_uuid(),
  nom             text not null check (char_length(trim(nom)) between 1 and 150),
  province        text check (char_length(province) <= 80),
  territoire      text check (char_length(territoire) <= 80),
  localite        text check (char_length(localite) <= 120),
  position        extensions.geometry(Point, 4326),
  gps_precision_m numeric(8, 2) check (gps_precision_m >= 0),
  gps_capture_le  timestamptz,
  created_by      uuid not null default auth.uid() references auth.users (id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  constraint fermes_gps_coordonnees_valides check (
    position is null or (
      extensions.st_x(position) between -180 and 180
      and extensions.st_y(position) between -90 and 90
    )
  ),
  constraint fermes_gps_horodatage_requis check (position is null or gps_capture_le is not null)
);

create index fermes_position_gist on public.fermes using gist (position);
create index fermes_province_idx on public.fermes (province);
create index fermes_sync_idx on public.fermes (updated_at);

create trigger fermes_horodatage
  before update on public.fermes
  for each row execute function public.definir_horodatage();


-- ---------------------------------------------------------------------
-- Membres d'une ferme
-- ---------------------------------------------------------------------
create table public.ferme_membres (
  ferme_id     uuid not null references public.fermes (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  role_membre  text not null check (role_membre in ('proprietaire', 'agent')),
  ajoute_par   uuid default auth.uid() references auth.users (id),
  created_at   timestamptz not null default now(),
  primary key (ferme_id, user_id)
);

create index ferme_membres_user_idx on public.ferme_membres (user_id);


-- ---------------------------------------------------------------------
-- Fonctions d'accès (SECURITY DEFINER pour éviter la récursion RLS)
-- ---------------------------------------------------------------------
create or replace function public.est_membre_ferme(p_ferme_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.ferme_membres
    where ferme_id = p_ferme_id and user_id = auth.uid()
  );
$$;

create or replace function public.est_proprietaire_ferme(p_ferme_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.ferme_membres
    where ferme_id = p_ferme_id and user_id = auth.uid() and role_membre = 'proprietaire'
  );
$$;

-- Lecture : membre, admin, ou superviseur de la province de la ferme.
create or replace function public.peut_lire_ferme(p_ferme_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.est_membre_ferme(p_ferme_id)
      or public.est_admin()
      or exists (
        select 1
        from public.fermes f
        join public.profils p on p.id = auth.uid()
        where f.id = p_ferme_id
          and p.role = 'superviseur'
          and p.province_supervision is not null
          and f.province = p.province_supervision
      );
$$;

-- Écriture : membre de la ferme ou admin. Un superviseur ne modifie rien.
create or replace function public.peut_ecrire_ferme(p_ferme_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.est_membre_ferme(p_ferme_id) or public.est_admin();
$$;

revoke execute on function
  public.est_membre_ferme(uuid), public.est_proprietaire_ferme(uuid),
  public.peut_lire_ferme(uuid), public.peut_ecrire_ferme(uuid), public.est_admin()
from public, anon;
grant execute on function
  public.est_membre_ferme(uuid), public.est_proprietaire_ferme(uuid),
  public.peut_lire_ferme(uuid), public.peut_ecrire_ferme(uuid), public.est_admin()
to authenticated, service_role;


-- Le créateur d'une ferme en devient automatiquement propriétaire.
create or replace function public.ajouter_createur_comme_proprietaire()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.ferme_membres (ferme_id, user_id, role_membre, ajoute_par)
  values (new.id, new.created_by, 'proprietaire', new.created_by)
  on conflict (ferme_id, user_id) do nothing;
  return new;
end;
$$;

create trigger fermes_ajouter_proprietaire
  after insert on public.fermes
  for each row execute function public.ajouter_createur_comme_proprietaire();


-- Une ferme ne doit jamais se retrouver sans propriétaire
-- (sinon plus personne ne peut accéder à ses données).
create or replace function public.empecher_retrait_dernier_proprietaire()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.role_membre = 'proprietaire'
     and exists (select 1 from public.fermes where id = old.ferme_id)
     and not exists (
       select 1 from public.ferme_membres
       where ferme_id = old.ferme_id
         and role_membre = 'proprietaire'
         and user_id <> old.user_id
     ) then
    raise exception 'Impossible de retirer le dernier propriétaire de la ferme'
      using errcode = '23514';
  end if;
  return old;
end;
$$;

create trigger ferme_membres_garder_un_proprietaire
  before delete on public.ferme_membres
  for each row execute function public.empecher_retrait_dernier_proprietaire();


-- ---------------------------------------------------------------------
-- Parcelles
-- ---------------------------------------------------------------------
create table public.parcelles (
  id              uuid primary key default gen_random_uuid(),
  ferme_id        uuid not null references public.fermes (id),
  code            text check (char_length(code) <= 20),          -- ex. « A1 »
  nom             text not null check (char_length(trim(nom)) between 1 and 120),
  surface_ha      numeric(12, 4) check (surface_ha > 0),
  culture         text check (char_length(culture) <= 80),
  date_plantation date,
  stade           text check (char_length(stade) <= 60),
  position        extensions.geometry(Point, 4326),
  contour         extensions.geometry(MultiPolygon, 4326),
  gps_precision_m numeric(8, 2) check (gps_precision_m >= 0),
  gps_capture_le  timestamptz,
  notes           text check (char_length(notes) <= 2000),
  created_by      uuid not null default auth.uid() references auth.users (id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  -- Permet aux tables filles de vérifier que la parcelle est bien dans la même ferme.
  constraint parcelles_id_ferme_unique unique (id, ferme_id),
  constraint parcelles_gps_coordonnees_valides check (
    position is null or (
      extensions.st_x(position) between -180 and 180
      and extensions.st_y(position) between -90 and 90
    )
  ),
  constraint parcelles_contour_valide check (contour is null or extensions.st_isvalid(contour)),
  constraint parcelles_gps_horodatage_requis check (
    (position is null and contour is null) or gps_capture_le is not null
  )
);

create index parcelles_ferme_idx on public.parcelles (ferme_id);
create index parcelles_sync_idx on public.parcelles (ferme_id, updated_at);
create index parcelles_position_gist on public.parcelles using gist (position);
create index parcelles_contour_gist on public.parcelles using gist (contour);

create trigger parcelles_horodatage
  before update on public.parcelles
  for each row execute function public.definir_horodatage();


-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.fermes        enable row level security;
alter table public.ferme_membres enable row level security;
alter table public.parcelles     enable row level security;

-- Fermes : « created_by = auth.uid() » en lecture permet le INSERT … RETURNING
-- (le trigger qui ajoute le propriétaire s'exécute après le contrôle RLS).
create policy fermes_lecture on public.fermes
  for select to authenticated
  using (public.peut_lire_ferme(id) or created_by = auth.uid());

create policy fermes_creation on public.fermes
  for insert to authenticated
  with check (created_by = auth.uid());

create policy fermes_modification on public.fermes
  for update to authenticated
  using (public.peut_ecrire_ferme(id))
  with check (public.peut_ecrire_ferme(id));

create policy ferme_membres_lecture on public.ferme_membres
  for select to authenticated
  using (user_id = auth.uid() or public.peut_lire_ferme(ferme_id));

create policy ferme_membres_ajout on public.ferme_membres
  for insert to authenticated
  with check (public.est_proprietaire_ferme(ferme_id) or public.est_admin());

create policy ferme_membres_retrait on public.ferme_membres
  for delete to authenticated
  using (public.est_proprietaire_ferme(ferme_id) or public.est_admin());

create policy parcelles_lecture on public.parcelles
  for select to authenticated
  using (public.peut_lire_ferme(ferme_id));

create policy parcelles_creation on public.parcelles
  for insert to authenticated
  with check (public.peut_ecrire_ferme(ferme_id) and created_by = auth.uid());

create policy parcelles_modification on public.parcelles
  for update to authenticated
  using (public.peut_ecrire_ferme(ferme_id))
  with check (public.peut_ecrire_ferme(ferme_id));

revoke all on table public.fermes, public.ferme_membres, public.parcelles from anon;
