# E2E — Kit odontológico y freno clínico (spec 104)

Automatizado: `pnpm test:e2e:odontologia` (`scripts/e2e-odontologia.mjs`) con
la app viva (`WA_MOCK_ENABLED=true`, `AGENDA=on`, `BOT_API_KEY`) y una Nea del
fork conectada por `BRAIN_DISPATCH_URL`. No necesita llave de IA: la urgencia
no pasa por el modelo.

1. El dueño carga el kit con un teléfono de urgencias (uno inválido → 422);
   cargarlo otra vez no duplica.
2. El perfil queda en «Recepción odontológica»; `/api/bot/profile` trae
   `clinical: true`, el teléfono y el conocimiento base.
3. Se enciende el agente (Nea contesta su `/health`).
4. Un paciente escribe «me sigue sangrando mucho y no para» → recibe UN
   mensaje con el teléfono y «vaya de inmediato a urgencias», sin consejo
   clínico; la conversación pasa a una persona como «urgencia» y la IA queda
   en pausa; lo que escribe después ya no lo contesta el agente.
