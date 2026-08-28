# Diseño: Galaxy Detector Max — Ecommerce con Firebase + Mercado Pago

Fecha: 2026-08-27
Estado: aprobado por el usuario, pendiente de plan de implementación.

## 1. Contexto y objetivo

El sitio actual (`index.html` + `css/style.css` + `js/script.js`) es una landing estática de
un solo producto (Galaxy Detector Max) sin backend. El único mecanismo de "compra" es un
formulario que abre WhatsApp con los datos precargados.

Objetivo: convertir el sitio en un ecommerce funcional que permita:
- Mostrar un catálogo de varios productos/variantes.
- Carrito de compras.
- Checkout con dirección de envío.
- Pago real mediante Mercado Pago (Checkout Pro).
- Confirmación automática de pago, descuento de stock, y notificación por correo al dueño.
- Un panel de administración simple para gestionar productos y ver pedidos.

## 2. Restricciones y decisiones ya tomadas

- **Hosting**: Vercel (sitio estático + funciones serverless Node.js). No se usa Firebase Hosting.
- **Firebase**: solo Firestore (catálogo y pedidos) y Firebase Auth (login del panel admin).
  Plan Spark (gratis, sin tarjeta). **No se usan Cloud Functions de Firebase.**
- **Pagos**: Mercado Pago Checkout Pro (redirección). El access token de Mercado Pago vive
  únicamente como variable de entorno en Vercel — nunca en el cliente ni en el repo.
- **Correo de notificación**: Resend (API gratis hasta 3.000 correos/mes), llamado directamente
  desde la función serverless que procesa el webhook de pago.
- **Envío**: gratis para todos los pedidos (sin cálculo de tarifas por zona).
- **Catálogo**: múltiples productos, gestionados desde un panel admin propio (no la consola de
  Firebase directamente).
- **Autenticación**: solo el dueño (admin) tiene cuenta, vía Firebase Auth email/password. Los
  clientes compran como invitados, sin registro.
- **Alcance geográfico**: Colombia (COP), campos de dirección en español.

## 3. Arquitectura

```
[Navegador cliente]
   |-- lee productos --> Firestore (lectura pública, solo lectura)
   |-- carrito --> localStorage (persistente, sin backend)
   |-- checkout POST --> Vercel Function: /api/create-order
                             |-- valida precios/stock contra Firestore
                             |-- crea doc en Firestore `orders` (status: pending)
                             |-- crea preferencia en Mercado Pago
                             `-- devuelve init_point (URL de pago)
   |-- redirect --> Mercado Pago Checkout Pro
                             `-- vuelve a back_urls del sitio (success/failure/pending)
   |-- Mercado Pago --> webhook POST --> Vercel Function: /api/mp-webhook
                             |-- verifica el pago contra la API de Mercado Pago
                             |-- actualiza `orders` (status: paid/rejected)
                             |-- descuenta stock si quedó pagado
                             `-- envía correo via Resend

[Panel admin] (/admin, protegido con Firebase Auth)
   |-- CRUD de productos (Firestore, requiere sesión)
   `-- listado/detalle de pedidos (lectura vía Firestore, requiere sesión)
```

Secretos usados por las funciones de Vercel (variables de entorno, nunca en el repo):
- `MP_ACCESS_TOKEN` — access token de Mercado Pago (producción o sandbox según el entorno).
- `RESEND_API_KEY` — API key de Resend.
- `FIREBASE_SERVICE_ACCOUNT` (o `FIREBASE_ADMIN_*`) — credenciales de la service account de
  Firebase Admin SDK, para leer/escribir Firestore desde el servidor con privilegios elevados.
- `NOTIFY_EMAIL_TO` — correo del dueño al que llegan las notificaciones de pedido pagado.

## 4. Modelo de datos (Firestore)

### Colección `products`
| Campo | Tipo | Notas |
|---|---|---|
| `name` | string | |
| `slug` | string | único, usado en URLs |
| `description` | string | |
| `price` | number | COP, entero (sin decimales) |
| `images` | array<string> | URLs |
| `stock` | number | entero, >= 0 |
| `active` | bool | oculta el producto del catálogo público sin borrarlo |
| `createdAt` / `updatedAt` | timestamp | |

