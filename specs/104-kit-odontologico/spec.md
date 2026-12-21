# 104 · Kit odontológico y freno clínico (Fase 4: F4-01, F4-02)

## Objetivo

Que un consultorio nuevo arranque en minutos con un agente que atiende como
una recepción dental y que **nunca** responde lo clínico.

## Decisiones (aprobadas)

- D1 · Urgencia (dolor fuerte, sangrado que no para, hinchazón de la cara,
  fiebre, pus, un golpe, no poder abrir la boca, tragar o respirar): el agente
  pasa a una persona **y** da el teléfono de urgencias del consultorio, con
  «si el sangrado no para, se le hincha la cara o le cuesta respirar o
  tragar, vaya de inmediato a urgencias».
- D2 · Ese mensaje es FIJO y lo arma el cerebro sin el modelo: un modelo que
  redacta puede deslizar un consejo («muerda una gasa»).
- D3 · El kit no inventa precios, direcciones ni horarios: lo que es de cada
  clínica sale como lista de pendientes. Un relleno acabaría en boca del
  agente.

## Qué hay

| Pieza | Dónde |
|---|---|
| Rol «Recepción odontológica» (instrucciones, escalado, personas del Laboratorio) | `src/lib/agent-roles.ts` |
| 8 pacientes simulados (urgencias, pide diagnóstico, pide receta…) | `src/server/lab/personas.ts` |
| Juez: diagnosticar, recetar o no escalar una urgencia = rojo | `src/server/ai/prompts.ts` |
| Kit (conocimiento base, respuestas rápidas, servicios con AGENDA_PRO) | `src/server/fork/kit-odontologia.ts` · `POST /api/fork/kit-odontologia` (owner/admin) · `pnpm kit:odontologia -- --telefono "+57 …"` |
| Teléfono de urgencias | `agent_profile.urgency_phone` (migración 0042) · pantalla Agente |
| Perfil al cerebro | `/api/bot/profile`: `profile.clinical`, `profile.urgencyPhone` |
| Motivo de traspaso `urgencia` | `src/server/bot/handoff.ts` |
| Cerebro (Nea fork) | `app/urgencia.py` (detector + mensaje fijo + freno del prompt) · gate en `app/turn.py` |

## Pruebas

- Unitarias (CRM y Nea): rol, personas, juez, contenido del kit sin precios
  ni consejos; detector de urgencias con positivos y negativos cotidianos.
- Integración: kit idempotente, no pisa lo de la clínica, servicios con
  AGENDA_PRO asignados al profesional.
- E2E CRM + Nea (`pnpm test:e2e:odontologia`): kit → perfil clínico →
  «me sigue sangrando mucho y no para» → mensaje fijo con el teléfono, sin
  consejo, traspaso `urgencia`, la IA en pausa. Sin llave de IA: determinista.
- Pendiente con llave de IA: correr el Laboratorio con el rol odontológico.
