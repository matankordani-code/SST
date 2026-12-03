-- SST · pilot import: set a client's current punch card exactly ("6 of 10 used
-- as of today"). Earlier cards of that client are replaced; sessions that were
-- counted on them stay, just no longer linked to a card. Used by the Excel
-- import only. Allowed to whoever may edit this client (clients: own / all).
-- Run once in Supabase SQL Editor (after 0022). Safe to run again.

create or replace function public.reset_client_card(
  p_client_id uuid, p_size int, p_used int, p_amount int, p_purchased date, p_note text
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_therapist uuid;
begin
  select therapist_id into v_therapist from public.clients where id = p_client_id;
  if not found or not public.in_scope('clients', v_therapist) then
    return 'forbidden';
  end if;
  if p_size not in (4, 10) then
    return 'bad size';
  end if;

  update public.sessions set punch_card_id = null
   where punch_card_id in (select id from public.punch_cards where client_id = p_client_id);
  delete from public.punch_cards where client_id = p_client_id;

  insert into public.punch_cards (client_id, size, amount_paid, purchased_on, paid_note, used_offset)
  values (p_client_id, p_size, greatest(0, p_amount), coalesce(p_purchased, current_date), nullif(trim(p_note), ''),
          greatest(0, least(p_size, p_used)));
  return 'ok';
end;
$$;
revoke all on function public.reset_client_card(uuid, int, int, int, date, text) from public;
grant execute on function public.reset_client_card(uuid, int, int, int, date, text) to authenticated;
