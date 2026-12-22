# Revisión de seguridad · OWASP Top 10

**Tarea**: F1-10 del plan de trabajo · **Fecha**: 21 dic 2026 · **Versión revisada**: `main` en `0b898cf` (Vocero 2.14.1 + specs 100 y 101 del fork)

Revisión de código contra las diez categorías de OWASP Top 10 (2021), con evidencia en el repositorio. No es una prueba de penetración: no se atacó una instancia desplegada.

## Resumen

| Categoría | Estado | Hallazgos abiertos |
|---|---|---|
| A01 Control de acceso | ✅ corregido en el fork | Aislamiento por organización sin RLS (se aborda en la Fase 5) |
| A02 Fallas criptográficas | ✅ bien | — |
| A03 Inyección | ✅ bien | — |
| A04 Diseño inseguro | ⚠️ aceptado | Diseño de una organización por instancia (Fase 5) |
| A05 Configuración insegura | ✅ corregido en el fork | — |
| A06 Componentes vulnerables | ⚠️ medio | 4 moderadas en producción; críticas y altas solo en herramientas de desarrollo |
| A07 Autenticación | ⚠️ medio | Sin MFA (Fase 6), sin verificación de correo |
| A08 Integridad | ⚠️ medio | Firma de webhooks opcional |
| A09 Registro y monitoreo | ⚠️ medio | Sin auditoría de accesos (Fase 6) ni alertas (Fase 8) |
| A10 SSRF | ✅ corregido en el fork | Resolución DNS a IP privada no se detecta (límite conocido) |

**Sin hallazgos altos abiertos que afecten a producción.**

## Detalle por categoría

### A01 · Control de acceso roto

- **Corregido (spec 100):** las escrituras de `src/app/api/settings/*` exigen `canConfigure` mediante `withConfigAuth`; el GET del webhook también. Una prueba de regresión recorre todas las rutas de Ajustes.
- **Revisado:** todas las rutas de `src/app/api/` tienen autenticación, salvo las que deben ser públicas: el handler de Better Auth, `/api/health`, los íconos de marca, la especificación OpenAPI del bot y `/api/v1/mcp`, que autentica por llave dentro de `responderMcp`.
- **Abierto:** el aislamiento entre organizaciones depende de que cada consulta filtre por `organizationId`; la base no lo impone. Con una sola organización por instancia el riesgo es nulo; antes de abrir el registro a varias clínicas se necesita RLS (Fase 5, tareas F5-02 a F5-04).

### A02 · Fallas criptográficas

- Secretos de integraciones (tokens de WhatsApp, llaves de IA, credenciales de Google y Zoom) cifrados con **AES-256-GCM** (`src/lib/crypto/index.ts`) y la llave `ENCRYPTION_KEY` de 32 bytes.
- Contraseñas con el hash de Better Auth; los secretos no vuelven a la interfaz (solo los últimos 4 caracteres).
- HSTS de un año (spec 101).
- **A futuro:** los datos de pacientes (Fase 7) llevarán documento cifrado con índice HMAC.

### A03 · Inyección

- Todas las consultas pasan por Drizzle con parámetros. Único `sql.raw` (`src/server/analytics/bot.ts:68`) con un identificador constante, sin entrada del usuario.
- Los dos `dangerouslySetInnerHTML` de `src/app/layout.tsx` solo inyectan variables CSS a partir de colores validados (`isValidHex` en `normalizeBranding`, `temaPropio` en `src/lib/temas.ts`).
- Entradas validadas con Zod en el borde (`parseBody`).

### A04 · Diseño inseguro

- **Aceptado por ahora:** el diseño es de una organización por instancia. El paso a multiempresa tiene su fase y su suite de aislamiento (Fase 5).
- Los mocks de desarrollo están detrás de `dev-guard` y nunca se activan en producción.

### A05 · Configuración insegura

- **Corregido (spec 101):** la app no arranca con valores `REEMPLAZA_…`; `SETUP_TOKEN` protege el primer registro; `pnpm doctor` avisa si faltan `META_APP_SECRET` o `SETUP_TOKEN` en producción; seis cabeceras de seguridad.
- **Corregido (CSP completa):** `src/proxy.ts` pone en cada página una CSP con un nonce nuevo por petición (`src/lib/csp.ts`): scripts solo con ese nonce más `'strict-dynamic'` (el SDK de Facebook del alta de Meta entra porque lo carga un script con nonce), sin `'unsafe-inline'` ni `'unsafe-eval'` en producción; `object-src 'none'`, `base-uri` y `form-action` en `'self'`, `frame-ancestors 'self'` y `upgrade-insecure-requests`. Los estilos llevan `'unsafe-inline'` a propósito: React escribe `style={…}` como atributo y un nonce en `style-src` lo bloquearía; inyectar estilos no ejecuta código. Las rutas `/api` siguen con las cabeceras fijas.
- **Verificado en Chrome** (`pnpm test:e2e:csp`): 8 páginas con sesión, nada bloqueado, todas hidratan y la navegación del cliente funciona; con la CSP rota a propósito (sin nonce) la prueba falla. Única violación esperada y filtrada: Zod prueba `Function("")` para decidir si compila validadores, la CSP lo bloquea y Zod sigue sin compilar.

