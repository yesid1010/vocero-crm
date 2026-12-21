# Especificación: Agenda multiprofesional

**Tarea(s) del plan**: F2-01 a F2-14
**Estado**: aprobada (21 dic 2026)
**Bandera**: `AGENDA_PRO=on` (requiere `AGENDA=on`)

## Contexto

Hoy la agenda de Vocero (spec 015) es de **una sola fila**: un horario semanal
por organización, una duración de cita fija (`slot_minutes`) y un índice único
`(organization_id, scheduled_at)`. Eso significa que **dos citas a la misma
hora son imposibles**, aunque sean con odontólogos distintos en consultorios
distintos.

Un consultorio odontológico necesita:

- Varios **profesionales**, cada uno con su horario.
- **Servicios** con duración propia (valoración 30 min, endodoncia 90 min).
- **Recursos físicos** (unidad/sillón, consultorio) que no se pueden usar dos
  veces a la vez.
- Que el agente de WhatsApp ofrezca huecos **del servicio y profesional
  correctos**, no huecos genéricos de 30 minutos.

Con la bandera apagada, Vocero se comporta exactamente como hoy. Esa es la
condición para seguir trayendo cambios del autor sin conflictos.

## Historias de usuario

### Historia 1 · Configurar profesionales, servicios y unidades (P1)

Como dueño o admin, quiero registrar a mis odontólogos, los servicios que
presta cada uno y las unidades del consultorio, para que la agenda refleje cómo
trabajo de verdad.

1. Dado `AGENDA_PRO=on`, cuando creo "Dra. Pérez" con horario lun–vie
   8:00–12:00 y 14:00–18:00, entonces aparece en la agenda solo en esas franjas.
2. Dado un servicio "Endodoncia" de 90 min, cuando lo asigno a la Dra. Pérez,
   entonces solo ella aparece como opción al agendar endodoncia.
3. Camino infeliz: un agente (rol `agent`) intenta crear un profesional → 403.

### Historia 2 · Agendar sin choques (P1)

Como recepcionista, quiero agendar una cita eligiendo servicio y profesional,
para que el sistema me muestre solo horas en que el profesional **y** una
unidad están libres.

1. Dado que la Dra. Pérez tiene cita 9:00–10:30, cuando pido huecos de
   endodoncia para ella ese día, entonces 9:00, 9:30 y 10:00 no aparecen.
2. Dado que el Dr. Gómez está libre a las 9:00, cuando agendo con él a las
   9:00, entonces se acepta (hoy se rechazaría por el índice único).
3. Dado que la clínica tiene **una** unidad y está ocupada 9:00–10:00, cuando
   pido huecos a las 9:00 con cualquier profesional, entonces no aparece.
4. Concurrencia: dos recepcionistas confirman a la vez la misma hora con el
   mismo profesional → una gana, la otra recibe `slot_taken` con alternativas.

### Historia 3 · El agente de WhatsApp agenda bien (P1)

Como paciente que escribe por WhatsApp, quiero que me ofrezcan horas reales del
servicio que pedí, para no llegar a una cita que luego me cambian.

1. Dado que el paciente pide "limpieza", cuando el agente consulta
   disponibilidad, entonces recibe huecos de la duración de "limpieza" con
   profesionales que la prestan.
2. Dado que el paciente no dice profesional, cuando confirma un hueco, entonces
   el sistema asigna uno libre según la regla de reparto (ver Reglas).
3. Camino infeliz: el agente intenta reservar un hueco que no ofreció → se
   rechaza (se conserva la garantía actual de `offered_slot`).

### Historia 4 · Ver la agenda por profesional (P2)

Como recepcionista, quiero ver el día en columnas por profesional, para saber
quién está libre de un vistazo.

1. Dado 3 profesionales activos, cuando abro "Citas" en vista día, entonces veo
   3 columnas con sus citas y bloqueos.
2. Dado que filtro por "Dra. Pérez", entonces solo veo su columna.

