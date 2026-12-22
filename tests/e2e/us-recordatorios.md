# E2E — Recordatorios de cita (spec 103)

Automatizado: `pnpm test:e2e:recordatorios` (`scripts/e2e-recordatorios.mjs`)
con la app viva, `WA_MOCK_ENABLED=true`, `AGENDA=on` y `RECORDATORIOS=on`.
Con la bandera apagada el mismo arnés comprueba que todo es 404.

En tu instancia local (con tus datos): `E2E_EMAIL=tu@correo E2E_PASSWORD=… pnpm
test:e2e:recordatorios`. Entra con tu cuenta, usa el WhatsApp (mock) que ya
tengas conectado y devuelve el horario de la clínica al terminar, también si
algo falla. Con `E2E_CONSERVAR=1` deja las citas para mirarlas en Citas y en la
Bandeja.

El reloj del barrido lo pone el arnés (`POST /api/dev/recordatorios`, solo con
mocks): el horario de la Ley 2300 depende de la hora y el resultado no puede
depender de a qué hora se corre.

## Guion

1. **Configuración.** La plantilla se crea en el «panel de Meta» (wa-mock) con
   3 respuestas rápidas, se aprueba y se sincroniza. Ajustes la elige y ve los
   3 botones.
2. **Citas.** Seis pacientes escriben; la recepción les agenda una cita a 3
   días vista. Un barrido programa el de 24 h y el de 2 h de cada una.
3. **Envío.** A la hora del de 24 h (dentro del horario legal) sale una
   plantilla por paciente con 3 botones `rc:<id>:<acción>` y las variables
   (primer nombre, servicio, cuándo). Un segundo barrido no duplica.
4. **Respuestas.**
   - «Confirmo» → cita confirmada por el paciente y un solo «¡Listo!» (un
     toque repetido no repite).
   - «Cancelar» → cita cancelada, hueco libre, el de 2 h anulado.
   - «Cambiar hora» sin agente → pasa a la recepción con nota; la cita sigue.
   - Rótulo «Confirmo» sin payload (otro cliente de WhatsApp) → confirma el
     último recordatorio enviado.
   - «No quiero más recordatorios» → baja, confirmación al paciente, el de 2 h
     anulado; la recepción la revierte a mano.
5. **Fallo.** Un número sin WhatsApp (termina en `131026` en el mock):
   reintentos a 1, 5 y 15 min, luego `fallido` y aviso en la conversación.
6. **Resultados.** Las métricas cuentan las confirmadas por el paciente, la
   cancelada y el envío fallido. Ajustes → Agenda abre.
