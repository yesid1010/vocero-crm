#!/usr/bin/env bash
# fork: 104 — F4-04. Restaura una copia de una clínica.
#
#   ops/restaurar.sh <slug> --identidad <clave-age.txt> [--archivo <nombre>] [--verificar]
#
#   --identidad  la llave PRIVADA de age (la que guardas fuera del servidor).
#                Cópiala al servidor solo para restaurar y bórrala después.
#   --archivo    una copia concreta (p. ej. sonrisas-20270105-080000.tar.age);
#                sin él, la más reciente.
#   --verificar  NO toca la clínica: restaura en un Postgres temporal, cuenta
#                filas y lo borra. Es el simulacro mensual (F4-04).
#
# Sin --verificar, REEMPLAZA la base y los adjuntos de la clínica (pide
# escribir el slug para confirmar). Antes de reemplazar, saca una copia de lo
# que hay ahora.
# shellcheck source=ops/lib.sh
. "$(dirname "$0")/lib.sh"

slug=""; identidad=""; archivo=""; verificar=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --identidad) identidad="$2"; shift 2 ;;
    --archivo) archivo="$2"; shift 2 ;;
    --verificar) verificar=1; shift ;;
    -*) die "Opción desconocida: $1" ;;
    *) slug="$1"; shift ;;
  esac
done
[[ -n "$slug" && -n "$identidad" ]] || die "Uso: $0 <slug> --identidad <clave-age.txt> [--archivo <nombre>] [--verificar]"
[[ -f "$identidad" ]] || die "No encuentro la llave $identidad"
slug_valido "$slug" || die "Slug no válido: $slug"
cargar_ops_env

if [[ -n "${DESTINO_LOCAL:-}" ]]; then
  export RCLONE_CONFIG_DESTINO_TYPE=local
  destino="destino:$DESTINO_LOCAL"
else
  export RCLONE_CONFIG_DESTINO_TYPE=b2
  export RCLONE_CONFIG_DESTINO_ACCOUNT="$B2_ACCOUNT_ID"
  export RCLONE_CONFIG_DESTINO_KEY="$B2_APPLICATION_KEY"
  destino="destino:$B2_BUCKET"
fi

if [[ -z "$archivo" ]]; then
  archivo="$(rclone lsf --include "$slug-*.tar.age" "$destino/$slug" | sort | tail -n 1)"
  [[ -n "$archivo" ]] || die "No hay copias de $slug en el destino"
fi
log "Copia: $archivo"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
rclone copyto --quiet "$destino/$slug/$archivo" "$tmp/copia.tar.age"
age --decrypt --identity "$identidad" --output "$tmp/copia.tar" "$tmp/copia.tar.age" || die "No se pudo descifrar: ¿es la llave correcta?"
tar -C "$tmp" -xf "$tmp/copia.tar"
carpeta="$(find "$tmp" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
[[ -f "$carpeta/SHA256SUMS" ]] || die "La copia no trae SHA256SUMS"
(cd "$carpeta" && sha256sum --quiet -c SHA256SUMS) || die "La copia está dañada (sha256 no coincide)"
grep -q "^clinica=$slug$" "$carpeta/INFO" || die "Esa copia es de otra clínica ($(cat "$carpeta/INFO"))"
log "Integridad verificada"

CONTEO="select 'organizaciones', count(*) from organization union all select 'contactos', count(*) from contact union all select 'conversaciones', count(*) from conversation union all select 'mensajes', count(*) from message union all select 'citas', count(*) from booking"

if [[ -n "$verificar" ]]; then
  if [[ -n "$MODO_PRUEBA" ]]; then
    url="$PRUEBA_DATABASE_URL_DESTINO"
    pg_restore --no-owner --exit-on-error --dbname="$url" "$carpeta/base.dump"
    psql --no-psqlrc -At -F ': ' --dbname="$url" -c "$CONTEO"
  else
    nombre="vocero-verifica-$slug-$$"
    docker run -d --rm --name "$nombre" -e POSTGRES_PASSWORD=verifica -e POSTGRES_DB=vocero postgres:16-alpine >/dev/null
    trap 'docker rm -f "$nombre" >/dev/null 2>&1; rm -rf "$tmp"' EXIT
    for _ in $(seq 1 30); do docker exec "$nombre" pg_isready -U postgres -d vocero >/dev/null 2>&1 && break; sleep 2; done
    docker exec -i "$nombre" pg_restore -U postgres --no-owner --exit-on-error -d vocero <"$carpeta/base.dump"
    docker exec "$nombre" psql -U postgres -d vocero -At -F ': ' -c "$CONTEO"
  fi
  bytes="$(tar -tvf "$carpeta/datos.tar" | awk '{s+=$3} END {print s+0}')"
  log "Adjuntos en la copia: $(tar -tf "$carpeta/datos.tar" | grep -vc '/$') archivo(s), $bytes bytes"
  log "✓ Simulacro OK: la copia $archivo se restaura completa"
  exit 0
fi

# Restauración REAL.
if [[ -z "$MODO_PRUEBA" ]]; then
  read -r -p "Esto REEMPLAZA la base y los adjuntos de «$slug». Escribe el slug para seguir: " ok
  [[ "$ok" == "$slug" ]] || die "Cancelado"
  log "Copia de seguridad de lo que hay ahora, por si acaso…"
  "$OPS_DIR/copia.sh" "$slug" || die "No pude sacar la copia previa: no restauro"
  compose_clinica "$slug" stop app nea
  compose_clinica "$slug" exec -T postgres pg_restore -U postgres --clean --if-exists --no-owner --exit-on-error -d vocero <"$carpeta/base.dump"
  compose_clinica "$slug" run --rm --no-deps -T --entrypoint sh app -c 'find /data -mindepth 1 -delete && tar -C /data -xf -' <"$carpeta/datos.tar"
  compose_clinica "$slug" start app nea
  compose_clinica "$slug" exec -T postgres psql -U postgres -d vocero -At -F ': ' -c "$CONTEO"
else
  pg_restore --clean --if-exists --no-owner --exit-on-error --dbname="$PRUEBA_DATABASE_URL_DESTINO" "$carpeta/base.dump"
  find "$PRUEBA_DATA_DIR_DESTINO" -mindepth 1 -delete
  tar -C "$PRUEBA_DATA_DIR_DESTINO" -xf "$carpeta/datos.tar"
  psql --no-psqlrc -At -F ': ' --dbname="$PRUEBA_DATABASE_URL_DESTINO" -c "$CONTEO"
fi
log "✓ $slug restaurada desde $archivo"
