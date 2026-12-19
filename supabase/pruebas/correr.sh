#!/usr/bin/env bash
# Corre las pruebas de permisos en un Postgres local (base nueva cada vez).
#   PGHOST=… PGPORT=… PGUSER=postgres bash supabase/pruebas/correr.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
BASE="${BASE:-prueba_intranet}"
dropdb --if-exists "$BASE" >/dev/null
createdb "$BASE"
correr() { psql -q -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$1" 2>&1 \
  | sed -n 's/^.*NOTICE:  //p; /^--- /p; /^===/p; /ERROR/p'; }
correr supabase/pruebas/00_simular_supabase.sql
for f in supabase/migrations/*.sql; do correr "$f"; done
correr supabase/pruebas/01_permisos.sql
correr supabase/pruebas/02_aprobaciones.sql
correr supabase/pruebas/03_grupos.sql
correr supabase/pruebas/04_conciliacion.sql
correr supabase/pruebas/05_rotacion.sql
correr supabase/pruebas/06_informes_gestion.sql
correr supabase/pruebas/07_extranet.sql
correr supabase/pruebas/08_cuentas_cobro.sql
correr supabase/pruebas/09_ajustes_jornada.sql
correr supabase/pruebas/10_viaticos.sql
correr supabase/pruebas/11_informe_tarjeta.sql
correr supabase/pruebas/12_avisos_solicitudes.sql
correr supabase/pruebas/13_permisos_horas.sql
