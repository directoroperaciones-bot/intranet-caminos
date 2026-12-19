-- =====================================================================
-- 026 · Permisos por horas en el control de asistencia
--
-- ausencias_aprobadas() solo trae ausencias de día completo. Los permisos
-- aprobados por horas (hora_desde / hora_hasta) los trae esta función, un
-- renglón por día, para que la intranet corra la entrada o la salida
-- esperadas (o amplíe el almuerzo si el permiso cae a mitad de jornada) y
-- no cuente como llegada tarde o salida antes lo que estaba autorizado.
-- Mismas reglas de visibilidad que ausencias_aprobadas.
-- =====================================================================

create function permisos_horas(p_desde date, p_hasta date)
returns table (persona_id uuid, fecha date, hora_desde time, hora_hasta time, solicitud_id bigint)
language sql stable security definer set search_path = public as $$
  select s.persona_id, d::date, s.hora_desde, s.hora_hasta, s.id
  from solicitudes s
  cross join lateral generate_series(greatest(s.desde, p_desde)::timestamp, least(s.hasta, p_hasta)::timestamp, interval '1 day') d
  where s.estado = 'aprobada'
    and s.hora_desde is not null
    and s.desde <= p_hasta and s.hasta >= p_desde
    and (s.persona_id = auth.uid() or lidera_sede(sede_de(s.persona_id)))
$$;

revoke all on function permisos_horas(date, date) from public, anon;
grant execute on function permisos_horas(date, date) to authenticated;
