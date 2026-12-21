# LA MANSION 247 — Sistema de Barra, Stock por Recetas, Caja Nocturna y Carta QR

Aplicación web full-stack optimizada en **modo oscuro (dark mode)** de alto contraste y diseño táctil para operar barras de boliche en tablets, notebooks y celulares, con **carta de precios pública en vivo (`/carta`)** sincronizada automáticamente con el catálogo interno y **generador de código QR** listo para imprimir.

---

## Rutas principales

- **Sistema Interno (acceso directo sin contraseñas, con selector rápido Admin / Barra):** `/`
- **Carta de Precios Pública (sin contraseña, mobile-first):** `/carta`
- **Healthcheck (Railway):** `/health`

> También podés abrir `public/index.html` y `public/carta.html` directamente con doble clic en tu computadora (funciona con guardado local automático en `localStorage` y sincronización en vivo entre pestañas). Al desplegar en Railway, se conecta automáticamente a PostgreSQL o SQLite persistente.

---

## Catálogo y recetas iniciales precargadas (100% editables)

### Cervezas y Sin Alcohol (venta directa 1 a 1)
1. **Cerveza Andes IPA** — `$10.000` → descuenta `1 u` de *Lata Cerveza Andes IPA*
2. **Cerveza Imperial Golden** — `$10.000` → descuenta `1 u` de *Lata Cerveza Imperial Golden*
3. **Agua** — `$7.000` → descuenta `1 u` de *Botella Agua*

### Tragos (productos compuestos con receta configurable)
4. **Jagger c/ Speed (vaso)** — `$18.000` → `70 ml` Jägermeister + `1 u` Speed + `1 u` Vaso descartable
5. **Fernet c/ Coca (vaso)** — `$15.000` → `70 ml` Fernet + `230 ml` Coca-Cola + `1 u` Vaso descartable
6. **Red Label c/ Coca** — `$18.000` → `70 ml` Red Label + `230 ml` Coca-Cola + `1 u` Vaso descartable
7. **Smirnoff c/ Speed** — `$15.000` → `70 ml` Smirnoff + `1 u` Speed + `1 u` Vaso descartable

---

## Despliegue en GitHub y Railway (Base de datos persistente)

La app soporta automáticamente **ambas opciones de persistencia en Railway** sin cambiar código:

### Opción A — Railway con PostgreSQL (Recomendada)
1. Subí esta carpeta a un repositorio en GitHub.
2. En [Railway](https://railway.app/), creá un proyecto nuevo → **Deploy from GitHub repo** y seleccioná el repositorio.
3. En el mismo proyecto de Railway, hacé clic en **+ New → Database → Add PostgreSQL**.
4. En tu servicio web → pestaña **Variables**, agregá:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}` (Railway te lo autocompleta como referencia)
   - `SESSION_SECRET` = una clave aleatoria larga (ej. 32+ caracteres)
   - *(Opcional)* `ADMIN_PASS`, `ADMIN_PIN`, `BARRA_PASS`, `BARRA_PIN`
5. En **Settings → Networking → Generate Domain**, generá tu dominio público (por ejemplo `lamansion247.up.railway.app`).
6. ¡Listo! Tu panel interno queda en `https://tu-dominio.up.railway.app/` y tu carta QR pública en `https://tu-dominio.up.railway.app/carta`.

### Opción B — Railway con SQLite + Volumen Persistente
1. Subí el repositorio a GitHub y desplegalo en Railway.
2. En tu servicio web → pestaña **Volumes → Add Volume** y montalo en la ruta **`/data`**.
3. Dejá `DATABASE_URL` vacío. El servidor detecta `/data` automáticamente y guarda la base SQLite (`mansion247.sqlite` en modo WAL) dentro del volumen persistente.
4. Agregá `SESSION_SECRET` en **Variables** y generá tu dominio en **Settings → Networking**.

---

## Ejecución local

Requiere **Node.js >= 22.5** (utiliza `node:sqlite` nativo en local cuando `DATABASE_URL` no está definida; si usás PostgreSQL local, ejecutá `npm install` para instalar `pg`).

```bash
npm start
```

Luego abrí:
- **Panel Interno (POS / Admin):** `http://localhost:3000/`
- **Carta Pública:** `http://localhost:3000/carta`

---

## Estructura del proyecto

```text
├── server.js            # Servidor HTTP, API REST, RBAC y SSE en tiempo real
├── package.json         # Dependencias (pg para Railway Postgres) y scripts
├── railway.json         # Configuración de despliegue y healthcheck para Railway
├── nixpacks.toml        # Asegura Node.js 22+ en Railway
├── .env.example         # Plantilla de variables de entorno
├── src/
│   ├── db.js            # Capa unificada transaccional (PostgreSQL o SQLite WAL)
│   ├── seed.js          # Seed inicial automático (usuarios, catálogo, insumos, recetas)
│   └── auth.js          # Hash scrypt + cookies firmadas HttpOnly + roles
└── public/
    ├── index.html       # App interna (Login PIN/Clave + POS + Admin)
    ├── carta.html       # Carta pública /carta (sin login)
    ├── css/
    │   ├── app.css      # Estilos dark-mode táctil + impresión de cierres/cartel QR
    │   └── carta.css    # Estilos nocturnos mobile-first para /carta
    └── js/
        ├── api.js       # Cliente API y formateo ARS / cantidades
        ├── qrcode.js    # Generador QR ISO/IEC 18004 puro en JS + export PNG/Cartel
        ├── app.js       # Lógica POS, Jornada/Cierre, Stock, Recetas, QR y Usuarios
        └── carta.js     # Carta pública en vivo (SSE + auto-actualización)
```
