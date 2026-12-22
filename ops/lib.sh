#!/usr/bin/env bash
# fork: 104 — Utilidades comunes de los scripts de operación. Se carga con
#   . "$(dirname "$0")/lib.sh"
set -euo pipefail

VOCERO_RAIZ="${VOCERO_RAIZ:-/srv/vocero}"
# shellcheck disable=SC2034  # lo usan los scripts que cargan este archivo
OPS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLINICAS_DIR="$VOCERO_RAIZ/clinicas"
# shellcheck disable=SC2034
ESTADO_DIR="$VOCERO_RAIZ/estado"
# Modo prueba: no toca Docker (lo usan las pruebas de tests/ops).
MODO_PRUEBA="${VOCERO_OPS_MODO_PRUEBA:-}"

log() { printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

cargar_ops_env() {
  local f="${OPS_ENV:-$VOCERO_RAIZ/ops.env}"
  [[ -f "$f" ]] || die "No encuentro $f (copia ops/ops.env.example y complétalo)"
  # El archivo lleva secretos: solo el dueño debe poder leerlo.
  if [[ -z "$MODO_PRUEBA" ]] && [[ "$(stat -c '%a' "$f")" != "600" ]]; then
    die "$f debe tener permisos 600 (chmod 600 $f)"
  fi
  set -a
  # shellcheck disable=SC1090
  . "$f"
  set +a
  if grep -q 'REEMPLAZA_' "$f"; then
    log "AVISO: $f todavía tiene valores REEMPLAZA_… sin completar"
  fi
}

slug_valido() { [[ "$1" =~ ^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$ ]]; }

dir_clinica() {
  local slug="$1"
  slug_valido "$slug" || die "Slug no válido: «$slug» (minúsculas, números y guiones, 2–30)"
  echo "$CLINICAS_DIR/$slug"
}

listar_clinicas() {
  [[ -d "$CLINICAS_DIR" ]] || return 0
  find "$CLINICAS_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort
}

compose_clinica() {
  local slug="$1"; shift
  local dir; dir="$(dir_clinica "$slug")"
  docker compose --project-name "vocero-$slug" --project-directory "$dir" -f "$dir/docker-compose.yml" --env-file "$dir/.env" "$@"
}

# Correo por SMTP con curl (sin dependencias). Asunto y cuerpo.
enviar_correo() {
  local asunto="$1" cuerpo="$2"
  local msg; msg="$(mktemp)"
  {
    printf 'From: Vocero <%s>\r\n' "$SMTP_FROM"
    printf 'To: %s\r\n' "$ALERTA_EMAIL"
    printf 'Subject: =?UTF-8?B?%s?=\r\n' "$(printf '%s' "$asunto" | base64 -w0)"
    printf 'Date: %s\r\n' "$(date -R)"
    printf 'MIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n'
    printf '%s\r\n' "$cuerpo"
  } >"$msg"
  local opts=(--silent --show-error --max-time 30 --url "$SMTP_URL" --mail-from "$SMTP_FROM" --mail-rcpt "$ALERTA_EMAIL" --upload-file "$msg")
  [[ -n "${SMTP_USER:-}" ]] && opts+=(--user "$SMTP_USER:$SMTP_PASS")
  [[ "${SMTP_URL}" == smtp://* ]] && [[ -z "$MODO_PRUEBA" ]] && opts+=(--ssl-reqd)
  if ! curl "${opts[@]}"; then
    rm -f "$msg"
    log "No pude enviar el correo «$asunto»"
    return 1
  fi
  rm -f "$msg"
}
