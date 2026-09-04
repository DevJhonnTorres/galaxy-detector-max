-- Pago en varias monedas sobre la red Base (ETH y stablecoins).
-- Ejecutar una vez en Supabase -> SQL Editor.

-- El importe a cobrar se congela al crear la orden y se guarda aqui. La verificacion
-- compara contra este numero y no contra lo que mande el navegador: si el cliente
-- pudiera declarar el precio de ETH, se llevaria el producto por centavos. Guardarlo
-- ademas fija el cambio del momento, para que una subida de ETH entre la creacion y
-- el pago no deje la orden a medio cobrar.
alter table orders add column if not exists crypto_currency text;
alter table orders add column if not exists crypto_amount   text;

-- Se guarda como texto a proposito: 18 decimales de ETH no caben en un numeric de
-- coma flotante sin perder cifras, y aqui una cifra perdida es dinero perdido.

alter table orders drop constraint if exists orders_payment_method_check;
alter table orders add constraint orders_payment_method_check
  check (payment_method in ('stripe','mercadopago','basepay','ethereum'));
