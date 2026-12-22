# Cambios del fork (yesid1010/vocero-crm)

Cambios propios sobre Vocero CRM. Los del autor siguen en `CHANGELOG.md`.

## Sin publicar

### Recordatorios: arreglos tras la prueba en local

- **Reintentos**: un reconciliar podía devolverle a un recordatorio en
  reintento su hora ideal y ponerle los intentos en 0, así nunca llegaba a
  «fallido» ni avisaba al equipo. Ahora un recordatorio en reintentos no se
  re-planea (si la cita se cancela, se anula igual).
- **Notas del sistema** firmadas «Sistema» en vez de «Alguien del equipo»
  (migración 0043, `conversation_note.is_system`).
- **Arnés**: elige un día cuyo día anterior sea hábil (el de 24 h sale a su
  hora ideal se corra cuando se corra), salta días ocupados por corridas
  anteriores y se detiene si no puede entrar.

### Menú lateral con nombres

- En escritorio, el menú muestra el nombre de cada sección junto al icono
  (también la marca, el sonido y la cuenta). «Solo iconos» lo pliega para
  ganar espacio; la elección se recuerda en el navegador.

### Seguridad: dependencias

- `overrides` en `pnpm-workspace.yaml` para 8 dependencias transitivas y
  `esbuild` a `^0.25.12`: `pnpm audit` pasa de 17 avisos (1 crítico, 9 altos)
  a 0.

### Seguridad: CSP completa

- `src/proxy.ts` + `src/lib/csp.ts`: CSP con nonce por petición en todas las
  páginas (scripts solo con nonce + `'strict-dynamic'`, sin `unsafe-inline`
  ni `unsafe-eval` en producción, `object-src 'none'`, `base-uri`/`form-action`
  propios). Cierra el pendiente A05 de `docs/seguridad.md`.
- `pnpm test:e2e:csp`: Chrome real con sesión, 8 páginas, 27/27.

### Operación (F4-03 a F4-06)

- **Despliegue** (`ops/`): `preparar-servidor.sh` (Docker, firewall, imágenes
  del fork, Caddy compartido, cron), `nueva-clinica.sh` (una clínica =
  CRM + Nea + Postgres con secretos propios y HTTPS en `<slug>.<dominio>`),
  `actualizar.sh` (con `--volver`).
- **Copias** cifradas con age a Backblaze B2, diarias, con retención, sha256
  y `restaurar.sh` (`--verificar` = simulacro sin tocar la clínica).
- **Monitoreo**: `vigilar.sh` (salud, cola de webhooks, edad de la copia),
  correo solo al cambiar de estado; UptimeRobot para la caída del servidor.
- **Manuales**: `docs/operacion.md` y `docs/manual-incorporacion.md`.
- **Pruebas**: `pnpm test:ops`, 45/45 (sin Docker; Postgres real).

### Kit odontológico y freno clínico (spec 104)

- **Rol «Recepción odontológica»** (F4-01): instrucciones de recepción dental,
  reglas de escalado (urgencias, diagnóstico, recetas, quejas) y 8 pacientes
  simulados para el Laboratorio. La pantalla Agente ofrece cargar cada rol.
- **Kit** (F4-01): conocimiento base sin precios ni consejos clínicos,
  respuestas rápidas y, con AGENDA_PRO, 7 servicios con duración y tiempo de
  esterilización. Botón en Agente, `POST /api/fork/kit-odontologia` y
  `pnpm kit:odontologia`. Idempotente; devuelve lo que falta completar.
- **Freno clínico** (F4-02): teléfono de urgencias en el perfil (migración
  0042); el cerebro recibe `clinical` y `urgencyPhone`; motivo de traspaso
  `urgencia`; el juez del Laboratorio marca rojo diagnosticar, recetar o no
  escalar una urgencia. En Nea (fork): mensaje fijo + traspaso sin el modelo.
- **E2E** CRM + Nea: `pnpm test:e2e:odontologia`, 15/15.

### Recordatorios de cita (spec 103, en curso)

- **Spec aprobada** (F3-01): 24 h y 2 h antes, horario de la Ley 2300
  (L–V 7–19, sáb 8–15, nunca domingos ni festivos), «Cambiar hora» al agente,
  «Cancelar» libera el hueco.
- **Confirmación** (F3-02): `booking.confirmed_at` / `confirmed_via` en vez de
  un estado nuevo (no toca disponibilidad, restricciones ni Resultados). La
  recepción la marca desde la vista por profesional (✓ en el bloque).
