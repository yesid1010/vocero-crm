# Especificación: Recordatorios y confirmación de citas

**Tarea(s) del plan**: F3-01 a F3-12
**Estado**: aprobada (21 dic 2026, decisiones de Yesid)
**Bandera**: `RECORDATORIOS=on` (requiere `AGENDA=on`; funciona con o sin `AGENDA_PRO`)

## Contexto

Las inasistencias le cuestan a un consultorio la hora del profesional y del
sillón. Un recordatorio por WhatsApp que el paciente **confirma, cancela o
pide cambiar con un botón** es la herramienta más efectiva para bajarlas.

Un recordatorio casi siempre sale **fuera de la ventana de 24 h** de WhatsApp:
exige una **plantilla de utilidad aprobada por Meta**, que Meta cobra por
mensaje (al cliente hay que decírselo antes de activar).

Vocero ya envía plantillas aprobadas (`src/server/whatsapp/templates.ts`), ya
recibe las respuestas de botón (`type: "button"` en el webhook, hoy solo con
el rótulo) y ya corre trabajo de fondo dentro del proceso con outbox y lease
(`src/server/dispatch/*`). Esta spec reutiliza esas tres piezas.

## Decisiones (aprobadas)

| # | Decisión |
|---|---|
| D1 | Dos recordatorios por cita: **24 h antes y 2 h antes**. |
| D2 | Horario de envío: el de la **Ley 2300 de 2023** — lunes a viernes 7:00–19:00, sábados 8:00–15:00, **nunca domingos ni festivos de Colombia**, en la zona del negocio. |
| D3 | «Cambiar hora» lo atiende **el agente IA** (se le despacha la conversación con contexto); sin agente encendido, pasa a la recepción (handoff). |
| D4 | «Cancelar» **cancela la cita y libera el hueco** al instante, y avisa a la recepción en la bandeja. |
| D5 | En vez de un estado nuevo en `booking.status`, la confirmación es una columna **`confirmed_at`** (y `confirmed_via`). Razón: `status` lo leen el motor de disponibilidad, las restricciones EXCLUDE, el índice único, Resultados, el contexto del cerebro y la API v1 del autor; un valor nuevo obligaría a tocar todos y a reescribir las restricciones. Una cita confirmada sigue `agendada` y ocupa agenda igual; la UI la pinta «Confirmada». |

## Reglas de negocio

| Regla | Detalle |
|---|---|
| R1 · Cuándo | Se programan al **crear** o **mover** la cita: `24h` = inicio − 24 h, `2h` = inicio − 2 h. Mover reprograma; cancelar, marcar realizada o no asistió **anula** los pendientes. |
| R2 · Ventana legal | Si la hora calculada cae fuera del horario permitido (D2), se **adelanta** al último momento permitido anterior. Si ese momento ya pasó o queda a menos de 30 min de la cita, **no se envía** (se registra `omitido_horario`). Nunca se atrasa hacia después de la cita. |
| R3 · Cita cercana | Una cita creada con menos de 24 h de anticipación solo recibe el de 2 h (si cabe); con menos de 2 h, ninguno. |
| R4 · Frecuencia | Máximo **2 recordatorios por paciente por día** (Ley 2300). Si un paciente tiene varias citas el mismo día, un solo recordatorio por franja las nombra todas. |
| R5 · Idempotencia | Clave única `(booking_id, tipo)`. El worker la marca `enviando` con lease antes de llamar a Meta: dos procesos nunca envían dos veces. |
| R6 · Respuestas | Botones de la plantilla con *payload* `rc:<reminderId>:confirmar|cancelar|cambiar`. Confirmar → `confirmed_at = now`, aviso al paciente «¡Listo, te esperamos!» (dentro de la ventana de 24 h que abre su respuesta, gratis). Cancelar → cancela (D4). Cambiar → D3. Si llega el rótulo sin payload (otro cliente de WhatsApp), se resuelve contra el último recordatorio enviado a esa conversación en las últimas 48 h. |
| R7 · Ya pasó | Responder a un recordatorio de una cita ya cancelada, movida o pasada no cambia nada; el agente o la recepción ven el mensaje como siempre. |
| R8 · Baja | «No quiero recordatorios» (botón o texto exacto) o marca manual en el contacto → `reminder_opt_out_at`. Un contacto dado de baja **no recibe** recordatorios; se puede revertir a mano. |
| R9 · Fallos | Plantilla rechazada, número inválido o error de Meta: 3 reintentos con espera (1, 5, 15 min); después `fallido` y aviso visible en la bandeja de esa conversación. |
| R10 · Laboratorio | Las citas `is_test` jamás envían (guardrail del sandbox). |
| R11 · Sin plantilla | Si la organización no tiene plantilla aprobada elegida, no se programa nada y Ajustes lo advierte. |

## Modelo de datos

| Tabla / campo | Tipo | Restricción |
|---|---|---|
| **booking.confirmed_at** | timestamp | NULL |
| **booking.confirmed_via** | text | NULL; `paciente` \| `recepcion` |
| **contact.reminder_opt_out_at** | timestamp | NULL |
| **reminder_settings** | | una fila por org (`UNIQUE organization_id`) |
| enabled | boolean | default false |
| template_id | text | FK → template (`ON DELETE SET NULL`); que sea de la org y esté aprobada se valida al guardar |
| send_24h / send_2h | boolean | default true |
| **booking_reminder** | | |
| id, organization_id | | FK a la org; toda consulta va por `scoped()` |
| booking_id | text | FK → booking, `ON DELETE CASCADE` (se borra con su cita) |
| kind | text | `24h` \| `2h`; **UNIQUE (booking_id, kind)** |
| due_at | timestamp | hora ya ajustada a la ventana legal |
| status | text | `pendiente` \| `enviando` \| `enviado` \| `fallido` \| `anulado` \| `omitido` |
| attempts, lease_until, last_error, wa_message_id, sent_at | | |

## Implementación del programador

Reconciliación en vez de ganchos: un barrido por minuto (`src/server/recordatorios/worker.ts`,
arrancado en `instrumentation.ts`) recalcula los recordatorios de las citas de
los próximos 5 días según su hora actual (el de 24 h de un lunes se adelanta al sábado) y anula los que ya no aplican. Un
pendiente vencido no se re-planea (se enviaría tarde, no se pierde); al
enviar se re-valida la cita, el margen de 30 min y la ventana legal.

## Permisos

| Acción | Quién | Si no |
|---|---|---|
| Configurar recordatorios | owner, admin | 403 |
| Ver estado de recordatorios de una cita | todo el equipo | — |
| Confirmar a mano (llamada) / marcar baja | todo el equipo | — |

## Pruebas requeridas

- **Unitarias**: festivos de Colombia (Ley Emiliani y los que dependen de la Pascua) para varios años; ventana legal (cada borde, sábado, domingo, festivo, adelantar vs omitir); programación (R1, R3).
- **Integración (Postgres real)**: crear/mover/cancelar reprograma o anula; clave única; dos workers concurrentes → un envío; baja; Laboratorio.
- **E2E (wa-mock)**: cita → recordatorio en el outbox de Meta con botones → «Confirmo» → `confirmed_at`; «Cancelar» → hueco libre; «Cambiar hora» → despacho al agente; plantilla fallida → aviso.

## Fuera de alcance

- SMS o correo.
- Recordatorios de seguimiento de tratamiento (Fase 7).
- Encuestas de satisfacción.
