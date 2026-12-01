-- Keep confirmed cash movements in full. Any excess remains in the admission ledger as credit.
CREATE OR REPLACE FUNCTION private.add_uti_payment_impl(p_admission_id uuid, p_occurred_at timestamp with time zone, p_amount numeric, p_method text, p_notes text, p_client_ref text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  v_user text;
  v_status text;
  v_entry_at timestamptz;
  v_balance numeric;
  v_id uuid;
  v_amount numeric:=round(p_amount,2);
  v_existing public.payments;
begin
  if auth.uid() is null or not private.has_permission('add_payment') then raise exception 'Seu perfil não pode registrar pagamentos.'; end if;
  v_user:=private.current_display_name();

  if nullif(trim(coalesce(p_client_ref,'')),'') is null then raise exception 'Identificador da operação ausente.'; end if;
  if p_occurred_at is null or not isfinite(p_occurred_at) then raise exception 'Informe a data e hora do pagamento.'; end if;
  if v_amount is null or v_amount in ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) or v_amount<=0 then raise exception 'Valor do pagamento inválido.'; end if;
  if p_method is null or p_method not in ('PIX','Cartão','Transferência','Dinheiro','Outro') then raise exception 'Forma de pagamento inválida.'; end if;

  select status,entry_at into v_status,v_entry_at
  from public.admissions where id=p_admission_id for update;

  if not found then raise exception 'Internação não encontrada.'; end if;
  if v_status='cancelled' then raise exception 'Não é possível registrar pagamento em internação cancelada.'; end if;
  -- Retry must be checked under the admission lock, before balance/finalized guards.
  select * into v_existing from public.payments
  where admission_id=p_admission_id and client_ref=trim(p_client_ref);
  if found then
    if v_existing.cancelled_at is not null then
      raise exception 'Este recebimento foi cancelado. Inicie uma nova operação.';
    end if;
    if v_existing.amount is distinct from v_amount
      or v_existing.method is distinct from p_method
      or v_existing.occurred_at is distinct from p_occurred_at
      or v_existing.notes is distinct from nullif(trim(coalesce(p_notes,'')),'') then
      raise exception 'Identificador já utilizado em outro recebimento.';
    end if;
    return private.reconcile_admission_status(p_admission_id);
  end if;
  if v_status='finalized' then raise exception 'A conta já está finalizada.'; end if;
  if p_occurred_at<v_entry_at then raise exception 'O pagamento não pode ter data anterior à entrada.'; end if;
  if p_occurred_at>now()+interval '10 minutes' then raise exception 'O pagamento não pode ser registrado no futuro.'; end if;

  if v_status='active' then perform private.sync_daily_charges(p_admission_id,null,v_user); end if;

  select
    coalesce((select sum(c.amount) from public.charges c where c.admission_id=p_admission_id and c.cancelled_at is null),0)
    - coalesce((select sum(pm.amount) from public.payments pm where pm.admission_id=p_admission_id and pm.cancelled_at is null),0)
    + coalesce((select sum(r.amount) from public.refunds r where r.admission_id=p_admission_id and r.cancelled_at is null),0)
  into v_balance;

  -- The confirmation of a saved forecast uses this reserved reference namespace.
  -- Keep the current-balance guard for forecasts that may have become stale.
  if starts_with(trim(p_client_ref),'scheduled-receipt:') then
    if v_balance<=0.009 then raise exception 'Não há saldo pendente para receber.'; end if;
    if v_amount>v_balance+0.009 then
      raise exception 'O pagamento informado é maior que o saldo pendente de R$ %.',to_char(v_balance,'FM999G999G990D00');
    end if;
  end if;

  insert into public.payments(admission_id,occurred_at,amount,method,notes,created_by_name,created_by,client_ref)
  values(p_admission_id,p_occurred_at,v_amount,p_method,nullif(trim(coalesce(p_notes,'')),''),v_user,auth.uid(),trim(p_client_ref))
  on conflict do nothing
  returning id into v_id;

  if v_id is null then return private.reconcile_admission_status(p_admission_id); end if;

  insert into public.audits(admission_id,user_name,user_id,action,detail)
  values(p_admission_id,v_user,auth.uid(),'Pagamento registrado','R$ '||to_char(v_amount,'FM999G999G990D00')||' • '||p_method
    ||case when v_amount>v_balance+0.009
      then ' • Crédito na conta após o recebimento: R$ '||to_char(v_amount-v_balance,'FM999G999G990D00')
      else '' end);

  v_status:=private.reconcile_admission_status(p_admission_id);
  if v_status='finalized' then
    insert into public.audits(admission_id,user_name,user_id,action,detail)
    values(p_admission_id,v_user,auth.uid(),'Conta finalizada','Saldo quitado após a alta.');
  end if;
  return v_status;
end;
$function$;
