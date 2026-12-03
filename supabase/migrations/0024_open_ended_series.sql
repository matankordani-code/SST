-- SST · weekly sessions with no end date. Every night the system keeps each
-- weekly series booked 12 weeks ahead, as long as the series still has a
-- future planned session and the client is active. To stop a series, remove
-- its future sessions (calendar: "הסרה מהלו״ז מכאן והלאה"); a single
-- cancellation does not stop it.
-- Times stay on the same Israeli wall-clock hour across summer/winter time.
-- Run once in Supabase SQL Editor (after 0023). Safe to run again.

create or replace function public.extend_weekly_series(p_weeks int default 12)
returns int language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_next timestamptz;
  v_until timestamptz := now() + make_interval(days => 7 * p_weeks);
  v_added int := 0;
begin
  for r in
    select distinct on (s.series_id) s.series_id, s.client_id, s.duration_min, s.starts_at
      from public.sessions s
      join public.clients c on c.id = s.client_id and c.is_active
     where s.series_id is not null
       and exists (select 1 from public.sessions f
                    where f.series_id = s.series_id and f.status = 'planned' and f.starts_at > now())
     order by s.series_id, s.starts_at desc
  loop
    v_next := ((r.starts_at at time zone 'Asia/Jerusalem') + interval '7 days') at time zone 'Asia/Jerusalem';
    while v_next < v_until loop
      insert into public.sessions (client_id, starts_at, duration_min, series_id)
      values (r.client_id, v_next, r.duration_min, r.series_id);
      v_added := v_added + 1;
      v_next := ((v_next at time zone 'Asia/Jerusalem') + interval '7 days') at time zone 'Asia/Jerusalem';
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
