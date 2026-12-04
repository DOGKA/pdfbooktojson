create table if not exists books (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  author      text,
  file_name   text not null,
  page_count  int  not null,
  language    text,
  created_at  timestamptz not null default now()
);

alter table books add column if not exists language text;

create table if not exists book_pages (
  id           bigint generated always as identity primary key,
  book_id      uuid not null references books(id) on delete cascade,
  page_number  int  not null,
  chapter      text,
  content      text not null,
  char_count   int  not null,
  unique (book_id, page_number)
);

drop index if exists books_file_name_idx;
create unique index if not exists books_file_name_key on books (file_name);
create index if not exists book_pages_book_idx on book_pages (book_id, page_number);
create index if not exists book_pages_fts_idx on book_pages using gin (to_tsvector('simple', content));

alter table books enable row level security;
alter table book_pages enable row level security;

grant usage on schema public to service_role;
grant select, insert, update, delete on books, book_pages to service_role;
grant usage, select on all sequences in schema public to service_role;

create or replace function import_book(data jsonb) returns uuid
language plpgsql as $$
declare
  new_id uuid;
begin
  insert into books (title, author, file_name, page_count, language)
  values (
    data->'book'->>'title',
    data->'book'->>'author',
    data->'book'->>'file_name',
    (data->'book'->>'page_count')::int,
    data->'book'->>'language'
  )
  returning id into new_id;

  insert into book_pages (book_id, page_number, chapter, content, char_count)
  select new_id, p.page_number, p.chapter, p.content, p.char_count
  from jsonb_to_recordset(data->'pages')
    as p(page_number int, chapter text, content text, char_count int);

  return new_id;
end $$;

revoke execute on function import_book(jsonb) from public, anon, authenticated;
