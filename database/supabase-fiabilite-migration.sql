-- Ventes du site enregistrees en une seule fois, et detection des nouveautes par les PC (version 1.10.0)
--
-- A executer une fois dans Supabase > SQL Editor AVANT la mise a jour du site web et des PC.
-- Le script peut etre relance sans risque. Il ne modifie et n'efface aucune donnee.
--
-- record_web_sale          : facture, articles, sortie de stock et journal ensemble : tout est enregistre, ou rien.
--                            Le meme envoi repete apres une coupure Internet ne cree pas une deuxieme vente.
-- row_sync_latest_version  : numero de la derniere modification du cloud, pour savoir s'il y a du nouveau.

create or replace function public.record_web_sale(p_sale jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_uid uuid := (p_sale ->> 'uid')::uuid;
  v_sold_at timestamptz := (p_sale ->> 'sold_at')::timestamptz;
  v_total numeric := (p_sale ->> 'total_amount')::numeric;
  v_payment_method text := p_sale ->> 'payment_method';
  v_client_name text := trim(coalesce(p_sale ->> 'client_name', ''));
  v_client_id bigint := (p_sale ->> 'client_id')::bigint;
  v_items jsonb := coalesce(p_sale -> 'items', '[]'::jsonb);
  v_services jsonb := coalesce(p_sale -> 'services', '[]'::jsonb);
  v_lines integer := jsonb_array_length(coalesce(p_sale -> 'items', '[]'::jsonb)) + jsonb_array_length(coalesce(p_sale -> 'services', '[]'::jsonb));
  v_cycle_id bigint := coalesce(public.current_inventory_cycle_id(), 1);
  v_lines_total numeric;
  v_reference text;
  v_sale_id bigint;
  v_short record;
begin
  if auth.uid() is null then
    raise exception 'Connexion requise pour enregistrer une vente.';
  end if;
  if v_uid is null or v_lines = 0 then
    raise exception 'Vente incomplete.';
  end if;

  -- Une vente du site a la fois : deux navigateurs ne vendent pas le meme dernier article.
  perform pg_advisory_xact_lock(hashtext('record_web_sale'));

  select id, reference into v_sale_id, v_reference from public.sales where uid = v_uid;
  if v_sale_id is not null then
    return jsonb_build_object('id', v_sale_id, 'reference', v_reference, 'already_recorded', true);
  end if;

  if v_payment_method = 'Credit' and not public.is_admin_role() then
    raise exception 'Seuls les administrateurs peuvent vendre a credit.';
  end if;

  select coalesce(sum((line ->> 'line_total')::numeric), 0) into v_lines_total
  from (
    select value as line from jsonb_array_elements(v_items)
    union all
    select value from jsonb_array_elements(v_services)
  ) lines;
  if v_total is null or abs(v_lines_total - v_total) > 0.01 then
    raise exception 'Le total de la vente ne correspond pas a ses lignes.';
  end if;

  select csv.product_name, csv.current_stock, wanted.units into v_short
  from (
    select (value ->> 'product_id')::bigint as product_id, sum((value ->> 'quantity')::integer) as units
    from jsonb_array_elements(v_items)
    group by 1
  ) wanted
  join public.current_stock_view csv on csv.product_id = wanted.product_id
  where csv.current_stock < wanted.units
  limit 1;
  if found then
    raise exception 'Stock insuffisant pour % : demande %, disponible %.', v_short.product_name, v_short.units, v_short.current_stock;
  end if;

  if v_client_name <> '' then
    select id into v_client_id from public.clients where lower(trim(name)) = lower(v_client_name) order by id limit 1;
    if v_client_id is null then
      insert into public.clients (name) values (v_client_name) returning id into v_client_id;
    end if;
  end if;
  if v_client_id is not null and nullif(p_sale ->> 'client_phone', '') is not null then
    update public.clients set phone = p_sale ->> 'client_phone'
    where id = v_client_id and coalesce(phone, '') <> p_sale ->> 'client_phone';
  end if;

  v_reference := public.next_web_invoice_reference();

  insert into public.sales (uid, reference, client_id, sold_at, total_amount, payment_method, cycle_id, amount_paid, due_date)
  values (
    v_uid, v_reference, v_client_id, v_sold_at, v_total, v_payment_method, v_cycle_id,
    (p_sale ->> 'amount_paid')::numeric, (p_sale ->> 'due_date')::date
  )
  returning id into v_sale_id;

  insert into public.sale_items (sale_id, product_id, quantity, unit_price, line_total, pack_label, pack_count, pack_size)
  select v_sale_id, line.product_id, line.quantity, line.unit_price, line.line_total, line.pack_label, line.pack_count, line.pack_size
  from jsonb_to_recordset(v_items) as line(
    product_id bigint, quantity integer, unit_price numeric, line_total numeric, pack_label text, pack_count integer, pack_size integer
  );

  insert into public.sale_service_items (sale_id, service_id, quantity, unit_price, line_total)
  select v_sale_id, line.service_id, line.quantity, line.unit_price, line.line_total
  from jsonb_to_recordset(v_services) as line(service_id bigint, quantity integer, unit_price numeric, line_total numeric);

  insert into public.stock_movements (product_id, movement_type, quantity, source_table, source_id, movement_date, cycle_id)
  select line.product_id, 'vente', -line.quantity, 'sales', v_sale_id, v_sold_at, v_cycle_id
  from jsonb_to_recordset(v_items) as line(product_id bigint, quantity integer);

  insert into public.audit_logs (user_id, action, target_table, target_id, details, actor_name, actor_username, source_device, source_platform)
  values (
    (p_sale #>> '{actor,id}')::bigint, 'create', 'sales', v_sale_id,
    'Vente ' || v_reference || ' avec ' || v_lines || ' ligne(s)' || coalesce(p_sale ->> 'details_suffix', ''),
    p_sale #>> '{actor,name}', p_sale #>> '{actor,username}', p_sale #>> '{actor,device}', 'web'
  );

  return jsonb_build_object('id', v_sale_id, 'reference', v_reference, 'already_recorded', false);
end;
$$;

create or replace function public.row_sync_latest_version()
returns bigint
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Connexion requise.';
  end if;
  return (select last_value from public.row_sync_version_seq);
end;
$$;

revoke execute on function public.record_web_sale(jsonb) from public, anon;
revoke execute on function public.row_sync_latest_version() from public, anon;
grant execute on function public.record_web_sale(jsonb) to authenticated;
grant execute on function public.row_sync_latest_version() to authenticated;

-- Recharge le cache de l'API pour que les nouvelles fonctions soient visibles tout de suite.
notify pgrst, 'reload schema';
