# Cambios del fork (yesid1010/vocero-crm)

Cambios propios sobre Vocero CRM. Los del autor siguen en `CHANGELOG.md`.

## Sin publicar

### Seguridad

- **Ajustes exige poder configurar** (spec 100, tareas F1-01 a F1-04). Las
  escrituras de WhatsApp, IA, CAPI, canales, branding, Google, Zoom, Instagram,
  Messenger, TikTok y webhook responden 403 a un `member`. Nuevo envoltorio
  `withConfigAuth` en `src/lib/api-config.ts`.
- **El token del webhook ya no se muestra al equipo**: `GET /api/settings/webhook`
  solo para propietario y administrador.
- **Prueba de regresión** que falla si una ruta de Ajustes nueva queda sin
  chequeo de rol.

- **El límite de intentos ya no se evade con `X-Forwarded-For` falso** (spec 101,
  F1-05): cuenta la IP que añadió el proxy de confianza. Nueva variable opcional
  `TRUSTED_PROXY_HOPS` (por defecto 1).
- **Código de instalación para el primer registro** (F1-06): con `SETUP_TOKEN`,
  nadie se queda con una instalación recién desplegada sin conocerlo.
- **No arranca con secretos de ejemplo** (F1-07): valores `REEMPLAZA_…` fallan al
  arrancar y en `pnpm doctor`.
- **`pnpm doctor` avisa** si en producción faltan `META_APP_SECRET` o
  `SETUP_TOKEN` (F1-08).
- **Cabeceras de seguridad** en todas las respuestas (F1-09).

### Proceso

- Reglas del fork, plantillas de PR y de spec, Dependabot y auditoría de
  dependencias (Fase 0).
