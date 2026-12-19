-- =====================================================================
-- Pruebas del aviso por correo de solicitudes (025). Correr después de 11.
-- =====================================================================

\pset pager off
set client_min_messages = notice;

reset role;
-- En las pruebas el director general es «Gerencia Admin»
update configuracion set valor = jsonb_set(valor, '{destinatarios}', jsonb_build_array(prueba.id('Gerencia Admin'))) where clave = 'avisos_solicitudes';
delete from net.pedidos;
update configuracion set valor = '{"activo": true}' where clave = 'modulo_solicitudes';

\echo '--- Configuración inicial'
select prueba.ok((select (valor ->> 'activo')::boolean and valor ->> 'url' like 'https://%github.io/intranet-caminos/' from configuracion where clave = 'avisos_solicitudes'), 'avisos encendidos y con la dirección de la intranet');
select prueba.ok((select count(*) from vault.secrets where name in ('avisos_clave', 'avisos_url')) = 2 and (select char_length(secret) from vault.secrets where name = 'avisos_clave') = 64, 'la migración crea la clave interna (64 caracteres) y la dirección de la función');

\echo '--- Cada solicitud pide el aviso'
select prueba.como('Colab Ventas');
insert into solicitudes (persona_id, tipo, desde, hasta, motivo) values (auth.uid(), 'permiso', current_date + 5, current_date + 5, 'Cita médica');
reset role;
select prueba.ok((select count(*) from net.pedidos where url like '%/functions/v1/avisar-solicitud') = 1, 'al crear la solicitud se llama a la función de aviso');
select prueba.ok((select body ->> 'solicitud_id' = (select max(id)::text from solicitudes) and headers ->> 'x-aviso-clave' = (select secret from vault.secrets where name = 'avisos_clave') from net.pedidos order by id desc limit 1), 'con el número de la solicitud y la clave interna');
update configuracion set valor = jsonb_set(valor, '{activo}', 'false') where clave = 'avisos_solicitudes';
select prueba.como('Colab Ventas');
insert into solicitudes (persona_id, tipo, desde, hasta) values (auth.uid(), 'vacaciones', current_date + 40, current_date + 44);
reset role;
select prueba.ok((select count(*) from net.pedidos) = 1, 'apagado, no se pide aviso');
update configuracion set valor = jsonb_set(valor, '{activo}', 'true') where clave = 'avisos_solicitudes';
update vault.secrets set name = 'avisos_url_x' where name = 'avisos_url';
select prueba.como('Colab Ventas');
select prueba.ok(prueba.filas($$insert into solicitudes (persona_id, tipo, desde, hasta) values (auth.uid(), 'vacaciones', current_date + 50, current_date + 51)$$) = 1, 'si falta la configuración del aviso, la solicitud se guarda igual');
reset role;
update vault.secrets set name = 'avisos_url' where name = 'avisos_url_x';

\echo '--- Correo de salida'
select prueba.como('Gerencia Admin');
select prueba.ok(not (estado_correo_salida() ->> 'configurado')::boolean, 'sin configurar, la intranet lo dice');
select prueba.falla($$select guardar_correo_salida('intranet@agenciacaminos.com.co', 'corta', '')$$, 'la contraseña de aplicación debe tener 16 letras');
select prueba.falla($$select guardar_correo_salida('no-es-correo', 'abcd efgh ijkl mnop', '')$$, 'la cuenta debe ser un correo');
select guardar_correo_salida('intranet@agenciacaminos.com.co', 'abcd efgh ijkl mnop', 'Intranet Caminos');
select prueba.ok((estado_correo_salida() ->> 'configurado')::boolean and estado_correo_salida() ->> 'usuario' = 'intranet@agenciacaminos.com.co', 'la administración guarda la cuenta (los espacios de la clave no cuentan)');
select prueba.ok(not (estado_correo_salida() ? 'clave'), 'la intranet nunca recibe la clave');
select prueba.falla($$select correo_salida()$$, 'un usuario no puede leer la clave guardada');
select prueba.falla($$select aviso_clave_ok('x')$$, 'ni probar la clave interna');
select prueba.falla($$select * from vault.secrets$$, 'ni leer la bóveda');
select prueba.como('Directora Bogotá');
select prueba.falla($$select guardar_correo_salida('otro@agenciacaminos.com.co', 'abcdefghijklmnop', '')$$, 'quien no es administración no cambia el correo de salida');
select prueba.falla($$select estado_correo_salida()$$, 'ni lo consulta');
select prueba.como('Colab Ventas');
select prueba.ok(prueba.filas($$update configuracion set valor = '{"activo": false}' where clave = 'avisos_solicitudes'$$) = 0, 'un colaborador no apaga los avisos');
reset role;
select prueba.ok((select correo_salida() ->> 'clave') = 'abcdefghijklmnop', 'el servidor sí lee la cuenta guardada');
select prueba.ok(aviso_clave_ok((select secret from vault.secrets where name = 'avisos_clave')) and not aviso_clave_ok('otra') and not aviso_clave_ok(''), 'la clave interna se valida');

\echo '--- Registro de envíos'
insert into avisos_correo (solicitud_id, destinatarios, ok) values ((select max(id) from solicitudes), array['director@prueba.co'], true);
select prueba.como('Colab Ventas');
select prueba.ok(prueba.cuenta($$select 1 from avisos_correo$$) = 0, 'un colaborador no ve el registro de avisos');
select prueba.falla($$insert into avisos_correo (destinatarios, ok) values ('{}', true)$$, 'ni escribe en él');
select prueba.como('Gerencia Admin');
select prueba.ok(prueba.cuenta($$select 1 from avisos_correo$$) = 1, 'la gerencia ve el registro');