### Historia 5 · Bloqueos por profesional (P2)

Como profesional, quiero bloquear mi agenda (congreso, almuerzo largo) sin
bloquear a los demás.

1. Dado un bloqueo de la Dra. Pérez el viernes, cuando pido huecos del Dr. Gómez
   el viernes, entonces no se ven afectados.
2. Un bloqueo sin profesional sigue bloqueando a toda la clínica (comportamiento
   actual, ej. festivos).

## Reglas de negocio

| Regla | Detalle |
|---|---|
| R1 · Duración | La define el **servicio**. Se copia a la cita al crearla (`duration_minutes`), como hoy: cambiar el servicio no reescribe citas pasadas. |
| R2 · Tiempo entre citas | `buffer_minutes` por servicio (limpieza/esterilización). Ocupa al profesional y a la unidad, pero no se le muestra al paciente. |
| R3 · Granularidad de inicio | Los huecos empiezan cada `slot_minutes` de la organización (default 15 en modo PRO). Una cita de 90 min puede empezar 8:00, 8:15, 8:30… |
| R4 · Horario efectivo | Horario del profesional ∩ horario de la clínica (`calendar_settings.weekly_hours`). Si el profesional no tiene horario propio, hereda el de la clínica. |
| R5 · Unidad | Si el servicio `requires_room = true`, la cita necesita una unidad libre de las permitidas para ese servicio (o cualquiera si no hay restricción). El sistema la asigna sola; la recepción puede cambiarla. |
| R6 · Reparto sin profesional | Si el paciente no elige: el profesional con **menos citas ese día**; empate → el que lleve más tiempo sin cita. Determinista y testeable. |
| R7 · Bloqueos | Un bloqueo con `professional_id` solo afecta a ese profesional; con `room_id` solo a esa unidad; sin ninguno, a toda la clínica. |
| R8 · Estados | Se conservan `agendada / realizada / no_show / cancelada`. Solo `agendada` y `realizada` ocupan agenda. |
| R9 · Profesional inactivo | Desactivar a un profesional no borra sus citas; deja de aparecer en huecos nuevos. Si tiene citas futuras, la UI avisa cuántas antes de desactivar. |
| R10 · Bandera apagada | Sin `AGENDA_PRO`, las columnas nuevas quedan nulas y todo funciona como la spec 015. |
| R11 · Activación | Al encender `AGENDA_PRO` se corre una vez `pnpm agenda-pro:activar`: crea "Profesional principal" (si no hay profesionales) y le asigna las citas existentes en orden cronológico. Los bloqueos sin profesional siguen siendo de la clínica. Una cita vieja que se cruce con otra queda sin profesional y se reporta, nunca se borra ni se cancela. Idempotente y serializada por organización. |
| R12 · Fin de jornada | La CITA debe terminar antes del cierre; el buffer de esterilización puede caer después. |

## Modelo de datos

Todas las tablas nuevas llevan `organization_id NOT NULL` con `ON DELETE
CASCADE` y se consultan con `scoped()`.

