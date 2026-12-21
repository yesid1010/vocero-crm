#!/usr/bin/env bash
# fork: 104 — F4-04. Copia de seguridad cifrada de una clínica o de todas:
#   ops/copia.sh [<slug>]      (sin slug: todas; el cron la corre a las 3 a. m.)
#
# Por clínica: pg_dump (formato custom) + /data (adjuntos, logo) en un .tar,
# con un sha256 de cada pieza, cifrado con age para AGE_RECIPIENT ANTES de
# salir del servidor, y subido a Backblaze B2:
#   b2:<bucket>/<slug>/<slug>-AAAAMMDD-HHMMSS.tar.age
# Borra en B2 las de más de RETENCION_DIAS. Deja la marca de la última copia
# buena para ops/vigilar.sh. Una clínica que falla no frena a las demás; al
# final, si alguna falló, avisa por correo y sale con 1.
# shellcheck source=ops/lib.sh
. "$(dirname "$0")/lib.sh"

cargar_ops_env
command -v age >/dev/null || die "Falta age (apt install age)"
command -v rclone >/dev/null || die "Falta rclone (apt install rclone)"
[[ "${AGE_RECIPIENT:-}" == age1* ]] || die "AGE_RECIPIENT no es una llave pública de age (age1…)"

# Destino: B2 por variables de entorno (sin archivo de configuración de rclone).
# DESTINO_LOCAL (solo pruebas) usa una carpeta local en su lugar.
if [[ -n "${DESTINO_LOCAL:-}" ]]; then
  export RCLONE_CONFIG_DESTINO_TYPE=local
  destino="destino:$DESTINO_LOCAL"
else
  export RCLONE_CONFIG_DESTINO_TYPE=b2
  export RCLONE_CONFIG_DESTINO_ACCOUNT="$B2_ACCOUNT_ID"
  export RCLONE_CONFIG_DESTINO_KEY="$B2_APPLICATION_KEY"
  # Sin esto rclone «borra» en B2 ocultando versiones que siguen cobrando.
  export RCLONE_CONFIG_DESTINO_HARD_DELETE=true
  destino="destino:$B2_BUCKET"
fi

volcar_base() { # $1 slug, $2 archivo
  if [[ -n "$MODO_PRUEBA" ]]; then
    pg_dump --format=custom --no-owner --dbname="$PRUEBA_DATABASE_URL" >"$2"
  else
    compose_clinica "$1" exec -T postgres pg_dump -U postgres --format=custom --no-owner vocero >"$2"
  fi
}

volcar_datos() { # $1 slug, $2 archivo .tar
  if [[ -n "$MODO_PRUEBA" ]]; then
    tar -C "$PRUEBA_DATA_DIR" -cf "$2" .
  else
    compose_clinica "$1" exec -T app tar -C /data -cf - . >"$2"
  fi
}

copiar_una() {
  local slug="$1"
  local ts; ts="$(date -u +%Y%m%d-%H%M%S)"
  local tmp; tmp="$(mktemp -d)"
  # shellcheck disable=SC2064
  trap "rm -rf '$tmp'" RETURN
  local nombre="$slug-$ts"
  mkdir -p "$tmp/$nombre"
  volcar_base "$slug" "$tmp/$nombre/base.dump"
  volcar_datos "$slug" "$tmp/$nombre/datos.tar"
  # Un volcado vacío es un fallo, no una copia.
  [[ -s "$tmp/$nombre/base.dump" ]] || { log "$slug: el volcado de la base salió vacío"; return 1; }
  (cd "$tmp/$nombre" && sha256sum base.dump datos.tar >SHA256SUMS)
  printf 'clinica=%s\nfecha_utc=%s\n' "$slug" "$ts" >"$tmp/$nombre/INFO"
  tar -C "$tmp" -cf - "$nombre" | age --encrypt --recipient "$AGE_RECIPIENT" --output "$tmp/$nombre.tar.age"
  rclone copyto --quiet "$tmp/$nombre.tar.age" "$destino/$slug/$nombre.tar.age"
  # Retención: lo de más de RETENCION_DIAS días (nunca la copia recién subida).
  rclone delete --quiet --min-age "${RETENCION_DIAS:-30}d" --include "$slug-*.tar.age" "$destino/$slug" || true
  mkdir -p "$ESTADO_DIR"
  printf '%s %s\n' "$(date +%s)" "$nombre" >"$ESTADO_DIR/copia-$slug"
  log "$slug: copia subida ($nombre.tar.age, $(du -h "$tmp/$nombre.tar.age" | cut -f1))"
}

if [[ $# -ge 1 ]]; then
  dir_clinica "$1" >/dev/null
  clinicas=("$1")
else
  mapfile -t clinicas < <(listar_clinicas)
fi
[[ ${#clinicas[@]} -gt 0 ]] || { log "No hay clínicas"; exit 0; }

fallidas=()
for slug in "${clinicas[@]}"; do
  if ! (copiar_una "$slug"); then
    fallidas+=("$slug")
    log "$slug: LA COPIA FALLÓ"
  fi
done

if [[ ${#fallidas[@]} -gt 0 ]]; then
  enviar_correo "Vocero: falló la copia de ${fallidas[*]}" \
    "La copia de seguridad de estas clínicas falló: ${fallidas[*]}.
Revisa en el servidor: sudo $OPS_DIR/copia.sh ${fallidas[0]}" || true
  exit 1
fi
