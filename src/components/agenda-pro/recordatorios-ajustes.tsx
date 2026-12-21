"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useCargar } from "@/components/use-cargar";
import { cn } from "@/lib/utils";
import { pedir } from "./api";

/**
 * fork: 103 — F3-03. Ajustes → Agenda → Recordatorios. Solo con la bandera
 * RECORDATORIOS. Elegir la plantilla aprobada, encender y qué recordatorios.
 */

type Config = { enabled: boolean; templateId: string | null; send24h: boolean; send2h: boolean };
type Plantilla = { id: string; name: string; language: string; category: string; status: string; body: string };

export function RecordatoriosAjustes({ puedeEditar }: { puedeEditar: boolean }) {
  const [cfg, setCfg] = useState<Config | null>(null);
  const [plantillas, setPlantillas] = useState<Plantilla[]>([]);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const [guardando, setGuardando] = useState(false);
  // Botones de respuesta rápida de la plantilla GUARDADA (null = sin plantilla).
  const [botones, setBotones] = useState<number | null>(null);

  const cargar = useCallback(async () => {
    const [c, t] = await Promise.all([
      pedir<{ settings: Config; botones: number | null }>("/api/recordatorios/settings"),
      pedir<{ templates: Plantilla[] }>("/api/templates"),
    ]);
    if (c.ok) {
      setCfg(c.data.settings);
      setBotones(c.data.botones);
    }
    if (t.ok) setPlantillas(t.data.templates);
  }, []);
  useCargar(cargar);

  if (!cfg) return <p className="text-sm text-text-3">Cargando recordatorios…</p>;
  const aprobadas = plantillas.filter((p) => p.status === "approved");
  const elegida = plantillas.find((p) => p.id === cfg.templateId);

  async function guardar() {
    if (!cfg) return;
    setGuardando(true);
    const r = await pedir<{ settings: Config; botones: number | null }>("/api/recordatorios/settings", { method: "PUT", body: cfg });
    setGuardando(false);
    if (r.ok) {
      setCfg(r.data.settings);
      setBotones(r.data.botones);
    }
    setAviso(r.ok ? { ok: true, texto: "Recordatorios guardados" } : { ok: false, texto: r.message });
  }

  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <CardTitle>Recordatorios por WhatsApp</CardTitle>
        <CardDescription>
          Un mensaje 24 h y 2 h antes de cada cita con botones para confirmar, cancelar o cambiar la hora. Solo se envían
          de lunes a viernes de 7:00 a 19:00 y sábados de 8:00 a 15:00, nunca domingos ni festivos (Ley 2300).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="rounded-sm border border-border-strong bg-background px-3 py-2 text-xs text-text-2">
          Casi siempre salen fuera de la ventana de 24 h de WhatsApp, así que usan una <b>plantilla de utilidad</b> que
          Meta cobra por mensaje. Hasta dos por cita.
        </p>

        <label className="flex items-center gap-2 text-sm font-semibold">
          <Switch checked={cfg.enabled} onCheckedChange={(v) => setCfg({ ...cfg, enabled: v })} label="Recordatorios activos" disabled={!puedeEditar} />
          {cfg.enabled ? "Activos" : "Apagados"}
        </label>

        <div className="space-y-1.5">
          <Label htmlFor="rec-plantilla">Plantilla</Label>
          <select
            id="rec-plantilla"
            value={cfg.templateId ?? ""}
            disabled={!puedeEditar}
            onChange={(e) => setCfg({ ...cfg, templateId: e.target.value || null })}
            className="h-9 w-full max-w-md rounded-sm border bg-background px-2 text-sm"
          >
            <option value="">Elige una plantilla aprobada…</option>
            {aprobadas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.language}){p.category.toUpperCase() !== "UTILITY" ? " · no es de utilidad" : ""}
              </option>
            ))}
          </select>
          {aprobadas.length === 0 && (
            <p className="text-xs text-text-3">
              No tienes plantillas aprobadas. Créala en Meta con la guía de abajo y sincronízala desde{" "}
              <Link href="/settings/templates" className="text-brand-text hover:underline">
                Plantillas
              </Link>
              .
            </p>
          )}
          {elegida && <p className="whitespace-pre-wrap rounded-sm border px-3 py-2 text-xs text-text-2">{elegida.body}</p>}
          {elegida && elegida.id === cfg.templateId && botones !== null && botones < 3 && (
            <p className="rounded-sm border border-warning-soft bg-warning-tint px-3 py-2 text-xs text-warning-text" role="status">
              {botones === 0
                ? "Esta plantilla no tiene botones: el paciente tendrá que contestar escribiendo."
                : `Esta plantilla tiene ${botones} botón(es) de 3: solo funcionarán los primeros.`}{" "}
              Si la acabas de cambiar en Meta, abre Plantillas (o pulsa «Actualizar estado») para traer el cambio.
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <Switch size="sm" checked={cfg.send24h} onCheckedChange={(v) => setCfg({ ...cfg, send24h: v })} label="24 horas antes" disabled={!puedeEditar} />
            24 horas antes
          </label>
          <label className="flex items-center gap-2">
            <Switch size="sm" checked={cfg.send2h} onCheckedChange={(v) => setCfg({ ...cfg, send2h: v })} label="2 horas antes" disabled={!puedeEditar} />
            2 horas antes
          </label>
        </div>

        <details className="text-xs text-text-2">
          <summary className="cursor-pointer font-semibold text-foreground">Cómo crear la plantilla en Meta</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>Categoría: <b>Utilidad</b>. Idioma: español.</li>
            <li>
              Cuerpo, con 3 variables: <i>Hola {"{{1}}"}, te recordamos tu cita de {"{{2}}"} el {"{{3}}"}. ¿Nos confirmas tu asistencia?</i>
            </li>
            <li>
              Tres botones de <b>respuesta rápida</b>, en este orden: <b>Confirmo</b>, <b>Cancelar</b>, <b>Cambiar hora</b>.
            </li>
            <li>
              Créala en el <b>Administrador de WhatsApp de Meta</b> (los botones no se pueden agregar desde Vocero) y,
              cuando Meta la apruebe, abre <b>Plantillas</b> (se sincroniza sola, o pulsa «Actualizar estado») para traerla.
            </li>
          </ol>
        </details>

        {puedeEditar && (
          <div className="flex items-center gap-3">
            <Button size="sm" onClick={guardar} disabled={guardando}>
              {guardando ? "Guardando…" : "Guardar"}
            </Button>
            {aviso && <span className={cn("text-sm", aviso.ok ? "text-brand-text" : "text-destructive")}>{aviso.texto}</span>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
