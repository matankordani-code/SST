-- SST · pilot import: set a client's current punch card exactly ("6 of 10 used
-- as of today"). Earlier cards of that client are replaced; sessions that were
-- counted on them stay, just no longer linked to a card. Used by the Excel
-- import only. Allowed to whoever may edit this client (clients: own / all).
-- Also: a punch card of 4 now costs 1,400 (350 per session) in payment
-- links the client starts from the portal.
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

-- Portal payment: same function as in 0014, card of 4 = 1,400.
create or replace function public.portal_create_request(p_client uuid, p_kind public.payment_method, p_token_hash text)
returns table (id uuid, amount int, description text, payer_name text, payer_email text, payer_phone text)
language plpgsql security definer set search_path = '' as $$
declare
  c record;
  v_amount int;
  v_desc text;
  v_id uuid;
begin
  if p_client not in (select public.portal_client_ids(null)) then raise exception 'not allowed'; end if;
  if coalesce(length(p_token_hash), 0) <> 64 then raise exception 'bad token'; end if;

  select cl.full_name, cl.rate, cl.email, cl.phone, p.full_name as p_name, p.email as p_email, p.phone as p_phone
    into c
  from public.clients cl left join public.payers p on p.id = cl.payer_id
  where cl.id = p_client;

  v_amount := case p_kind when 'single' then c.rate when 'card4' then 1400 else 3200 end;
  v_desc := case p_kind
    when 'single' then 'מפגש טיפולי · ' || c.full_name
    when 'card4'  then 'כרטיסייה 4 · ' || c.full_name
    else               'כרטיסייה 10 · ' || c.full_name
  end;

  insert into public.payment_requests (client_id, kind, amount, description, payer_name, payer_email, notify_token_hash)
  values (p_client, p_kind, v_amount, v_desc, coalesce(c.p_name, c.full_name), coalesce(c.p_email, c.email), p_token_hash)
  returning payment_requests.id into v_id;

  return query select v_id, v_amount, v_desc, coalesce(c.p_name, c.full_name)::text,
                      coalesce(c.p_email, c.email)::text, coalesce(c.p_phone, c.phone)::text;
end;
$$;
