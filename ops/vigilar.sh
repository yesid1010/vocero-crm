#!/usr/bin/env bash
# fork: 104 — F4-05. Revisa cada clínica (cron cada 5 minutos):
#   - /api/health contesta {"ok":true}
#   - la cola de webhooks: `agotados` > 0, o `pendientes` sobre el umbral dos
#     revisiones seguidas (Meta manda y el CRM no alcanza a procesar)
#   - la última copia buena no tiene más de HORAS_MAX_SIN_COPIA
# Avisa por correo SOLO cuando algo cambia (falla → «ALERTA», vuelve →
# «Recuperado»): un problema de horas no llena el buzón.
#
# Lo que este script NO ve: que se caiga el servidor entero (si cae, no corre).
# Para eso, un monitor externo gratis (UptimeRobot) — docs/operacion.md.
# shellcheck source=ops/lib.sh
. "$(dirname "$0")/lib.sh"

cargar_ops_env
mkdir -p "$ESTADO_DIR"
UMBRAL="${UMBRAL_WEBHOOKS_PENDIENTES:-20}"
HORAS="${HORAS_MAX_SIN_COPIA:-26}"

salud_de() { # imprime el JSON de /api/health o nada
  local slug="$1"
  if [[ -n "$MODO_PRUEBA" ]]; then
    curl -fsS --max-time 10 "$PRUEBA_HEALTH_BASE/$slug" 2>/dev/null || true
  else
    curl -fsS --max-time 10 "https://$slug.$DOMINIO_BASE/api/health" 2>/dev/null || true
  fi
}

numero() { # $1 json, $2 clave dentro de "webhooks"
  printf '%s' "$1" | grep -o "\"webhooks\":{[^}]*}" | grep -o "\"$2\":[0-9]*" | grep -o '[0-9]*$' || echo 0
}

# Avisa en el cambio de estado. $1 clave, $2 ok|fallo, $3 descripción.
transicion() {
  local clave="$1" estado="$2" texto="$3"
  local f="$ESTADO_DIR/vigilar-$clave" previo="ok"
  [[ -f "$f" ]] && previo="$(cat "$f")"
  printf '%s' "$estado" >"$f"
  if [[ "$estado" == "fallo" && "$previo" != "fallo" ]]; then
    log "ALERTA $clave: $texto"
    enviar_correo "ALERTA Vocero: $texto" "$texto
Servidor: $(hostname) — $(date)
Revisa: sudo docker compose --project-name vocero-${clave%%:*} logs --tail 200" || true
  elif [[ "$estado" == "ok" && "$previo" == "fallo" ]]; then
    log "Recuperado $clave"
    enviar_correo "Recuperado Vocero: $clave" "Volvió a la normalidad: $clave ($(date))" || true
  fi
}

ahora="$(date +%s)"
while read -r slug; do
  [[ -n "$slug" ]] || continue
  json="$(salud_de "$slug")"
  if printf '%s' "$json" | grep -q '"ok":true'; then
    transicion "$slug:salud" ok ""
    agotados="$(numero "$json" agotados)"
    pendientes="$(numero "$json" pendientes)"
    if [[ "$agotados" -gt 0 ]]; then
      transicion "$slug:webhooks" fallo "$slug: $agotados webhook(s) de Meta agotaron los reintentos"
    else
      f="$ESTADO_DIR/vigilar-$slug-pendientes"
      previo_alto="$(cat "$f" 2>/dev/null || echo 0)"
      if [[ "$pendientes" -gt "$UMBRAL" ]]; then
        printf '1' >"$f"
        [[ "$previo_alto" == "1" ]] && transicion "$slug:webhooks" fallo "$slug: la cola de webhooks se atrasa ($pendientes pendientes)"
      else
        printf '0' >"$f"
        transicion "$slug:webhooks" ok ""
      fi
    fi
  else
    transicion "$slug:salud" fallo "$slug no contesta (https://$slug.$DOMINIO_BASE/api/health)"
  fi

  marca="$ESTADO_DIR/copia-$slug"
  if [[ -f "$marca" ]] && [[ $(( ahora - $(cut -d' ' -f1 "$marca") )) -le $(( HORAS * 3600 )) ]]; then
    transicion "$slug:copia" ok ""
  else
    transicion "$slug:copia" fallo "$slug lleva más de $HORAS h sin copia de seguridad"
  fi
done < <(listar_clinicas)
