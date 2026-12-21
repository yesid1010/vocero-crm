#!/usr/bin/env bash
# fork: 104 — Pruebas de los scripts de operación (F4-03..F4-05), sin Docker:
# alta de clínica, copia cifrada → restauración (simulacro y real) contra
# Postgres de verdad, retención, llave equivocada, copia alterada y alertas por
# correo con un buzón SMTP local.
#
#   TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/vocero pnpm test:ops
#
# Necesita: bash, age, rclone, curl, pg_dump/pg_restore/psql, python3, openssl.
set -euo pipefail
RAIZ_REPO="$(cd "$(dirname "$0")/../.." && pwd)"
OPS="$RAIZ_REPO/ops"
: "${TEST_DATABASE_URL:?Falta TEST_DATABASE_URL (una base con el esquema de Vocero, p. ej. la de test:db)}"
BASE_SERVIDOR="${TEST_DATABASE_URL%/*}"

T="$(mktemp -d)"
PIDS=()
limpiar() {
  for p in "${PIDS[@]:-}"; do
    if [[ -n "$p" ]]; then kill "$p" 2>/dev/null || true; fi
  done
  for db in ops_origen ops_destino ops_destino2; do psql -q "$BASE_SERVIDOR/postgres" -c "drop database if exists $db" >/dev/null 2>&1 || true; done
  rm -rf "$T"
}
trap limpiar EXIT

ok=0; fallo=0
check() { # nombre, comando…
  local nombre="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "  OK  $nombre"; ok=$((ok+1)); else echo "  FAIL $nombre"; fallo=$((fallo+1)); fi
}
no() { ! "$@"; }

export VOCERO_OPS_MODO_PRUEBA=1 VOCERO_RAIZ="$T/srv" OPS_ENV="$T/ops.env"
age-keygen -o "$T/clave.txt" 2>/dev/null
PUB="$(grep -o 'age1[0-9a-z]*' "$T/clave.txt")"
PUERTO_SMTP=$((20000 + RANDOM % 20000)); PUERTO_HTTP=$((PUERTO_SMTP + 1))
cat >"$OPS_ENV" <<ENV
DOMINIO_BASE=clinicas.prueba.test
CORREO_ACME=ops@prueba.test
AGE_RECIPIENT=$PUB
RETENCION_DIAS=30
ALERTA_EMAIL=yo@prueba.test
SMTP_URL=smtp://127.0.0.1:$PUERTO_SMTP
SMTP_USER=
SMTP_PASS=
SMTP_FROM=vocero@prueba.test
UMBRAL_WEBHOOKS_PENDIENTES=20
HORAS_MAX_SIN_COPIA=26
DESTINO_LOCAL=$T/b2
ENV

echo "== Alta de clínica =="
"$OPS/nueva-clinica.sh" sonrisas "Clínica Sonrisas" >"$T/alta.txt" 2>&1
"$OPS/nueva-clinica.sh" dental-kennedy >/dev/null 2>&1
E="$VOCERO_RAIZ/clinicas/sonrisas/.env"
check ".env creado con permisos 600" test "$(stat -c %a "$E")" = 600
for k in SLUG APP_BASE_URL POSTGRES_PASSWORD BETTER_AUTH_SECRET ENCRYPTION_KEY META_WEBHOOK_VERIFY_TOKEN BOT_API_KEY AGENDA AGENDA_PRO RECORDATORIOS; do
  check ".env trae $k" grep -q "^$k=." "$E"
done
check "ENCRYPTION_KEY son 32 bytes en base64" test "$(grep '^ENCRYPTION_KEY=' "$E" | cut -d= -f2- | base64 -d | wc -c)" = 32
check "APP_BASE_URL es el subdominio con https" grep -q '^APP_BASE_URL=https://sonrisas.clinicas.prueba.test$' "$E"
check "dos clínicas no comparten secretos" no grep -qxF "$(grep '^BETTER_AUTH_SECRET=' "$E")" "$VOCERO_RAIZ/clinicas/dental-kennedy/.env"
check "Caddy: el subdominio apunta al alias de la clínica" grep -q 'reverse_proxy sonrisas-app:3000' "$VOCERO_RAIZ/servidor/clinicas/sonrisas.caddy"
check "imprime la URL del webhook de Meta con el token" grep -q "api/webhooks/wa/$(grep '^META_WEBHOOK_VERIFY_TOKEN=' "$E" | cut -d= -f2)" "$T/alta.txt"
check "no pisa una clínica que ya existe" no "$OPS/nueva-clinica.sh" sonrisas
check "rechaza un slug inválido" no "$OPS/nueva-clinica.sh" "Mala_Clinica"
check "rechaza un slug que escapa de la carpeta" no "$OPS/nueva-clinica.sh" "../otra"
check "docker compose acepta la clínica generada" docker compose --project-directory "$VOCERO_RAIZ/clinicas/sonrisas" -f "$VOCERO_RAIZ/clinicas/sonrisas/docker-compose.yml" --env-file "$E" config --quiet
check "docker compose acepta el Caddy compartido" docker compose -f "$OPS/servidor/docker-compose.yml" --env-file "$OPS_ENV" config --quiet

