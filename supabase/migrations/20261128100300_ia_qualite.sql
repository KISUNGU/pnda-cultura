-- =====================================================================
-- PNDA-Cultura — Migration 4 : journal des appels IA et contrôle qualité GPS
-- =====================================================================

-- ---------------------------------------------------------------------
-- Journal des appels IA (traçabilité + limitation de fréquence)
-- On ne conserve PAS le texte des questions : seulement leur taille.
-- ---------------------------------------------------------------------
create table public.ia_requetes (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references auth.users (id) on delete cascade,
  module                text check (char_length(module) <= 40),
  modele                text check (char_length(modele) <= 80),
  statut                text not null default 'en_cours'
                          check (statut in ('en_cours', 'succes', 'erreur')),
  nb_caracteres_prompt  integer check (nb_caracteres_prompt >= 0),
  nb_caracteres_reponse integer check (nb_caracteres_reponse >= 0),
  code_erreur           text check (char_length(code_erreur) <= 80),
  created_at            timestamptz not null default now(),
  termine_le            timestamptz
);

create index ia_requetes_user_date_idx on public.ia_requetes (user_id, created_at desc);

alter table public.ia_requetes enable row level security;

create policy ia_requetes_lecture on public.ia_requetes
  for select to authenticated
  using (user_id = auth.uid() or public.est_admin());

-- Aucune écriture directe : uniquement via les deux fonctions ci-dessous.
revoke all on table public.ia_requetes from anon;
revoke insert, update, delete on table public.ia_requetes from authenticated;


-- Ouvre une requête IA. Refuse (code PT429 → HTTP 429) si l'utilisateur
-- a déjà lancé une requête il y a moins de p_intervalle_s secondes.
create or replace function public.ia_ouvrir_requete(
  p_module        text,
  p_nb_caracteres integer,
  p_modele        text,
  p_intervalle_s  integer default 10
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'Authentification requise' using errcode = '42501';
  end if;

  -- Sérialise les appels concurrents d'un même utilisateur.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));

  if exists (
    select 1 from public.ia_requetes
    where user_id = v_uid
      and created_at > now() - make_interval(secs => greatest(p_intervalle_s, 1))
  ) then
    raise exception 'Trop de requêtes IA : patientez quelques secondes'
      using errcode = 'PT429';
  end if;

  insert into public.ia_requetes (user_id, module, modele, nb_caracteres_prompt)
  values (v_uid, left(p_module, 40), left(p_modele, 80), p_nb_caracteres)
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.ia_fermer_requete(
  p_id                    uuid,
  p_statut                text,
  p_nb_caracteres_reponse integer default null,
  p_code_erreur           text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_statut not in ('succes', 'erreur') then
    raise exception 'Statut invalide : %', p_statut using errcode = '22023';
  end if;

  update public.ia_requetes
     set statut = p_statut,
         nb_caracteres_reponse = p_nb_caracteres_reponse,
         code_erreur = left(p_code_erreur, 80),
         termine_le = now()
   where id = p_id
     and user_id = auth.uid()
     and statut = 'en_cours';
end;
$$;

revoke execute on function public.ia_ouvrir_requete(text, integer, text, integer) from public, anon;
revoke execute on function public.ia_fermer_requete(uuid, text, integer, text) from public, anon;
grant execute on function public.ia_ouvrir_requete(text, integer, text, integer) to authenticated;
grant execute on function public.ia_fermer_requete(uuid, text, integer, text) to authenticated;


-- ---------------------------------------------------------------------
-- Contrôle qualité des données GPS (signalement, jamais de suppression)
-- security_invoker : chaque utilisateur ne voit que ce que la RLS lui permet.
--
-- Emprise RDC : rectangle APPROXIMATIF (lon 12,0 → 31,5 ; lat -13,6 → 5,5).
-- Il sert seulement à repérer les points manifestement faux (ex. 0,0 ou
-- latitude/longitude inversées), pas à valider une frontière.
-- ---------------------------------------------------------------------
create view public.v_controle_gps
with (security_invoker = true)
as
select
  'ferme'::text                   as objet,
  f.id                            as objet_id,
  f.id                            as ferme_id,
  f.nom,
  extensions.st_y(f.position)     as latitude,
  extensions.st_x(f.position)     as longitude,
  f.gps_precision_m,
  null::numeric                   as surface_declaree_ha,
  null::numeric                   as surface_contour_ha,
  (f.position is null)            as gps_absent,
  (f.position is not null and not extensions.st_intersects(
     f.position, extensions.st_makeenvelope(12.0, -13.6, 31.5, 5.5, 4326))) as hors_emprise_rdc,
  (f.position is not null and f.gps_precision_m is null) as precision_inconnue
from public.fermes f
where f.deleted_at is null
union all
select
  'parcelle',
  p.id,
  p.ferme_id,
  p.nom,
  extensions.st_y(p.position),
  extensions.st_x(p.position),
  p.gps_precision_m,
  p.surface_ha,
  round((extensions.st_area(p.contour::extensions.geography) / 10000)::numeric, 4),
  (p.position is null and p.contour is null),
  (coalesce(p.position, p.contour) is not null and not extensions.st_intersects(
     coalesce(p.position, p.contour), extensions.st_makeenvelope(12.0, -13.6, 31.5, 5.5, 4326))),
  (coalesce(p.position, p.contour) is not null and p.gps_precision_m is null)
from public.parcelles p
where p.deleted_at is null;

comment on view public.v_controle_gps is
  'Anomalies GPS à corriger : position absente, hors emprise approximative de la RDC, précision inconnue, écart surface déclarée / contour.';

revoke all on public.v_controle_gps from anon;
grant select on public.v_controle_gps to authenticated;