- **Configuración** (F3-03): bandera `RECORDATORIOS`; Ajustes → Agenda →
  Recordatorios (plantilla aprobada, 24 h / 2 h, guía para crearla en Meta).
  Solo owner/admin. Migración 0040 (`reminder_settings`, `booking_reminder`,
  `contact.reminder_opt_out_at`).
- **Festivos y horario** (F3-04): festivos de Colombia calculados (Ley
  Emiliani y los que dependen de la Pascua), sin tabla que mantener. Si la
  hora ideal cae fuera de horario se adelanta al último momento permitido;
  si ya no da, se omite. Un envío atrasado nunca sale fuera de la ventana.
- **Programador por reconciliación** (F3-05): cada minuto se deja
  `booking_reminder` como debe estar según la hora ACTUAL de cada cita: mover
  reprograma, cancelar anula. No engancha ningún camino del autor, así que no
  puede quedar un recordatorio huérfano.
- **Envío sin duplicados** (F3-06): toma con lease y `FOR UPDATE SKIP LOCKED`;
  se re-valida la cita justo antes de enviar; máximo 2 por paciente al día.
  Plantilla con 3 botones de respuesta rápida (`rc:<id>:<acción>`).
- **Respuestas del paciente** (F3-07/08): «Confirmo» marca la cita confirmada
  y responde una sola vez; «Cancelar» la cancela y libera el hueco; «Cambiar
  hora» la atiende el agente (si no hay agente, pasa a la recepción con
  nota). Confirmar y cancelar no despiertan al agente: no hay doble respuesta.
- **Fallos de Meta** (F3-10): reintentos a 1, 5 y 15 min; luego `fallido` y
  nota del sistema en la conversación.
- **Baja** (F3-09): «No quiero recordatorios» (frase exacta) da de baja y lo
  confirma al paciente; la recepción la ve, marca o revierte en el panel del
  contacto. El rótulo de un botón sin payload se resuelve contra el último
  recordatorio enviado (48 h).
- **Botones según la plantilla**: al sincronizar se guarda cuántas respuestas
  rápidas tiene (migración 0041, `template.quick_replies`) y solo se mandan
  esos payloads (Meta rechaza de más). Ajustes avisa si faltan; la guía ahora
  dice crearla en Meta y sincronizarla (Vocero no crea botones).
- **Horizonte de 5 días**: con 26 h, el de 24 h de una cita del lunes (que se
  adelanta al sábado) nunca se programaba.
- **Métricas** (F3-11): Resultados → «Recordatorios de cita»: confirmación e
  inasistencia con y sin recordatorio, y cómo salieron los envíos.
- **E2E** (F3-12): `pnpm test:e2e:recordatorios`, 40/40 con la bandera y 5/5
  sin ella.

### Agenda multiprofesional (spec 102, en curso)

- **Bandera `AGENDA_PRO`** (F2-02): requiere `AGENDA=on`; apagada por
  defecto. `pnpm doctor` avisa si se enciende sin `AGENDA`.
- **Esquema y migración 0037** (F2-03): tablas `professional`, `room`,
  `service`, `professional_service` y `service_room`; la cita gana
  `professional_id`, `service_id`, `room_id`, `buffer_minutes` y
  `occupied_until` (generada).
- **Choques imposibles en la base** (F2-04): dos restricciones `EXCLUDE` (extensión
  `btree_gist`) impiden que un profesional o una unidad tengan dos citas que se
  crucen, incluido el tiempo de esterilización. Las citas contiguas sí se
  permiten.
- **FKs compuestas con la organización**: ninguna cita ni tabla puente puede
  apuntar a un profesional, servicio o unidad de otra organización.
- **Modo simple intacto**: el índice único original queda solo para citas sin
  profesional; con `AGENDA_PRO` apagada todo funciona como antes. La migración
  es aditiva y tolera datos existentes.
- **Activar sin perder citas** (F2-05): `pnpm agenda-pro:activar` crea el
  profesional por defecto y le asigna las citas existentes. Idempotente,
  segura ante ejecuciones simultáneas, y reporta (sin borrar) las citas viejas
  que se cruzan.
- **Motor de disponibilidad** (F2-06): `src/server/agenda-pro/disponibilidad.ts`,
  función pura. Horario del profesional ∩ clínica, duración y esterilización
  del servicio, citas, bloqueos por profesional y de clínica, unidad libre y
  reparto cuando el paciente no elige profesional. 26 pruebas unitarias.
- **Reservar, mover y cancelar** (F2-07): `src/server/agenda-pro/reservas.ts`.
  Valida que el profesional preste el servicio, el horario y el sillón;
  conserva la regla "solo se reserva lo ofrecido" del agente; ante un choque
  en la base recalcula y reintenta (puede quedar otro sillón u otro
  profesional) antes de responder `slot_taken` (409) con alternativas. Mover
  es un solo UPDATE: si falla, la cita queda intacta, conserva su duración
  original y prefiere su sillón actual.