echo "== Copia cifrada =="
psql -q "$BASE_SERVIDOR/postgres" -c "drop database if exists ops_origen" -c "create database ops_origen template ${TEST_DATABASE_URL##*/}" >/dev/null 2>&1 \
  || { pg_dump --no-owner "$TEST_DATABASE_URL" >"$T/esquema.sql"; psql -q "$BASE_SERVIDOR/postgres" -c "create database ops_origen" >/dev/null; psql -q "$BASE_SERVIDOR/ops_origen" -f "$T/esquema.sql" >/dev/null; }
psql -q "$BASE_SERVIDOR/ops_origen" -c "insert into organization (id, name) values ('org_ops_prueba', 'Clínica Sonrisas Ops')" >/dev/null
mkdir -p "$T/data/media/logos"; echo "logo-png" >"$T/data/media/logos/logo.png"; head -c 20000 /dev/urandom >"$T/data/media/adjunto.bin"
export PRUEBA_DATABASE_URL="$BASE_SERVIDOR/ops_origen" PRUEBA_DATA_DIR="$T/data"
mkdir -p "$T/b2/sonrisas"
touch "$T/b2/sonrisas/sonrisas-20200101-030000.tar.age"; touch -d '40 days ago' "$T/b2/sonrisas/sonrisas-20200101-030000.tar.age"
touch "$T/b2/sonrisas/sonrisas-20200102-030000.tar.age"; touch -d '5 days ago' "$T/b2/sonrisas/sonrisas-20200102-030000.tar.age"
check "la copia de sonrisas sale bien" "$OPS/copia.sh" sonrisas
NUEVA="$(find "$T/b2/sonrisas" -name 'sonrisas-*.tar.age' ! -name '*2020*' -printf '%f\n' | head -n 1)"
check "queda subida con nombre <slug>-AAAAMMDD-HHMMSS.tar.age" test -n "$NUEVA"
check "va cifrada (age), no en claro" grep -q 'age-encryption.org' "$T/b2/sonrisas/$NUEVA"
check "no se lee el contenido sin la llave" no grep -qa 'Clínica Sonrisas Ops' "$T/b2/sonrisas/$NUEVA"
check "retención: borra la de 40 días" test ! -e "$T/b2/sonrisas/sonrisas-20200101-030000.tar.age"
check "retención: conserva la de 5 días" test -e "$T/b2/sonrisas/sonrisas-20200102-030000.tar.age"
check "deja la marca de la última copia buena" test -s "$VOCERO_RAIZ/estado/copia-sonrisas"
rm -f "$T/b2/sonrisas/sonrisas-20200102-030000.tar.age"

echo "== Restauración =="
psql -q "$BASE_SERVIDOR/postgres" -c "create database ops_destino" -c "create database ops_destino2" >/dev/null
export PRUEBA_DATABASE_URL_DESTINO="$BASE_SERVIDOR/ops_destino"
"$OPS/restaurar.sh" sonrisas --identidad "$T/clave.txt" --verificar >"$T/verifica.txt" 2>&1 && v=0 || v=1
check "simulacro: restaura la última copia y la verifica" test "$v" = 0
conteo() { psql -At -F ': ' "$1" -c "select 'organizaciones', count(*) from organization union all select 'contactos', count(*) from contact union all select 'conversaciones', count(*) from conversation union all select 'mensajes', count(*) from message union all select 'citas', count(*) from booking"; }
conteo "$BASE_SERVIDOR/ops_origen" >"$T/c-origen.txt"
check "simulacro: los conteos coinciden con el origen" diff <(grep -E '^(organizaciones|contactos|conversaciones|mensajes|citas):' "$T/verifica.txt") "$T/c-origen.txt"
mkdir -p "$T/data2"; echo basura >"$T/data2/viejo.txt"
export PRUEBA_DATABASE_URL_DESTINO="$BASE_SERVIDOR/ops_destino2" PRUEBA_DATA_DIR_DESTINO="$T/data2"
check "restauración real: base y adjuntos" "$OPS/restaurar.sh" sonrisas --identidad "$T/clave.txt"
check "la organización vuelve" test "$(psql -At "$BASE_SERVIDOR/ops_destino2" -c "select name from organization where id='org_ops_prueba'")" = "Clínica Sonrisas Ops"
check "los adjuntos vuelven idénticos (y lo viejo se va)" diff -r "$T/data" "$T/data2"
age-keygen -o "$T/otra.txt" 2>/dev/null
check "con otra llave no se puede restaurar" no "$OPS/restaurar.sh" sonrisas --identidad "$T/otra.txt" --verificar
cp "$T/b2/sonrisas/$NUEVA" "$T/b2/sonrisas/sonrisas-29990101-000000.tar.age"
printf 'x' | dd of="$T/b2/sonrisas/sonrisas-29990101-000000.tar.age" bs=1 seek=300 conv=notrunc 2>/dev/null
check "una copia alterada se rechaza" no "$OPS/restaurar.sh" sonrisas --identidad "$T/clave.txt" --verificar --archivo sonrisas-29990101-000000.tar.age
mkdir -p "$T/b2/dental-kennedy"; cp "$T/b2/sonrisas/$NUEVA" "$T/b2/dental-kennedy/dental-kennedy-20990101-000000.tar.age"
check "una copia de otra clínica se rechaza" no "$OPS/restaurar.sh" dental-kennedy --identidad "$T/clave.txt" --verificar
rm -f "$T/b2/sonrisas/sonrisas-29990101-000000.tar.age"

