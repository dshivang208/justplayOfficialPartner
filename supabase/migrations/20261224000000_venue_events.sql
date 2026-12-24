-- ============================================================================
-- Venue-created events (leagues, tournaments, classes, meetups).
-- A venue owner creates the event in the Partner app; it is published straight
-- to the public Events page (and the venue's own page) of the Consumer app.
-- Admin sees and can edit/delete it with the existing admin Events tools.
-- ============================================================================

alter table public.events
  add column if not exists created_by_partner  uuid references public.partners (id) on delete set null,
  add column if not exists status              text not null default 'published',
  add column if not exists format              text,
  add column if not exists team_size           integer not null default 1,
  add column if not exists registration_deadline date,
  add column if not exists prizes              text,
  add column if not exists rules               text,
  add column if not exists contact_phone       text,
  add column if not exists cancelled_reason    text;

alter table public.events drop constraint if exists events_status_check;
alter table public.events add constraint events_status_check
  check (status in ('published', 'cancelled'));

create index if not exists idx_events_venue_id on public.events (venue_id, date);

-- Public read: only published events. Admin read policy ("events admin read") is unchanged.
drop policy if exists "events public read" on public.events;
create policy "events public read" on public.events
  for select using (status = 'published');

-- Nobody can register for a cancelled event or after the deadline.
create or replace function public._guard_event_registration()
returns trigger language plpgsql security definer set search_path = public as $$
declare e public.events;
begin
  select * into e from public.events where id = new.event_id;
  if e.id is null then raise exception 'EVENT_NOT_FOUND'; end if;
  if e.status <> 'published' then raise exception 'EVENT_NOT_OPEN'; end if;
  if e.registration_deadline is not null and e.registration_deadline < current_date then
    raise exception 'REGISTRATION_CLOSED';
  end if;
  if e.date < current_date then raise exception 'EVENT_ALREADY_HAPPENED'; end if;
  return new;
end $$;
drop trigger if exists trg_guard_event_registration on public.event_registrations;
create trigger trg_guard_event_registration
  before insert on public.event_registrations
  for each row execute function public._guard_event_registration();

-- ------------------------------------------------------------------ helpers
create or replace function public._validate_partner_event(
  p_title text, p_description text, p_date date, p_sport text, p_kind text, p_format text,
  p_entry_fee integer, p_limit integer, p_team_size integer, p_deadline date,
  p_check_future boolean
) returns void language plpgsql immutable as $$
begin
  if p_title is null or char_length(btrim(p_title)) < 3 then raise exception 'TITLE_REQUIRED'; end if;
  if char_length(btrim(p_title)) > 120 then raise exception 'TITLE_TOO_LONG'; end if;
  if p_description is not null and char_length(p_description) > 3000 then raise exception 'DESCRIPTION_TOO_LONG'; end if;
  if p_date is null or (p_check_future and p_date < current_date) then raise exception 'DATE_MUST_BE_FUTURE'; end if;
  if p_sport is null or char_length(btrim(p_sport)) = 0 then raise exception 'SPORT_REQUIRED'; end if;
  if p_kind not in ('Tournament', 'Coaching Camp', 'Meetup') then raise exception 'INVALID_KIND'; end if;
  if p_format is not null and p_format not in ('Knockout', 'League', 'Round robin', 'Open play', 'Class', 'Camp', 'Meetup') then
    raise exception 'INVALID_FORMAT';
  end if;
  if p_entry_fee is null or p_entry_fee < 0 or p_entry_fee > 50000 then raise exception 'INVALID_ENTRY_FEE'; end if;
  if p_limit is null or p_limit < 2 or p_limit > 2000 then raise exception 'INVALID_PARTICIPANT_LIMIT'; end if;
  if p_team_size is null or p_team_size < 1 or p_team_size > 20 then raise exception 'INVALID_TEAM_SIZE'; end if;
  if p_deadline is not null and p_deadline > p_date then raise exception 'DEADLINE_AFTER_EVENT'; end if;
end $$;

-- ------------------------------------------------------------------ create
create or replace function public.partner_create_event(
  p_venue_id uuid, p_title text, p_description text, p_date date, p_time_label text,
  p_sport text, p_kind text, p_format text, p_entry_fee integer, p_fee_unit text,
  p_participant_limit integer, p_team_size integer, p_registration_deadline date,
  p_prizes text, p_rules text, p_image_url text, p_contact_phone text
) returns public.events
language plpgsql security definer set search_path = public as $$
declare
  v_partner uuid; v_venue_name text; v_event public.events;
begin
  if public.partner_role_for_venue(p_venue_id) is distinct from 'owner' then raise exception 'NOT_ALLOWED'; end if;
  perform public._validate_partner_event(p_title, p_description, p_date, p_sport, p_kind, p_format,
    p_entry_fee, p_participant_limit, p_team_size, p_registration_deadline, true);

  v_partner := auth.uid();
  select name into v_venue_name from public.venues where id = p_venue_id;

  insert into public.events (title, description, date, venue_id, sport, entry_fee, fee_unit,
      participant_limit, kind, format, time_label, cta_type, image_url, organizer_info,
      created_by_partner, status, team_size, registration_deadline, prizes, rules, contact_phone)
  values (btrim(p_title), nullif(btrim(coalesce(p_description, '')), ''), p_date, p_venue_id, btrim(p_sport),
      p_entry_fee, coalesce(nullif(btrim(p_fee_unit), ''), case when p_team_size > 1 then 'per team' else 'per player' end),
      p_participant_limit, p_kind, p_format, nullif(btrim(coalesce(p_time_label, '')), ''), 'register',
      nullif(btrim(coalesce(p_image_url, '')), ''),
      jsonb_build_object('name', coalesce(v_venue_name, 'Venue'), 'about', 'Hosted by ' || coalesce(v_venue_name, 'the venue')),
      v_partner, 'published', p_team_size, p_registration_deadline,
      nullif(btrim(coalesce(p_prizes, '')), ''), nullif(btrim(coalesce(p_rules, '')), ''),
      nullif(btrim(coalesce(p_contact_phone, '')), ''))
  returning * into v_event;
  return v_event;
end $$;
grant execute on function public.partner_create_event(uuid,text,text,date,text,text,text,text,integer,text,integer,integer,date,text,text,text,text) to authenticated;

-- ------------------------------------------------------------------ update
create or replace function public.partner_update_event(
  p_event_id uuid, p_title text, p_description text, p_date date, p_time_label text,
  p_sport text, p_kind text, p_format text, p_entry_fee integer, p_fee_unit text,
  p_participant_limit integer, p_team_size integer, p_registration_deadline date,
  p_prizes text, p_rules text, p_image_url text, p_contact_phone text
) returns public.events
language plpgsql security definer set search_path = public as $$
declare cur public.events; v_paid integer; v_event public.events;
begin
  select * into cur from public.events where id = p_event_id;
  if cur.id is null then raise exception 'EVENT_NOT_FOUND'; end if;
  if cur.created_by_partner is null or public.partner_role_for_venue(cur.venue_id) is distinct from 'owner' then
    raise exception 'NOT_ALLOWED';
  end if;
  if cur.status = 'cancelled' then raise exception 'EVENT_CANCELLED'; end if;
  perform public._validate_partner_event(p_title, p_description, p_date, p_sport, p_kind, p_format,
    p_entry_fee, p_participant_limit, p_team_size, p_registration_deadline, false);
  if p_participant_limit < cur.participant_count then raise exception 'LIMIT_BELOW_REGISTERED'; end if;

  select count(*) into v_paid from public.event_registrations
   where event_id = p_event_id and status in ('pending', 'confirmed');
  if v_paid > 0 and (p_entry_fee <> cur.entry_fee or p_team_size <> cur.team_size) then
    raise exception 'FEE_LOCKED_AFTER_REGISTRATIONS';
  end if;

  update public.events set
    title = btrim(p_title), description = nullif(btrim(coalesce(p_description, '')), ''), date = p_date,
    time_label = nullif(btrim(coalesce(p_time_label, '')), ''), sport = btrim(p_sport), kind = p_kind,
    format = p_format, entry_fee = p_entry_fee,
    fee_unit = coalesce(nullif(btrim(p_fee_unit), ''), fee_unit), participant_limit = p_participant_limit,
    team_size = p_team_size, registration_deadline = p_registration_deadline,
    prizes = nullif(btrim(coalesce(p_prizes, '')), ''), rules = nullif(btrim(coalesce(p_rules, '')), ''),
    image_url = nullif(btrim(coalesce(p_image_url, '')), ''),
    contact_phone = nullif(btrim(coalesce(p_contact_phone, '')), '')
  where id = p_event_id returning * into v_event;
  return v_event;
end $$;
grant execute on function public.partner_update_event(uuid,text,text,date,text,text,text,text,integer,text,integer,integer,date,text,text,text,text) to authenticated;

-- ------------------------------------------------------------------ cancel
create or replace function public.partner_cancel_event(p_event_id uuid, p_reason text)
returns public.events
language plpgsql security definer set search_path = public as $$
declare cur public.events; v_paid integer; v_event public.events;
begin
  select * into cur from public.events where id = p_event_id;
  if cur.id is null then raise exception 'EVENT_NOT_FOUND'; end if;
  if cur.created_by_partner is null or public.partner_role_for_venue(cur.venue_id) is distinct from 'owner' then
    raise exception 'NOT_ALLOWED';
  end if;
  select count(*) into v_paid from public.event_registrations
   where event_id = p_event_id and status = 'confirmed' and coalesce(amount_paid, 0) > 0;
  if v_paid > 0 then raise exception 'EVENT_HAS_PAID_REGISTRATIONS'; end if;

  update public.event_registrations set status = 'cancelled', cancellation_reason = 'event_cancelled'
   where event_id = p_event_id and status in ('pending', 'confirmed');
  update public.events set status = 'cancelled', cancelled_reason = nullif(btrim(coalesce(p_reason, '')), ''),
         participant_count = 0
   where id = p_event_id returning * into v_event;
  return v_event;
end $$;
grant execute on function public.partner_cancel_event(uuid, text) to authenticated;

-- ------------------------------------------------------------------ read
create or replace function public.partner_list_events(p_venue_id uuid)
returns jsonb language plpgsql security definer stable set search_path = public as $$
begin
  if public.partner_role_for_venue(p_venue_id) is null then raise exception 'NOT_ALLOWED'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(e) || jsonb_build_object(
        'confirmed_count', (select count(*) from public.event_registrations r where r.event_id = e.id and r.status = 'confirmed'),
        'revenue', (select coalesce(sum(r.amount_paid), 0) from public.event_registrations r where r.event_id = e.id and r.status = 'confirmed'),
        'editable', e.created_by_partner is not null)
      order by e.date desc, e.created_at desc)
    from public.events e where e.venue_id = p_venue_id), '[]'::jsonb);
end $$;
grant execute on function public.partner_list_events(uuid) to authenticated;

create or replace function public.partner_event_registrations(p_event_id uuid)
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare v_venue uuid;
begin
  select venue_id into v_venue from public.events where id = p_event_id;
  if v_venue is null or public.partner_role_for_venue(v_venue) is null then raise exception 'NOT_ALLOWED'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'name', u.name, 'phone', u.phone, 'status', r.status,
             'amount_paid', r.amount_paid, 'registered_at', r.registered_at) order by r.registered_at)
    from public.event_registrations r left join public.users u on u.id = r.user_id
    where r.event_id = p_event_id and r.status in ('pending', 'confirmed')), '[]'::jsonb);
end $$;
grant execute on function public.partner_event_registrations(uuid) to authenticated;
