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

## 2. Mercado Pago
1. Crea una cuenta en https://www.mercadopago.com.co/developers.
2. En "Tus integraciones", crea una aplicación y copia el **Access Token de prueba** primero.
3. Úsalo como `MP_ACCESS_TOKEN` en Vercel mientras pruebas con tarjetas de prueba de sandbox.
4. Cuando todo funcione, repite con el Access Token de **producción**.

## 3. Base Pay (pago en USDC sobre la red Base)
No hay cuenta que crear ni comisión de pasarela: los USDC llegan directo a una dirección tuya.
1. Consigue una dirección que reciba USDC en la red **Base**. Sirve una wallet de Coinbase, una
   Base Account (https://base.app) o cualquier wallet compatible. Copia la dirección `0x...`.
2. Ponla en `BASE_PAY_RECIPIENT`.
3. Deja `BASE_PAY_TESTNET=true` mientras pruebas: cobra en Base Sepolia, con USDC de prueba que
   consigues gratis en un faucet. Solo `BASE_PAY_TESTNET=false` cobra dinero real.
4. Pon `USD_COP_RATE` con los pesos que vale un dólar (ej. `4000`). El servidor convierte el total
   del carrito a USDC con esa tasa y **congela el monto en el pedido**, así que el cliente paga lo
   que se le cotizó aunque la tasa cambie después. Actualízala a mano cuando se mueva el cambio.

## 4. Resend (correo de notificación)
1. Crea una cuenta gratis en https://resend.com.
2. Copia tu API key a `RESEND_API_KEY`.
3. Mientras no verifiques un dominio propio en Resend, los correos salen desde `onboarding@resend.dev`
   (funciona igual, solo cambia el remitente).

## 5. Vercel (hosting + backend)
1. Instala Vercel CLI: `npm install -g vercel`.
2. Desde esta carpeta: `vercel link` (o importa el repo desde el dashboard de Vercel).
3. Carga las variables de entorno (Settings → Environment Variables, o `vercel env add`):
   `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `MP_ACCESS_TOKEN`, `RESEND_API_KEY`, `NOTIFY_EMAIL_TO`, `SITE_URL`,
   `BASE_PAY_RECIPIENT`, `BASE_PAY_TESTNET`, `USD_COP_RATE`.
4. Para probar localmente: `vercel dev`.
5. Para publicar: `vercel --prod`.

## 6. Antes de vender de verdad
Sigue el checklist de QA en `docs/superpowers/plans/2026-08-27-ecommerce-mercadopago.md` (Task 21)
usando las credenciales de **prueba** de Mercado Pago. Solo cuando todo el flujo funcione de punta a
punta, cambia `MP_ACCESS_TOKEN` a producción.
