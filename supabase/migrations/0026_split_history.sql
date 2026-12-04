-- SST · therapist tier from a date. Moving a therapist up a tier (190 → 220 →
-- 260) applies from the date the owner picks: sessions before it keep the
-- old tier, in settlements, income and exports alike.
-- Run once in Supabase SQL Editor (after 0025). Safe to run again.

create table if not exists public.therapist_split_history (
  therapist_id uuid not null references public.therapists (id) on delete cascade,
  split        public.split_model not null,
  from_date    date not null,
  created_at   timestamptz not null default now(),
  primary key (therapist_id, from_date)
);
alter table public.therapist_split_history enable row level security;
drop policy if exists "split history: staff or own reads" on public.therapist_split_history;
create policy "split history: staff or own reads" on public.therapist_split_history for select to authenticated
  using (public.is_owner() or public.can('staff', 2) or therapist_id = public.my_therapist_id());
grant select on public.therapist_split_history to authenticated;

-- The tier in force for a therapist on a session's (Israeli) date.
create or replace function public.split_at(p_therapist uuid, p_default public.split_model, p_at timestamptz)
returns public.split_model language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select h.split from public.therapist_split_history h
      where h.therapist_id = p_therapist and h.from_date <= (p_at at time zone 'Asia/Jerusalem')::date
      order by h.from_date desc limit 1),
    p_default);
$$;
grant execute on function public.split_at(uuid, public.split_model, timestamptz) to authenticated;

-- Owner / staff managers: set a therapist's tier from a date. The first time,
-- the current tier is kept for everything before.
create or replace function public.set_therapist_split(p_therapist uuid, p_split text, p_from date)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_current public.split_model;
begin
  if not (public.is_owner() or public.can('staff', 2)) then
    return 'forbidden';
  end if;
  select split into v_current from public.therapists where id = p_therapist;
  if not found then
    return 'not found';
  end if;
  if not exists (select 1 from public.therapist_split_history where therapist_id = p_therapist) then
    insert into public.therapist_split_history (therapist_id, split, from_date) values (p_therapist, v_current, date '2000-01-01');
  end if;
  insert into public.therapist_split_history (therapist_id, split, from_date)
  values (p_therapist, p_split::public.split_model, coalesce(p_from, current_date))
  on conflict (therapist_id, from_date) do update set split = excluded.split, created_at = now();
  -- therapists.split shows the tier in force today.
  update public.therapists
     set split = public.split_at(p_therapist, v_current, now())
   where id = p_therapist;
  return 'ok';
end;
$$;
revoke all on function public.set_therapist_split(uuid, text, date) from public;
grant execute on function public.set_therapist_split(uuid, text, date) to authenticated;

-- Gal moved from 260 to 190 on 4.12.2026 (before this history existed):
-- 260 until the end of November, 190 from 1.12.2026 (December not yet settled).
insert into public.therapist_split_history (therapist_id, split, from_date)
select t.id, v.split::public.split_model, v.from_date
  from public.therapists t
  cross join (values ('split_260_90', date '2000-01-01'), ('split_190', date '2026-12-01')) as v(split, from_date)
 where t.display_name = 'גל'
   and not exists (select 1 from public.therapist_split_history h where h.therapist_id = t.id)
on conflict do nothing;

-- Every calculation that splits a session (settlement lines, income, the
-- accountant export) now uses the tier on the session's date, not today's.
do $$
declare
  r record;
  v_pairs text[][] := array[
    array['staff_share(s.status, s.price, t.split, t.per_lesson_pay)',
          'staff_share(s.status, s.price, public.split_at(t.id, t.split, s.starts_at), t.per_lesson_pay)'],
    array['t.display_name, t.split::text, t.per_lesson_pay',
          't.display_name, public.split_at(t.id, t.split, s.starts_at)::text, t.per_lesson_pay']
  ];
  v_def text;
  i int;
begin
  for i in 1 .. array_length(v_pairs, 1) loop
    for r in
      select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f'
         and pg_get_functiondef(p.oid) like '%' || v_pairs[i][1] || '%'
    loop
      v_def := replace(pg_get_functiondef(r.oid), v_pairs[i][1], v_pairs[i][2]);
      execute v_def;
    end loop;
  end loop;
end;
$$;

-- Which functions now follow the tier history (for a quick check).
select p.proname as updated_function
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and pg_get_functiondef(p.oid) like '%split_at(t.id, t.split, s.starts_at)%';
