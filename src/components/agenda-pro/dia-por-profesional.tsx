"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useCargar } from "@/components/use-cargar";
import { useEvents } from "@/components/use-events";
import { hhmm, wallClock } from "@/lib/time/calendar";
import { addDaysISO, zonedWallClockToUtc } from "@/lib/time/slots";
import { cn } from "@/lib/utils";
import { colorDe, pedir, type Profesional, type Servicio, type Unidad, type WeeklyHours } from "./api";
import {
  diaDeSemana,
  dentroDeHorario,
  horarioDelProfesional,
  MIN_POR_FILA,
  posicion,
  PX_POR_FILA,
  ventanaDelDia,
} from "./horario";

/**
 * fork: 102 — F2-12. Citas del día en columnas, una por profesional.
 * Colores por profesional, filtro por unidad, crear con clic en un hueco y
 * mover arrastrando (a otra hora o a otro profesional). La base decide si
 * entra: un choque vuelve como mensaje y la cita queda donde estaba.
 */

type Cita = {
  id: string;
  kind: "session" | "block";
  status: "agendada" | "realizada" | "no_show" | "cancelada";
  startUtc: string;
  endUtc: string;
  occupiedUntilUtc: string;
  professionalId: string | null;
  serviceId: string | null;
  serviceName: string | null;
  roomId: string | null;
  roomName: string | null;
  contactId: string | null;
  contactName: string | null;
  notes: string | null;
  confirmedAt: string | null;
  confirmedVia: "paciente" | "recepcion" | null;
};

type Contacto = { id: string; name: string | null; phone?: string | null };

const ESTADO: Record<Cita["status"], string> = {
  agendada: "Agendada",
  realizada: "Realizada",
  no_show: "No asistió",
  cancelada: "Cancelada",
};

