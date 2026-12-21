#!/usr/bin/env bash
# fork: 104 — F4-03. Actualiza el fork en todas las clínicas:
#
#   sudo ops/actualizar.sh                 baja el código, construye y reinicia
#   sudo ops/actualizar.sh --solo-imagenes solo construye (lo usa preparar-servidor)
#   sudo ops/actualizar.sh --volver        vuelve a la versión anterior
#
# Las imágenes se etiquetan con el commit y `actual`; la que estaba queda como
# `anterior`. Las migraciones corren solas al arrancar el CRM. Si una clínica
# no contesta tras actualizar, el script se detiene y dice cómo volver.
# shellcheck source=ops/lib.sh
. "$(dirname "$0")/lib.sh"

[[ "$(id -u)" == "0" ]] || die "Córrelo como root (sudo)"
# Este script vive en el repo que va a actualizar: bash lee el archivo a
# medida que corre, y un `git reset` a mitad lo cambiaría bajo sus pies. Se
# corre desde una copia.
if [[ -z "${VOCERO_OPS_COPIA:-}" ]]; then
  copia="$(mktemp -d)"
  cp -r "$OPS_DIR"/. "$copia"/
  VOCERO_OPS_COPIA=1 exec "$copia/actualizar.sh" "$@"
fi
cargar_ops_env
modo="${1:-}"
codigo="$VOCERO_RAIZ/codigo"
# La plantilla, del código recién bajado (no de la copia temporal).
plantilla="$codigo/vocero-crm/ops/plantilla/docker-compose.yml"
[[ -f "$plantilla" ]] || plantilla="$OPS_DIR/plantilla/docker-compose.yml"

retag() { # $1 imagen, $2 desde, $3 hacia
  docker image inspect "$1:$2" >/dev/null 2>&1 && docker tag "$1:$2" "$1:$3"
}

reiniciar_clinicas() {
  local fallidas=()
  while read -r slug; do
    [[ -n "$slug" ]] || continue
    log "Reiniciando $slug…"
    cp "$plantilla" "$CLINICAS_DIR/$slug/docker-compose.yml"
    compose_clinica "$slug" up -d
    local listo=""
    for _ in $(seq 1 36); do
      if compose_clinica "$slug" exec -T app wget -qO- http://127.0.0.1:3000/api/health 2>/dev/null | grep -q '"ok":true'; then
        listo=1; break
      fi
      sleep 5
    done
    [[ -n "$listo" ]] || fallidas+=("$slug")
  done < <(listar_clinicas)
  if [[ ${#fallidas[@]} -gt 0 ]]; then
    enviar_correo "Vocero: la actualización dejó caídas ${fallidas[*]}" \
      "Tras actualizar, no contestan: ${fallidas[*]}. Para volver: sudo $OPS_DIR/actualizar.sh --volver" || true
    die "No contestan tras actualizar: ${fallidas[*]}. Para volver: sudo $0 --volver"
  fi
}

if [[ "$modo" == "--volver" ]]; then
  for img in vocero-fork-crm vocero-fork-nea; do
    docker image inspect "$img:anterior" >/dev/null 2>&1 || die "No hay versión anterior de $img"
    docker tag "$img:anterior" "$img:actual"
  done
  reiniciar_clinicas
  log "✓ De vuelta en la versión anterior"
  exit 0
fi

clonar_o_bajar() { # $1 repo, $2 carpeta
  if [[ -d "$2/.git" ]]; then
    git -C "$2" fetch --quiet origin "$RAMA" && git -C "$2" checkout --quiet "$RAMA" && git -C "$2" reset --quiet --hard "origin/$RAMA"
  else
    git clone --quiet --branch "$RAMA" "$1" "$2"
  fi
}
clonar_o_bajar "$REPO_CRM" "$codigo/vocero-crm"
clonar_o_bajar "$REPO_NEA" "$codigo/nea-agent"
sha_crm="$(git -C "$codigo/vocero-crm" rev-parse --short HEAD)"
sha_nea="$(git -C "$codigo/nea-agent" rev-parse --short HEAD)"

retag vocero-fork-crm actual anterior || true
retag vocero-fork-nea actual anterior || true
log "Construyendo CRM $sha_crm…"
docker build --quiet -t "vocero-fork-crm:$sha_crm" -t vocero-fork-crm:actual "$codigo/vocero-crm" >/dev/null
log "Construyendo Nea $sha_nea…"
docker build --quiet -t "vocero-fork-nea:$sha_nea" -t vocero-fork-nea:actual "$codigo/nea-agent" >/dev/null

[[ "$modo" == "--solo-imagenes" ]] && { log "✓ Imágenes listas (CRM $sha_crm, Nea $sha_nea)"; exit 0; }
reiniciar_clinicas
log "✓ Todas las clínicas en CRM $sha_crm / Nea $sha_nea"
