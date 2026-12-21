// fork: F1-08 — avisos de endurecimiento para `pnpm doctor`.
//
// No bloquean el arranque (son avisos), pero un operador que despliega en
// producción debe verlos: sin META_APP_SECRET la única protección del webhook
// es el token de la URL, y sin SETUP_TOKEN el primer registro queda abierto.
import type { CheckResult } from "@/server/doctor/checks";
import { parseAgendaFlag } from "@/server/agenda/flag";

export function checkSecurityHardening(
  source: Record<string, string | undefined>
): CheckResult[] {
  const enProduccion = source.NODE_ENV === "production";
  const tiene = (k: string) => Boolean(source[k]?.trim());
  const out: CheckResult[] = [];

  if (tiene("META_APP_SECRET")) {
    out.push({ status: "ok", label: "META_APP_SECRET", detail: "los webhooks de Meta se verifican con firma HMAC" });
  } else {
    out.push({
      status: enProduccion ? "warn" : "skip",
      label: "META_APP_SECRET",
      detail: "sin el secreto de la app, los webhooks se aceptan solo por el token de la URL (sin firma)",
      fix: "copia el App Secret de tu app de Meta (Configuración → Básica) a META_APP_SECRET",
    });
  }

  if (tiene("SETUP_TOKEN")) {
    out.push({ status: "ok", label: "SETUP_TOKEN", detail: "el primer registro exige el código de instalación" });
  } else {
    out.push({
      status: enProduccion ? "warn" : "skip",
      label: "SETUP_TOKEN",
      detail: "el primer registro queda abierto a quien encuentre la URL antes que tú",
      fix: "define SETUP_TOKEN (openssl rand -hex 16) y úsalo al crear la cuenta del propietario",
    });
  }

  return out;
}

// fork: 102 — F2-02. `AGENDA_PRO` sin `AGENDA` no enciende nada: avisarlo.
export function checkAgendaPro(
  source: Record<string, string | undefined>
): CheckResult[] {
  const on = (k: string) => parseAgendaFlag(source[k]);
  if (!on("AGENDA_PRO")) {
    return [{ status: "skip", label: "AGENDA_PRO", detail: "agenda multiprofesional apagada" }];
  }
  if (!on("AGENDA")) {
    return [
      {
        status: "warn",
        label: "AGENDA_PRO",
        detail: "está encendida pero AGENDA no: la agenda multiprofesional queda apagada",
        fix: "agrega AGENDA=on o quita AGENDA_PRO",
      },
    ];
  }
  return [{ status: "ok", label: "AGENDA_PRO", detail: "agenda multiprofesional encendida" }];
}