| Tabla / campo | Tipo | Restricción |
|---|---|---|
| **professional** | | |
| id | text | PK |
| organization_id | text | FK organization, NOT NULL |
| user_id | text | FK user, NULL (un profesional puede no tener login) — único por org cuando no es NULL |
| name | text | NOT NULL, 1–120 |
| specialty | text | NULL |
| color | text | NULL, `#RRGGBB` |
| active | boolean | NOT NULL default true |
| weekly_hours | jsonb | NULL ⇒ hereda de la clínica; mismo formato que `calendar_settings` |
| created_at / updated_at | timestamp | |
| **room** (unidad/consultorio) | | |
| id, organization_id | | igual que arriba |
| name | text | NOT NULL, único por org |
| active | boolean | NOT NULL default true |
| **service** | | |
| id, organization_id | | |
| name | text | NOT NULL, único por org (sin distinguir mayúsculas) |
| duration_minutes | integer | NOT NULL, 5–480, múltiplo de 5 |
| buffer_minutes | integer | NOT NULL default 0, 0–120 |
| requires_room | boolean | NOT NULL default true |
| price_cents | integer | NULL (solo informativo en esta fase) |
| active | boolean | NOT NULL default true |
| **professional_service** | | PK (professional_id, service_id); ambos con la misma org (verificado en servicio) |
| **service_room** | | PK (service_id, room_id). Sin filas ⇒ cualquier unidad sirve |
| **booking** (columnas nuevas) | | |
| professional_id | text | NULL; FK compuesta `(professional_id, organization_id)` → professional, `NO ACTION` |
| service_id | text | NULL; FK compuesta con la org → service, `NO ACTION` |
| room_id | text | NULL; FK compuesta con la org → room, `NO ACTION` |
| buffer_minutes | integer | NOT NULL default 0, 0–120, copiado del servicio (R2) |
| occupied_until | timestamp | generada: scheduled_at + duración + buffer |

**Aislamiento en la base:** cada tabla nueva tiene `UNIQUE (id, organization_id)`
y todas las referencias (cita y tablas puente) son FKs compuestas con la
organización. Apuntar a un recurso de otra organización falla con `23503`
aunque el código tenga un error. Se usa `NO ACTION` y no `RESTRICT` porque se
verifica al final de la sentencia: borrar la organización (que arrastra citas
y profesionales en cascada) funciona, y borrar un profesional con citas falla.

**Anti-choques en la base (el corazón de la fase):**

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Un profesional no puede estar en dos citas a la vez.
ALTER TABLE booking ADD CONSTRAINT booking_professional_no_overlap
  EXCLUDE USING gist (
    organization_id WITH =,
    professional_id WITH =,
    tsrange(scheduled_at, occupied_until, '[)') WITH &&
  ) WHERE (status IN ('agendada','realizada') AND is_test = false
           AND professional_id IS NOT NULL);

-- Una unidad no puede usarse dos veces a la vez.
ALTER TABLE booking ADD CONSTRAINT booking_room_no_overlap
  EXCLUDE USING gist (
    organization_id WITH =,
    room_id WITH =,
    tsrange(scheduled_at, occupied_until, '[)') WITH &&
  ) WHERE (status IN ('agendada','realizada') AND is_test = false
           AND room_id IS NOT NULL);
