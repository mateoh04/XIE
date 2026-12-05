-- Confirm a previously accepted request without submitting an unacknowledged write.
create function public.recover_operation_log_receipt(request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := xie_sync.actor();
  tenant uuid;
  operation uuid;
  receipt_actor uuid;
  receipt_tenant uuid;
begin
  if actor is null then return '{"status":"forbidden"}'::jsonb; end if;
  begin
    tenant := (request->>'organizationId')::uuid;
    operation := (request->>'operationId')::uuid;
  exception when invalid_text_representation then
    return '{"status":"forbidden"}'::jsonb;
  end;
  if tenant is null or operation is null then return '{"status":"forbidden"}'::jsonb; end if;
  perform 1 from public.organization_members m
    where m.organization_id = tenant and m.user_id = actor and m.active and m.role = 'gestor'
    for share;
  if not found then return '{"status":"forbidden"}'::jsonb; end if;

  perform pg_catalog.pg_advisory_xact_lock(90301, pg_catalog.hashtext(operation::text));
  select r.actor_id, r.organization_id into receipt_actor, receipt_tenant
    from public.applied_operations r where r.operation_id = operation;
  if not found then return '{"status":"no_receipt"}'::jsonb; end if;
  if receipt_actor <> actor or receipt_tenant <> tenant then
    return '{"status":"forbidden"}'::jsonb;
  end if;
  -- The existing RPC verifies the canonical fingerprint before returning the immutable receipt.
  return public.apply_operation_log(request);
end;
$$;
revoke all on function public.recover_operation_log_receipt(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.recover_operation_log_receipt(jsonb) to authenticated;
grant create on schema public to xie_sync_writer;
alter function public.recover_operation_log_receipt(jsonb) owner to xie_sync_writer;
revoke create on schema public from xie_sync_writer;
