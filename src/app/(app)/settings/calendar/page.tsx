import { notFound } from "next/navigation";
import { AgendaClient } from "@/components/settings/agenda-client";
import { CatalogoAgendaPro } from "@/components/agenda-pro/catalogo-client";
import { RecordatoriosAjustes } from "@/components/agenda-pro/recordatorios-ajustes";
import { recordatoriosEnabled } from "@/server/recordatorios/flag";
import { canConfigure } from "@/lib/auth/roles";
import { getSessionOrNull } from "@/lib/auth/session";
import { agendaEnabled } from "@/server/agenda/flag";
import { agendaProEnabled } from "@/server/agenda-pro/flag";

export const dynamic = "force-dynamic";

export default async function AgendaSettingsPage() {
  // Sin la bandera esta pantalla no existe en esta instancia.
  if (!agendaEnabled()) notFound();
  // fork: 102 — F2-11. Con AGENDA_PRO, debajo del horario de la clínica van
  // servicios, unidades y profesionales.
  const pro = agendaProEnabled();
  // fork: 103 — F3-03. Con RECORDATORIOS, la sección de recordatorios.
  const recordatorios = recordatoriosEnabled();
  const puedeEditar = pro || recordatorios ? canConfigure((await getSessionOrNull())?.role) : false;
  return (
    <div className="space-y-8">
      <AgendaClient />
      {recordatorios && <RecordatoriosAjustes puedeEditar={puedeEditar} />}
      {pro && <CatalogoAgendaPro puedeEditar={puedeEditar} />}
    </div>
  );
}
