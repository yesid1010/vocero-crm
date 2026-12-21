import { notFound, redirect } from "next/navigation";
import { DiaPorProfesional } from "@/components/agenda-pro/dia-por-profesional";
import { getSessionOrNull } from "@/lib/auth/session";
import { isIsoDate } from "@/lib/time/calendar";
import { todayInTz } from "@/lib/time/slots";
import { getSettings } from "@/server/agenda/settings";
import { agendaProEnabled } from "@/server/agenda-pro/flag";
import { recordatoriosEnabled } from "@/server/recordatorios/flag";

export const dynamic = "force-dynamic";

/**
 * fork: 102 — F2-12. Citas del día por profesional. Solo existe con
 * AGENDA_PRO (y AGENDA). "Hoy" se decide en la zona del NEGOCIO.
 */
export default async function CitasPorProfesionalPage({
  searchParams,
}: {
  searchParams: Promise<{ fecha?: string }>;
}) {
  if (!agendaProEnabled()) notFound();
  const session = await getSessionOrNull();
  if (!session) redirect("/login");
  const settings = await getSettings(session.organizationId);
  const { fecha } = await searchParams;
  const hoy = todayInTz(new Date(), settings.timezone);
  return (
    <DiaPorProfesional
      initialDate={isIsoDate(fecha) ? fecha : hoy}
      hoy={hoy}
      recordatorios={recordatoriosEnabled()}
      timezone={settings.timezone}
      weeklyHours={settings.weeklyHours}
    />
  );
}
