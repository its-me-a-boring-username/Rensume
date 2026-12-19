-- One version-checked review document per owner and batch. No resume content.
begin;
create table if not exists public.vocabulary_batches (
  owner_id uuid not null references auth.users(id) on delete cascade,
  batch_id text not null check (batch_id ~ '^[A-Za-z0-9_-]{1,80}$'),
  revision uuid not null,
  document jsonb not null check (jsonb_typeof(document) = 'object' and document->>'batchId' = batch_id),
  primary key (owner_id, batch_id)
);
alter table public.vocabulary_batches enable row level security;
revoke all on public.vocabulary_batches from public, anon, authenticated;
grant select, insert, delete on public.vocabulary_batches to authenticated;
grant update (revision, document) on public.vocabulary_batches to authenticated;
drop policy if exists vocabulary_owner on public.vocabulary_batches;
create policy vocabulary_owner on public.vocabulary_batches for all to authenticated
using (
  owner_id = (select auth.uid())
  and lower((select auth.jwt()) ->> 'email') = 'onnalisak@gmail.com'
);
commit;
