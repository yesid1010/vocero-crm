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

### Proceso

- Reglas del fork, plantillas de PR y de spec, Dependabot y auditoría de
  dependencias (Fase 0).