echo "== Alertas por correo =="
python3 "$RAIZ_REPO/tests/ops/smtp_sink.py" "$PUERTO_SMTP" "$T/buzon" & PIDS+=($!)
mkdir -p "$T/salud"
python3 -m http.server "$PUERTO_HTTP" --bind 127.0.0.1 --directory "$T/salud" >/dev/null 2>&1 & PIDS+=($!)
export PRUEBA_HEALTH_BASE="http://127.0.0.1:$PUERTO_HTTP"
sleep 1
correos() { find "$T/buzon" -name '*.eml' 2>/dev/null | wc -l; }
ultimo_correo() { find "$T/buzon" -name '*.eml' -printf '%f\n' | sort | tail -n 1; }
asunto_ultimo() { grep -h '^Subject:' "$T/buzon/$(ultimo_correo)" | sed 's/^Subject: =?UTF-8?B?\(.*\)?=\r\?$/\1/' | base64 -d; }
sano='{"ok":true,"webhooks":{"pendientes":0,"agotados":0}}'
echo "$sano" >"$T/salud/sonrisas"; echo "$sano" >"$T/salud/dental-kennedy"
"$OPS/copia.sh" dental-kennedy >/dev/null 2>&1 || true
"$OPS/vigilar.sh" 2>/dev/null
check "todo sano: ningún correo" test "$(correos)" = 0
rm "$T/salud/sonrisas"
"$OPS/vigilar.sh" 2>/dev/null
check "se cae una clínica: llega UNA alerta" test "$(correos)" = 1
check "…que dice cuál" grep -q "sonrisas no contesta" <(asunto_ultimo)
"$OPS/vigilar.sh" 2>/dev/null
check "sigue caída: no repite el correo" test "$(correos)" = 1
echo "$sano" >"$T/salud/sonrisas"
"$OPS/vigilar.sh" 2>/dev/null
check "vuelve: llega «Recuperado»" grep -q "Recuperado" <(asunto_ultimo)
echo '{"ok":true,"webhooks":{"pendientes":0,"agotados":3}}' >"$T/salud/dental-kennedy"
"$OPS/vigilar.sh" 2>/dev/null
check "webhooks agotados: alerta" grep -q "agotaron los reintentos" <(asunto_ultimo)
echo "$sano" >"$T/salud/dental-kennedy"; "$OPS/vigilar.sh" 2>/dev/null
n0="$(correos)"
echo '{"ok":true,"webhooks":{"pendientes":57,"agotados":0}}' >"$T/salud/dental-kennedy"
"$OPS/vigilar.sh" 2>/dev/null
check "cola alta una vez: todavía no alerta" test "$(correos)" = "$n0"
"$OPS/vigilar.sh" 2>/dev/null
check "cola alta dos veces seguidas: alerta" grep -q "se atrasa (57 pendientes)" <(asunto_ultimo)
echo "$sano" >"$T/salud/dental-kennedy"
echo "$(( $(date +%s) - 30*3600 )) vieja" >"$VOCERO_RAIZ/estado/copia-sonrisas"
"$OPS/vigilar.sh" 2>/dev/null
check "sin copia en más de 26 h: alerta" grep -rqa "sin copia de seguridad" "$T/buzon"

echo
echo "$ok OK, $fallo FAIL"
[[ "$fallo" == 0 ]]
