-- =============================================================================
-- OMSUN Platform — remove Govt Fee, Government Price Cap and Cap Source
-- =============================================================================
-- Aditya (2026-12-03): a service has only two prices, Service Charge and
-- Retailer Commission. Customer Price is now just the Service Charge.
--   * services: price_cap and price_cap_note are dropped, with their trigger.
--   * services and service_requests: every saved Govt Fee is deleted (set to 0)
--     on services and on past requests, and Customer Price / Amount Due are
--     recomputed without it.
--   * govt_fee itself stays as an always-0 column only so Mitra builds already
--     on phones (which still read it) keep working until they update.
--     Drop it once every phone runs a build without it.
-- =============================================================================

-- 1. Price cap -------------------------------------------------------------
drop view public.service_price_history;
drop trigger services_price_cap on public.services;
drop function public.tg_services_price_cap();
alter table public.services drop column price_cap, drop column price_cap_note;

-- 2. Price changes from the audit log: service charge and commission only ---
create view public.service_price_history with (security_invoker = true) as
select (a.new_data->>'id')::uuid                      as service_id,
       a.created_at                                   as changed_at,
       a.actor                                        as changed_by,
       p.full_name                                    as changed_by_name,
       (a.old_data->>'service_charge')::numeric       as old_service_charge,
       (a.new_data->>'service_charge')::numeric       as new_service_charge,
       (a.old_data->>'retailer_commission')::numeric  as old_commission,
       (a.new_data->>'retailer_commission')::numeric  as new_commission
from public.audit_logs a
left join public.profiles p on p.id = a.actor
where a.table_name = 'services'
  and (a.action = 'INSERT'
       or a.old_data->'service_charge' is distinct from a.new_data->'service_charge'
       or a.old_data->'retailer_commission' is distinct from a.new_data->'retailer_commission');
grant select on public.service_price_history to authenticated;

-- 3. Triggers no longer use govt_fee ---------------------------------------
create or replace function public.tg_services_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not has_role('owner') and (
       new.service_charge is distinct from old.service_charge
    or new.retailer_commission is distinct from old.retailer_commission) then
    raise exception 'only the owner can change prices or commission';
  end if;
  return new;
end $$;

create or replace function public.tg_requests_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  s services;
  rid uuid;
begin
  if auth.uid() is not null then
    if has_role('retailer') then
      select r.id into rid from retailers r where r.id = my_retailer_id() and r.status = 'approved';
      if rid is null then raise exception 'retailer account is not approved yet'; end if;
      new.channel := 'retailer';
      new.retailer_id := rid;
      new.assigned_to := null;
      if not exists (select 1 from customers c where c.id = new.customer_id and c.retailer_id = rid) then
        raise exception 'customer does not belong to this retailer';
      end if;
    elsif not has_role('owner','manager','service_executive') then
      raise exception 'this role cannot create service requests';
    end if;
    new.created_by := auth.uid();
  end if;

  select * into s from services where id = new.service_id;
  if not found or not s.is_active then raise exception 'service is not available'; end if;
  if new.channel = 'retailer' and not s.available_to_retailers then
    raise exception 'service is not offered to retailers';
  end if;

  new.request_number      := coalesce(new.request_number, next_request_number());
  new.status              := case when new.assigned_to is not null then 'assigned' else 'new' end;
  new.govt_fee            := 0;
  new.service_charge      := s.service_charge;
  new.retailer_commission := case when new.retailer_id is null then 0 else s.retailer_commission end;
  new.amount_due          := s.service_charge - new.retailer_commission;
  new.amount_paid         := 0;
  new.payment_status      := 'unpaid';
  new.submitted_at        := now();
  new.completed_at        := null;

  if new.channel = 'walk_in' then
    perform pg_advisory_xact_lock(hashtext('omsun_token'));
    new.token_date := today_ist();
    select coalesce(max(token_number), 0) + 1 into new.token_number
    from service_requests where token_date = new.token_date;
  else
    new.token_date := null;
    new.token_number := null;
  end if;
  return new;
end $$;

create or replace function public.tg_requests_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  system_call boolean := auth.uid() is null;
  internal    boolean := is_internal();
  -- customer_price is generated, so it is not yet set on NEW in a BEFORE trigger
  frozen      text[]  := array['status','last_status_note','updated_at','customer_price'];
