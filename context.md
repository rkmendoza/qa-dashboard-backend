# QA Dashboard Backend — Contexto del Proyecto

## Propósito

Backend API para un dashboard de control de calidad (QA). Unifica datos de Azure DevOps y Jira en una base de datos local (Supabase) y expone endpoints para gestionar casos de prueba, documentos, bugs y notificaciones a Microsoft Teams.

---

## Stack Tecnológico

| Tecnología   | Versión | Uso                                    |
|-------------|---------|----------------------------------------|
| Node.js     | —       | Runtime                                |
| Express     | 5.2.1   | Framework web                          |
| Supabase    | 2.105.4 | Base de datos + Auth                   |
| Axios       | 1.16.0  | Cliente HTTP (Azure, Jira, Teams)      |
| dotenv      | 17.4.2  | Variables de entorno                   |

---

## Rutas de la API (17 endpoints)

### Health
| Método | Ruta           | Auth | Descripción                     |
|--------|----------------|------|---------------------------------|
| GET    | `/api/health`  | No   | Health check del servidor       |

### Bugs (caché local en Supabase)
| Método | Ruta         | Auth | Descripción                      |
|--------|--------------|------|----------------------------------|
| GET    | `/api/bugs`  | Sí   | Obtiene bugs de `bugs_cache`     |

### Test Cases
| Método | Ruta                     | Auth | Descripción                          |
|--------|--------------------------|------|--------------------------------------|
| GET    | `/api/testcases`         | Sí   | Lista todos los casos de prueba      |
| POST   | `/api/testcases`         | Sí   | Crea un caso de prueba               |
| PUT    | `/api/testcases/:id`     | Sí   | Actualiza (solo dueño)               |
| DELETE | `/api/testcases/:id`     | Sí   | Elimina (solo dueño)                 |

### Documents
| Método | Ruta                   | Auth | Descripción                    |
|--------|------------------------|------|--------------------------------|
| GET    | `/api/documents`       | Sí   | Lista documentos               |
| POST   | `/api/documents`       | Sí   | Crea documento                 |
| PUT    | `/api/documents/:id`   | Sí   | Actualiza (solo dueño)         |

### Jira
| Método | Ruta                     | Auth | Descripción                              |
|--------|--------------------------|------|------------------------------------------|
| GET    | `/api/jira/sync`         | Sí   | Trae bugs de Jira y los guarda en caché  |
| POST   | `/api/jira/create`       | Sí   | Crea un bug en Jira                      |
| POST   | `/api/jira/teams-notify` | Sí   | Envía mensaje a Teams                    |

### Azure DevOps
| Método | Ruta                       | Auth  | Descripción                                |
|--------|----------------------------|-------|--------------------------------------------|
| GET    | `/api/azure/sync`          | **No**| Sincroniza items "Ready for QA" a caché    |
| POST   | `/api/azure/create`        | Sí    | Crea work item en ADO                      |
| POST   | `/api/azure/teams-notify`  | Sí    | Envía mensaje a Teams                      |
| GET    | `/api/azure/detail/:id`    | **No**| Detalle completo + comentarios del item    |
| PATCH  | `/api/azure/update/:id`    | **No**| Cambia estado del work item                |
| POST   | `/api/azure/comment/:id`   | **No**| Agrega comentario a work item              |

---

## Integraciones Externas

### Azure DevOps
- **Org:** `airpricing` | **Project:** `CS Level`
- **Auth:** PAT en header `Authorization: Basic`
- **Sincronización:** Query WIQL con estado `Ready for QA`, hasta 100 items
- **Campos mapeados:** Id, Title, State, Severity, Priority, AssignedTo, AreaPath, IterationPath

### Jira
- **Auth:** Basic Auth (email + API token)
- **Sincronización:** JQL `issuetype = Bug ORDER BY created DESC`, 50 resultados
- **Creación:** Formato ADF (Atlassian Document Format)

### Microsoft Teams
- Webhook entrante para notificaciones (endpoint duplicado en `jira.js` y `azure.js`)

---

## Base de Datos (Supabase)

### `bugs_cache` — Caché de bugs sincronizados
| Columna       | Tipo     | Notas                          |
|---------------|----------|---------------------------------|
| `id`          | text/PK  | Key de Jira o ID numérico ADO  |
| `title`       | text     | Título del bug                 |
| `status`      | text     | Estado actual                  |
| `severity`    | text     | Prioridad/severidad            |
| `assignee`    | text     | Persona asignada               |
| `url`         | text     | Link directo al sistema origen |
| `source`      | text     | `'jira'` o `'azure'`          |
| `synced_at`   | timestamp| Última sincronización          |

### `test_cases` — Casos de prueba
| Columna          | Tipo     | Notas                          |
|------------------|----------|--------------------------------|
| `id`             | serial/PK| Auto-generado                  |
| `title`          | text     |                                |
| `description`    | text     |                                |
| `steps`          | text     | Pasos para reproducir          |
| `expected_result`| text     | Resultado esperado             |
| `priority`       | text     | Default: `'Normal'`           |
| `module`         | text     | Módulo al que pertenece       |
| `created_by`     | uuid     | ID de usuario en Supabase Auth |
| `created_at`     | timestamp|                                |
| `updated_at`     | timestamp|                                |

### `documents` — Documentos
| Columna      | Tipo     | Notas                  |
|-------------|----------|------------------------|
| `id`        | serial/PK| Auto-generado          |
| `title`     | text     |                        |
| `content`   | text     |                        |
| `created_by`| uuid     | ID de usuario Auth     |
| `updated_at`| timestamp|                        |

---

## Autenticación

