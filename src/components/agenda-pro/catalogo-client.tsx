"use client";

import { useCallback, useState } from "react";
import { useCargar } from "@/components/use-cargar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  centavosDe,
  colorDe,
  DIAS,
  pedir,
  precioTexto,
  type DayKey,
  type Profesional,
  type Servicio,
  type Unidad,
  type WeeklyHours,
} from "./api";

/**
 * fork: 102 — F2-11. Ajustes → Agenda, sección multiprofesional: servicios,
 * unidades (sillones) y profesionales con su horario y lo que atienden.
 * Solo se monta con AGENDA_PRO. Quien no es owner/admin ve la lista y el
 * servidor le rechaza los cambios (403): aquí se muestra el mensaje.
 */
export function CatalogoAgendaPro({ puedeEditar }: { puedeEditar: boolean }) {
  const [servicios, setServicios] = useState<Servicio[] | null>(null);
  const [unidades, setUnidades] = useState<Unidad[] | null>(null);
  const [pros, setPros] = useState<Profesional[] | null>(null);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    const [s, u, p] = await Promise.all([
      pedir<{ services: Servicio[] }>("/api/agenda-pro/services"),
      pedir<{ rooms: Unidad[] }>("/api/agenda-pro/rooms"),
      pedir<{ professionals: Profesional[] }>("/api/agenda-pro/professionals"),
    ]);
    if (s.ok) setServicios(s.data.services);
    if (u.ok) setUnidades(u.data.rooms);
    if (p.ok) setPros(p.data.professionals);
    if (!s.ok || !u.ok || !p.ok) setAviso({ tipo: "error", texto: "No pude cargar la agenda multiprofesional" });
  }, []);

  useCargar(cargar);

  /** Ejecuta un cambio, muestra el resultado y recarga. */
  const hacer = useCallback(
    async (fn: () => Promise<{ ok: boolean; message?: string }>, exito: string) => {
      const r = await fn();
      setAviso(r.ok ? { tipo: "ok", texto: exito } : { tipo: "error", texto: r.message ?? "No se pudo guardar" });
      if (r.ok) await cargar();
      return r.ok;
    },
    [cargar]
  );

  if (!servicios || !unidades || !pros) {
    return <p className="text-sm text-text-3">Cargando agenda multiprofesional…</p>;
  }

  return (
    <div className="max-w-3xl space-y-4">
      <div>
        <h3 className="text-[15px] font-bold tracking-tight">Agenda multiprofesional</h3>
        <p className="text-sm text-text-2">
          Quién atiende, qué servicios ofreces y en qué unidades. El agente de WhatsApp agenda con esto.
        </p>
        {!puedeEditar && (
          <p className="mt-1 text-xs text-text-3">Solo el propietario o un administrador puede cambiarla.</p>
        )}
      </div>

      {/* Fijo abajo: la sección es larga y un aviso arriba (sobre todo un
          error) quedaba fuera de la vista de quien guarda más abajo. */}
      {aviso && (
        <div
          role={aviso.tipo === "error" ? "alert" : "status"}
          className={cn(
            "fixed bottom-4 right-4 z-40 flex max-w-sm items-start gap-3 rounded-md border bg-background px-4 py-3 text-sm shadow-lg",
            aviso.tipo === "ok" ? "text-brand-text" : "border-destructive text-destructive"
          )}
        >
          <span>{aviso.texto}</span>
          <button type="button" onClick={() => setAviso(null)} className="text-text-3 hover:text-foreground" aria-label="Cerrar aviso">
            ×
          </button>
        </div>
      )}

      <Servicios servicios={servicios} unidades={unidades} hacer={hacer} />
      <Unidades unidades={unidades} hacer={hacer} />
      <Profesionales pros={pros} servicios={servicios} hacer={hacer} />
    </div>
  );
}

type Hacer = (fn: () => Promise<{ ok: boolean; message?: string }>, exito: string) => Promise<boolean>;