```

El índice único actual `booking_org_active_slot_uq` se **reduce** a citas sin
profesional (`AND professional_id IS NULL`), así el modo simple sigue igual y el
modo PRO permite citas simultáneas con profesionales distintos. La violación
`23P01` (exclusion_violation) se traduce a `slot_taken`, igual que hoy `23505`.

Ventaja sobre lo actual: hoy el índice solo impide citas que empiezan **en el
mismo instante**; una de 9:00–10:00 y otra de 9:30 pasaban si el código fallaba.
Con `EXCLUDE` la base rechaza **cualquier solapamiento**.

## Permisos

| Acción | Quién puede | Respuesta si no |
|---|---|---|
| Crear/editar/desactivar profesionales, servicios, unidades | owner, admin (`withConfigAuth`) | 403 |
| Editar el horario propio | el profesional vinculado (`user_id`) además de owner/admin | 403 |
| Agendar, reprogramar, cancelar | owner, admin, agent (como hoy) | 403 |
| Ver agenda de todos | owner, admin, agent | 403 |
| Agente IA (bot) consultar y reservar | token de bot de la org (como hoy) | 401 |

## Seguridad y privacidad

- Todo id que llega del cliente (`professional_id`, `service_id`, `room_id`) se
  verifica **dentro de la organización** antes de usarlo. Una prueba negativa
  por cada uno: id de otra org → 404, nunca 500 ni fuga.
- El endpoint de disponibilidad del bot no devuelve nombres de pacientes ni
  motivos de bloqueo; solo huecos y nombre del profesional.
- La migración es **aditiva**: columnas NULL y tablas nuevas. Reversible con un
  `down` probado.
- Auditoría: Vocero no tiene hoy un log de auditoría de cambios de
  configuración. Queda para la Fase 5 (seguridad), junto con el resto de la
  auditoría; no se improvisa uno solo para esta tabla.
- Fork 102 también cierra un hueco previo: `PUT /api/calendar/settings`
  (horario y conector de la agenda) lo podía cambiar cualquier miembro; ahora
  exige owner/admin.

## Casos borde

- Cita que cruza el cierre (17:30 + 60 min con cierre a 18:00) → no se ofrece.
- Cambio de horario (DST): Colombia no tiene, pero el motor usa la zona de la
  org; se prueba con `America/Mexico_City` histórico y `America/New_York`.
- Servicio sin profesionales asignados → no aparece en el bot ni en la UI de
  agendar; aviso en Ajustes.
- Reprogramar: la cita se excluye a sí misma del cálculo (ya existe
  `excludeBookingId`) y la `EXCLUDE` no la bloquea porque es la misma fila.
- Cambiar duración de un servicio con citas futuras → no las toca (R1).
- Borrar servicio con citas → RESTRICT; la UI ofrece desactivar.
- Profesional con `weekly_hours` vacío para un día → no trabaja ese día.
- Organización sin unidades y servicio con `requires_room=true` → el servicio
  no ofrece huecos y Ajustes lo advierte.

## Pruebas requeridas

- **Unitarias (puras)**: horario efectivo (R4), expansión de candidatos por
  duración y granularidad, filtro de ocupados por profesional y unidad, reparto
  (R6), traducción `23P01 → slot_taken`.
- **Integración (Postgres real, docker)**: las dos `EXCLUDE` rechazan
  solapamiento parcial y total; aceptan citas contiguas (`[)`); ignoran
  canceladas y de prueba; modo simple intacto con el índice reducido.
- **Concurrencia**: 50 reservas simultáneas al mismo profesional y hora →
  exactamente 1 gana.
- **Negativas de tenencia**: ids de otra org en cada endpoint nuevo.
- **Permisos**: el test estático de la spec 100 cubre las rutas nuevas de
  Ajustes.
- **Regresión**: toda la suite actual pasa con `AGENDA_PRO` apagada y encendida.
- **E2E (arnés del autor)**: flujo WhatsApp → pide servicio → recibe huecos →
  confirma → cita con profesional y unidad.

## Criterios de éxito medibles

- Cero choques posibles a nivel base (probado con concurrencia).
- Disponibilidad de 7 días para 5 profesionales en < 150 ms (p95) con 2.000
  citas en la tabla.
- 100 % de la suite existente en verde con la bandera apagada.
- Un admin configura 3 profesionales, 5 servicios y 2 unidades en < 10 min.

## Fuera de alcance (va en fases siguientes)

- Historia clínica, odontograma, consentimientos (Fase 3).
- Recordatorios y confirmación por WhatsApp (Fase 4).
- Cobros, abonos y precios por profesional.
- Sincronizar con Google Calendar por profesional.
- Lista de espera y citas recurrentes.

## Decisiones (aprobadas el 21 dic 2026: se aceptan las propuestas)

| # | Pregunta | Decisión |
|---|---|---|
| D1 | ¿Las unidades/sillones son obligatorias desde el día 1, o empezamos solo con profesionales? | Obligatorias pero opcionales por servicio (`requires_room`). Un consultorio de 1 sillón crea 1 unidad y listo. |
| D2 | ¿El paciente por WhatsApp puede elegir profesional, o siempre asigna el sistema? | Puede elegir si lo menciona; si no, asigna R6. |
| D3 | ¿Granularidad de inicio? | 15 min. |
| D4 | ¿El profesional necesita login para ver su propia agenda? | Opcional (`user_id` nullable). |
