# Puesta en marcha — Galaxy Detector Max Ecommerce

## 1. Supabase (base de datos y login admin)
1. Entra a https://supabase.com y crea un proyecto nuevo (plan gratuito). Guarda la contrasena
   de la base de datos que te pide al crearlo.
2. Ve a **SQL Editor**, pega el contenido completo de `supabase/schema.sql` y ejecutalo. Eso crea
   las tablas `products`, `orders` y `admins`, las politicas de seguridad (RLS) y la funcion
   `confirm_order_payment`.
3. Ve a **Authentication -> Users -> Add user** y crea tu usuario admin (correo + contrasena).
   Copia el **User UID** que aparece en la lista.
4. Vuelve al **SQL Editor** y registra ese UID como administrador:
   ```sql
   insert into admins (user_id) values ('PEGA-AQUI-TU-USER-UID');
   ```
5. Ve a **Authentication -> Providers -> Email** y desactiva **"Enable sign ups"**, para que nadie
   mas pueda crear una cuenta.
6. Ve a **Settings -> API** y copia:
   - **Project URL** y **anon public key** -> pegalos en `src/supabase-config.js`. Estos valores
     NO son secretos (la seguridad la dan las politicas RLS) y se versionan en el repo.
   - **service_role key** -> va en la variable de entorno `SUPABASE_SERVICE_ROLE_KEY` de Vercel.
     Esta SI es secreta: salta todas las politicas. Nunca la pongas en el repo.

## 2. Stripe (pasarela de pago)
1. Crea una cuenta en https://dashboard.stripe.com y completa los datos del negocio.
2. Ve a **Developers → API keys** y copia la **Secret key**. Mientras pruebas usa la de
   modo test (empieza con `sk_test_`); al vender de verdad, la de producción (`sk_live_`).
   Va en `STRIPE_SECRET_KEY`. Es secreta: nunca en el repo ni en el navegador.
**El webhook es opcional para empezar.** Al volver de Stripe, `/api/confirm-checkout`
le pregunta a Stripe si la sesión quedó pagada y confirma el pedido. Con eso ya puedes
vender. El webhook cubre el caso en que el cliente cierra la pestaña justo después de
pagar, así que conviene configurarlo en cuanto puedas:

3. Ve a **Developers → Webhooks → Add endpoint** y registra:
   `https://TU-SITIO.vercel.app/api/stripe-webhook`
4. Suscribe estos eventos: `checkout.session.completed`,
   `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`
   y `checkout.session.expired`.
5. Copia el **Signing secret** del endpoint (empieza con `whsec_`) a `STRIPE_WEBHOOK_SECRET`.
   Ese secreto lo genera Stripe **al crear el endpoint**: no viene con las claves de la cuenta.
   Si la variable está vacía, `/api/stripe-webhook` se apaga y los pagos se confirman
   únicamente al volver del checkout.
6. Para probar en local: `stripe listen --forward-to localhost:3000/api/stripe-webhook`
   (la CLI te da un `whsec_` propio para desarrollo, distinto al de producción).

**Nota sobre la moneda:** los cobros salen en COP. Stripe trata el peso colombiano como
moneda de dos decimales, así que el código multiplica el precio por 100 antes de enviarlo.
Verifica en el Dashboard que tu cuenta tenga COP habilitado como moneda de cobro.

## 3. Resend (correos del pedido)
Cuando un pedido queda pagado salen **dos correos**: el recibo al cliente y una copia con
los datos de envío a `NOTIFY_EMAIL_TO`.

1. Crea una cuenta gratis en https://resend.com.
2. Copia tu API key a `RESEND_API_KEY`.
3. **Verifica un dominio propio** en https://resend.com/domains y pon el remitente en
   `MAIL_FROM` (por ejemplo `Galaxy Detector Max <pedidos@galaxydetector.com>`).

   ⚠️ Esto no es opcional si quieres que el cliente reciba su recibo. Con el remitente de
   pruebas `onboarding@resend.dev`, Resend **solo** entrega correos a la dirección con la que
   registraste la cuenta. Los recibos a clientes se rechazan. La copia interna sí llega,
   siempre que `NOTIFY_EMAIL_TO` sea esa misma dirección.

   Verificar un dominio es gratis: se añaden unos registros DNS y Resend los comprueba.

## 4. Vercel (hosting + backend)
1. Instala Vercel CLI: `npm install -g vercel`.
2. Desde esta carpeta: `vercel link` (o importa el repo desde el dashboard de Vercel).
3. Carga las variables de entorno (Settings → Environment Variables, o `vercel env add`):
   `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `STRIPE_SECRET_KEY`, `RESEND_API_KEY`,
   `NOTIFY_EMAIL_TO`, `SITE_URL`. Añade `STRIPE_WEBHOOK_SECRET` cuando crees el webhook.
   La clave **publicable** de Stripe (`pk_`) no hace falta: el checkout es por redirección.
4. Para probar localmente: `vercel dev`.
5. Para publicar: `vercel --prod`.

## 5. Antes de vender de verdad
Sigue el checklist de QA en `docs/superpowers/plans/2026-08-27-ecommerce-mercadopago.md` (Task 21)
usando las claves de **modo test** de Stripe y sus tarjetas de prueba (`4242 4242 4242 4242`).
Solo cuando todo el flujo funcione de punta a punta, cambia a las claves `sk_live_` y registra
el webhook de producción.
