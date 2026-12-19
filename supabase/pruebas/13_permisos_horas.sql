-- =====================================================================
-- Pruebas de los permisos por horas (026). Correr después de 12.
-- =====================================================================

\pset pager off
set client_min_messages = notice;

reset role;
insert into solicitudes (persona_id, tipo, desde, hasta, hora_desde, hora_hasta, estado, revisado_por, revisado_en)
values (prueba.id('Colab Ventas'), 'permiso', '2031-03-03', '2031-03-04', '15:00', '17:00', 'aprobada', prueba.id('Gerencia Admin'), now()),
       (prueba.id('Colab Ventas'), 'permiso', '2031-03-05', '2031-03-05', '07:00', '09:00', 'pendiente', null, null),
       (prueba.id('Colab Otra Sede'), 'permiso', '2031-03-03', '2031-03-03', '10:00', '11:00', 'aprobada', prueba.id('Gerencia Admin'), now());

\echo '--- Permisos por horas'
select prueba.como('Colab Ventas');
select prueba.ok(prueba.cuenta($$select 1 from permisos_horas('2031-03-01', '2031-03-31')$$) = 2, 'trae un renglón por cada día del permiso aprobado (2 días)');
select prueba.ok((select hora_desde = '15:00' and hora_hasta = '17:00' from permisos_horas('2031-03-04', '2031-03-04')), 'con sus horas');
select prueba.ok(prueba.cuenta($$select 1 from permisos_horas('2031-03-05', '2031-03-05')$$) = 0, 'no trae permisos pendientes');
select prueba.ok(prueba.cuenta($$select 1 from ausencias_aprobadas('2031-03-01', '2031-03-31') where persona_id = auth.uid()$$) = 0, 'los permisos por horas no se cuentan como ausencia de día completo');
select prueba.como('Colab Operaciones');
select prueba.ok(prueba.cuenta($$select 1 from permisos_horas('2031-03-01', '2031-03-31')$$) = 0, 'un colaborador no ve permisos de otros');
select prueba.como('Directora Bogotá');
select prueba.ok(prueba.cuenta($$select 1 from permisos_horas('2031-03-01', '2031-03-31')$$) = 2, 'la directora ve los de su sede y no los de otra');
select prueba.como('Gerencia Admin');
select prueba.ok(prueba.cuenta($$select 1 from permisos_horas('2031-03-01', '2031-03-31')$$) = 3, 'la gerencia ve todos');
