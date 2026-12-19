-- =====================================================================
-- 025 · Aviso por correo de cada solicitud nueva
--
-- Cuando alguien pide vacaciones, un permiso o reporta una incapacidad,
-- la base llama (pg_net, después de guardar) a la Edge Function
-- «avisar-solicitud», que envía un correo a los destinatarios configurados
-- con los datos y un botón para entrar a la intranet y aprobar.
--
-- - Destinatarios y encendido: configuracion.avisos_solicitudes
--   {activo, destinatarios: [perfil_id], url}. Por defecto, el director
--   general (director@agenciacaminos.com.co). Lo cambia la gerencia.
-- - Correo de salida (cuenta de Google Workspace + contraseña de aplicación):
--   lo guarda la administración desde la intranet en la bóveda (vault);
--   nunca queda en el código ni a la vista. La función también acepta los
--   secretos SMTP_USUARIO / SMTP_CLAVE de Edge Functions si existen.
-- - La función solo atiende llamadas que traen la clave interna
--   (vault: avisos_clave), que genera esta migración.
-- - Cada envío queda en avisos_correo (lo lee la gerencia).
-- - Si algo falla al avisar, la solicitud se guarda igual.
-- =====================================================================

-- Configuración inicial
insert into configuracion (clave, valor)
select 'avisos_solicitudes', jsonb_build_object(
  'activo', true,
  'destinatarios', coalesce((select jsonb_agg(id) from perfiles where lower(correo) = 'director@agenciacaminos.com.co' and activo), '[]'::jsonb),
  'url', 'https://directoroperaciones-bot.github.io/intranet-caminos/')
on conflict (clave) do nothing;

-- Clave interna base → función y dirección de la función
do $$
declare v_url text;
begin
  if not exists (select 1 from vault.secrets where name = 'avisos_clave') then
    perform vault.create_secret(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
                                'avisos_clave', 'Clave interna para llamar a avisar-solicitud');
  end if;
  if not exists (select 1 from vault.secrets where name = 'avisos_url') then
    v_url := 'https://psclplnwvfksckogkcrz.supabase.co/functions/v1/avisar-solicitud';
    perform vault.create_secret(v_url, 'avisos_url', 'Dirección de la Edge Function avisar-solicitud');
  end if;
end $$;

-- Registro de envíos
create table avisos_correo (
  id bigserial primary key,
  solicitud_id bigint references solicitudes (id) on delete set null,
  tipo text not null default 'solicitud',          -- solicitud | prueba
  destinatarios text[] not null default '{}',
  ok boolean not null,
  error text,
  enviado_en timestamptz not null default now()
);
create index avisos_correo_solicitud_idx on avisos_correo (solicitud_id);
alter table avisos_correo enable row level security;
create policy avisos_correo_leer on avisos_correo for select to authenticated using (es_gerencia() or es_admin());
revoke all on avisos_correo from anon;
revoke insert, update, delete, truncate on avisos_correo from authenticated;
grant select on avisos_correo to authenticated;
grant all on avisos_correo to service_role;
revoke all on sequence avisos_correo_id_seq from anon, authenticated;

-- La administración guarda la cuenta que envía (vacío = la borra)
create function guardar_correo_salida(p_usuario text, p_clave text, p_remitente text default '') returns void
language plpgsql volatile security definer set search_path = public as $$
declare v_id uuid;
begin
  if not es_admin() then raise exception 'Solo la administración configura el correo de salida.'; end if;
  p_usuario := lower(btrim(coalesce(p_usuario, '')));
  p_clave := regexp_replace(coalesce(p_clave, ''), '\s', '', 'g');
  p_remitente := btrim(coalesce(p_remitente, ''));
  if p_usuario = '' then
    delete from vault.secrets where name in ('smtp_usuario', 'smtp_clave', 'smtp_remitente');
    return;
  end if;
  if p_usuario !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Escribe el correo de la cuenta que envía.'; end if;
  if p_clave !~ '^[A-Za-z]{16}$' then
    raise exception 'La contraseña de aplicación de Google tiene 16 letras (sin contar espacios).';
  end if;
  if char_length(p_remitente) > 120 then raise exception 'El nombre del remitente es muy largo.'; end if;
  select id into v_id from vault.secrets where name = 'smtp_usuario';
  if v_id is null then perform vault.create_secret(p_usuario, 'smtp_usuario', 'Cuenta que envía los correos de la intranet');
  else perform vault.update_secret(v_id, p_usuario); end if;
  select id into v_id from vault.secrets where name = 'smtp_clave';
  if v_id is null then perform vault.create_secret(p_clave, 'smtp_clave', 'Contraseña de aplicación de la cuenta que envía');
  else perform vault.update_secret(v_id, p_clave); end if;
  select id into v_id from vault.secrets where name = 'smtp_remitente';
  if v_id is null then perform vault.create_secret(p_remitente, 'smtp_remitente', 'Nombre que ven los destinatarios');
  else perform vault.update_secret(v_id, p_remitente); end if;
end $$;

-- Qué se ve en la intranet: si está configurado y con qué cuenta (nunca la clave)
create function estado_correo_salida() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_usuario text; v_clave boolean; v_actualizado timestamptz;
begin
  if not (es_gerencia() or es_admin()) then raise exception 'Solo la gerencia ve esta configuración.'; end if;
  select decrypted_secret, updated_at into v_usuario, v_actualizado from vault.decrypted_secrets where name = 'smtp_usuario';
  select exists (select 1 from vault.secrets where name = 'smtp_clave' and coalesce(secret, '') <> '') into v_clave;
  return jsonb_build_object('configurado', v_usuario is not null and v_clave, 'usuario', v_usuario, 'actualizado', v_actualizado);
end $$;

-- Solo el servidor (service_role): datos para enviar
create function correo_salida() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'usuario', (select decrypted_secret from vault.decrypted_secrets where name = 'smtp_usuario'),
    'clave', (select decrypted_secret from vault.decrypted_secrets where name = 'smtp_clave'),
    'remitente', (select decrypted_secret from vault.decrypted_secrets where name = 'smtp_remitente'))
$$;
create function aviso_clave_ok(p_clave text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(p_clave, '') <> '' and p_clave = (select decrypted_secret from vault.decrypted_secrets where name = 'avisos_clave')
$$;

-- Disparador: después de crear una solicitud, pide el aviso
create function avisar_solicitud() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_cfg jsonb := config('avisos_solicitudes'); v_url text; v_clave text;
begin
  if v_cfg is null or not coalesce((v_cfg ->> 'activo')::boolean, false) or jsonb_array_length(coalesce(v_cfg -> 'destinatarios', '[]')) = 0 then
    return new;
  end if;
  begin
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'avisos_url';
    select decrypted_secret into v_clave from vault.decrypted_secrets where name = 'avisos_clave';
    if v_url is null or v_clave is null then return new; end if;
    perform net.http_post(
      url := v_url,
      body := jsonb_build_object('solicitud_id', new.id),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-aviso-clave', v_clave),
      timeout_milliseconds := 20000);
  exception when others then
    raise warning 'avisar_solicitud: %', sqlerrm;   -- la solicitud se guarda igual
  end;
  return new;
end $$;
create trigger solicitudes_avisar after insert on solicitudes for each row execute function avisar_solicitud();

revoke all on function guardar_correo_salida(text, text, text), estado_correo_salida(), correo_salida(), aviso_clave_ok(text), avisar_solicitud() from public, anon, authenticated;
grant execute on function guardar_correo_salida(text, text, text), estado_correo_salida() to authenticated;
grant execute on function correo_salida(), aviso_clave_ok(text) to service_role;
