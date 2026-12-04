-- SST · therapist split tiers: per held session the therapist gets 190, 220
-- or 260 ₪ (the rest stays with the center), so a therapist can move up a
-- tier over time. 'split_260_90' is the 260 tier (as before), 'full' = 100%
-- to the therapist, 'per_lesson' = surf instructors.
-- Run once in Supabase SQL Editor (after 0024). Safe to run again.

alter type public.split_model add value if not exists 'split_190';
alter type public.split_model add value if not exists 'split_220';

-- Split per session: one place for settlement and income (replaces 0010's).
-- Compared as text, so the new values can be used in the same run.
create or replace function public.staff_share(p_status public.session_status, p_price int, p_split public.split_model, p_per_lesson int)
returns int language sql immutable as $$
  select case
    when p_status <> 'held' then 0
    when p_split::text = 'full' then p_price
    when p_split::text = 'per_lesson' then least(coalesce(p_per_lesson, 100), p_price)
    when p_split::text = 'split_190' then least(190, p_price)
    when p_split::text = 'split_220' then least(220, p_price)
    else least(260, p_price)
  end;
$$;