- **Sistema:** Supabase Auth (JWT)
- **Middleware:** `middleware/auth.js` — extrae Bearer token, valida con `supabase.auth.getUser()`
- **Registro:** Solo emails con dominio `col.flylevel.com`, `flylevel.com` o `airplane.solutions`
- **Registro usa** `supabase.auth.admin.createUser()` (requiere service key, auto-confirma email)
- **⚠️ Varios endpoints de Azure no tienen auth** (`/sync`, `/detail/:id`, `/update/:id`, `/comment/:id`)

---

## Variables de Entorno (`.env`)

| Variable             | Estado        | Descripción                          |
|----------------------|---------------|--------------------------------------|
| `PORT`               | Configurado   | 3001                                 |
| `SUPABASE_URL`       | Configurado   | URL del proyecto Supabase            |
| `SUPABASE_SERVICE_KEY`| Configurado  | Service role key (admin)             |
| `JIRA_BASE_URL`      | Placeholder   | Pendiente de configurar              |
| `JIRA_EMAIL`         | Placeholder   | Pendiente de configurar              |
| `JIRA_API_TOKEN`     | Placeholder   | Pendiente de configurar              |
| `TEAMS_WEBHOOK_URL`  | Placeholder   | Pendiente de configurar              |
| `AZURE_ORG`          | Configurado   | `airpricing`                         |
| `AZURE_PROJECT`      | Configurado   | `CS Level`                           |
| `AZURE_TOKEN`        | Configurado   | PAT de Azure DevOps                  |

---

## Puntos a Mejorar / Notas

- **Express v5** — Última versión mayor (cambios vs v4 en manejo de errores y query params). Verificar compatibilidad si se usan middlewares de terceros.
- **Ruta duplicada** — `app.use('/api/azure', azureRouter)` está montado dos veces en `index.js` (líneas 22 y 30).
- **Auth inconsistente** — Endpoints de Azure (`/sync`, `/detail`, `/update`, `/comment`) no requieren autenticación.
- **Teams duplicado** — El endpoint `/teams-notify` está definido tanto en `routes/jira.js` como en `routes/azure.js` (misma implementación).
- **Sin validación de entrada** — No hay librería como Zod, Joi o express-validator.
- **Sin manejo centralizado de errores** — Cada ruta maneja errores con try/catch individual.
- **Placeholders pendientes** — Jira y Teams aún no están configurados con credenciales reales.
- **Idioma español** en mensajes de error y respuestas.
- `bugs` es solo lectura (GET). La creación/actualización de bugs se hace directamente en Jira o Azure, no en la caché local.

---

## PNR Generator

### Ubicación de archivos clave

| Archivo | Ruta |
|---------|------|
| Backend route | `routes/pnr.js` (este repo) |
| Documentación APIs | `docs/PNR-GENERATOR-ENFOQUE.md` en frontend (`qa-dashboard-frontend`) |
| Frontend page | Pendiente de crear en `qa-dashboard-frontend/src/pages/` |
| Context frontend | `CONTEXT.md` en `qa-dashboard-frontend` |
| Tracking general | `tracking.md` en `qa-dashboard-frontend` |

### Repositorios

| Repo | Ruta local | URL GitHub |
|------|-----------|------------|
| Frontend | `/Users/robertmendoza/Documents/qa-dashboard-frontend` | `https://github.com/rkmendoza/qa-dashboard-frontend` |
| Backend | `/Users/robertmendoza/Documents/qa-dashboard-backend` | `https://github.com/rkmendoza/qa-dashboard-backend` |

### APIs del booking engine (sandbox: `https://estalling.flylevel.com`)

Ver doc completo en `docs/PNR-GENERATOR-ENFOQUE.md` del frontend.

### Flujo actual (Playwright click-through)

`runBookingFlow()` en `routes/pnr.js` usa **Playwright con clics reales** en el navegador para evitar el bloqueo de Akamai en POSTs:

1. **GET `/Flight/Select?...&r=false`** — Navegación con cookies Akamai inyectadas
2. **Click "ECONOMY"** en la primera tarjeta de vuelo → se despliegan familias tarifarias
3. **Click "Continuar con Light"** (o Comfort/Extra según `fare_family`) → se muestra resumen
4. **Click "Continuar"** → navegación a `/nwe/passenger/`
5. **Rellenar formulario pasajero**: nombre, apellido, DOB (dropdowns día/mes/año), email, código país +34, teléfono, checkbox privacidad
6. **Click "Finalizar compra"** → navegación a `/nwe/payment/`
7. **Rellenar iframes de Adyen**: card number `4111...`, expiry `0330`, CVC `737`
8. **Click "Pagar"** → navegación a `/nwe/confirmation/`
9. **Extraer PNR** de "CÓDIGO DE RESERVA" + código de 5 caracteres

### Estado actual

- ✅ `routes/pnr.js` (434 lines): `runBookingFlow()` reescrita con Playwright click-through puro — sin `page.evaluate()` + `fetch()`, sin `__remixContext` parsing, sin helpers de construcción de bodies. Código muerto eliminado (~350 lines).
- ✅ `lib/cookieManager.js`: Playwright headless para capturar cookies Akamai, cache persistente en `.akamai-cookies.json`, validación de `_abck`, `bm_sz`, `ak_bmsc` y `__session`.
- ✅ Frontend (`/pnr-generator`): página completa en `qa-dashboard-frontend/src/pages/PNRGenerator.jsx` con formulario y listado de historial.
- ✅ Tabla `generated_pnrs` en Supabase con RLS.
- ✅ URL `r=false` para one-way (evita forced round-trip que no encuentra vuelos de retorno).
- ⚠️ **Pendiente**: probar flujo completo E2E desde el frontend (requiere login).
