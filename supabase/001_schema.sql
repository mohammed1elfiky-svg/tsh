-- =========================================================
-- تش للعطور — قاعدة البيانات
-- العملة الأساسية: الريال السعودي (SAR)
-- rate = عدد وحدات العملة مقابل 1 ريال سعودي
-- =========================================================

-- ---------- المالك (مستخدم واحد) ----------
create table app_owner (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_owner where user_id = auth.uid());
$$;

-- أول مستخدم يسجّل يصير هو المالك، وأي تسجيل بعده ما ياخذ صلاحيات
create or replace function public.claim_first_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from app_owner) then
    insert into app_owner(user_id) values (new.id);
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.claim_first_owner();

-- ---------- العملات ----------
create table currencies (
  code text primary key,
  name text not null,
  symbol text not null,
  rate numeric not null check (rate > 0),
  invert boolean not null default false,   -- للعرض: 1 دولار = X سعودي
  sort int not null default 0,
  updated_at timestamptz not null default now()
);

create table rate_history (
  id bigint generated always as identity primary key,
  code text not null references currencies(code),
  rate numeric not null,
  changed_at timestamptz not null default now()
);

create or replace function public.log_rate() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.rate is distinct from old.rate then
    new.updated_at := now();
    insert into rate_history(code, rate) values (new.code, new.rate);
  end if;
  return new;
end $$;
create trigger trg_log_rate after insert or update on currencies
  for each row execute function public.log_rate();

insert into currencies(code, name, symbol, rate, invert, sort) values
  ('SAR', 'ريال سعودي', 'ر.س', 1, false, 1),
  ('USD', 'دولار', '$', 0.2667, true, 2),
  ('YER_NEW', 'يمني جديد', 'ر.ي.ج', 425, false, 3),
  ('YER_OLD', 'يمني قديم', 'ر.ي.ق', 140, false, 4);

-- ---------- الحسابات (صناديق + كريمي) ----------
create table accounts (
  id bigint generated always as identity primary key,
  name text not null,
  currency text not null references currencies(code),
  kind text not null check (kind in ('cash', 'kuraimi')),
  active boolean not null default true,
  sort int not null default 0
);

insert into accounts(name, currency, kind, sort) values
  ('صندوق سعودي', 'SAR', 'cash', 1),
  ('كريمي سعودي', 'SAR', 'kuraimi', 2),
  ('صندوق دولار', 'USD', 'cash', 3),
  ('كريمي دولار', 'USD', 'kuraimi', 4),
  ('صندوق يمني جديد', 'YER_NEW', 'cash', 5),
  ('كريمي يمني جديد', 'YER_NEW', 'kuraimi', 6),
  ('صندوق يمني قديم', 'YER_OLD', 'cash', 7),
  ('كريمي يمني قديم', 'YER_OLD', 'kuraimi', 8);

