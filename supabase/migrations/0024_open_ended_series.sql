-- SST · recurring sessions like a calendar: every week or every 2 weeks, with
-- no end date (or until a date). Every night the system keeps each series
-- booked 12 weeks ahead, as long as the series still has a future planned
-- session, the client is active and the end date (if any) is not reached.
-- A series can be changed "from this session on" (new day/time): the app
-- removes the later sessions and starts a new series from the new date.
-- To stop a series, remove its future sessions (calendar: "הסרה מהלו״ז
-- מכאן והלאה"); a single cancellation does not stop it.
-- Times stay on the same Israeli wall-clock hour across summer/winter time.
-- Run once in Supabase SQL Editor (after 0023). Safe to run again.

-- How a weekly series repeats. Series without a row here repeat every week
-- with no end (e.g. the ones from the pilot import).
create table if not exists public.session_series (
  id             uuid primary key,
  client_id      uuid not null references public.clients (id) on delete cascade,
  interval_weeks int  not null default 1 check (interval_weeks between 1 and 4),
  ends_on        date,
  created_at     timestamptz not null default now()
);
alter table public.session_series enable row level security;
drop policy if exists "series: in scope reads" on public.session_series;
create policy "series: in scope reads" on public.session_series for select to authenticated
  using (exists (select 1 from public.clients c where c.id = session_series.client_id and public.in_scope('calendar', c.therapist_id)));
grant select on public.session_series to authenticated;

-- Saves a series' repeat rule. Allowed to whoever may book for this client.
create or replace function public.save_session_series(p_id uuid, p_client uuid, p_interval int, p_ends_on date)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_therapist uuid;
begin
  select therapist_id into v_therapist from public.clients where id = p_client;
  if not found or not public.in_scope('calendar', v_therapist) then
    return 'forbidden';
  end if;
  insert into public.session_series (id, client_id, interval_weeks, ends_on)
  values (p_id, p_client, greatest(1, least(4, coalesce(p_interval, 1))), p_ends_on)
  on conflict (id) do update set interval_weeks = excluded.interval_weeks, ends_on = excluded.ends_on;
  return 'ok';
end;
$$;
revoke all on function public.save_session_series(uuid, uuid, int, date) from public;
grant execute on function public.save_session_series(uuid, uuid, int, date) to authenticated;

create or replace function public.extend_weekly_series(p_weeks int default 12)
returns int language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_step interval;
  v_next timestamptz;
  v_until timestamptz := now() + make_interval(days => 7 * p_weeks);
  v_added int := 0;
begin
  for r in
    select distinct on (s.series_id) s.series_id, s.client_id, s.duration_min, s.starts_at,
           coalesce(ss.interval_weeks, 1) as every, ss.ends_on
      from public.sessions s
      join public.clients c on c.id = s.client_id and c.is_active
      left join public.session_series ss on ss.id = s.series_id
     where s.series_id is not null
       and exists (select 1 from public.sessions f
                    where f.series_id = s.series_id and f.status = 'planned' and f.starts_at > now())
     order by s.series_id, s.starts_at desc
  loop
    v_step := make_interval(days => 7 * r.every);
    v_next := ((r.starts_at at time zone 'Asia/Jerusalem') + v_step) at time zone 'Asia/Jerusalem';
    while v_next < v_until and (r.ends_on is null or (v_next at time zone 'Asia/Jerusalem')::date <= r.ends_on) loop
      insert into public.sessions (client_id, starts_at, duration_min, series_id)
      values (r.client_id, v_next, r.duration_min, r.series_id);
      v_added := v_added + 1;
      v_next := ((v_next at time zone 'Asia/Jerusalem') + v_step) at time zone 'Asia/Jerusalem';
    end loop;
  end loop;
  return v_added;
end;
$$;
revoke all on function public.extend_weekly_series(int) from public, anon, authenticated;

create extension if not exists pg_cron;
select cron.unschedule('sst-extend-series') where exists (select 1 from cron.job where jobname = 'sst-extend-series');
select cron.schedule('sst-extend-series', '30 1 * * *', $$ select public.extend_weekly_series() $$);

-- Top up once now.
select public.extend_weekly_series() as sessions_added;
