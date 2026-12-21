"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * fork: 104 — F4-01/F4-02. Con el rol «Recepción odontológica»: el teléfono
 * que el agente da en una urgencia y el botón que carga el kit (conocimiento
 * base, respuestas rápidas y servicios). El kit no inventa precios ni
 * direcciones: devuelve la lista de lo que falta completar.
 */
type Resultado = {
  kb: { creadas: number; existentes: number };
  respuestas: { creadas: number; existentes: number };
  servicios: { creados: number; existentes: number } | null;
  pendientes: string[];
};

export function KitOdontologia({
  urgencyPhone,
  onSavePhone,
  onAplicado,
}: {
  urgencyPhone: string | null;
  onSavePhone: (phone: string | null) => Promise<boolean>;
  onAplicado: () => void;
}) {
  const [telefono, setTelefono] = useState(urgencyPhone ?? "");
  const [guardado, setGuardado] = useState<"ok" | "error" | null>(null);
  const [cargando, setCargando] = useState(false);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function guardarTelefono() {
    const ok = await onSavePhone(telefono.trim() || null);
    setGuardado(ok ? "ok" : "error");
  }

  async function cargarKit() {
    setCargando(true);
    setError(null);
    try {
      const r = await fetch("/api/fork/kit-odontologia", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ telefonoUrgencias: telefono.trim() || null }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok) throw new Error(data?.error?.message ?? "No se pudo cargar el kit");
      setResultado(data as Resultado);
      onAplicado();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cargar el kit");
    } finally {
      setCargando(false);
    }
  }

  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle>Clínica odontológica</CardTitle>
        <CardDescription>
          El agente nunca diagnostica ni receta. Ante una urgencia (dolor fuerte, sangrado, hinchazón, un golpe) contesta con un
          mensaje fijo, da este teléfono y pasa la conversación a una persona.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="urgencias">Teléfono de urgencias</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="urgencias"
              value={telefono}
              onChange={(e) => {
                setTelefono(e.target.value);
                setGuardado(null);
              }}
              placeholder="+57 300 123 4567"
              className="max-w-xs"
              inputMode="tel"
            />
            <Button size="sm" variant="outline" onClick={() => void guardarTelefono()}>
              Guardar
            </Button>
          </div>
          {guardado === "ok" && <p className="text-xs text-text-3">Guardado.</p>}
          {guardado === "error" && (
            <p className="text-xs text-destructive" role="alert">
              Revisa el teléfono: solo números, espacios, +, guiones o paréntesis.
            </p>
          )}
        </div>

        <div className="space-y-2">
          <Button size="sm" onClick={() => void cargarKit()} disabled={cargando}>
            {cargando ? "Cargando…" : "Cargar kit odontológico"}
          </Button>
          <p className="text-xs text-text-3">
            Agrega preguntas frecuentes, respuestas rápidas y (con agenda por profesional) los servicios comunes. No borra ni
            cambia lo que ya escribiste.
          </p>
          {error && (
            <p className="text-xs text-destructive" role="alert">
              {error}
            </p>
          )}
          {resultado && (
            <div className="rounded-md border p-3 text-xs text-text-2" role="status">
              <p>
                Conocimiento: {resultado.kb.creadas} nuevas · Respuestas rápidas: {resultado.respuestas.creadas} nuevas
                {resultado.servicios ? ` · Servicios: ${resultado.servicios.creados} nuevos` : ""}.
              </p>
              {resultado.pendientes.length > 0 && (
                <>
                  <p className="mt-2 font-semibold text-foreground">Falta completar:</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5">
                    {resultado.pendientes.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