### A06 · Componentes vulnerables

`pnpm audit` (21 dic 2026, antes de los overrides): 17 avisos en total, **1 crítico, 9 altos y 7 moderados**.

| Alcance | Paquetes | Riesgo real |
|---|---|---|
| Solo desarrollo y build | `cross-spawn` (crítico y altos, solo Windows, vía eslint), `brace-expansion` (vía eslint), `nanoid` y `postcss` (vía autoprefixer en el build) | No viajan en la imagen de producción; el de `cross-spawn` solo aplica en Windows |
| Producción (`pnpm audit --prod`) | 4 moderados: `semver` (ReDoS, vía `sharp` y `next`), `baseline-browser-mapping`, `esbuild` (servidor de desarrollo de `drizzle-kit`) | Ninguno procesa datos del usuario |

**Corregido (overrides):** `pnpm-workspace.yaml` fuerza las versiones corregidas de `cross-spawn`, `brace-expansion`, `nanoid`, `postcss`, `postcss-selector-parser`, `semver`, `baseline-browser-mapping` y el `esbuild` de `@esbuild-kit`, siempre dentro de la versión mayor que piden los paquetes; el `esbuild` propio pasa a `^0.25.12`. `pnpm audit`: **0 vulnerabilidades**. Verificado: lint, unitarias, integración, build, `drizzle-kit generate`/`migrate` y los scripts con esbuild. Al traer versiones del autor, quitar los overrides que su lockfile ya resuelva.

### A07 · Fallas de identificación y autenticación

- **Corregido (spec 101):** el límite de 10 intentos cada 10 minutos ya no se evade falseando `X-Forwarded-For`.
- Contraseña mínima de 8 caracteres; sesiones de Better Auth.
- **Abierto:** sin MFA (Fase 6, F6-08); `requireEmailVerification: false` (aceptable mientras las cuentas de equipo las crea el dueño).

### A08 · Fallas de integridad de software y datos

- Los webhooks de Meta se verifican con HMAC y comparación en tiempo constante **solo si `META_APP_SECRET` está definido**; si no, la única protección es el token secreto de la URL. `pnpm doctor` lo advierte (spec 101).
- Dependabot activo; la imagen se construye con `--frozen-lockfile`.
- **Recomendación:** hacer obligatorio `META_APP_SECRET` en producción cuando se active Embedded Signup (Fase 4).

### A09 · Fallas de registro y monitoreo

- Errores no controlados se registran sin stack hacia el cliente (`withAuth`).
- **Abierto:** no hay registro de auditoría de accesos ni de denegaciones (Fase 6, F6-10) ni alertas operativas (Fase 8, F8-11).

### A10 · Falsificación de solicitudes del lado del servidor (SSRF)

- La descarga de creativos de anuncios solo acepta dominios de Meta por HTTPS y revalida cada redirección.
- **Corregido (F1-12):** en producción, la `baseUrl` del proveedor de IA exige HTTPS y rechaza `localhost`, IP privadas, link-local (incluida la de metadatos de la nube), IPv6 locales y nombres sin punto (servicios de Docker). Se revisa al guardar y otra vez antes de usar una URL ya guardada (`src/server/ai/base-url-guard.ts`). Escape: `ALLOW_PRIVATE_AI_BASE_URL=true`.
- **Límite conocido:** se revisa el nombre tal como se escribe; un dominio público que resuelve a una IP privada no se detecta.

## Pendientes que salen de esta revisión

| Pendiente | Dónde se resuelve |
|---|---|
| RLS y suite de aislamiento entre organizaciones | Fase 5 (F5-02 a F5-04, F5-16) |
| MFA y auditoría de accesos | Fase 6 (F6-08, F6-10) |
| Alertas operativas | Fase 8 (F8-11) |
| CSP completa | ✅ Hecha (`src/proxy.ts`, `pnpm test:e2e:csp`) |
| `overrides` para dependencias de desarrollo y moderadas de producción | ✅ Hecho (`pnpm audit`: 0) |
| `META_APP_SECRET` obligatorio en producción | Fase 4, al activar Embedded Signup |