// ── Servicios ───────────────────────────────────────────────────────────────

type BorradorServicio = {
  name: string;
  durationMinutes: string;
  bufferMinutes: string;
  precio: string;
  requiresRoom: boolean;
  isDefault: boolean;
};

const SERVICIO_VACIO: BorradorServicio = {
  name: "",
  durationMinutes: "30",
  bufferMinutes: "0",
  precio: "",
  requiresRoom: true,
  isDefault: false,
};

function Servicios({ servicios, unidades, hacer }: { servicios: Servicio[]; unidades: Unidad[]; hacer: Hacer }) {
  const [editando, setEditando] = useState<string | "nuevo" | null>(null);
  const [b, setB] = useState<BorradorServicio>(SERVICIO_VACIO);
  const [error, setError] = useState<string | null>(null);

  function abrir(s?: Servicio) {
    setError(null);
    setEditando(s ? s.id : "nuevo");
    setB(
      s
        ? {
            name: s.name,
            durationMinutes: String(s.durationMinutes),
            bufferMinutes: String(s.bufferMinutes),
            precio: s.priceCents === null ? "" : String(s.priceCents / 100),
            requiresRoom: s.requiresRoom,
            isDefault: s.isDefault,
          }
        : SERVICIO_VACIO
    );
  }

  async function guardar() {
    const priceCents = centavosDe(b.precio);
    if (Number.isNaN(priceCents)) return setError("El precio debe ser un número");
    const body = {
      name: b.name,
      durationMinutes: Number(b.durationMinutes),
      bufferMinutes: Number(b.bufferMinutes || 0),
      requiresRoom: b.requiresRoom,
      isDefault: b.isDefault,
      priceCents,
    };
    const ok = await hacer(
      () =>
        editando === "nuevo"
          ? pedir("/api/agenda-pro/services", { method: "POST", body })
          : pedir(`/api/agenda-pro/services/${editando}`, { method: "PATCH", body }),
      editando === "nuevo" ? "Servicio creado" : "Servicio guardado"
    );
    if (ok) setEditando(null);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Servicios</CardTitle>
        <CardDescription>
          Cada servicio tiene su duración y, si aplica, tiempo de limpieza o esterilización después. El
          servicio por defecto es el que se agenda cuando el paciente no sabe qué necesita.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {servicios.length === 0 && <p className="text-sm text-text-3">Aún no hay servicios.</p>}
        <ul className="divide-y rounded-sm border">
          {servicios.map((s) => (
            <li key={s.id} className="space-y-2 px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn("text-sm font-semibold", !s.active && "text-text-3 line-through")}>{s.name}</span>
                <span className="text-xs text-text-2">
                  {s.durationMinutes} min{s.bufferMinutes > 0 && ` + ${s.bufferMinutes} de limpieza`}
                  {s.priceCents !== null && ` · ${precioTexto(s.priceCents)}`}
                </span>
                {s.isDefault && <span className="rounded-full bg-brand-tint px-2 py-0.5 text-[11px] text-brand-text">por defecto</span>}
                {!s.requiresRoom && <span className="text-[11px] text-text-3">sin unidad</span>}
                <span className="ml-auto flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => abrir(s)}>
                    Editar
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      hacer(
                        () => pedir(`/api/agenda-pro/services/${s.id}`, { method: "PATCH", body: { active: !s.active } }),
                        s.active ? "Servicio desactivado" : "Servicio activado"
                      )
                    }
                  >
                    {s.active ? "Desactivar" : "Activar"}
                  </Button>
                </span>
              </div>
              {s.requiresRoom && unidades.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-text-3">Unidades:</span>
                  {unidades.map((u) => {
                    const marcada = s.roomIds.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        aria-pressed={marcada}
                        onClick={() =>
                          hacer(
                            () =>
                              pedir(`/api/agenda-pro/services/${s.id}/rooms`, {
                                method: "PUT",
                                body: { ids: marcada ? s.roomIds.filter((x) => x !== u.id) : [...s.roomIds, u.id] },
                              }),
                            "Unidades actualizadas"
                          )
                        }
                        className={cn(
                          "rounded-full border px-2 py-0.5",
                          marcada ? "border-brand bg-brand-tint text-brand-text" : "border-border text-text-2 hover:bg-accent"
                        )}
                      >
                        {u.name}
                      </button>
                    );
                  })}
                  {s.roomIds.length === 0 && <span className="text-text-3">(cualquiera)</span>}
                </div>
              )}
            </li>
          ))}
        </ul>

        {editando ? (
          <div className="space-y-3 rounded-sm border p-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="col-span-2 space-y-1.5">
                <Label htmlFor="svc-nombre">Nombre</Label>
                <Input id="svc-nombre" value={b.name} onChange={(e) => setB({ ...b, name: e.target.value })} placeholder="Limpieza" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="svc-dur">Duración (min)</Label>
                <Input id="svc-dur" type="number" min={5} max={480} step={5} value={b.durationMinutes} onChange={(e) => setB({ ...b, durationMinutes: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="svc-buf">Limpieza (min)</Label>
                <Input id="svc-buf" type="number" min={0} max={120} step={5} value={b.bufferMinutes} onChange={(e) => setB({ ...b, bufferMinutes: e.target.value })} />
              </div>
              <div className="col-span-2 space-y-1.5">
                <Label htmlFor="svc-precio">Precio (opcional)</Label>
                <Input id="svc-precio" inputMode="numeric" value={b.precio} onChange={(e) => setB({ ...b, precio: e.target.value })} placeholder="120000" />
              </div>
              <div className="col-span-2 flex flex-col justify-end gap-2 text-sm">
                <label className="flex items-center gap-2">
                  <Switch size="sm" checked={b.requiresRoom} onCheckedChange={(v) => setB({ ...b, requiresRoom: v })} label="Requiere unidad" />
                  Requiere unidad
                </label>
                <label className="flex items-center gap-2">
                  <Switch size="sm" checked={b.isDefault} onCheckedChange={(v) => setB({ ...b, isDefault: v })} label="Servicio por defecto" />
                  Servicio por defecto
                </label>
              </div>
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <div className="flex gap-2">
              <Button size="sm" onClick={guardar} disabled={!b.name.trim()}>
                Guardar
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditando(null)}>
                Cancelar
              </Button>
            </div>
          </div>
        ) : (
          <Button size="sm" variant="outline" onClick={() => abrir()}>
            Agregar servicio
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

// ── Unidades ────────────────────────────────────────────────────────────────

function Unidades({ unidades, hacer }: { unidades: Unidad[]; hacer: Hacer }) {
  const [nombre, setNombre] = useState("");
  return (
    <Card>
      <CardHeader>
        <CardTitle>Unidades</CardTitle>
        <CardDescription>
          Sillones o consultorios. Una unidad no puede tener dos citas a la vez. Si tienes una sola, crea una.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {unidades.length === 0 && <p className="text-sm text-text-3">Aún no hay unidades.</p>}
        <ul className="flex flex-wrap gap-2">
          {unidades.map((u) => (
            <li key={u.id} className="flex items-center gap-1 rounded-full border py-0.5 pl-3 pr-1 text-sm">
              <span className={cn(!u.active && "text-text-3 line-through")}>{u.name}</span>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2"
                onClick={() =>
                  hacer(
                    () => pedir(`/api/agenda-pro/rooms/${u.id}`, { method: "PATCH", body: { active: !u.active } }),
                    u.active ? "Unidad desactivada" : "Unidad activada"
                  )
                }
              >
                {u.active ? "Desactivar" : "Activar"}
              </Button>
            </li>
          ))}
        </ul>
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await hacer(() => pedir("/api/agenda-pro/rooms", { method: "POST", body: { name: nombre } }), "Unidad creada")) {
              setNombre("");
            }
          }}
        >
          <Input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Unidad 1" className="max-w-xs" aria-label="Nombre de la unidad" />
          <Button size="sm" variant="outline" type="submit" disabled={!nombre.trim()}>
            Agregar
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

// ── Profesionales ───────────────────────────────────────────────────────────

function Profesionales({ pros, servicios, hacer }: { pros: Profesional[]; servicios: Servicio[]; hacer: Hacer }) {
  const [nombre, setNombre] = useState("");
  const [abierto, setAbierto] = useState<string | null>(null);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Profesionales</CardTitle>
        <CardDescription>
          Quién atiende y qué servicios hace. Sin horario propio, usa el horario de la clínica de arriba.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {pros.length === 0 && <p className="text-sm text-text-3">Aún no hay profesionales.</p>}
        <ul className="divide-y rounded-sm border">
          {pros.map((p, i) => (
            <li key={p.id} className="px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: colorDe(p, i) }} aria-hidden />
                <span className={cn("text-sm font-semibold", !p.active && "text-text-3 line-through")}>{p.name}</span>
                {p.specialty && <span className="text-xs text-text-2">{p.specialty}</span>}
                <span className="text-xs text-text-3">
                  {p.serviceIds.length === 0 ? "sin servicios" : `${p.serviceIds.length} servicio(s)`}
                  {" · "}
                  {p.weeklyHours ? "horario propio" : "horario de la clínica"}
                </span>
                <span className="ml-auto flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setAbierto(abierto === p.id ? null : p.id)}>
                    {abierto === p.id ? "Cerrar" : "Editar"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      const r = await pedir<{ citasFuturas: number }>(`/api/agenda-pro/professionals/${p.id}`, {
                        method: "PATCH",
                        body: { active: !p.active },
                      });
                      await hacer(
                        async () => r,
                        r.ok && !p.active
                          ? "Profesional activado"
                          : r.ok && r.data.citasFuturas > 0
                            ? `Desactivado. Tiene ${r.data.citasFuturas} cita(s) futura(s): reasígnalas desde Citas.`
                            : "Profesional desactivado"
                      );
                    }}
                  >
                    {p.active ? "Desactivar" : "Activar"}
                  </Button>
                </span>
              </div>
              {abierto === p.id && <EditorProfesional p={p} color={colorDe(p, i)} servicios={servicios} hacer={hacer} />}
            </li>
          ))}
        </ul>
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await hacer(() => pedir("/api/agenda-pro/professionals", { method: "POST", body: { name: nombre } }), "Profesional creado")) {
              setNombre("");
            }
          }}
        >
          <Input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Dra. Ana Pérez" className="max-w-xs" aria-label="Nombre del profesional" />
          <Button size="sm" variant="outline" type="submit" disabled={!nombre.trim()}>
            Agregar
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function EditorProfesional({ p, color, servicios, hacer }: { p: Profesional; color: string; servicios: Servicio[]; hacer: Hacer }) {
  const [datos, setDatos] = useState({ name: p.name, specialty: p.specialty ?? "", color });
  const [propio, setPropio] = useState(p.weeklyHours !== null);
  const [horario, setHorario] = useState<WeeklyHours>(p.weeklyHours ?? {});

  function franja(dia: DayKey, i: number, campo: "start" | "end", valor: string) {
    const lista = [...(horario[dia] ?? [])];
    lista[i] = { ...lista[i]!, [campo]: valor };
    setHorario({ ...horario, [dia]: lista });
  }

  return (
    <div className="mt-3 space-y-4 rounded-sm border bg-background p-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor={`pn-${p.id}`}>Nombre</Label>
          <Input id={`pn-${p.id}`} value={datos.name} onChange={(e) => setDatos({ ...datos, name: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`ps-${p.id}`}>Especialidad</Label>
          <Input id={`ps-${p.id}`} value={datos.specialty} onChange={(e) => setDatos({ ...datos, specialty: e.target.value })} placeholder="Ej.: Endodoncia" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`pc-${p.id}`}>Color</Label>
          <Input id={`pc-${p.id}`} type="color" value={datos.color} onChange={(e) => setDatos({ ...datos, color: e.target.value.toUpperCase() })} className="h-9 p-1" />
        </div>
      </div>
      <Button
        size="sm"
        onClick={() =>
          hacer(
            () =>
              pedir(`/api/agenda-pro/professionals/${p.id}`, {
                method: "PATCH",
                body: { name: datos.name, specialty: datos.specialty.trim() || null, color: datos.color },
              }),
            "Datos guardados"
          )
        }
      >
        Guardar datos
      </Button>

      <div className="space-y-1.5">
        <p className="text-sm font-semibold">Servicios que atiende</p>
        <p className="text-xs text-text-3">Se guarda al marcar o desmarcar.</p>
        <div className="flex flex-wrap gap-1.5">
          {servicios.filter((s) => s.active).map((s) => {
            const marcado = p.serviceIds.includes(s.id);
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={marcado}
                onClick={() =>
                  hacer(
                    () =>
                      pedir(`/api/agenda-pro/professionals/${p.id}/services`, {
                        method: "PUT",
                        body: { ids: marcado ? p.serviceIds.filter((x) => x !== s.id) : [...p.serviceIds, s.id] },
                      }),
                    marcado ? `${s.name} quitado` : `${s.name} asignado`
                  )
                }
                className={cn(
                  "rounded-full border px-2.5 py-0.5 text-xs",
                  marcado ? "border-brand bg-brand-tint text-brand-text" : "border-border text-text-2 hover:bg-accent"
                )}
              >
                {marcado ? "✓ " : ""}
                {s.name}
              </button>
            );
          })}
          {servicios.filter((s) => s.active).length === 0 && (
            <span className="text-xs text-text-3">Primero crea un servicio arriba.</span>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <label className="flex items-center gap-2 text-sm font-semibold">
          <Switch size="sm" checked={propio} onCheckedChange={setPropio} label="Horario propio" />
          Horario propio
        </label>
        {propio && (
          <div className="space-y-1.5">
            {DIAS.map((d) => {
              const franjas = horario[d.key] ?? [];
              return (
                <div key={d.key} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="w-10 text-text-2">{d.corto}</span>
                  {franjas.length === 0 && <span className="text-text-3">No atiende</span>}
                  {franjas.map((f, i) => (
                    <span key={i} className="flex items-center gap-1">
                      <Input type="time" value={f.start} onChange={(e) => franja(d.key, i, "start", e.target.value)} className="h-8 w-28" aria-label={`${d.label} desde`} />
                      <span className="text-text-3">a</span>
                      <Input type="time" value={f.end} onChange={(e) => franja(d.key, i, "end", e.target.value)} className="h-8 w-28" aria-label={`${d.label} hasta`} />
                      <button
                        type="button"
                        className="px-1 text-text-3 hover:text-foreground"
                        aria-label={`Quitar franja del ${d.label}`}
                        onClick={() => setHorario({ ...horario, [d.key]: franjas.filter((_, j) => j !== i) })}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  {franjas.length < 3 && (
                    <button
                      type="button"
                      className="text-xs text-brand-text hover:underline"
                      onClick={() => setHorario({ ...horario, [d.key]: [...franjas, { start: "08:00", end: "12:00" }] })}
                    >
                      + franja
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            hacer(
              () =>
                pedir(`/api/agenda-pro/professionals/${p.id}/hours`, {
                  method: "PUT",
                  body: { weeklyHours: propio ? horario : null },
                }),
              "Horario guardado"
            )
          }
        >
          Guardar horario
        </Button>
      </div>
    </div>
  );
}