begin
  if not system_call and not internal then
    -- amount_paid is maintained only from payments
    if new.amount_paid is distinct from old.amount_paid then
      raise exception 'amount paid is updated from payments only';
    end if;
    -- retailers and service staff may only move the status
    if has_role('retailer','service_executive')
       and (to_jsonb(new) - frozen) is distinct from (to_jsonb(old) - frozen) then
      raise exception 'only the status and its note can be changed';
    end if;
    -- snapshot and ownership fields: owner only
    if not has_role('owner') and (
         new.service_charge is distinct from old.service_charge
      or new.retailer_commission is distinct from old.retailer_commission
      or new.retailer_id is distinct from old.retailer_id
      or new.channel is distinct from old.channel
      or new.request_number is distinct from old.request_number
      or new.token_number is distinct from old.token_number) then
      raise exception 'only the owner can change price, retailer or numbering';
    end if;
  end if;

  -- assigning a new request moves it to "assigned"
  if old.status = 'new' and new.status = 'new' and new.assigned_to is not null then
    new.status := 'assigned';
  end if;

  if new.status is distinct from old.status and not system_call then
    if has_role('retailer') and not (
         (old.status = 'new' and new.status = 'cancelled')
      or (old.status = 'documents_required' and new.status = 'documents_received')) then
      raise exception 'retailer can only cancel a new request or confirm documents';
    end if;
    if has_role('service_executive') and new.status = 'cancelled' then
      raise exception 'only manager or owner can cancel';
    end if;
    if not request_transition_allowed(old.status, new.status)
       and not (has_role('owner')
                and old.status in ('completed','rejected','cancelled')
                and new.status = 'under_process') then
      raise exception 'status cannot move from % to %', old.status, new.status;
    end if;
  end if;

  if new.status is distinct from old.status then
    -- a note left over from the previous change does not carry into this one
    if new.last_status_note is not distinct from old.last_status_note then
      new.last_status_note := null;
    end if;
    if new.status = 'assigned' and new.assigned_to is null then
      raise exception 'assign an employee first';
    end if;
    if new.status in ('rejected','documents_required','cancelled')
       and coalesce(btrim(new.last_status_note), '') = '' then
      raise exception 'a note is required for status %', new.status;
    end if;
    if new.status = 'completed' then
      if not exists (select 1 from request_documents d
                     where d.request_id = new.id and d.kind = 'output') then
        raise exception 'attach the completed document before marking completed';
      end if;
      if new.channel = 'walk_in' and new.amount_paid < new.amount_due then
        raise exception 'walk-in request must be fully paid before completion';
      end if;
      new.completed_at := now();
    else
      new.completed_at := null;
    end if;
  end if;

  new.amount_due := new.service_charge - new.retailer_commission;
  new.payment_status := case
    when new.amount_paid >= new.amount_due then 'paid'
    when new.amount_paid > 0 then 'partial'
    else 'unpaid' end;
  new.updated_at := now();
  return new;
end $$;

-- 4. Delete the saved Govt Fees and recompute prices -------------------------
-- customer_price depends on govt_fee, so both are rebuilt.
alter table public.services
  drop column customer_price,
  drop column govt_fee;
alter table public.services
  add column govt_fee numeric(10,2) not null default 0 check (govt_fee = 0),
  add column customer_price numeric(10,2) generated always as (service_charge) stored;
comment on column public.services.govt_fee is
  'Always 0. Kept only for Mitra builds that still read it; drop when all phones are updated.';

alter table public.service_requests
  drop column customer_price,
  drop column govt_fee;
alter table public.service_requests
  add column govt_fee numeric(10,2) not null default 0 check (govt_fee = 0),
  add column customer_price numeric(10,2) generated always as (service_charge) stored;
comment on column public.service_requests.govt_fee is
  'Always 0. Kept only for Mitra builds that still read it; drop when all phones are updated.';

-- Amount Due and payment status of past requests without the Govt Fee.
-- Runs as a system update, so the request trigger recomputes both.
update public.service_requests
set amount_due = service_charge - retailer_commission
where amount_due is distinct from service_charge - retailer_commission;