### Colección `orders`
| Campo | Tipo | Notas |
|---|---|---|
| `items` | array<{productId, name, price, qty}> | snapshot al momento de compra |
| `customer` | {nombre, telefono, correo} | |
| `shipping` | {direccion, ciudad, departamento, codigoPostal, pais} | |
| `total` | number | suma de items, envío gratis |
| `status` | string | `pending` \| `paid` \| `rejected` \| `cancelled` \| `failed` |
| `mpPreferenceId` | string | id de preferencia de Mercado Pago |
| `mpPaymentId` | string \| null | id de pago, presente tras confirmación |
| `createdAt` / `updatedAt` | timestamp | |

### Reglas de seguridad de Firestore
- `products`: `read` público; `write` solo si `request.auth != null`.
- `orders`: sin `read` ni `write` público. Solo la service account de Firebase Admin (usada
  desde las funciones de Vercel) puede crear/actualizar pedidos. El panel admin lee `orders`
  usando el SDK cliente con sesión de Firebase Auth activa (regla: `read` si
  `request.auth != null`).

## 5. Flujo de compra detallado

1. Cliente navega el catálogo (`products` activos), agrega ítems al carrito (`localStorage`).
2. En checkout, completa datos de contacto + dirección de envío.
3. Frontend llama a `POST /api/create-order` con `{items: [{productId, qty}], customer, shipping}`
   — **nunca** manda el precio, solo `productId` y `qty`.
4. La función:
   - Lee cada `productId` desde Firestore (Admin SDK) para obtener precio y stock reales.
   - Rechaza si algún producto está inactivo o sin stock suficiente.
   - Calcula el total en el servidor.
   - Crea el doc `orders` (`status: "pending"`).
   - Llama a la API de Mercado Pago para crear la preferencia (`items`, `back_urls`,
     `external_reference` = id del pedido, `notification_url` = `/api/mp-webhook`).
   - Devuelve `{ initPoint }` al frontend.
5. Frontend redirige a `initPoint`.
6. Mercado Pago notifica `POST /api/mp-webhook` con el id del pago.
   - La función consulta el pago real vía API de Mercado Pago (GET `/v1/payments/{id}`) — no
     confía en el cuerpo del webhook.
   - Idempotencia: si el pedido ya está en `status: "paid"`, no reprocesa.
   - Si `approved`: actualiza `orders.status = "paid"`, descuenta `stock` de cada producto
     (transacción de Firestore para evitar condiciones de carrera), envía correo vía Resend a
     `NOTIFY_EMAIL_TO` con el resumen del pedido.
   - Si `rejected`/`cancelled`: actualiza `orders.status` acorde, sin tocar stock.
7. Cliente vuelve del pago a una página `/gracias` o `/pago-fallido` (según `back_urls`), que
   lee el `order` por `external_reference` desde Firestore (lectura pública limitada — ver nota)
   para mostrar el resumen. *Nota de implementación*: como `orders` no tiene lectura pública, esta
   página debe consultar el estado vía una función serverless de solo-lectura
   (`GET /api/order-status?id=...`) en vez de leer Firestore directo desde el cliente.

## 6. Panel admin

- `/admin/login`: formulario email/password contra Firebase Auth.
- `/admin`: redirige a login si no hay sesión.
- `/admin/productos`: tabla de productos, crear/editar, toggle `active`, campo de stock.
- `/admin/pedidos`: tabla de `orders` ordenada por fecha, filtro por `status`, vista detalle
  con datos de cliente y envío.
- Sin registro público de usuarios admin — el usuario se crea una vez desde la consola de
  Firebase Auth.

## 7. Pruebas y entornos

- Mercado Pago sandbox (credenciales de prueba + tarjetas de prueba) para validar el flujo
  completo (compra → pago → webhook → email → stock) antes de cambiar a credenciales de
  producción.
- Variables de entorno separadas en Vercel para Preview (sandbox de MP) y Production
  (credenciales reales), configuradas cuando el usuario las provea.

## 8. Fuera de alcance (explícitamente no incluido en esta fase)

- Cálculo de envío por zona/tarifas variables.
- Cuentas de cliente / historial de compras del cliente.
- Categorías de producto, cupones/descuentos, múltiples métodos de pago fuera de Mercado Pago.
- Internacionalización más allá de Colombia/COP.
