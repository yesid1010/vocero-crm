# Guion E2E — Agenda multiprofesional (fork 102)

Automatizado en `scripts/e2e-agenda-pro.mjs` (`pnpm test:e2e:agenda-pro`).
Requiere la app viva con `WA_MOCK_ENABLED=true`, `AGENDA=on`, `BOT_API_KEY` y
la base migrada. Corre las dos variantes: con `AGENDA_PRO=on` y sin ella.

## Con AGENDA_PRO=on

1. El dueño configura: horario de la clínica (Bogotá, 08–12), una unidad,
   «Limpieza» (30 min) y «Endodoncia» (90 + 15 de limpieza, $350.000), «Dra.
   Ana» (ambos) y «Dr. Beto» (solo limpieza). Sin servicio por defecto.
2. Llega un WhatsApp: «Hola, quiero una cita».
3. El cerebro pide horarios sin servicio → **422 service_required** con la
   lista; le pregunta al paciente (sale por el wa-mock).
4. El contexto trae `booking.agendas` con qué atiende cada profesional.
5. El paciente dice «una endodoncia»: el perfil (`agenda.services` y el
   `kb` con precios) permite reconocerla; los horarios son todos de **90 min**
   y todos con la Dra. Ana (`agenda.name`).
6. Reserva **sin repetir** servicio ni profesional → 201; la cita queda con
   Endodoncia, la Dra. Ana y la unidad, 90 + 15 min.
7. La recepción la ve en `/api/agenda-pro/bookings` y la página
   `/bookings/profesionales` abre; Resultados la cuenta como pendiente.
8. Otro paciente pide limpieza ese día: ninguna hora ofrecida pisa la cita (la
   única unidad está ocupada) y forzar esa hora da **409**.

## Con AGENDA_PRO apagada

`/api/agenda-pro/*`, `/api/analytics/profesionales` y `/bookings/profesionales`
responden **404**.
