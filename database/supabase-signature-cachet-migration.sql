-- Signature et cachet sur les bons de commande et les factures (version 1.7.0)
--
-- A executer une fois dans Supabase > SQL Editor AVANT d'installer la version 1.7.0 sur les PC
-- et avant la mise a jour du site web. Le script peut etre relance sans risque : il n'efface rien.
--
-- Une ligne par image : 'cachet' et 'signature'. image vide = image supprimee.
-- Le cachet est lisible par tous les utilisateurs connectes ; la signature par le super admin seulement.
-- Seul le super admin peut les ajouter, les remplacer ou les supprimer.

create table if not exists public.document_marks (
  kind text primary key check (kind in ('signature', 'cachet')),
  image text check (image is null or (image like 'data:image/png;base64,%' and length(image) <= 1500000)),
  updated_at timestamptz not null default now()
);

-- L'heure du serveur sert de numero de version : l'horloge des postes peut etre fausse.
create or replace function public.document_marks_stamp()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists document_marks_stamp on public.document_marks;
create trigger document_marks_stamp
before insert or update on public.document_marks
for each row execute function public.document_marks_stamp();

alter table public.document_marks enable row level security;

drop policy if exists document_marks_select_policy on public.document_marks;
create policy document_marks_select_policy on public.document_marks
for select
to authenticated
using (public.is_super_admin() or (kind = 'cachet' and public.current_app_role() is not null));

drop policy if exists document_marks_insert_policy on public.document_marks;
create policy document_marks_insert_policy on public.document_marks
for insert
to authenticated
with check (public.is_super_admin());

drop policy if exists document_marks_update_policy on public.document_marks;
create policy document_marks_update_policy on public.document_marks
for update
to authenticated
using (public.is_super_admin())
with check (public.is_super_admin());

revoke all on public.document_marks from anon;
grant select, insert, update on public.document_marks to authenticated;

-- Recharge le cache de l'API pour que la nouvelle table soit visible tout de suite.
notify pgrst, 'reload schema';
