-- Guia de envio: el admin la carga y el cliente la consulta en su comprobante.
-- Ejecutar una vez en Supabase -> SQL Editor.

alter table orders add column if not exists tracking_carrier text;
alter table orders add column if not exists tracking_number  text;
alter table orders add column if not exists tracking_url     text;
alter table orders add column if not exists shipped_at       timestamptz;

-- `status` sigue siendo el estado del PAGO. Que un pedido este despachado se deduce
-- de shipped_at, para no mezclar dos ciclos de vida distintos en una sola columna ni
-- tocar la logica de confirm_order_payment, donde 'paid' es terminal.

-- El panel escribe la guia desde el navegador con la anon key, asi que hace falta una
-- politica de UPDATE. Para que esa sesion no pueda ademas reescribir importes o
-- estados, se revoca el UPDATE de tabla y se concede solo sobre estas columnas:
-- una politica RLS no distingue columnas, pero un GRANT si.
revoke update on orders from anon, authenticated;
grant  update (tracking_carrier, tracking_number, tracking_url, shipped_at, updated_at)
  on orders to authenticated;

drop policy if exists "admin actualiza la guia de envio" on orders;
create policy "admin actualiza la guia de envio"
  on orders for update to authenticated
  using (is_admin()) with check (is_admin());
