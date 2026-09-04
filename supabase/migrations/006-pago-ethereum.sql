-- Pago con USDC en Ethereum como segundo metodo.
-- Ejecutar una vez en Supabase -> SQL Editor.

-- El CHECK vigente rechaza 'ethereum', asi que create-order fallaria al insertar
-- la orden antes de que el cliente llegue a firmar nada en su wallet.
alter table orders drop constraint if exists orders_payment_method_check;
alter table orders add constraint orders_payment_method_check
  check (payment_method in ('stripe','mercadopago','basepay','ethereum'));

-- El hash de la transaccion se guarda en payment_id, no en una columna propia: asi
-- hereda el indice unico orders_payment_id_key y un mismo hash no puede saldar dos
-- pedidos distintos, que es justo el fraude que ese indice ya evitaba para Stripe.
