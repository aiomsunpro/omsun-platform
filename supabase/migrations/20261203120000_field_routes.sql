-- =====================================================================
-- OMSUN Platform — field routes and shop leads (Phase 1)
-- 2026-12-03. Builds on the earlier migrations.
--
-- The field team (sales executives) visit 20-30 villages a day and pitch
-- the retailer plan at shops. The office:
--   * keeps a village list (with map location),
--   * plans daily routes (an ordered list of villages) and gives each to
--     one member.
-- The member, in OMSUN Mitra:
--   * sees today's route, navigates village to village,
--   * marks each village done / partial / skipped,
--   * adds every shop pitched as a lead (shop, owner, phone, photo, GPS).
--
-- Field leads go into the existing leads table (lead_type 'retailer'), so
-- /admin/leads and the lead report show them with no extra work.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Villages
-- ---------------------------------------------------------------------
create table public.villages (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (btrim(name) <> ''),
  taluka         text,
  district       text,
  pincode        text,
  lat            double precision check (lat between -90 and 90),
  lng            double precision check (lng between -180 and 180),
  -- where the location came from: the upload, a map lookup, typed by the
  -- office, or the member's phone at the first check-in
  location_source text check (location_source in ('upload','lookup','manual','visit')),
  notes          text,
  is_active      boolean not null default true,
  created_by     uuid references public.profiles(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check ((lat is null) = (lng is null))
);
create unique index villages_name_place_key on public.villages
  (lower(btrim(name)), lower(coalesce(btrim(taluka), '')), lower(coalesce(btrim(district), '')));
create index on public.villages (district, taluka);

create trigger set_updated_at before update on public.villages for each row execute function public.tg_set_updated_at();
create trigger set_created_by before insert on public.villages for each row execute function public.tg_set_created_by();

-- ---------------------------------------------------------------------
-- 2. Routes: one member, one day, an ordered list of villages
-- ---------------------------------------------------------------------
create table public.field_routes (
  id           uuid primary key default gen_random_uuid(),
  route_date   date not null,
  name         text not null,
  assigned_to  uuid references public.profiles(id),
  status       text not null default 'planned' check (status in ('planned','in_progress','done')),
  planned_km   numeric(8,1),
  notes        text,
  created_by   uuid references public.profiles(id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index on public.field_routes (assigned_to, route_date);
create index on public.field_routes (route_date);

create table public.route_stops (
  id           uuid primary key default gen_random_uuid(),
  route_id     uuid not null references public.field_routes(id) on delete cascade,
  village_id   uuid not null references public.villages(id),
  stop_order   int not null,
  status       text not null default 'pending' check (status in ('pending','done','partial','skipped')),
  note         text,
  arrived_at   timestamptz,
  finished_at  timestamptz,
  check_lat    double precision,
  check_lng    double precision,
  updated_at   timestamptz not null default now(),
  unique (route_id, village_id)
);
create index on public.route_stops (route_id, stop_order);
create index on public.route_stops (village_id);

create trigger set_updated_at before update on public.field_routes for each row execute function public.tg_set_updated_at();
create trigger set_created_by before insert on public.field_routes for each row execute function public.tg_set_created_by();
create trigger set_updated_at before update on public.route_stops  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------
-- 3. Leads: shop details, place and photo from the field
-- ---------------------------------------------------------------------
alter table public.leads
  add column shop_name      text,
  add column village_id     uuid references public.villages(id),
  add column route_stop_id  uuid references public.route_stops(id) on delete set null,
  add column lat            double precision,
  add column lng            double precision,
  add column gps_accuracy_m numeric(8,1),
  add column photo_path     text,             -- '<member id>/<file>' in bucket lead-photos
  add column client_id      uuid unique,      -- set by the app so a resend after a lost connection is not saved twice
  add column duplicate_of   uuid references public.leads(id) on delete set null;
create index on public.leads (route_stop_id);
create index on public.leads (village_id);

-- ---------------------------------------------------------------------
-- 4. Helpers
-- ---------------------------------------------------------------------
-- Straight-line distance in metres.
create function public.geo_distance_m(lat1 double precision, lng1 double precision,
                                      lat2 double precision, lng2 double precision)
returns double precision language sql immutable set search_path = public as $$
  select 2 * 6371000 * asin(sqrt(
           power(sin(radians(lat2 - lat1) / 2), 2)
         + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))
$$;

create function public.mobile10(m text) returns text language sql immutable set search_path = public as
$$ select nullif(right(regexp_replace(coalesce(m, ''), '\D', '', 'g'), 10), '') $$;

create index leads_mobile10_idx on public.leads (public.mobile10(mobile));

create function public.can_do_field_work() returns boolean
language sql stable security definer set search_path = public as $$
  select has_role('owner','manager','sales_executive')
$$;

-- Owner/manager, or the member the route is given to.
create function public.can_work_route(rid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select has_role('owner','manager')
      or exists (select 1 from field_routes r where r.id = rid and r.assigned_to = auth.uid()
                 and has_role('sales_executive','manager','owner'))
$$;

-- Shops already known with the same mobile, or very close by.
-- Checks everyone's leads (members only see their own), so it returns just
-- enough to warn: name, village, who added it and when.
create function public.find_similar_shops(
  p_mobile text, p_lat double precision default null, p_lng double precision default null,
  p_exclude uuid default null)
returns table (kind text, id uuid, shop_name text, owner_name text, mobile text, village text,
               added_by text, added_on date, stage text, distance_m int, reason text)
language plpgsql stable security definer set search_path = public as $$
declare m text := mobile10(p_mobile);
begin
  if not is_staff() then raise exception 'not allowed'; end if;
  return query
  with cand as (
    select 'lead'::text as kind, l.id, coalesce(l.shop_name, l.business_type) as shop_name, l.full_name as owner_name,
           l.mobile, coalesce(v.name, l.village) as village,
           coalesce(nullif(p.full_name, ''), p.email) as added_by,
           (l.created_at at time zone 'Asia/Kolkata')::date as added_on, l.stage::text as stage,
           case when p_lat is not null and l.lat is not null
                then round(geo_distance_m(p_lat, p_lng, l.lat, l.lng))::int end as distance_m,
           m is not null and mobile10(l.mobile) = m as same_mobile
    from leads l
    left join villages v on v.id = l.village_id
    left join profiles p on p.id = coalesce(l.created_by, l.assigned_to)
    where l.lead_type = 'retailer' and l.id is distinct from p_exclude
      and ((m is not null and mobile10(l.mobile) = m)
        or (p_lat is not null and l.lat is not null
            and l.lat between p_lat - 0.001 and p_lat + 0.001
            and l.lng between p_lng - 0.001 and p_lng + 0.001))
    union all
    select 'retailer', r.id, r.business_name, r.owner_name, r.mobile, r.village, null,
           (r.created_at at time zone 'Asia/Kolkata')::date, r.status::text, null, true
    from retailers r
    where m is not null and mobile10(r.mobile) = m
  )
  select c.kind, c.id, c.shop_name, c.owner_name, c.mobile, c.village, c.added_by, c.added_on, c.stage,
         c.distance_m, case when c.same_mobile then 'same_mobile' else 'nearby' end
  from cand c
  where c.same_mobile or c.distance_m <= 40
  order by c.same_mobile desc, c.distance_m nulls last
  limit 5;
end $$;

-- ---------------------------------------------------------------------
-- 5. Rules (triggers)
-- ---------------------------------------------------------------------
-- 5.1 Routes go to people who do field work.
create function public.tg_field_route_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.assigned_to is not null and not exists (
       select 1 from profiles where id = new.assigned_to and is_active
         and role in ('sales_executive','manager','owner')) then
    raise exception 'a route can only be given to an active sales executive or manager';
  end if;
  return new;
end $$;
create trigger field_route_check before insert or update of assigned_to on public.field_routes
  for each row execute function public.tg_field_route_check();

-- 5.2 The member may only record the visit on a stop, not change the plan.
--     The first check-in also gives a village without a location one.
create function public.tg_route_stop_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not has_role('owner','manager') and (
       new.route_id is distinct from old.route_id or new.village_id is distinct from old.village_id
       or new.stop_order is distinct from old.stop_order) then
    raise exception 'only the office can change the route plan';
  end if;
  if new.status <> 'pending' and new.finished_at is null and old.status = 'pending' then
    new.finished_at := now();
  end if;
  if new.check_lat is not null and old.check_lat is null then
    new.arrived_at := coalesce(new.arrived_at, now());
    update villages set lat = new.check_lat, lng = new.check_lng, location_source = 'visit'
    where id = new.village_id and lat is null;
  end if;
  return new;
end $$;
create trigger route_stop_update before update on public.route_stops
  for each row execute function public.tg_route_stop_update();

-- 5.3 Route status follows its stops.
create function public.tg_route_stop_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare rid uuid := coalesce(new.route_id, old.route_id);
begin
  update field_routes r set status = case
      when not exists (select 1 from route_stops s where s.route_id = rid and s.status = 'pending')
           and exists (select 1 from route_stops s where s.route_id = rid) then 'done'
      when exists (select 1 from route_stops s where s.route_id = rid and (s.status <> 'pending' or s.arrived_at is not null))
           then 'in_progress'
      else 'planned' end
  where r.id = rid;
  return null;
end $$;
create trigger route_stop_after after insert or update or delete on public.route_stops
  for each row execute function public.tg_route_stop_after();

-- 5.4 A field lead belongs to a stop on the member's own route; fill in
--     the village, the owner of the lead, and flag a repeat mobile number.
create function public.tg_lead_field_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare s record;
begin
  if new.route_stop_id is not null then
    select rs.village_id, rs.route_id, v.name, v.taluka, v.district into s
    from route_stops rs join villages v on v.id = rs.village_id where rs.id = new.route_stop_id;
    if not found or not can_work_route(s.route_id) then
      raise exception 'this stop is not on your route';
    end if;
    new.village_id := coalesce(new.village_id, s.village_id);
    new.village    := coalesce(new.village, s.name);
    new.taluka     := coalesce(new.taluka, s.taluka);
    new.district   := coalesce(new.district, s.district);
    new.source     := coalesce(new.source, 'field_visit');
  end if;
  if new.assigned_to is null and has_role('sales_executive') then new.assigned_to := auth.uid(); end if;
  if new.lead_type = 'retailer' and new.duplicate_of is null then
    select l.id into new.duplicate_of from leads l
    where l.lead_type = 'retailer' and mobile10(l.mobile) = mobile10(new.mobile)
    order by l.created_at limit 1;
  end if;
  return new;
end $$;
create trigger lead_field_insert before insert on public.leads
  for each row execute function public.tg_lead_field_insert();

-- ---------------------------------------------------------------------
-- 6. Saving a plan and importing villages (one transaction each)
-- ---------------------------------------------------------------------
-- p_routes: [{route_date, name, assigned_to, planned_km, village_ids: [..]}]
create function public.save_route_plan(p_routes jsonb) returns int
language plpgsql security invoker set search_path = public as $$
declare r jsonb; rid uuid; n int := 0;
begin
  if not has_role('owner','manager') then raise exception 'not allowed'; end if;
  for r in select * from jsonb_array_elements(p_routes) loop
    insert into field_routes (route_date, name, assigned_to, planned_km, notes)
    values ((r->>'route_date')::date, r->>'name', nullif(r->>'assigned_to', '')::uuid,
            nullif(r->>'planned_km', '')::numeric, r->>'notes')
    returning id into rid;
    insert into route_stops (route_id, village_id, stop_order)
    select rid, v.value::uuid, v.ordinality::int
    from jsonb_array_elements_text(r->'village_ids') with ordinality v;
    n := n + 1;
  end loop;
  return n;
end $$;

-- p_rows: [{name, taluka, district, pincode, lat, lng}]. Existing villages
-- (same name, taluka and district) keep their row; a location in the file
-- fills or replaces theirs.
create function public.import_villages(p_rows jsonb, out added int, out updated int)
language plpgsql security invoker set search_path = public as $$
declare r jsonb; was_new boolean;
begin
  if not has_role('owner','manager') then raise exception 'not allowed'; end if;
  added := 0; updated := 0;
  for r in select * from jsonb_array_elements(p_rows) loop
    continue when coalesce(btrim(r->>'name'), '') = '';
    insert into villages (name, taluka, district, pincode, lat, lng, location_source)
    values (btrim(r->>'name'), nullif(btrim(r->>'taluka'), ''), nullif(btrim(r->>'district'), ''),
            nullif(btrim(r->>'pincode'), ''), nullif(r->>'lat', '')::double precision,
            nullif(r->>'lng', '')::double precision,
            case when nullif(r->>'lat', '') is not null then 'upload' end)
    on conflict ((lower(btrim(name))), (lower(coalesce(btrim(taluka), ''))), (lower(coalesce(btrim(district), ''))))
    do update set
      pincode = coalesce(excluded.pincode, villages.pincode),
      lat = coalesce(excluded.lat, villages.lat),
      lng = coalesce(excluded.lng, villages.lng),
      location_source = coalesce(excluded.location_source, villages.location_source),
      is_active = true
    returning (xmax = 0) into was_new;
    if was_new then added := added + 1; else updated := updated + 1; end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 7. Security
-- ---------------------------------------------------------------------
alter table public.villages     enable row level security;
alter table public.field_routes enable row level security;
alter table public.route_stops  enable row level security;

create policy villages_select on public.villages for select to authenticated using (is_staff());
create policy villages_write  on public.villages for all to authenticated
  using (has_role('owner','manager')) with check (has_role('owner','manager'));

create policy field_routes_select on public.field_routes for select to authenticated
  using (has_role('owner','manager') or assigned_to = auth.uid());
create policy field_routes_write on public.field_routes for all to authenticated
  using (has_role('owner','manager')) with check (has_role('owner','manager'));

create policy route_stops_select on public.route_stops for select to authenticated
  using (can_work_route(route_id));
create policy route_stops_insert on public.route_stops for insert to authenticated
  with check (has_role('owner','manager'));
create policy route_stops_update on public.route_stops for update to authenticated
  using (can_work_route(route_id)) with check (can_work_route(route_id));
create policy route_stops_delete on public.route_stops for delete to authenticated
  using (has_role('owner','manager'));

-- Lead photos: private bucket, '<member id>/<file>'.
insert into storage.buckets (id, name, public) values ('lead-photos', 'lead-photos', false);
create policy "lead photos read" on storage.objects for select to authenticated
  using (bucket_id = 'lead-photos'
         and (public.has_role('owner','manager')
              or (public.can_do_field_work() and (storage.foldername(name))[1] = auth.uid()::text)));
create policy "lead photos upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'lead-photos' and public.can_do_field_work()
              and (storage.foldername(name))[1] = auth.uid()::text);

revoke execute on function
  public.geo_distance_m(double precision, double precision, double precision, double precision),
  public.mobile10(text),
  public.can_do_field_work(),
  public.can_work_route(uuid),
  public.find_similar_shops(text, double precision, double precision, uuid),
  public.save_route_plan(jsonb),
  public.import_villages(jsonb)
from public, anon;
grant execute on function
  public.geo_distance_m(double precision, double precision, double precision, double precision),
  public.mobile10(text),
  public.can_do_field_work(),
  public.can_work_route(uuid),
  public.find_similar_shops(text, double precision, double precision, uuid),
  public.save_route_plan(jsonb),
  public.import_villages(jsonb)
to authenticated;

-- Live updates for the office (Phase 2 live map) and the member's phone.
alter publication supabase_realtime add table public.field_routes, public.route_stops;
