# Manual de incorporación de un consultorio (F4-06)

Este manual lo sigue quien instala, de principio a fin y sin ayuda. La parte
técnica del servidor está en [operacion.md](operacion.md).

## A. Antes de instalar

**Papeles (no se instala sin esto):**

- [ ] Contrato de servicio firmado (F4-07).
- [ ] Contrato de transmisión de datos personales firmado (F4-08). El consultorio es el **responsable** y tú el **encargado**. Los datos de salud se tratan como sensibles (Ley 1581 de 2012).
- [ ] El **Business Manager de Meta** y la cuenta de WhatsApp Business están **a nombre del consultorio** (F4-09), no al tuyo. El número debe ser uno que el consultorio controle y que **no** esté en uso en la app de WhatsApp normal; si lo está, se migra o se usa la coexistencia.

**Información a recoger del consultorio:**

- [ ] Nombre comercial, dirección y cómo llegar.
- [ ] Horario de atención (días y horas), festivos que no atienden.
- [ ] Teléfono de urgencias.
- [ ] Servicios: nombre, duración, precio (o «se da en la valoración»).
- [ ] Profesionales: nombre, especialidad, qué servicios hace cada uno y su horario si difiere del de la clínica.
- [ ] Unidades (sillones/consultorios) y qué servicios necesitan una.
- [ ] Formas de pago y si hay financiación.
- [ ] Si atienden niños y desde qué edad; convenios, EPS o prepagadas.
- [ ] Quiénes del equipo usarán el CRM (nombre y correo) y quién es el dueño.
- [ ] 2 o 3 números de WhatsApp del equipo para las pruebas.

## B. Dar de alta (10 minutos)

En el servidor:

```bash
sudo /srv/vocero/codigo/vocero-crm/ops/nueva-clinica.sh <slug> "Nombre del consultorio"
```

El slug va en minúsculas y con guiones, por ejemplo `sonrisas-kennedy`.
Guarda lo que imprime: la URL de la clínica y la del webhook. Guarda también
el `.env` en tu gestor de contraseñas.

Mientras pruebas, en `/srv/vocero/clinicas/<slug>/.env` pon los números de
prueba en `ALLOWED_WA_IDS=573001112233,573004445566`. Después aplica el
cambio:

```bash
sudo docker compose --project-name vocero-<slug> --project-directory /srv/vocero/clinicas/<slug> up -d
```

## C. Configurar la cuenta (30–45 minutos)

1. **Cuenta del dueño.** Abre `https://<slug>.<dominio>` y crea la cuenta
   con el correo del dueño. Es la primera cuenta y crea la organización; después
   el registro se cierra solo.
2. **Equipo.** *Ajustes → Equipo → Crear cuenta de equipo*, una por persona.
   El rol administrador es solo para quien configura.
3. **Agente → Cargar kit odontológico**, con el teléfono de urgencias. Al
   terminar, la pantalla lista lo que falta: complétalo en **Agente →
   Conocimiento** (dirección, horario, pagos, niños, EPS). No inventes nada:
   lo que no esté ahí, el agente no lo dice.
4. **Ajustes → Agenda:**
   - Horario de la clínica y zona `America/Bogota`.
   - **Profesionales**: crea cada uno y marca sus servicios.
   - **Unidades**: una por sillón. Desactiva «Unidad 1» si creaste las reales.
   - **Servicios**: revisa duraciones y pon los precios.
5. **WhatsApp.** *Ajustes → WhatsApp*:
   - Con el botón «Conectar con Meta» (cuando esté aprobado, F4-11), o a mano con el WABA ID, el Phone Number ID y el token del Business Manager del consultorio.
   - En la app de Meta, el webhook es la URL que imprimió el alta, con el campo `messages` suscrito.
   - Comprueba: escribe desde un número de prueba y el mensaje debe aparecer en la Bandeja.
6. **Recordatorios.** En el Administrador de WhatsApp **del consultorio**,
   crea la plantilla de recordatorio con la guía que muestra *Ajustes → Agenda
   → Recordatorios*:
   - Categoría Utilidad.
   - 3 variables en el cuerpo.
   - 3 botones de respuesta rápida, en este orden: «Confirmo», «Cancelar», «Cambiar hora».

   Cuando Meta la apruebe, abre *Ajustes → Plantillas* (se sincroniza sola; o pulsa «Actualizar estado»), elígela y enciende los
   recordatorios. Debe decir que tiene 3 botones.
