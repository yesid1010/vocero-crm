# Agenda multiprofesional (fork 102)

Profesionales con su horario, servicios con duración propia y unidades
(sillones), sin choques. Spec: [specs/102-agenda-multiprofesional](../specs/102-agenda-multiprofesional/spec.md).

## Encenderla

```bash
AGENDA=on
AGENDA_PRO=on
pnpm agenda-pro:activar   # una vez: crea "Profesional principal" y le asigna las citas existentes
```

Con `AGENDA_PRO` apagada, toda esta superficie responde **404** y la agenda
simple funciona igual que siempre. `pnpm doctor` avisa si `AGENDA_PRO` está
encendida sin `AGENDA`.

## API de administración (`/api/agenda-pro/*`)

Sesión del CRM (cookie). Respuestas de error con el sobre estándar
`{ "error": { "code", "message" } }`.

| Método y ruta | Quién | Qué hace |
|---|---|---|
| `GET /professionals` | todo el equipo | Lista con `serviceIds` |
| `POST /professionals` | owner, admin | `{ name, specialty?, color?, userId?, weeklyHours? }` → 201 |
| `PATCH /professionals/:id` | owner, admin | Campos parciales y `active`. Al desactivar devuelve `citasFuturas` (R9) |
| `DELETE /professionals/:id` | owner, admin | 204; **409** si tiene citas (se desactiva) |
| `PUT /professionals/:id/services` | owner, admin | `{ ids: [serviceId…] }` reemplaza lo que presta |
| `PUT /professionals/:id/hours` | owner, admin **o el propio profesional vinculado** | `{ weeklyHours: {...} \| null }` (null = hereda el de la clínica) |
| `GET /rooms` | todo el equipo | Unidades |
| `POST /rooms` · `PATCH /rooms/:id` · `DELETE /rooms/:id` | owner, admin | Nombre único por clínica (sin distinguir mayúsculas: 409) |
| `GET /services` | todo el equipo | Lista con `roomIds` |
| `POST /services` | owner, admin | `{ name, durationMinutes (5–480, múltiplo de 5), bufferMinutes? (0–120), requiresRoom?, priceCents? }` |
| `PATCH /services/:id` · `DELETE /services/:id` | owner, admin | Cambiar la duración no toca citas ya creadas (R1). Borrar con citas: 409 |
| `PUT /services/:id/rooms` | owner, admin | `{ ids: [roomId…] }`; lista vacía = cualquier unidad (R5) |

Códigos: **401** sin sesión · **403** sin permiso · **404** no existe o es de
otra organización (no se distingue) · **409** conflicto (nombre repetido,
borrar con citas) · **422** body inválido.

### Formato del horario

```json
{ "mon": [{ "start": "08:00", "end": "12:00" }, { "start": "14:00", "end": "18:00" }], "sat": [] }
```

Días `mon`…`sun`, horas `HH:mm` de pared en la zona de la clínica, fin después
del inicio, sin franjas solapadas el mismo día. Un día ausente o vacío = no
trabaja. El horario efectivo es la intersección con el de la clínica (R4).

## Seguridad

- Rutas protegidas por `withConfigAuth` y vigiladas por
  `tests/unit/fork-settings-permisos.test.ts`: una ruta nueva que escriba sin
  chequeo de rol rompe la suite.
- FKs compuestas con `organization_id`: la base impide referenciar recursos de
  otra organización aunque el código falle.
- Choques imposibles en la base: restricciones `EXCLUDE` por profesional y por
  unidad (migración 0037).

## Pantallas

- **Ajustes → Agenda**: debajo del horario de la clínica, servicios, unidades
  y profesionales. Solo owner/admin guardan cambios.
- **Citas → Ver por profesional** (`/bookings/profesionales`): el día en
  columnas por profesional. Clic en un hueco para crear, arrastrar para mover
  (a otra hora o a otro profesional), clic en una cita para marcarla o
  cancelarla. Si la base rechaza un choque, la cita queda donde estaba y se
  muestra el motivo.

Rutas de la recepción (todo el equipo): `GET /api/agenda-pro/bookings?desde&hasta`
(máx. 14 días), `POST /api/agenda-pro/bookings`, `PATCH /api/agenda-pro/bookings/:id`
(mover) y `GET /api/agenda-pro/availability?serviceId&professionalId&date`
(no registra oferta).

## El agente (cerebro) con agenda multiprofesional

Mismo contrato que la agenda simple (`docs/openapi.json`), con estos agregados
cuando `AGENDA_PRO` está encendida:

1. **Conocer los servicios.** `GET /api/bot/profile` agrega al conocimiento
   (`kb`) la sección «Servicios que se agendan» (duración, precio, quién
   atiende) y la instrucción de preguntar el servicio antes de ofrecer horas.
   El bloque `agenda` trae lo mismo con ids.
2. **Servicio por defecto.** Si el agente no manda `serviceId`, se usa el
   servicio marcado como por defecto (`isDefault`, p. ej. «Valoración»). Así
   un cerebro que todavía no conoce servicios —Nea tal como está hoy— sigue
   agendando. Sin servicio por defecto activo: **422** `service_required` con
   `services` para que el agente pregunte.
3. **Pedir horarios por servicio**: `?conversationId=…&serviceId=…`
   (+ `professionalId` —o `agendaId`, el nombre que usa Nea— si el paciente
   pidió a alguien). Cada hueco trae
   `professionalId` y `professionalName`.
4. **Reservar** con `POST /api/bot/bookings` mandando el mismo `serviceId` y,
   si se le nombró el profesional al paciente, el `professionalId` del hueco:
   así la cita queda con ESA persona. Sin él, se asigna por reparto.
5. **Mover** con `PATCH /api/bot/bookings`; conserva el profesional salvo que
   se mande otro `professionalId`. Igual que siempre, solo a una hora ofrecida.

Con `AGENDA_PRO` apagada, `serviceId` y `professionalId` se ignoran: los
cerebros que ya existen siguen funcionando sin cambios.

### Compatibilidad con Nea

- El contexto (`GET /api/bot/context`) trae `booking.agendas` con cada
  profesional y lo que atiende: Nea ya usa ese formato para preguntar «¿con
  quién?» y para consultar `propose_slots(profesional)`.
- Cada hueco trae `agenda: { id, name }`: Nea lo pone en la etiqueta («martes
  10:00 con Dra. Ana»).
- La oferta registra servicio y profesional por instante: al reservar, si el
  cerebro no repite `serviceId` ni `professionalId`, la cita queda con lo que
  se le ofreció al paciente.
- Nea necesita mandar `serviceId` y `agendaId` al pedir horarios: eso vive en
  el fork `yesid1010/nea-agent`.