export function DiaPorProfesional({
  initialDate,
  hoy,
  timezone,
  weeklyHours,
  recordatorios = false,
}: {
  /** fork: 103 — con RECORDATORIOS se ve y se marca la confirmación. */
  recordatorios?: boolean;
  initialDate: string;
  /** Hoy en la zona del negocio (el botón «Hoy» no puede usar el reloj del navegador). */
  hoy: string;
  timezone: string;
  weeklyHours: WeeklyHours;
}) {
  const [fecha, setFecha] = useState(initialDate);
  const [pros, setPros] = useState<Profesional[]>([]);
  const [servicios, setServicios] = useState<Servicio[]>([]);
  const [unidades, setUnidades] = useState<Unidad[]>([]);
  const [citas, setCitas] = useState<Cita[] | null>(null);
  const [unidad, setUnidad] = useState<string>("");
  const [ocultos, setOcultos] = useState<string[]>([]);
  const [canceladas, setCanceladas] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [nueva, setNueva] = useState<{ professionalId: string; min: number } | null>(null);
  const [detalle, setDetalle] = useState<Cita | null>(null);

  const cargarCatalogo = useCallback(async () => {
    const [p, s, u] = await Promise.all([
      pedir<{ professionals: Profesional[] }>("/api/agenda-pro/professionals"),
      pedir<{ services: Servicio[] }>("/api/agenda-pro/services"),
      pedir<{ rooms: Unidad[] }>("/api/agenda-pro/rooms"),
    ]);
    if (p.ok) setPros(p.data.professionals);
    if (s.ok) setServicios(s.data.services);
    if (u.ok) setUnidades(u.data.rooms);
  }, []);
  useCargar(cargarCatalogo);

  const cargarCitas = useCallback(async () => {
    const r = await pedir<{ bookings: Cita[] }>(`/api/agenda-pro/bookings?desde=${fecha}&hasta=${fecha}`);
    if (r.ok) setCitas(r.data.bookings);
    else setAviso(r.message);
  }, [fecha]);
  useCargar(cargarCitas);

  useEvents({
    onBookingUpdated: () => void cargarCitas(),
    onReconnect: () => void cargarCitas(),
  });

  const dia = diaDeSemana(fecha);
  const activos = useMemo(() => pros.filter((p) => p.active), [pros]);
  const visibles = activos.filter((p) => !ocultos.includes(p.id));
  const color = (id: string | null) => {
    const i = pros.findIndex((p) => p.id === id);
    return i < 0 ? "#6B7280" : colorDe(pros[i]!, i);
  };

  const enMin = useCallback(
    (iso: string) => {
      const w = wallClock(iso, timezone);
      // Una cita que cruza la medianoche se corta al final del día visible.
      return w.day === fecha ? w.minutes : w.day < fecha ? 0 : 24 * 60;
    },
    [fecha, timezone]
  );

  const delDia = (citas ?? []).filter((c) => canceladas || c.status !== "cancelada");
  const bandasPorPro = new Map(visibles.map((p) => [p.id, horarioDelProfesional(weeklyHours, p.weeklyHours, dia)]));
  const ventana = ventanaDelDia(
    [...bandasPorPro.values()].flat(),
    delDia.map((c) => ({ ini: enMin(c.startUtc), fin: enMin(c.occupiedUntilUtc) }))
  );
  const filas = (ventana.fin - ventana.ini) / MIN_POR_FILA;
  const bloqueosClinica = delDia.filter((c) => c.kind === "block" && !c.professionalId && !c.roomId);

  async function mover(cita: Cita, professionalId: string, min: number) {
    const startUtc = zonedWallClockToUtc(fecha, hhmm(min), timezone)?.toISOString();
    if (!startUtc) return;
    const r = await pedir(`/api/agenda-pro/bookings/${cita.id}`, { method: "PATCH", body: { startUtc, professionalId } });
    setAviso(r.ok ? "Cita movida" : r.message);
    await cargarCitas();
  }

  async function accion(cita: Cita, body: Record<string, string>) {
    const r = await pedir(`/api/bookings/${cita.id}`, { method: "PATCH", body });
    setAviso(r.ok ? "Listo" : r.message);
    setDetalle(null);
    await cargarCitas();
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 sm:px-6">
        <Button size="sm" variant="outline" onClick={() => setFecha(addDaysISO(fecha, -1))} aria-label="Día anterior">
          ←
        </Button>
        <Button size="sm" variant="outline" onClick={() => setFecha(hoy)}>
          Hoy
        </Button>
        <Button size="sm" variant="outline" onClick={() => setFecha(addDaysISO(fecha, 1))} aria-label="Día siguiente">
          →
        </Button>
        <Input type="date" value={fecha} onChange={(e) => e.target.value && setFecha(e.target.value)} className="h-8 w-40" aria-label="Fecha" />
        <select
          value={unidad}
          onChange={(e) => setUnidad(e.target.value)}
          className="h-8 rounded-sm border bg-background px-2 text-sm"
          aria-label="Filtrar por unidad"
        >
          <option value="">Todas las unidades</option>
          {unidades.filter((u) => u.active).map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-xs text-text-2">
          <Switch size="sm" checked={canceladas} onCheckedChange={setCanceladas} label="Ver canceladas" />
          Ver canceladas
        </label>
        <Link href={`/bookings?fecha=${fecha}`} className="ml-auto text-xs text-brand-text hover:underline">
          Vista semana / mes
        </Link>
      </div>

      <div className="flex flex-wrap gap-1.5 border-b px-4 py-2 sm:px-6">
        {activos.map((p) => {
          const oculto = ocultos.includes(p.id);
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={!oculto}
              onClick={() => setOcultos(oculto ? ocultos.filter((x) => x !== p.id) : [...ocultos, p.id])}
              className={cn("flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs", oculto && "opacity-50")}
            >
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color(p.id) }} aria-hidden />
              {p.name}
            </button>
          );
        })}
        {activos.length === 0 && (
          <span className="text-sm text-text-3">
            No hay profesionales activos. Agrégalos en{" "}
            <Link href="/settings/calendar" className="text-brand-text hover:underline">
              Ajustes → Agenda
            </Link>
            .
          </span>
        )}
      </div>

      {aviso && (
        <p role="status" className="px-4 pt-2 text-sm text-text-2 sm:px-6">
          {aviso}{" "}
          <button type="button" className="text-text-3 hover:text-foreground" onClick={() => setAviso(null)} aria-label="Cerrar aviso">
            ×
          </button>
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-auto p-4 sm:p-6">
        {citas === null ? (
          <p className="text-sm text-text-3">Cargando…</p>
        ) : (
          <div className="flex min-w-max">
            <div className="sticky left-0 z-10 w-12 shrink-0 bg-background pt-8">
              {Array.from({ length: filas }, (_, i) => {
                const min = ventana.ini + i * MIN_POR_FILA;
                return (
                  <div key={i} style={{ height: PX_POR_FILA }} className="pr-1 text-right text-[10px] leading-none text-text-3">
                    {min % 60 === 0 ? hhmm(min) : ""}
                  </div>
                );
              })}
            </div>
            {visibles.map((p) => {
              const bandas = bandasPorPro.get(p.id) ?? [];
              const suyas = delDia.filter((c) => c.professionalId === p.id);
              return (
                <div key={p.id} className="w-44 shrink-0 border-l sm:w-52">
                  <div className="sticky top-0 z-10 flex h-8 items-center gap-1.5 border-b bg-background px-2 text-xs font-semibold">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color(p.id) }} aria-hidden />
                    <span className="truncate">{p.name}</span>
                  </div>
                  <div className="relative" style={{ height: filas * PX_POR_FILA }}>
                    {Array.from({ length: filas }, (_, i) => {
                      const min = ventana.ini + i * MIN_POR_FILA;
                      const abierto = dentroDeHorario(min, bandas);
                      return (
                        <button
                          key={i}
                          type="button"
                          aria-label={`Nueva cita con ${p.name} a las ${hhmm(min)}`}
                          disabled={!abierto}
                          onClick={() => setNueva({ professionalId: p.id, min })}
                          onDragOver={(e) => abierto && e.preventDefault()}
                          onDrop={(e) => {
                            const id = e.dataTransfer.getData("text/cita");
                            const cita = delDia.find((c) => c.id === id);
                            if (cita) void mover(cita, p.id, min);
                          }}
                          style={{ height: PX_POR_FILA }}
                          className={cn(
                            "block w-full",
                            min % 60 === 0 && "border-t border-solid border-t-border",
                            abierto ? "hover:bg-accent" : "cursor-default bg-muted"
                          )}
                        />
                      );
                    })}
                    {bloqueosClinica.map((b) => {
                      const pos = posicion(enMin(b.startUtc), enMin(b.endUtc), ventana.ini);
                      return (
                        <div key={b.id} style={pos} className="pointer-events-none absolute inset-x-0 bg-muted text-center text-[10px] text-text-3">
                          Bloqueo
                        </div>
                      );
                    })}
                    {suyas.map((c) => {
                      const ini = enMin(c.startUtc);
                      const pos = posicion(ini, enMin(c.endUtc), ventana.ini);
                      const finCita = enMin(c.endUtc);
                      const finLimpieza = enMin(c.occupiedUntilUtc);
                      const atenuada = (unidad && c.roomId !== unidad) || c.status === "cancelada";
                      return (
                        <div key={c.id}>
                          {finLimpieza > finCita && (
                            <div
                              style={{
                                top: ((finCita - ventana.ini) / MIN_POR_FILA) * PX_POR_FILA,
                                height: ((finLimpieza - finCita) / MIN_POR_FILA) * PX_POR_FILA,
                              }}
                              className="pointer-events-none absolute inset-x-1 rounded-b-sm bg-muted"
                              title="Limpieza / esterilización"
                            />
                          )}
                          <button
                            type="button"
                            draggable={c.kind === "session" && c.status === "agendada"}
                            onDragStart={(e) => e.dataTransfer.setData("text/cita", c.id)}
                            onClick={() => setDetalle(c)}
                            style={{ ...pos, borderLeftColor: color(c.professionalId) }}
                            className={cn(
                              "absolute inset-x-1 overflow-hidden rounded-sm border border-l-4 bg-background px-1.5 py-0.5 text-left text-[11px] leading-tight shadow-sm",
                              atenuada && "opacity-40",
                              c.status === "cancelada" && "line-through"
                            )}
                          >
                            {(() => {
                              const titulo = `${c.confirmedAt ? "✓ " : ""}${hhmm(ini)} ${c.kind === "block" ? "Bloqueo" : (c.contactName ?? "Sin nombre")}`;
                              const sub = [c.serviceName, c.roomName].filter(Boolean).join(" · ");
                              // Una cita corta (≤ 30 min) no cabe en dos líneas: todo en una.
                              if (pos.height < 3 * PX_POR_FILA) {
                                return (
                                  <span className="block truncate" title={sub ? `${titulo} · ${sub}` : titulo}>
                                    <span className="font-semibold">{titulo}</span>
                                    {sub && <span className="text-text-2"> · {sub}</span>}
                                  </span>
                                );
                              }
                              return (
                                <>
                                  <span className="block truncate font-semibold">{titulo}</span>
                                  <span className="block truncate text-text-2">{sub}</span>
                                </>
                              );
                            })()}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {nueva && (
        <NuevaCita
          key={`${nueva.professionalId}-${nueva.min}`}
          profesional={pros.find((p) => p.id === nueva.professionalId)!}
          servicios={servicios.filter((s) => s.active && pros.find((p) => p.id === nueva.professionalId)?.serviceIds.includes(s.id))}
          hora={hhmm(nueva.min)}
          startUtc={zonedWallClockToUtc(fecha, hhmm(nueva.min), timezone)?.toISOString() ?? ""}
          onCerrar={() => setNueva(null)}
          onCreada={async () => {
            setNueva(null);
            setAviso("Cita creada");
            await cargarCitas();
          }}
        />
      )}

      {detalle && (
        <Panel titulo={detalle.kind === "block" ? "Bloqueo" : (detalle.contactName ?? "Cita")} onCerrar={() => setDetalle(null)}>
          <dl className="grid grid-cols-3 gap-x-2 gap-y-1 text-sm">
            <dt className="text-text-3">Hora</dt>
            <dd className="col-span-2">
              {hhmm(enMin(detalle.startUtc))} – {hhmm(enMin(detalle.endUtc))}
            </dd>
            <dt className="text-text-3">Profesional</dt>
            <dd className="col-span-2">{pros.find((p) => p.id === detalle.professionalId)?.name ?? "—"}</dd>
            <dt className="text-text-3">Servicio</dt>
            <dd className="col-span-2">{detalle.serviceName ?? "—"}</dd>
            <dt className="text-text-3">Unidad</dt>
            <dd className="col-span-2">{detalle.roomName ?? "—"}</dd>
            <dt className="text-text-3">Estado</dt>
            <dd className="col-span-2">
              {ESTADO[detalle.status]}
              {detalle.confirmedAt && (
                <span className="ml-2 rounded-full bg-brand-tint px-2 py-0.5 text-[11px] text-brand-text">
                  Confirmada{detalle.confirmedVia === "paciente" ? " por el paciente" : " por la recepción"}
                </span>
              )}
            </dd>
            {detalle.notes && (
              <>
                <dt className="text-text-3">Notas</dt>
                <dd className="col-span-2 whitespace-pre-wrap">{detalle.notes}</dd>
              </>
            )}
          </dl>
          {detalle.kind === "session" && (
            <div className="mt-3 flex flex-wrap gap-2">
              {recordatorios && detalle.status === "agendada" && !detalle.confirmedAt && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    const r = await pedir(`/api/recordatorios/bookings/${detalle.id}/confirm`, { method: "POST" });
                    setAviso(r.ok ? "Cita confirmada" : r.message);
                    setDetalle(null);
                    await cargarCitas();
                  }}
                >
                  Marcar confirmada
                </Button>
              )}
              {detalle.status !== "realizada" && detalle.status !== "cancelada" && (
                <Button size="sm" variant="outline" onClick={() => accion(detalle, { action: "status", status: "realizada" })}>
                  Realizada
                </Button>
              )}
              {detalle.status === "agendada" && (
                <Button size="sm" variant="outline" onClick={() => accion(detalle, { action: "status", status: "no_show" })}>
                  No asistió
                </Button>
              )}
              {detalle.status === "realizada" && (
                <Button size="sm" variant="outline" onClick={() => accion(detalle, { action: "status", status: "no_show" })}>
                  Corregir: no asistió
                </Button>
              )}
              {/* Una cita que ya pasó (realizada o no asistió) no se cancela. */}
              {detalle.status === "agendada" && (
                <Button size="sm" variant="destructive" onClick={() => accion(detalle, { action: "cancel" })}>
                  Cancelar cita
                </Button>
              )}
            </div>
          )}
          {detalle.status === "agendada" && detalle.kind === "session" && (
            <p className="mt-2 text-xs text-text-3">Para moverla, arrástrala a otra hora o a otro profesional.</p>
          )}
        </Panel>
      )}
    </div>
  );
}

function Panel({ titulo, onCerrar, children }: { titulo: string; onCerrar: () => void; children: React.ReactNode }) {
  return (
    <div role="dialog" aria-label={titulo} className="fixed inset-x-0 bottom-0 z-30 border-t bg-background p-4 shadow-lg sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-96 sm:rounded-md sm:border">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-bold">{titulo}</h3>
        <button type="button" onClick={onCerrar} className="text-text-3 hover:text-foreground" aria-label="Cerrar">
          ×
        </button>
      </div>
      {children}
    </div>
  );
}

function NuevaCita({
  profesional,
  servicios,
  hora,
  startUtc,
  onCerrar,
  onCreada,
}: {
  profesional: Profesional;
  servicios: Servicio[];
  hora: string;
  startUtc: string;
  onCerrar: () => void;
  onCreada: () => Promise<void>;
}) {
  const [serviceId, setServiceId] = useState(servicios.find((s) => s.isDefault)?.id ?? servicios[0]?.id ?? "");
  const [q, setQ] = useState("");
  const [encontrados, setEncontrados] = useState<Contacto[]>([]);
  const [contacto, setContacto] = useState<Contacto | null>(null);
  const [notas, setNotas] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [buscado, setBuscado] = useState("");
  const [nuevo, setNuevo] = useState<{ name: string; phone: string } | null>(null);

  async function buscar(texto: string) {
    setQ(texto);
    if (texto.trim().length < 2) {
      setBuscado("");
      return setEncontrados([]);
    }
    const r = await pedir<{ contacts: Contacto[] }>(`/api/contacts?q=${encodeURIComponent(texto.trim())}`);
    if (r.ok) {
      setEncontrados(r.data.contacts.slice(0, 8));
      setBuscado(texto.trim());
    }
  }

  /** Alta rápida del paciente que aún no existe (mismo alta que Contactos: crea también su lead). */
  async function crearPaciente() {
    if (!nuevo) return;
    setError(null);
    const r = await pedir<{ contact: Contacto }>("/api/contacts", {
      method: "POST",
      // El alta exige solo dígitos con código de país (573001234567).
      body: { name: nuevo.name.trim(), phone: nuevo.phone.replace(/\D/g, "") },
    });
    if (!r.ok) return setError(r.message);
    setContacto(r.data.contact);
    setNuevo(null);
  }

  async function crear() {
    if (!contacto || !serviceId) return;
    setEnviando(true);
    const r = await pedir("/api/agenda-pro/bookings", {
      method: "POST",
      body: { serviceId, professionalId: profesional.id, startUtc, contactId: contacto.id, notes: notas.trim() || null },
    });
    setEnviando(false);
    if (r.ok) await onCreada();
    else setError(r.message);
  }

  return (
    <Panel titulo={`Nueva cita · ${profesional.name} · ${hora}`} onCerrar={onCerrar}>
      {servicios.length === 0 ? (
        <p className="text-sm text-text-3">Este profesional no tiene servicios asignados (Ajustes → Agenda).</p>
      ) : (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="nc-servicio">Servicio</Label>
            <select
              id="nc-servicio"
              value={serviceId}
              onChange={(e) => setServiceId(e.target.value)}
              className="h-9 w-full rounded-sm border bg-background px-2 text-sm"
            >
              {servicios.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.durationMinutes} min)
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nc-contacto">Paciente</Label>
            {contacto ? (
              <div className="flex items-center justify-between rounded-sm border px-2 py-1.5 text-sm">
                <span>{contacto.name ?? contacto.phone ?? contacto.id}</span>
                <button type="button" className="text-xs text-brand-text hover:underline" onClick={() => setContacto(null)}>
                  Cambiar
                </button>
              </div>
            ) : (
              <>
                <Input id="nc-contacto" value={q} onChange={(e) => void buscar(e.target.value)} placeholder="Buscar por nombre o teléfono" autoComplete="off" />
                {buscado && encontrados.length === 0 && !nuevo && (
                  <p className="text-xs text-text-3">
                    No hay pacientes con «{buscado}».{" "}
                    <button
                      type="button"
                      className="text-brand-text hover:underline"
                      onClick={() => setNuevo({ name: /\d{5,}/.test(buscado) ? "" : buscado, phone: /\d{5,}/.test(buscado) ? buscado : "+57" })}
                    >
                      Crear paciente nuevo
                    </button>
                  </p>
                )}
                {nuevo && (
                  <div className="space-y-2 rounded-sm border p-2">
                    <Input value={nuevo.name} onChange={(e) => setNuevo({ ...nuevo, name: e.target.value })} placeholder="Nombre completo" aria-label="Nombre del paciente nuevo" />
                    <Input
                      value={nuevo.phone}
                      onChange={(e) => setNuevo({ ...nuevo, phone: e.target.value })}
                      placeholder="+57 300 123 4567"
                      inputMode="tel"
                      aria-label="WhatsApp del paciente nuevo, con código de país"
                    />
                    <p className="text-[11px] text-text-3">WhatsApp con código de país, para que sus mensajes lleguen a su ficha.</p>
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" onClick={crearPaciente} disabled={!nuevo.name.trim() || !/^\d{7,15}$/.test(nuevo.phone.replace(/\D/g, ""))}>
                        Guardar paciente
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setNuevo(null)}>
                        Cancelar
                      </Button>
                    </div>
                  </div>
                )}
                {encontrados.length > 0 && (
                  <ul className="max-h-40 overflow-y-auto rounded-sm border text-sm">
                    {encontrados.map((c) => (
                      <li key={c.id}>
                        <button type="button" className="block w-full px-2 py-1.5 text-left hover:bg-accent" onClick={() => setContacto(c)}>
                          {c.name ?? "Sin nombre"} {c.phone && <span className="text-text-3">{c.phone}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nc-notas">Notas (opcional)</Label>
            <Input id="nc-notas" value={notas} onChange={(e) => setNotas(e.target.value)} />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          {!contacto && <p className="text-xs text-text-3">Elige el paciente de la lista (o créalo) para poder crear la cita.</p>}
          <Button size="sm" onClick={crear} disabled={!contacto || !serviceId || enviando}>
            {enviando ? "Creando…" : "Crear cita"}
          </Button>
        </div>
      )}
    </Panel>
  );
}
