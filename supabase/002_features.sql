-- =========================================================
-- 002: الأرصدة الافتتاحية، التركيبات، العملاء أونلاين، التوصيل،
--      المرتجعات، العينات/الهدايا/التالف/الجرد، حالة الدفعة
-- =========================================================

-- ---------- العملاء ----------
alter table parties
  add column if not exists contact_method text,
  add column if not exists contact_handle text,
  add column if not exists city text,
  add column if not exists address text;

-- ---------- التركيبات ----------
create table recipes (
  id bigint generated always as identity primary key,
  product_id bigint not null unique references products(id) on delete cascade,
  current_version int not null default 0,
  share_token uuid not null default gen_random_uuid(),
  share_enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table recipe_versions (
  id bigint generated always as identity primary key,
  recipe_id bigint not null references recipes(id) on delete cascade,
  version int not null,
  notes text,
  aging_days int not null default 0,
  created_at timestamptz not null default now(),
  unique (recipe_id, version)
);

create table recipe_items (
  id bigint generated always as identity primary key,
  version_id bigint not null references recipe_versions(id) on delete cascade,
  material_id bigint references materials(id) on delete set null,
  label text not null,
  percent numeric not null check (percent >= 0),
  sort int not null default 0
);

-- ---------- الدفعات: النوع والحالة والتركيبة ----------
alter table batches
  add column if not exists kind text not null default 'production' check (kind in ('production', 'opening')),
  add column if not exists status text not null default 'ready' check (status in ('aging', 'ready')),
  add column if not exists ready_date date,
  add column if not exists recipe_version_id bigint references recipe_versions(id) on delete set null;

-- ---------- المبيعات: التوصيل والعنوان ----------
alter table sales
  add column if not exists delivery_mode text not null default 'none' check (delivery_mode in ('none', 'prepaid', 'on_delivery', 'free')),
  add column if not exists delivery_fee numeric not null default 0,
  add column if not exists address text,
  add column if not exists contact text;

alter table sale_lots add column if not exists returned numeric not null default 0;

-- ---------- المرتجعات ----------
create table sale_returns (
  id bigint generated always as identity primary key,
  date date not null default current_date,
  sale_id bigint not null references sales(id) on delete cascade,
  total numeric not null default 0,
  total_sar numeric not null default 0,
  cost_sar numeric not null default 0,
  notes text,
  created_at timestamptz not null default now()
);

create table sale_return_items (
  id bigint generated always as identity primary key,
  return_id bigint not null references sale_returns(id) on delete cascade,
  sale_item_id bigint not null references sale_items(id) on delete cascade,
  qty numeric not null check (qty > 0),
  amount numeric not null,
  cost_sar numeric not null default 0
);

create table sale_return_lots (
  id bigint generated always as identity primary key,
  return_item_id bigint not null references sale_return_items(id) on delete cascade,
  sale_lot_id bigint not null references sale_lots(id) on delete cascade,
  qty numeric not null
);

alter table transactions add column if not exists return_id bigint references sale_returns(id) on delete cascade;

-- ---------- العينات والهدايا والتالف والجرد ----------
create table stock_adjustments (
  id bigint generated always as identity primary key,
  date date not null default current_date,
  kind text not null check (kind in ('sample', 'gift', 'damage', 'count')),
  variant_id bigint not null references variants(id),
  qty numeric not null,          -- سالب = خروج، موجب = زيادة جرد
  cost_sar numeric not null,     -- موجب = خسارة/مصروف، سالب = زيادة
  notes text,
  created_at timestamptz not null default now()
);

create table adjustment_lots (
  id bigint generated always as identity primary key,
  adjustment_id bigint not null references stock_adjustments(id) on delete cascade,
  batch_item_id bigint not null references batch_items(id),
  qty numeric not null,          -- بنفس إشارة الحركة
  unit_cost_sar numeric not null
);

-- =========================================================
-- العروض
-- =========================================================
create or replace view variant_stock with (security_invoker = true) as
select v.id, v.product_id, p.name as product_name, v.size_ml,
  v.price_official, v.price_agent, v.active,
  coalesce(sum(bi.remaining) filter (where b.status = 'ready' or b.ready_date <= current_date), 0) as qty,
  coalesce(sum(bi.remaining * bi.unit_cost_sar), 0) as value_sar,
  coalesce(sum(bi.remaining) filter (where not (b.status = 'ready' or b.ready_date <= current_date)), 0) as aging_qty
from variants v
join products p on p.id = v.product_id
left join batch_items bi on bi.variant_id = v.id
left join batches b on b.id = bi.batch_id
group by v.id, p.name;

create or replace view party_balances with (security_invoker = true) as
select p.id, p.name, p.kind, p.customer_type, p.phone, p.opening_sar, p.notes, p.active, p.created_at,
  p.opening_sar
  + coalesce((select sum(total_sar) from sales s where s.customer_id = p.id), 0)
  - coalesce((select sum(r.total_sar) from sale_returns r join sales s on s.id = r.sale_id where s.customer_id = p.id), 0)
  - coalesce((select sum(total_sar) from purchases pu where pu.supplier_id = p.id), 0)
  - coalesce((select sum(total_sar) from batch_costs bc where bc.party_id = p.id), 0)
  + coalesce((select sum(case when t.direction = 'out' then t.amount_sar else -t.amount_sar end)
              from transactions t where t.party_id = p.id), 0)
  as balance_sar,
  p.contact_method, p.contact_handle, p.city, p.address,
  (select count(*) from sales s where s.customer_id = p.id) as orders_count,
  (select max(date) from sales s where s.customer_id = p.id) as last_order
from parties p;

-- =========================================================
-- الدوال
-- =========================================================

-- ---------- حفظ تركيبة (نسخة جديدة) ----------
create or replace function public.save_recipe(p jsonb) returns bigint
language plpgsql set search_path = public as $$
declare
  v_product bigint := (p->>'product_id')::bigint;
  r recipes; v_ver bigint; it jsonb; v_sum numeric := 0; i int := 0;
begin
  select coalesce(sum((x->>'percent')::numeric), 0) into v_sum from jsonb_array_elements(coalesce(p->'items','[]'::jsonb)) x;
  if abs(v_sum - 100) > 0.01 then raise exception 'مجموع النسب لازم يكون 100%% (الحالي %)', round(v_sum, 2); end if;
  select * into r from recipes where product_id = v_product for update;
  if not found then
    insert into recipes(product_id) values (v_product) returning * into r;
  end if;
  insert into recipe_versions(recipe_id, version, notes, aging_days)
  values (r.id, r.current_version + 1, p->>'notes', coalesce(nullif(p->>'aging_days','')::int, 0))
  returning id into v_ver;
  for it in select * from jsonb_array_elements(p->'items') loop
    i := i + 1;
    insert into recipe_items(version_id, material_id, label, percent, sort)
    values (v_ver, nullif(it->>'material_id','')::bigint, coalesce(nullif(it->>'label',''), 'مادة'), (it->>'percent')::numeric, i);
  end loop;
  update recipes set current_version = current_version + 1 where id = r.id;
  return v_ver;
end $$;

-- ---------- التركيبة العامة (رابط العامل) — بدون أسعار ----------
create or replace function public.get_recipe_public(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'product', p.name, 'version', v.version, 'notes', v.notes, 'aging_days', v.aging_days, 'updated', v.created_at,
    'sizes', (select jsonb_agg(size_ml order by size_ml) from variants where product_id = p.id and active),
    'items', (select jsonb_agg(jsonb_build_object('label', label, 'percent', percent) order by sort, id)
              from recipe_items where version_id = v.id))
  from recipes r
  join products p on p.id = r.product_id
  join recipe_versions v on v.recipe_id = r.id and v.version = r.current_version
  where r.share_token = p_token and r.share_enabled;
$$;

-- ---------- المخزون الافتتاحي للعطور الجاهزة ----------
create or replace function public.create_opening_stock(p jsonb) returns int
language plpgsql set search_path = public as $$
declare
  v_date date := coalesce(nullif(p->>'date','')::date, current_date);
  v_prod bigint; v_batch bigint; v_ml numeric; v_total numeric; n int := 0; it jsonb; v variants;
begin
  for v_prod in
    select distinct va.product_id from jsonb_array_elements(coalesce(p->'items','[]'::jsonb)) x
    join variants va on va.id = (x->>'variant_id')::bigint
    where coalesce((x->>'qty')::numeric, 0) > 0
  loop
    insert into batches(date, product_id, kind, status, notes) values (v_date, v_prod, 'opening', 'ready', 'مخزون افتتاحي')
    returning id into v_batch;
    update batches set code = 'افتتاحي-' || v_batch where id = v_batch;
    v_ml := 0; v_total := 0;
    for it in select * from jsonb_array_elements(p->'items') loop
      select * into v from variants where id = (it->>'variant_id')::bigint;
      if v.product_id <> v_prod or coalesce((it->>'qty')::numeric, 0) <= 0 then continue; end if;
      insert into batch_items(batch_id, variant_id, qty, remaining, unit_cost_sar, total_cost_sar)
      values (v_batch, v.id, (it->>'qty')::numeric, (it->>'qty')::numeric, coalesce((it->>'unit_cost_sar')::numeric, 0),
              (it->>'qty')::numeric * coalesce((it->>'unit_cost_sar')::numeric, 0));
      v_ml := v_ml + (it->>'qty')::numeric * v.size_ml;
      v_total := v_total + (it->>'qty')::numeric * coalesce((it->>'unit_cost_sar')::numeric, 0);
    end loop;
    update batch_items b set share = b.qty * vv.size_ml / nullif(v_ml, 0) from variants vv where vv.id = b.variant_id and b.batch_id = v_batch;
    update batches set total_ml = v_ml, total_cost_sar = v_total where id = v_batch;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- الدفعة: الحالة والتركيبة ----------
create or replace function public.create_batch(p jsonb) returns bigint
language plpgsql set search_path = public as $$
declare
  v_id bigint; v_date date := coalesce(nullif(p->>'date','')::date, current_date);
  v_product bigint := (p->>'product_id')::bigint;
  it jsonb; v variants; m materials; v_qty numeric; v_total_ml numeric := 0;
begin
  if jsonb_array_length(coalesce(p->'items','[]'::jsonb)) = 0 then raise exception 'أضف حجم واحد على الأقل'; end if;
  insert into batches(date, product_id, notes, status, ready_date, recipe_version_id)
  values (v_date, v_product, p->>'notes', coalesce(nullif(p->>'status',''), 'ready'),
          nullif(p->>'ready_date','')::date, nullif(p->>'recipe_version_id','')::bigint)
  returning id into v_id;
  update batches set code = coalesce(nullif(p->>'code',''), 'B-' || lpad(v_id::text, 4, '0')) where id = v_id;
  for it in select * from jsonb_array_elements(p->'items') loop
    select * into v from variants where id = (it->>'variant_id')::bigint;
    if not found or v.product_id <> v_product then raise exception 'حجم غير صحيح لهذا العطر'; end if;
    v_qty := (it->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'عدد غير صحيح'; end if;
    insert into batch_items(batch_id, variant_id, qty, remaining) values (v_id, v.id, v_qty, v_qty);
    v_total_ml := v_total_ml + v_qty * v.size_ml;
  end loop;
  update batch_items b set share = b.qty * vv.size_ml / v_total_ml
    from variants vv where vv.id = b.variant_id and b.batch_id = v_id;
  update batches set total_ml = v_total_ml where id = v_id;
  for it in select * from jsonb_array_elements(coalesce(p->'materials','[]'::jsonb)) loop
    v_qty := (it->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 then continue; end if;
    select * into m from materials where id = (it->>'material_id')::bigint for update;
    if not found then raise exception 'مادة غير موجودة'; end if;
    if m.stock < v_qty then
      raise exception 'المخزون غير كافٍ: "%" المتوفر % والمطلوب %', m.name, m.stock, v_qty;
    end if;
    insert into batch_materials(batch_id, material_id, variant_id, is_waste, qty, unit_cost_sar, total_sar)
    values (v_id, m.id, nullif(it->>'variant_id','')::bigint, coalesce((it->>'is_waste')::boolean, false),
            v_qty, m.avg_cost, v_qty * m.avg_cost);
    update materials set stock = stock - v_qty where id = m.id;
  end loop;
  perform _batch_costs(v_id, p, v_date);
  perform _batch_finalize(v_id);
  return v_id;
end $$;

-- ---------- البيع: التوصيل + الدفعات الجاهزة فقط ----------
create or replace function public.create_sale(p jsonb) returns bigint
language plpgsql set search_path = public as $$
declare
  v_id bigint; v_date date := coalesce(nullif(p->>'date','')::date, current_date);
  v_cur text := coalesce(nullif(p->>'currency',''), 'SAR'); v_rate numeric;
  v_customer bigint := nullif(p->>'customer_id','')::bigint;
  v_account bigint := nullif(p->>'account_id','')::bigint; v_acc_cur text;
  v_mode text := coalesce(nullif(p->>'delivery_mode',''), 'none');
  v_fee numeric := coalesce(nullif(p->>'delivery_fee','')::numeric, 0);
  it jsonb; v_item bigint; v_qty numeric; v_left numeric; v_take numeric; v_cost numeric;
  v_price numeric; v_sub numeric := 0; v_cost_total numeric := 0; v_disc numeric; v_total numeric;
  lot record; v_name text; v_tx bigint;
begin
  if jsonb_array_length(coalesce(p->'items','[]'::jsonb)) = 0 then raise exception 'أضف صنف واحد على الأقل'; end if;
  select rate into v_rate from currencies where code = v_cur;
  if v_account is not null then
    select currency into v_acc_cur from accounts where id = v_account;
    if v_acc_cur <> v_cur then raise exception 'عملة الحساب لا تطابق عملة الفاتورة'; end if;
  end if;
  insert into sales(date, customer_id, price_type, currency, rate, notes, delivery_mode, delivery_fee, address, contact)
  values (v_date, v_customer, coalesce(nullif(p->>'price_type',''),'official'), v_cur, v_rate, p->>'notes',
          v_mode, v_fee, p->>'address', p->>'contact')
  returning id into v_id;

  for it in select * from jsonb_array_elements(p->'items') loop
    v_qty := (it->>'qty')::numeric; v_price := coalesce((it->>'unit_price')::numeric, 0);
    if v_qty is null or v_qty <= 0 then raise exception 'كمية غير صحيحة'; end if;
    insert into sale_items(sale_id, variant_id, qty, unit_price, total)
    values (v_id, (it->>'variant_id')::bigint, v_qty, v_price, v_qty * v_price) returning id into v_item;
    v_left := v_qty; v_cost := 0;
    for lot in
      select bi.id, bi.remaining, bi.unit_cost_sar from batch_items bi
      join batches b on b.id = bi.batch_id
      where bi.variant_id = (it->>'variant_id')::bigint and bi.remaining > 0
        and (b.status = 'ready' or b.ready_date <= v_date)
      order by b.date, b.id, bi.id
      for update of bi
    loop
      v_take := least(lot.remaining, v_left);
      update batch_items set remaining = remaining - v_take where id = lot.id;
      insert into sale_lots(sale_item_id, batch_item_id, qty, unit_cost_sar) values (v_item, lot.id, v_take, lot.unit_cost_sar);
      v_cost := v_cost + v_take * lot.unit_cost_sar;
      v_left := v_left - v_take;
      exit when v_left <= 0;
    end loop;
    if v_left > 0 then
      select pr.name || ' ' || va.size_ml || ' مل' into v_name from variants va join products pr on pr.id = va.product_id
        where va.id = (it->>'variant_id')::bigint;
      raise exception 'الكمية الجاهزة غير متوفرة: % (ناقص %)', v_name, v_left;
    end if;
    update sale_items set cost_sar = v_cost where id = v_item;
    v_sub := v_sub + v_qty * v_price;
    v_cost_total := v_cost_total + v_cost;
  end loop;

  v_disc := coalesce(nullif(p->>'discount','')::numeric, 0);
  v_total := v_sub - v_disc + case when v_mode = 'prepaid' then v_fee else 0 end;
  if v_total < 0 then raise exception 'الخصم أكبر من الإجمالي'; end if;
  update sales set subtotal = v_sub, discount = v_disc, total = v_total,
    total_sar = v_total / v_rate, cost_sar = v_cost_total where id = v_id;

  v_tx := _tx(v_date, v_account, 'in', nullif(p->>'paid','')::numeric, 'sale_receipt', v_customer, 'فاتورة بيع #' || v_id);
  if v_tx is not null then update transactions set sale_id = v_id, rate = v_rate where id = v_tx; end if;

  -- دفع أجرة المندوب (توصيل مجاني أو رسوم محصّلة)
  v_tx := _tx(v_date, nullif(p->>'courier_account_id','')::bigint, 'out', nullif(p->>'courier_amount','')::numeric,
              'expense', null, 'توصيل فاتورة #' || v_id);
  if v_tx is not null then
    update transactions set sale_id = v_id, category = case when v_mode = 'free' then 'توصيل مجاني' else 'توصيل' end where id = v_tx;
  end if;
  return v_id;
end $$;

create or replace function public.delete_sale(p_id bigint) returns void
language plpgsql set search_path = public as $$
begin
  update batch_items bi set remaining = bi.remaining + x.qty
  from (select sl.batch_item_id, sum(sl.qty - sl.returned) qty from sale_lots sl
        join sale_items si on si.id = sl.sale_item_id where si.sale_id = p_id
        group by sl.batch_item_id) x
  where bi.id = x.batch_item_id;
  delete from sales where id = p_id;
end $$;

-- ---------- المرتجعات ----------
create or replace function public.create_return(p jsonb) returns bigint
language plpgsql set search_path = public as $$
declare
  v_sale sales; v_id bigint; v_date date := coalesce(nullif(p->>'date','')::date, current_date);
  it jsonb; si sale_items; v_qty numeric; v_done numeric; v_left numeric; v_take numeric; v_cost numeric;
  v_factor numeric; v_amount numeric; v_total numeric := 0; v_cost_total numeric := 0; v_ri bigint; lot record; v_tx bigint;
begin
  select * into v_sale from sales where id = (p->>'sale_id')::bigint;
  if not found then raise exception 'الفاتورة غير موجودة'; end if;
  v_factor := case when v_sale.subtotal > 0 then (v_sale.subtotal - v_sale.discount) / v_sale.subtotal else 1 end;
  insert into sale_returns(date, sale_id, notes) values (v_date, v_sale.id, p->>'notes') returning id into v_id;
  for it in select * from jsonb_array_elements(coalesce(p->'items','[]'::jsonb)) loop
    v_qty := coalesce((it->>'qty')::numeric, 0);
    if v_qty <= 0 then continue; end if;
    select * into si from sale_items where id = (it->>'sale_item_id')::bigint and sale_id = v_sale.id;
    if not found then raise exception 'صنف غير موجود في الفاتورة'; end if;
    select coalesce(sum(qty), 0) into v_done from sale_return_items where sale_item_id = si.id;
    if v_qty > si.qty - v_done then raise exception 'الكمية المرتجعة أكبر من المباعة'; end if;
    v_amount := v_qty * si.unit_price * v_factor;
    insert into sale_return_items(return_id, sale_item_id, qty, amount) values (v_id, si.id, v_qty, v_amount) returning id into v_ri;
    v_left := v_qty; v_cost := 0;
    for lot in select * from sale_lots where sale_item_id = si.id and qty - returned > 0 order by id desc for update loop
      v_take := least(lot.qty - lot.returned, v_left);
      update sale_lots set returned = returned + v_take where id = lot.id;
      update batch_items set remaining = remaining + v_take where id = lot.batch_item_id;
      insert into sale_return_lots(return_item_id, sale_lot_id, qty) values (v_ri, lot.id, v_take);
      v_cost := v_cost + v_take * lot.unit_cost_sar;
      v_left := v_left - v_take;
      exit when v_left <= 0;
    end loop;
    update sale_return_items set cost_sar = v_cost where id = v_ri;
    v_total := v_total + v_amount;
    v_cost_total := v_cost_total + v_cost;
  end loop;
  if v_total = 0 and v_cost_total = 0 then raise exception 'حدد كمية مرتجعة'; end if;
  update sale_returns set total = v_total, total_sar = v_total / v_sale.rate, cost_sar = v_cost_total where id = v_id;
  v_tx := _tx(v_date, nullif(p->>'account_id','')::bigint, 'out', nullif(p->>'refund','')::numeric,
              'customer_refund', v_sale.customer_id, 'مرتجع فاتورة #' || v_sale.id);
  if v_tx is not null then update transactions set return_id = v_id where id = v_tx; end if;
  return v_id;
end $$;

create or replace function public.delete_return(p_id bigint) returns void
language plpgsql set search_path = public as $$
declare r record;
begin
  for r in select srl.qty, sl.id lot_id, sl.batch_item_id, bi.remaining
           from sale_return_lots srl join sale_return_items sri on sri.id = srl.return_item_id
           join sale_lots sl on sl.id = srl.sale_lot_id join batch_items bi on bi.id = sl.batch_item_id
           where sri.return_id = p_id loop
    if r.remaining < r.qty then raise exception 'لا يمكن حذف المرتجع: الكمية بيعت مرة ثانية'; end if;
    update sale_lots set returned = returned - r.qty where id = r.lot_id;
    update batch_items set remaining = remaining - r.qty where id = r.batch_item_id;
  end loop;
  delete from sale_returns where id = p_id;
end $$;

-- ---------- العينات / الهدايا / التالف / الجرد ----------
create or replace function public.create_adjustment(p jsonb) returns bigint
language plpgsql set search_path = public as $$
declare
  v_id bigint; v_date date := coalesce(nullif(p->>'date','')::date, current_date);
  v_kind text := p->>'kind'; v_variant bigint := (p->>'variant_id')::bigint;
  v_qty numeric := (p->>'qty')::numeric; v_dir text := coalesce(nullif(p->>'direction',''), 'out');
  v_left numeric; v_take numeric; v_cost numeric := 0; lot record; v_name text;
begin
  if v_qty is null or v_qty <= 0 then raise exception 'كمية غير صحيحة'; end if;
  if v_dir = 'in' and v_kind <> 'count' then raise exception 'الزيادة متاحة للجرد فقط'; end if;
  insert into stock_adjustments(date, kind, variant_id, qty, cost_sar, notes)
  values (v_date, v_kind, v_variant, case when v_dir = 'in' then v_qty else -v_qty end, 0, p->>'notes') returning id into v_id;
  if v_dir = 'out' then
    v_left := v_qty;
    for lot in select bi.id, bi.remaining, bi.unit_cost_sar from batch_items bi join batches b on b.id = bi.batch_id
               where bi.variant_id = v_variant and bi.remaining > 0
               order by (b.status = 'ready' or b.ready_date <= v_date) desc, b.date, b.id, bi.id for update of bi loop
      v_take := least(lot.remaining, v_left);
      update batch_items set remaining = remaining - v_take where id = lot.id;
      insert into adjustment_lots(adjustment_id, batch_item_id, qty, unit_cost_sar) values (v_id, lot.id, -v_take, lot.unit_cost_sar);
      v_cost := v_cost + v_take * lot.unit_cost_sar;
      v_left := v_left - v_take;
      exit when v_left <= 0;
    end loop;
    if v_left > 0 then
      select pr.name || ' ' || va.size_ml || ' مل' into v_name from variants va join products pr on pr.id = va.product_id where va.id = v_variant;
      raise exception 'الكمية غير متوفرة: % (ناقص %)', v_name, v_left;
    end if;
  else
    select bi.id, bi.unit_cost_sar into lot from batch_items bi join batches b on b.id = bi.batch_id
      where bi.variant_id = v_variant
      order by (b.status = 'ready' or b.ready_date <= v_date) desc, b.date desc, b.id desc limit 1;
    if not found then raise exception 'ما فيه دفعات لهذا الصنف — استخدم المخزون الافتتاحي'; end if;
    update batch_items set remaining = remaining + v_qty where id = lot.id;
    insert into adjustment_lots(adjustment_id, batch_item_id, qty, unit_cost_sar) values (v_id, lot.id, v_qty, lot.unit_cost_sar);
    v_cost := -v_qty * lot.unit_cost_sar;
  end if;
  update stock_adjustments set cost_sar = v_cost where id = v_id;
  return v_id;
end $$;

create or replace function public.delete_adjustment(p_id bigint) returns void
language plpgsql set search_path = public as $$
declare r record;
begin
  for r in select al.*, bi.remaining from adjustment_lots al join batch_items bi on bi.id = al.batch_item_id where al.adjustment_id = p_id loop
    if r.qty > 0 and r.remaining < r.qty then raise exception 'لا يمكن الحذف: الكمية بيعت'; end if;
    update batch_items set remaining = remaining - r.qty where id = r.batch_item_id;
  end loop;
  delete from stock_adjustments where id = p_id;
end $$;

-- ---------- الأرباح والخسائر ----------
create or replace function public.profit_loss(p_from date, p_to date) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'sales', coalesce((select sum(total_sar - case when delivery_mode = 'prepaid' then delivery_fee / rate else 0 end)
                       from sales where date between p_from and p_to), 0),
    'delivery_income', coalesce((select sum(delivery_fee / rate) from sales where delivery_mode = 'prepaid' and date between p_from and p_to), 0),
    'returns', coalesce((select sum(total_sar) from sale_returns where date between p_from and p_to), 0),
    'returns_cost', coalesce((select sum(cost_sar) from sale_returns where date between p_from and p_to), 0),
    'cogs', coalesce((select sum(cost_sar) from sales where date between p_from and p_to), 0),
    'sales_count', (select count(*) from sales where date between p_from and p_to),
    'expenses', coalesce((select sum(amount_sar) from transactions where kind = 'expense' and date between p_from and p_to), 0),
    'salaries', coalesce((select sum(amount_sar) from transactions where kind = 'salary' and date between p_from and p_to), 0),
    'other_income', coalesce((select sum(amount_sar) from transactions where kind = 'other_income' and date between p_from and p_to), 0),
    'experiments', coalesce((select sum(total_cost_sar) from experiments where date between p_from and p_to), 0),
    'marketing', coalesce((select sum(cost_sar) from stock_adjustments where kind in ('sample','gift') and date between p_from and p_to), 0),
    'stock_loss', coalesce((select sum(cost_sar) from stock_adjustments where kind in ('damage','count') and date between p_from and p_to), 0),
    'expense_by_category', coalesce((select jsonb_object_agg(cat, s) from (
        select coalesce(category, 'أخرى') cat, sum(amount_sar) s from transactions
        where kind = 'expense' and date between p_from and p_to group by 1) x), '{}'::jsonb)
  );
$$;

-- =========================================================
-- الحماية
-- =========================================================
do $$
declare t text;
begin
  foreach t in array array['recipes','recipe_versions','recipe_items','sale_returns','sale_return_items',
    'sale_return_lots','stock_adjustments','adjustment_lots']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy owner_all on %I for all to authenticated using (public.is_owner()) with check (public.is_owner())', t);
    execute format('revoke all on %I from anon', t);
  end loop;
end $$;

revoke all on variant_stock, party_balances from anon;

revoke execute on function public.save_recipe(jsonb), public.create_opening_stock(jsonb), public.create_batch(jsonb),
  public.create_sale(jsonb), public.delete_sale(bigint), public.create_return(jsonb), public.delete_return(bigint),
  public.create_adjustment(jsonb), public.delete_adjustment(bigint), public.profit_loss(date,date)
  from anon, public;
grant execute on function public.save_recipe(jsonb), public.create_opening_stock(jsonb), public.create_batch(jsonb),
  public.create_sale(jsonb), public.delete_sale(bigint), public.create_return(jsonb), public.delete_return(bigint),
  public.create_adjustment(jsonb), public.delete_adjustment(bigint), public.profit_loss(date,date)
  to authenticated;

-- رابط العامل: متاح بدون تسجيل دخول (يرجع النسب والملاحظات فقط)
revoke execute on function public.get_recipe_public(uuid) from public;
grant execute on function public.get_recipe_public(uuid) to anon, authenticated;
