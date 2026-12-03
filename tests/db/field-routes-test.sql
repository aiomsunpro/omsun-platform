\set ON_ERROR_STOP 1
-- Field routes and shop leads: the office plans, the member visits and adds leads.
create or replace function public.t_as(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function public.t_check(ok boolean, what text) returns text language plpgsql as $$
begin if not ok then raise exception 'FAIL: %', what; end if; return 'ok: ' || what; end $$;
grant execute on function t_as(text), t_check(boolean, text) to authenticated;

insert into auth.users(id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000f1', 'fieldboss@example.com', '{"full_name":"Field Boss"}'),
 ('00000000-0000-0000-0000-0000000000f2', 'ravi@example.com', '{"full_name":"Ravi Field"}'),
 ('00000000-0000-0000-0000-0000000000f3', 'sunil@example.com', '{"full_name":"Sunil Field"}'),
 ('00000000-0000-0000-0000-0000000000f4', 'shop@example.com', '{"full_name":"Some Retailer"}');
update profiles set role = 'manager' where id = '00000000-0000-0000-0000-0000000000f1';
update profiles set role = 'sales_executive' where id in ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000f3');

set role authenticated;

-- office imports villages; a repeat row updates instead of duplicating
select t_as('00000000-0000-0000-0000-0000000000f1');
select t_check((select added = 3 and updated = 0 from import_villages('[
  {"name":"Naichakur","taluka":"Omerga","district":"Dharashiv","lat":"17.80","lng":"76.60"},
  {"name":"Kawatha","taluka":"Omerga","district":"Dharashiv"},
  {"name":"Dalimb","taluka":"Omerga","district":"Dharashiv","lat":"17.85","lng":"76.55"}]'::jsonb)), 'villages imported');
select t_check((select added = 0 and updated = 1 from import_villages('[{"name":" kawatha ","taluka":"OMERGA","district":"dharashiv","pincode":"413606"}]'::jsonb)), 'repeat village updates');
select t_check((select count(*) = 3 from villages), 'no duplicate village');

-- a route can't go to a retailer
do $$ begin
  perform save_route_plan(jsonb_build_array(jsonb_build_object('route_date', today_ist(), 'name', 'X',
    'assigned_to', '00000000-0000-0000-0000-0000000000f4', 'village_ids', '[]'::jsonb)));
  raise exception 'FAIL: route given to a retailer';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
end $$;

select t_check(save_route_plan(jsonb_build_array(
  jsonb_build_object('route_date', today_ist(), 'name', 'Omerga A', 'assigned_to', '00000000-0000-0000-0000-0000000000f2',
    'planned_km', 42.5,
    'village_ids', (select jsonb_agg(id order by name desc) from villages)),
  jsonb_build_object('route_date', today_ist(), 'name', 'Omerga B', 'assigned_to', '00000000-0000-0000-0000-0000000000f3',
    'village_ids', '[]'::jsonb))) = 2, 'plan saved');
select t_check((select string_agg(v.name, ',' order by s.stop_order) from route_stops s join villages v on v.id = s.village_id
  join field_routes r on r.id = s.route_id where r.name = 'Omerga A') = 'Naichakur,Kawatha,Dalimb', 'stops keep plan order');

-- Ravi sees only his route
select t_as('00000000-0000-0000-0000-0000000000f2');
select t_check((select count(*) = 1 from field_routes where route_date = today_ist()), 'member sees own route only');
select t_check((select count(*) = 3 from route_stops), 'member sees own stops');
select set_config('t.stop', (select id::text from route_stops limit 1), false);
select t_check((select count(*) = 3 from villages), 'member can read villages');
do $$ begin
  insert into villages(name) values ('Hack');
  raise exception 'FAIL: member added village';
exception when insufficient_privilege then null; end $$;

-- check in at Kawatha (no location yet): village learns it from the phone
update route_stops set check_lat = 17.83, check_lng = 76.58
 where village_id = (select id from villages where name = 'Kawatha');
select t_check((select lat = 17.83 and location_source = 'visit' from villages where name = 'Kawatha'), 'village location from first visit');
select t_check((select status = 'in_progress' from field_routes where name = 'Omerga A'), 'route in progress');
do $$ begin
  update route_stops set stop_order = 9 where village_id = (select id from villages where name = 'Kawatha');
  raise exception 'FAIL: member changed the plan';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
end $$;

-- add a shop lead at that stop
insert into leads(full_name, mobile, shop_name, business_type, stage, route_stop_id, lat, lng, client_id)
values ('Ganesh Patil', '+91 98220 11111', 'Ganesh Kirana', 'Kirana', 'interested',
  (select s.id from route_stops s join villages v on v.id = s.village_id where v.name = 'Kawatha'),
  17.8301, 76.5801, '50000000-0000-0000-0000-0000000000f1');
select t_check((select village = 'Kawatha' and taluka = 'Omerga' and source = 'field_visit'
  and assigned_to = auth.uid() and duplicate_of is null and lead_type = 'retailer'
  from leads where client_id = '50000000-0000-0000-0000-0000000000f1'), 'field lead filled in');
-- the same lead sent twice after a dropped connection is refused
do $$ begin
  insert into leads(full_name, mobile, client_id) values ('Ganesh Patil', '9822011111', '50000000-0000-0000-0000-0000000000f1');
  raise exception 'FAIL: resend saved twice';
exception when unique_violation then null; end $$;

-- photo goes in the member's own folder only
insert into storage.objects(bucket_id, name) values ('lead-photos', '00000000-0000-0000-0000-0000000000f2/shop.jpg');
do $$ begin
  insert into storage.objects(bucket_id, name) values ('lead-photos', '00000000-0000-0000-0000-0000000000f3/shop.jpg');
  raise exception 'FAIL: photo in someone else''s folder';
exception when insufficient_privilege then null; end $$;

-- Sunil can't add a lead to Ravi's stop, can't see Ravi's lead, but is warned about the shop
select t_as('00000000-0000-0000-0000-0000000000f3');
do $$ begin
  insert into leads(full_name, mobile, route_stop_id)
  values ('X', '9000000000', current_setting('t.stop')::uuid);
  raise exception 'FAIL: lead on someone else''s stop';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
end $$;
select t_check(not exists (select 1 from leads), 'other member cannot see the lead');
select t_check((select reason = 'same_mobile' and shop_name = 'Ganesh Kirana' and added_by = 'Ravi Field'
  from find_similar_shops('9822011111')), 'duplicate by mobile');
select t_check((select reason = 'nearby' and distance_m < 40 from find_similar_shops('9000000000', 17.8302, 76.5801)), 'duplicate by place');
select t_check(not exists (select 1 from find_similar_shops('9000000000', 17.84, 76.59)), 'far shop is not a duplicate');
insert into leads(full_name, mobile, shop_name) values ('Ganesh P', '09822011111', 'Ganesh Store');
select t_check((select duplicate_of is not null from leads where shop_name = 'Ganesh Store'), 'repeat mobile flagged');

-- retailer can't use any of it
select t_as('00000000-0000-0000-0000-0000000000f4');
select t_check(not exists (select 1 from villages) and not exists (select 1 from field_routes), 'retailer sees nothing');
do $$ begin
  perform find_similar_shops('9822011111');
  raise exception 'FAIL: retailer ran duplicate check';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
end $$;

-- finishing every stop finishes the route
select t_as('00000000-0000-0000-0000-0000000000f2');
update route_stops set status = 'done';
select t_check((select status = 'done' from field_routes where name = 'Omerga A'), 'route done');
select t_check((select bool_and(finished_at is not null) from route_stops), 'finish time recorded');

reset role;
select 'FIELD ROUTE TESTS PASSED';
