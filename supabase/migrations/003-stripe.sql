-- Stripe reemplaza a Mercado Pago y Base Pay como unica pasarela.
-- Ejecutar una vez en Supabase -> SQL Editor.

-- El identificador de la sesion de pago deja de ser especifico de Mercado Pago.
alter table orders rename column mp_preference_id to checkout_session_id;

-- Base Pay ya no existe: su columna de monto en USDC no la escribe nadie.
alter table orders drop column if exists usdc_amount;

-- `payment_method` admite 'stripe' y conserva los valores historicos: reescribir el
-- metodo de un pedido viejo seria falsear como se cobro en realidad.
alter table orders drop constraint if exists orders_payment_method_check;
alter table orders
  add constraint orders_payment_method_check
  check (payment_method in ('stripe', 'mercadopago', 'basepay'));

alter table orders alter column payment_method set default 'stripe';

-- confirm_order_payment no cambia de logica: sigue descontando stock de forma atomica
-- y siendo idempotente sobre pedidos ya pagados. Solo la llama otro webhook.
