# Puesta en marcha — Galaxy Detector Max Ecommerce

## 1. Firebase (base de datos y login admin)
1. Ve a https://console.firebase.google.com/ y crea un proyecto nuevo (plan Spark, gratis).
2. Activa **Firestore Database** (modo producción, región más cercana a Colombia).
3. Activa **Authentication → Sign-in method → Correo electrónico/contraseña**.
4. En **Authentication → Users**, agrega manualmente tu usuario admin (tu correo + una contraseña).
5. En esa misma pantalla, copia el **UID** de tu usuario admin y pégalo en `firestore.rules`,
   reemplazando el texto `REEMPLAZA_CON_TU_UID_DE_ADMIN`. Después vuelve a desplegar las reglas
   con `firebase deploy --only firestore:rules` (ver paso 8). Sin esto, **nadie** podrá ver los
   pedidos ni editar productos desde el panel admin.
6. En **Authentication → Settings → User actions**, desactiva **"Enable create (sign-up)"**. Firebase
   permite el registro público por defecto y la `apiKey` web no es secreta, así que cualquiera podría
   crearse una cuenta. Es defensa en profundidad junto con el UID del paso anterior.
7. En **Configuración del proyecto → General**, agrega una app web y pega el objeto de configuración
   en `src/firebase-config.js`. Ese archivo **sí se versiona** (va al repo y al deploy): la config web
   de Firebase no es secreta — la seguridad la dan las reglas de Firestore, no ocultar la `apiKey`.
   Edítalo directamente con los valores de tu proyecto, igual que editas `index.html`.
   (`src/firebase-config.example.js` queda solo como referencia del formato.)
8. En **Configuración del proyecto → Cuentas de servicio**, genera una clave privada (JSON). Ese archivo
   completo, en una sola línea, va en la variable de entorno `FIREBASE_SERVICE_ACCOUNT`.
9. Instala Firebase CLI (`npm install -g firebase-tools`), inicia sesión (`firebase login`) y despliega
   las reglas: `firebase deploy --only firestore:rules --project <tu-project-id>`.

## 2. Mercado Pago
1. Crea una cuenta en https://www.mercadopago.com.co/developers.
2. En "Tus integraciones", crea una aplicación y copia el **Access Token de prueba** primero.
3. Úsalo como `MP_ACCESS_TOKEN` en Vercel mientras pruebas con tarjetas de prueba de sandbox.
4. Cuando todo funcione, repite con el Access Token de **producción**.

## 3. Resend (correo de notificación)
1. Crea una cuenta gratis en https://resend.com.
2. Copia tu API key a `RESEND_API_KEY`.
3. Mientras no verifiques un dominio propio en Resend, los correos salen desde `onboarding@resend.dev`
   (funciona igual, solo cambia el remitente).

## 4. Vercel (hosting + backend)
1. Instala Vercel CLI: `npm install -g vercel`.
2. Desde esta carpeta: `vercel link` (o importa el repo desde el dashboard de Vercel).
3. Carga las variables de entorno (Settings → Environment Variables, o `vercel env add`):
   `FIREBASE_SERVICE_ACCOUNT`, `MP_ACCESS_TOKEN`, `RESEND_API_KEY`, `NOTIFY_EMAIL_TO`, `SITE_URL`.
4. Para probar localmente: `vercel dev`.
5. Para publicar: `vercel --prod`.

## 5. Antes de vender de verdad
Sigue el checklist de QA en `docs/superpowers/plans/2026-08-27-ecommerce-mercadopago.md` (Task 21)
usando las credenciales de **prueba** de Mercado Pago. Solo cuando todo el flujo funcione de punta a
punta, cambia `MP_ACCESS_TOKEN` a producción.