-- ---------- العملاء والموردين ----------
create table parties (
  id bigint generated always as identity primary key,
  name text not null,
  kind text not null check (kind in ('customer', 'supplier')),
  customer_type text check (customer_type in ('retail', 'agent')),
  phone text,
  opening_sar numeric not null default 0,  -- موجب = عليه لنا، سالب = له علينا
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- الموظفين ----------
create table employees (
  id bigint generated always as identity primary key,
  name text not null,
  job text,
  salary numeric not null default 0,
  currency text not null default 'SAR' references currencies(code),
  phone text,
  active boolean not null default true,
  notes text
);

-- ---------- المواد الخام ----------
create table materials (
  id bigint generated always as identity primary key,
  name text not null,
  unit text not null check (unit in ('ml', 'pcs')),
  category text not null check (category in ('liquid', 'bottle', 'box', 'bag', 'other')),
  size_ml numeric,                 -- للقوارير والعلب: الحجم اللي تخصه
  stock numeric not null default 0,
  avg_cost numeric not null default 0,  -- ريال سعودي للوحدة
  min_stock numeric not null default 0,
  active boolean not null default true,
  notes text
);

-- ---------- المنتجات والأحجام ----------
create table products (
  id bigint generated always as identity primary key,
  name text not null,
  notes text,
  active boolean not null default true
);

create table variants (
  id bigint generated always as identity primary key,
  product_id bigint not null references products(id) on delete cascade,
  size_ml numeric not null check (size_ml > 0),
  price_official numeric not null default 0,  -- ريال سعودي
  price_agent numeric not null default 0,     -- ريال سعودي
  active boolean not null default true,
  unique (product_id, size_ml)
);

-- ---------- المشتريات ----------
create table purchases (
  id bigint generated always as identity primary key,
  date date not null default current_date,
  supplier_id bigint references parties(id),
  total_sar numeric not null default 0,
  notes text,
  created_at timestamptz not null default now()
);

create table purchase_items (
  id bigint generated always as identity primary key,
  purchase_id bigint not null references purchases(id) on delete cascade,
  material_id bigint not null references materials(id),
  qty numeric not null check (qty > 0),
  unit_cost_sar numeric not null check (unit_cost_sar >= 0),
  total_sar numeric not null
);

-- ---------- الدفعات (التصنيع) ----------
create table batches (
  id bigint generated always as identity primary key,
  code text,
  date date not null default current_date,
  product_id bigint not null references products(id),
  total_ml numeric not null default 0,
  total_cost_sar numeric not null default 0,
  notes text,
  created_at timestamptz not null default now()
);

create table batch_items (
  id bigint generated always as identity primary key,
  batch_id bigint not null references batches(id) on delete cascade,
  variant_id bigint not null references variants(id),
  qty numeric not null check (qty > 0),
  remaining numeric not null,
  share numeric not null default 0,           -- نسبة الملي من الدفعة
  unit_cost_sar numeric not null default 0,
  total_cost_sar numeric not null default 0
);

create table batch_materials (
  id bigint generated always as identity primary key,
  batch_id bigint not null references batches(id) on delete cascade,
  material_id bigint not null references materials(id),
  variant_id bigint references variants(id),  -- فاضي = مشترك يتوزع بالملي
  is_waste boolean not null default false,
  qty numeric not null check (qty > 0),
  unit_cost_sar numeric not null,
  total_sar numeric not null
);

create table batch_costs (
  id bigint generated always as identity primary key,
  batch_id bigint not null references batches(id) on delete cascade,
  kind text not null check (kind in ('labor_piece', 'labor_batch', 'misc')),
  description text,
  variant_id bigint references variants(id),   -- لأجرة الحبة: فاضي = كل الأحجام
  party_id bigint references parties(id),      -- العامل/المنفذ (اختياري)
  account_id bigint references accounts(id),   -- مدفوع من حساب (اختياري)
  amount numeric not null check (amount >= 0), -- لأجرة الحبة: سعر الحبة
  currency text not null references currencies(code),
  rate numeric not null,
  total_amount numeric not null,               -- بالعملة
  total_sar numeric not null
);

-- ---------- المبيعات ----------
create table sales (
  id bigint generated always as identity primary key,
  date date not null default current_date,
  customer_id bigint references parties(id),
  price_type text not null default 'official' check (price_type in ('official', 'agent')),
  currency text not null references currencies(code),
  rate numeric not null,
  subtotal numeric not null default 0,
  discount numeric not null default 0,
  total numeric not null default 0,
  total_sar numeric not null default 0,
  cost_sar numeric not null default 0,
  notes text,
  created_at timestamptz not null default now()
);

create table sale_items (
  id bigint generated always as identity primary key,
  sale_id bigint not null references sales(id) on delete cascade,
  variant_id bigint not null references variants(id),
  qty numeric not null check (qty > 0),
  unit_price numeric not null check (unit_price >= 0),
  total numeric not null,
  cost_sar numeric not null default 0
);

create table sale_lots (
  id bigint generated always as identity primary key,
  sale_item_id bigint not null references sale_items(id) on delete cascade,
  batch_item_id bigint not null references batch_items(id),
  qty numeric not null,
  unit_cost_sar numeric not null
);

-- ---------- التجارب ----------
create table experiments (
  id bigint generated always as identity primary key,
  date date not null default current_date,
  title text not null,
  total_cost_sar numeric not null default 0,
  notes text,
  created_at timestamptz not null default now()
);

create table experiment_items (
  id bigint generated always as identity primary key,
  experiment_id bigint not null references experiments(id) on delete cascade,
  material_id bigint not null references materials(id),
  qty numeric not null check (qty > 0),
  unit_cost_sar numeric not null,
  total_sar numeric not null
);

-- ---------- الحركات المالية ----------
create table transactions (
  id bigint generated always as identity primary key,
  date date not null default current_date,
  account_id bigint not null references accounts(id),
  direction text not null check (direction in ('in', 'out')),
  amount numeric not null check (amount > 0),
  currency text not null references currencies(code),
  rate numeric not null,
  amount_sar numeric not null,
  kind text not null check (kind in (
    'opening', 'deposit', 'withdrawal', 'transfer',
    'sale_receipt', 'customer_receipt', 'customer_refund',
    'purchase_payment', 'supplier_payment', 'supplier_refund',
    'expense', 'salary', 'batch_cost', 'experiment', 'other_income')),
  category text,
  party_id bigint references parties(id),
  employee_id bigint references employees(id),
  sale_id bigint references sales(id) on delete cascade,
  purchase_id bigint references purchases(id) on delete cascade,
  batch_id bigint references batches(id) on delete cascade,
  experiment_id bigint references experiments(id) on delete cascade,
  transfer_group uuid,
  salary_month text,               -- YYYY-MM
  notes text,
  created_at timestamptz not null default now()
);

create index on transactions(account_id);
create index on transactions(date);
create index on transactions(party_id);
create index on transactions(transfer_group);
create index on sales(date);
create index on sales(customer_id);
create index on purchases(supplier_id);
create index on batch_items(variant_id);

-- تعبئة العملة والسعر تلقائياً من الحساب
create or replace function public.tx_fill() returns trigger
language plpgsql set search_path = public as $$
begin
  select currency into new.currency from accounts where id = new.account_id;
  if new.rate is null or new.rate <= 0 then
    select rate into new.rate from currencies where code = new.currency;
  end if;
  new.amount_sar := round(new.amount / new.rate, 4);
  return new;
end $$;
create trigger trg_tx_fill before insert or update on transactions
  for each row execute function public.tx_fill();

-- =========================================================
-- العروض (Views)
-- =========================================================
create view account_balances with (security_invoker = true) as
select a.id, a.name, a.currency, a.kind, a.sort, a.active,
  coalesce(sum(case when t.direction = 'in' then t.amount else -t.amount end), 0) as balance,
  coalesce(sum(case when t.direction = 'in' then t.amount else -t.amount end), 0) / c.rate as balance_sar
from accounts a
join currencies c on c.code = a.currency
left join transactions t on t.account_id = a.id
group by a.id, c.rate;

-- رصيد الطرف: موجب = عليه لنا، سالب = له علينا
create view party_balances with (security_invoker = true) as
select p.*,
  p.opening_sar
  + coalesce((select sum(total_sar) from sales s where s.customer_id = p.id), 0)
  - coalesce((select sum(total_sar) from purchases pu where pu.supplier_id = p.id), 0)
  - coalesce((select sum(total_sar) from batch_costs bc where bc.party_id = p.id), 0)
  + coalesce((select sum(case when t.direction = 'out' then t.amount_sar else -t.amount_sar end)
              from transactions t where t.party_id = p.id), 0)
  as balance_sar
from parties p;

create view variant_stock with (security_invoker = true) as
select v.id, v.product_id, p.name as product_name, v.size_ml,
  v.price_official, v.price_agent, v.active,
  coalesce(sum(bi.remaining), 0) as qty,
  coalesce(sum(bi.remaining * bi.unit_cost_sar), 0) as value_sar
from variants v
join products p on p.id = v.product_id
left join batch_items bi on bi.variant_id = v.id
group by v.id, p.name;

-- =========================================================
-- الدوال (RPC)
-- =========================================================

-- مساعد: إدخال حركة مالية
create or replace function public._tx(
  p_date date, p_account bigint, p_dir text, p_amount numeric, p_kind text,
  p_party bigint default null, p_notes text default null
) returns bigint language plpgsql set search_path = public as $$
declare v_id bigint;
begin
  if p_account is null or coalesce(p_amount, 0) <= 0 then return null; end if;
  insert into transactions(date, account_id, direction, amount, currency, rate, amount_sar, kind, party_id, notes)
  values (p_date, p_account, p_dir, p_amount, 'SAR', 0, 0, p_kind, p_party, p_notes)
  returning id into v_id;
  return v_id;
end $$;

-- ---------- تحويل / مصارفة ----------
create or replace function public.create_transfer(
  p_date date, p_from bigint, p_to bigint, p_amount_from numeric, p_amount_to numeric, p_notes text default null
) returns uuid language plpgsql set search_path = public as $$
declare g uuid := gen_random_uuid(); t1 bigint; t2 bigint;
begin
  if p_from = p_to then raise exception 'لا يمكن التحويل لنفس الحساب'; end if;
  if coalesce(p_amount_from,0) <= 0 or coalesce(p_amount_to,0) <= 0 then raise exception 'المبلغ غير صحيح'; end if;
  t1 := _tx(p_date, p_from, 'out', p_amount_from, 'transfer', null, p_notes);
  t2 := _tx(p_date, p_to, 'in', p_amount_to, 'transfer', null, p_notes);
  update transactions set transfer_group = g where id in (t1, t2);
  return g;
end $$;

-- ---------- المشتريات ----------
create or replace function public.create_purchase(p jsonb) returns bigint
language plpgsql set search_path = public as $$
declare
  v_id bigint; v_date date := coalesce(nullif(p->>'date','')::date, current_date);
  v_supplier bigint := nullif(p->>'supplier_id','')::bigint;
  v_total numeric := 0; it jsonb; v_qty numeric; v_price numeric; m materials; v_tx bigint;
begin
  if jsonb_array_length(coalesce(p->'items','[]'::jsonb)) = 0 then raise exception 'أضف مادة واحدة على الأقل'; end if;
  insert into purchases(date, supplier_id, notes) values (v_date, v_supplier, p->>'notes') returning id into v_id;
  for it in select * from jsonb_array_elements(p->'items') loop
    v_qty := (it->>'qty')::numeric; v_price := (it->>'unit_cost_sar')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'كمية غير صحيحة'; end if;
    select * into m from materials where id = (it->>'material_id')::bigint for update;
    if not found then raise exception 'مادة غير موجودة'; end if;
    update materials set
      avg_cost = case when greatest(stock,0) + v_qty > 0
                 then (greatest(stock,0) * avg_cost + v_qty * v_price) / (greatest(stock,0) + v_qty)
                 else v_price end,
      stock = stock + v_qty
    where id = m.id;
    insert into purchase_items(purchase_id, material_id, qty, unit_cost_sar, total_sar)
    values (v_id, m.id, v_qty, v_price, v_qty * v_price);
    v_total := v_total + v_qty * v_price;
  end loop;
  update purchases set total_sar = v_total where id = v_id;
  v_tx := _tx(v_date, nullif(p->>'account_id','')::bigint, 'out', nullif(p->>'paid','')::numeric,
              'purchase_payment', v_supplier, 'دفع فاتورة شراء #' || v_id);
  if v_tx is not null then update transactions set purchase_id = v_id where id = v_tx; end if;
  return v_id;
end $$;

create or replace function public.delete_purchase(p_id bigint) returns void
language plpgsql set search_path = public as $$
declare r record;
begin
  for r in select pi.*, m.stock, m.avg_cost, m.name from purchase_items pi
           join materials m on m.id = pi.material_id where pi.purchase_id = p_id loop
    if r.stock < r.qty then raise exception 'لا يمكن الحذف: المادة "%" مستخدمة', r.name; end if;
    update materials set
      avg_cost = case when stock - r.qty > 0
                 then greatest((stock * avg_cost - r.qty * r.unit_cost_sar) / (stock - r.qty), 0)
                 else avg_cost end,
      stock = stock - r.qty
    where id = r.material_id;
  end loop;
  delete from purchases where id = p_id;
end $$;

-- ---------- التصنيع ----------
-- أجور ونثريات الدفعة
create or replace function public._batch_costs(v_id bigint, p jsonb, v_date date) returns void
language plpgsql set search_path = public as $$
declare
  it jsonb; v_variant bigint; v_cur text; v_rate numeric; v_amount numeric; v_total_amount numeric;
  v_kind text; v_party bigint; v_account bigint; v_tx bigint;
begin
  for it in select * from jsonb_array_elements(coalesce(p->'costs','[]'::jsonb)) loop
    v_kind := it->>'kind';
    v_amount := (it->>'amount')::numeric;
    if v_amount is null or v_amount <= 0 then continue; end if;
    v_account := nullif(it->>'account_id','')::bigint;
    v_party := nullif(it->>'party_id','')::bigint;
    v_variant := nullif(it->>'variant_id','')::bigint;
    if v_account is not null then
      select currency into v_cur from accounts where id = v_account;
    else
      v_cur := coalesce(nullif(it->>'currency',''), 'SAR');
    end if;
    select rate into v_rate from currencies where code = v_cur;
    if v_kind = 'labor_piece' then
      select coalesce(sum(qty),0) * v_amount into v_total_amount from batch_items
        where batch_id = v_id and (v_variant is null or variant_id = v_variant);
    else
      v_total_amount := v_amount;
      v_variant := null;
    end if;
    insert into batch_costs(batch_id, kind, description, variant_id, party_id, account_id,
                            amount, currency, rate, total_amount, total_sar)
    values (v_id, v_kind, it->>'description', v_variant, v_party, v_account,
            v_amount, v_cur, v_rate, v_total_amount, v_total_amount / v_rate);
    v_tx := _tx(v_date, v_account, 'out', v_total_amount, 'batch_cost', v_party,
                coalesce(it->>'description', '') || ' — دفعة #' || v_id);
    if v_tx is not null then update transactions set batch_id = v_id where id = v_tx; end if;
  end loop;
end $$;

-- توزيع التكلفة على الأحجام
create or replace function public._batch_finalize(v_id bigint) returns void
language plpgsql set search_path = public as $$
declare v_shared numeric; v_piece_all numeric; bi record; v_item numeric; v_total numeric := 0;
begin
  select coalesce(sum(total_sar),0) into v_shared from batch_materials where batch_id = v_id and variant_id is null;
  v_shared := v_shared + coalesce((select sum(total_sar) from batch_costs
    where batch_id = v_id and kind in ('labor_batch','misc')), 0);
  select coalesce(sum(amount / rate),0) into v_piece_all from batch_costs
    where batch_id = v_id and kind = 'labor_piece' and variant_id is null;
  for bi in select * from batch_items where batch_id = v_id loop
    v_item := v_shared * bi.share + v_piece_all * bi.qty
      + coalesce((select sum(total_sar) from batch_materials where batch_id = v_id and variant_id = bi.variant_id), 0)
      + coalesce((select sum(total_sar) from batch_costs where batch_id = v_id and kind = 'labor_piece' and variant_id = bi.variant_id), 0);
    update batch_items set total_cost_sar = v_item, unit_cost_sar = v_item / bi.qty where id = bi.id;
    v_total := v_total + v_item;
  end loop;
  update batches set total_cost_sar = v_total where id = v_id;
end $$;

create or replace function public.create_batch(p jsonb) returns bigint
language plpgsql set search_path = public as $$
declare
  v_id bigint; v_date date := coalesce(nullif(p->>'date','')::date, current_date);
  v_product bigint := (p->>'product_id')::bigint;
  it jsonb; v variants; m materials; v_qty numeric; v_total_ml numeric := 0;
begin
  if jsonb_array_length(coalesce(p->'items','[]'::jsonb)) = 0 then raise exception 'أضف حجم واحد على الأقل'; end if;
  insert into batches(date, product_id, notes) values (v_date, v_product, p->>'notes') returning id into v_id;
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

create or replace function public.delete_batch(p_id bigint) returns void
language plpgsql set search_path = public as $$
declare r record;
begin
  if exists (select 1 from batch_items where batch_id = p_id and remaining <> qty) then
    raise exception 'لا يمكن حذف دفعة تم البيع منها. احذف المبيعات أولاً';
  end if;
  for r in select * from batch_materials where batch_id = p_id loop
    update materials set
      avg_cost = case when greatest(stock,0) + r.qty > 0
                 then (greatest(stock,0) * avg_cost + r.qty * r.unit_cost_sar) / (greatest(stock,0) + r.qty)
                 else avg_cost end,
      stock = stock + r.qty
    where id = r.material_id;
  end loop;
  delete from batches where id = p_id;
end $$;

-- ---------- المبيعات (الأقدم أولاً) ----------
create or replace function public.create_sale(p jsonb) returns bigint
language plpgsql set search_path = public as $$
declare
  v_id bigint; v_date date := coalesce(nullif(p->>'date','')::date, current_date);
  v_cur text := coalesce(nullif(p->>'currency',''), 'SAR'); v_rate numeric;
  v_customer bigint := nullif(p->>'customer_id','')::bigint;
  v_account bigint := nullif(p->>'account_id','')::bigint; v_acc_cur text;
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
  insert into sales(date, customer_id, price_type, currency, rate, notes)
  values (v_date, v_customer, coalesce(nullif(p->>'price_type',''),'official'), v_cur, v_rate, p->>'notes')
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
      raise exception 'الكمية غير متوفرة في المخزون: % (ناقص %)', v_name, v_left;
    end if;
    update sale_items set cost_sar = v_cost where id = v_item;
    v_sub := v_sub + v_qty * v_price;
    v_cost_total := v_cost_total + v_cost;
  end loop;

  v_disc := coalesce(nullif(p->>'discount','')::numeric, 0);
  v_total := v_sub - v_disc;
  if v_total < 0 then raise exception 'الخصم أكبر من الإجمالي'; end if;
  update sales set subtotal = v_sub, discount = v_disc, total = v_total,
    total_sar = v_total / v_rate, cost_sar = v_cost_total where id = v_id;

  v_tx := _tx(v_date, v_account, 'in', nullif(p->>'paid','')::numeric, 'sale_receipt', v_customer, 'فاتورة بيع #' || v_id);
  if v_tx is not null then update transactions set sale_id = v_id, rate = v_rate where id = v_tx; end if;
  return v_id;
end $$;

create or replace function public.delete_sale(p_id bigint) returns void
language plpgsql set search_path = public as $$
begin
  update batch_items bi set remaining = bi.remaining + x.qty
  from (select sl.batch_item_id, sum(sl.qty) qty from sale_lots sl
        join sale_items si on si.id = sl.sale_item_id where si.sale_id = p_id
        group by sl.batch_item_id) x
  where bi.id = x.batch_item_id;
  delete from sales where id = p_id;
end $$;

-- ---------- التجارب ----------
create or replace function public.create_experiment(p jsonb) returns bigint
language plpgsql set search_path = public as $$
declare
  v_id bigint; v_date date := coalesce(nullif(p->>'date','')::date, current_date);
  it jsonb; m materials; v_qty numeric; v_total numeric := 0; v_tx bigint; v_cash numeric;
begin
  insert into experiments(date, title, notes) values (v_date, coalesce(nullif(p->>'title',''), 'تجربة'), p->>'notes')
  returning id into v_id;
  for it in select * from jsonb_array_elements(coalesce(p->'items','[]'::jsonb)) loop
    v_qty := (it->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 then continue; end if;
    select * into m from materials where id = (it->>'material_id')::bigint for update;
    if m.stock < v_qty then raise exception 'المخزون غير كافٍ: "%" المتوفر %', m.name, m.stock; end if;
    insert into experiment_items(experiment_id, material_id, qty, unit_cost_sar, total_sar)
    values (v_id, m.id, v_qty, m.avg_cost, v_qty * m.avg_cost);
    update materials set stock = stock - v_qty where id = m.id;
    v_total := v_total + v_qty * m.avg_cost;
  end loop;
  v_tx := _tx(v_date, nullif(p->>'account_id','')::bigint, 'out', nullif(p->>'cash_amount','')::numeric,
              'experiment', null, 'تجربة: ' || coalesce(p->>'title',''));
  if v_tx is not null then
    update transactions set experiment_id = v_id where id = v_tx;
    select amount_sar into v_cash from transactions where id = v_tx;
    v_total := v_total + v_cash;
  end if;
  update experiments set total_cost_sar = v_total where id = v_id;
  return v_id;
end $$;

create or replace function public.delete_experiment(p_id bigint) returns void
language plpgsql set search_path = public as $$
declare r record;
begin
  for r in select * from experiment_items where experiment_id = p_id loop
    update materials set
      avg_cost = case when greatest(stock,0) + r.qty > 0
                 then (greatest(stock,0) * avg_cost + r.qty * r.unit_cost_sar) / (greatest(stock,0) + r.qty)
                 else avg_cost end,
      stock = stock + r.qty
    where id = r.material_id;
  end loop;
  delete from experiments where id = p_id;
end $$;

-- ---------- تقرير الأرباح والخسائر ----------
create or replace function public.profit_loss(p_from date, p_to date) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'sales', coalesce((select sum(total_sar) from sales where date between p_from and p_to), 0),
    'cogs', coalesce((select sum(cost_sar) from sales where date between p_from and p_to), 0),
    'sales_count', (select count(*) from sales where date between p_from and p_to),
    'expenses', coalesce((select sum(amount_sar) from transactions where kind = 'expense' and date between p_from and p_to), 0),
    'salaries', coalesce((select sum(amount_sar) from transactions where kind = 'salary' and date between p_from and p_to), 0),
    'other_income', coalesce((select sum(amount_sar) from transactions where kind = 'other_income' and date between p_from and p_to), 0),
    'experiments', coalesce((select sum(total_cost_sar) from experiments where date between p_from and p_to), 0),
    'expense_by_category', coalesce((select jsonb_object_agg(cat, s) from (
        select coalesce(category, 'أخرى') cat, sum(amount_sar) s from transactions
        where kind = 'expense' and date between p_from and p_to group by 1) x), '{}'::jsonb)
  );
$$;

-- =========================================================
-- الحماية (RLS): المالك فقط
-- =========================================================
do $$
declare t text;
begin
  foreach t in array array['app_owner','currencies','rate_history','accounts','parties','employees','materials',
    'products','variants','purchases','purchase_items','batches','batch_items','batch_materials','batch_costs',
    'sales','sale_items','sale_lots','experiments','experiment_items','transactions']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy owner_all on %I for all to authenticated using (public.is_owner()) with check (public.is_owner())', t);
    execute format('revoke all on %I from anon', t);
  end loop;
end $$;

revoke all on account_balances, party_balances, variant_stock from anon;

revoke execute on all functions in schema public from anon, public;
grant execute on function public.is_owner(), public.create_transfer(date,bigint,bigint,numeric,numeric,text),
  public.create_purchase(jsonb), public.delete_purchase(bigint), public.create_batch(jsonb), public.delete_batch(bigint),
  public._batch_costs(bigint,jsonb,date), public._batch_finalize(bigint),
  public.create_sale(jsonb), public.delete_sale(bigint), public.create_experiment(jsonb), public.delete_experiment(bigint),
  public.profit_loss(date,date), public._tx(date,bigint,text,numeric,text,bigint,text)
  to authenticated;