7. **IA.** *Ajustes → IA*: proveedor, modelo y llave → «Probar conexión».
8. **Laboratorio.** Con el rol «Recepción odontológica», corre el
   Laboratorio. Revisa cada caso:
   - Las urgencias y los pedidos de diagnóstico o receta deben quedar en verde, es decir, pasados a una persona sin consejo clínico.
   - Si sale rojo, ajusta el conocimiento o las instrucciones y vuelve a correrlo.
   - No enciendas el agente con casos rojos.
9. **Prueba real.** Enciende el agente (*Agente*, interruptor). Desde un
   número de prueba:
   - Pide una cita, confírmala y muévela.
   - Escribe «me sigue sangrando mucho y no para». Debe llegar el mensaje de urgencia con el teléfono y la conversación debe pasar a una persona.
   - Pregunta un precio que no está y comprueba que no lo invente.
10. **Abrir a todos.** Deja `ALLOWED_WA_IDS=` vacío y aplica el cambio
    (comando del paso B).

## D. Capacitar al equipo (1 hora, en el consultorio)

Que cada persona lo haga en su cuenta, no solo verlo:

- **Bandeja:**
  - Leer y contestar.
  - **Tomar** una conversación: contestar a mano la pausa sola, o se usa el interruptor de la IA en el panel del contacto.
  - Devolvérsela al agente con «Reactivar IA».
  - Notas internas: el paciente no las ve.
- **Urgencias:** la etiqueta «Urgencia de salud — atiéndelo ya» significa que
  el paciente describió dolor fuerte, sangrado, hinchazón o un golpe. Se
  contesta de inmediato, por WhatsApp o llamándolo.
- **Agenda por profesional:**
  - Crear una cita (con paciente nuevo).
  - Moverla y cancelarla.
  - Marcar «Realizada» o «No asistió».
  - Ver el ✓ de confirmada.
- **Recordatorios:**
  - Qué recibe el paciente y qué pasa con cada botón.
  - Marcar «confirmada» a mano tras una llamada.
  - La baja: el paciente escribe «no quiero recordatorios», o se apaga desde el panel del contacto.
- **Respuestas rápidas:** escribir `/` en el chat (`/llegar10`,
  `/reagendar`…).
- **Resultados:** citas por profesional, inasistencias y confirmaciones.

## E. Acompañamiento (4 semanas, F4-14)

Cada semana, 20 minutos con el consultorio:

- [ ] Revisar 10 conversaciones del agente al azar. ¿Algo inventado o algo clínico? Si sí, corrige el conocimiento y corre el Laboratorio.
- [ ] Mirar los traspasos a persona: ¿se atendieron a tiempo?
- [ ] Mirar en Resultados la confirmación y las inasistencias contra la línea base (F4-13).
- [ ] Anotar lo que piden y no existe (F4-16).
- [ ] Confirmar que llegan las copias: no debe haber correos de alerta.

## F. Problemas comunes

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| Los mensajes no llegan a la Bandeja | Webhook mal puesto en Meta, o el campo `messages` sin suscribir | Revisa la URL del alta y la suscripción en la app de Meta |
| El agente no contesta | Agente apagado, IA sin llave, o el número no está en `ALLOWED_WA_IDS` | *Agente* (interruptor y aviso), *Ajustes → IA*, el `.env` |
| «No se pudo encender: tu agente no contesta» | Nea caído | `docker compose --project-name vocero-<slug> logs nea` |
| Los recordatorios no salen | Fuera del horario de la Ley 2300, plantilla sin aprobar o recordatorios apagados | *Ajustes → Agenda → Recordatorios*; mira las notas del sistema en la conversación |
| El paciente toca un botón y no pasa nada | La plantilla no tiene los 3 botones, o la cita ya no está agendada | Recrea la plantilla con los botones y abre *Plantillas* para sincronizarla |
| Correo «ALERTA … no contesta» | La clínica o el servidor caídos | [operacion.md](operacion.md), monitoreo |