- **API de administración** (F2-08): `/api/agenda-pro/*` para profesionales,
  unidades y servicios, y sus asignaciones. Ver todo el equipo, cambiar solo
  owner/admin; el propio profesional vinculado puede cambiar SU horario.
  Documentada en `docs/agenda-pro.md`.
- **El agente agenda por servicio** (F2-09): `/api/bot/availability` y
  `/api/bot/bookings` aceptan `serviceId` y `professionalId`. Con
  `AGENDA_PRO`, sin servicio responde 422 `service_required` con la lista de
  servicios; cada hueco trae el profesional. Sin `AGENDA_PRO` el contrato es
  idéntico al de siempre. `docs/openapi.json` actualizado.
- **El agente conoce los servicios** (F2-10): `GET /api/bot/profile` agrega
  al conocimiento la lista de servicios (duración, precio, quién atiende) y
  la instrucción de preguntar el servicio; bloque `agenda` con ids.
  **Servicio por defecto** (`service.is_default`, migración 0038): si el
  agente no manda servicio se agenda ese, así Nea sin cambios sigue
  agendando. `agendaId` se acepta como alias de `professionalId`.
- **Resultados por profesional** (F2-13): sección «Citas por profesional»
  en Resultados con realizadas, inasistencias, canceladas, pendientes y
  asistencia (con su base), desglosada por servicio. `GET /api/analytics/profesionales`.
- **Arnés E2E** (F2-14): `pnpm test:e2e:agenda-pro` conduce la app real con
  los mocks: WhatsApp entrante → el cerebro pregunta el servicio → ofrece
  huecos de la duración correcta → reserva con profesional y unidad → la
  recepción la ve y Resultados la cuenta. Con la bandera apagada, todo 404.
- **Una cita realizada ya no se puede cancelar** desde la vista por
  profesional; se puede corregir a «no asistió».
- **Pantallas** (F2-11, F2-12): Ajustes → Agenda suma servicios (duración,
  limpieza, precio, por defecto, unidades permitidas), unidades y
  profesionales (color, especialidad, servicios, horario propio). Nueva vista
  **Citas → Ver por profesional** (`/bookings/profesionales`): una columna por
  profesional, colores, filtro por unidad, crear con clic en un hueco, mover
  arrastrando (también a otro profesional) y marcar realizada / no asistió /
  cancelar. Rutas nuevas para la recepción: `GET/POST /api/agenda-pro/bookings`,
  `PATCH /api/agenda-pro/bookings/:id`, `GET /api/agenda-pro/availability`.
- **Compatible con Nea** (F2-10b): el contexto trae `booking.agendas`
  (formato de Vocero Cloud), cada hueco trae `agenda: {id, name}` y la oferta
  registra servicio y profesional por instante (migración 0039): reservar sin
  repetirlos deja la cita con lo que se le ofreció al paciente, también al
  aceptar una alternativa de `slot_taken`.
- **Arreglo**: editar un servicio cambiando solo un campo ya no reescribe
  `bufferMinutes` ni `requiresRoom` (los `.default()` de Zod 4 aplicaban
  dentro de `.partial()`).
- **Arreglo de concurrencia**: con muchas reservas simultáneas Postgres puede
  abortar una por interbloqueo (40P01) al verificar la EXCLUDE; reservar y
  mover ahora lo tratan como choque transitorio y reintentan en vez de
  devolver 500.
- **Seguridad**: `PUT /api/calendar/settings` (horario y conector de la
  agenda) ahora exige owner/admin; antes lo podía cambiar cualquier miembro.
  La prueba de regresión de permisos ahora vigila también la agenda y el
  catálogo.
- **Reactivar una cita sobre otra ya no da 500**: `markBookingStatus` traduce
  también el 23P01 a `slot_taken`.
- **Pruebas contra Postgres real**: nuevo `pnpm test:db`
  (`vitest.integration.config.ts`, carpeta `tests/integration/`), 111 casos,
  incluida una carrera de 50 reservas simultáneas.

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
- **La base URL de IA no puede apuntar a la red interna** en producción (F1-12,
  anti-SSRF): solo HTTPS y hosts públicos, al guardar y al usar la guardada.
  Escape `ALLOW_PRIVATE_AI_BASE_URL=true` para modelos propios en la misma red.

### Documentación

- Revisión OWASP Top 10 en `docs/seguridad.md` (F1-10).

### Proceso

- Reglas del fork, plantillas de PR y de spec, Dependabot y auditoría de
  dependencias (Fase 0).
