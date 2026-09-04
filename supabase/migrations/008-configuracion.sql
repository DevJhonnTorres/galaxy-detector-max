-- Configuracion editable desde el panel, empezando por el cambio COP/USD que decide
-- cuanto cripto se cobra por un precio en pesos.
-- Ejecutar una vez en Supabase -> SQL Editor.

create table if not exists settings (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);

alter table settings enable row level security;

-- La tasa no es un secreto: la tienda la muestra para que el cliente vea cuanto va a
-- pagar antes de conectar la wallet. Lo que no puede es tocarla nadie mas que el admin.
drop policy if exists "configuracion visible para todos" on settings;
create policy "configuracion visible para todos"
  on settings for select to anon, authenticated using (true);

drop policy if exists "admin edita la configuracion" on settings;
create policy "admin edita la configuracion"
  on settings for all to authenticated
  using (is_admin()) with check (is_admin());

-- Una tasa en cero convertiria el importe a cobrar en infinito y una negativa lo
-- invertiria. La base lo impide aunque falle la validacion del panel: aqui el error
-- no se ve hasta que alguien ya pago de menos.
alter table settings drop constraint if exists settings_tasa_valida;
alter table settings add constraint settings_tasa_valida check (
  key <> 'cop_per_usd'
  or (value ~ '^[0-9]+(\.[0-9]+)?$' and value::numeric between 100 and 100000)
);

insert into settings (key, value) values ('cop_per_usd', '3000')
  on conflict (key) do nothing;
