create table if not exists books (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  author      text,
  file_name   text not null,
  page_count  int  not null,
  created_at  timestamptz not null default now()
);

create table if not exists book_pages (
  id           bigint generated always as identity primary key,
  book_id      uuid not null references books(id) on delete cascade,
  page_number  int  not null,
  chapter      text,
  content      text not null,
  char_count   int  not null,
  unique (book_id, page_number)
);

create index if not exists book_pages_book_idx on book_pages (book_id, page_number);
create index if not exists book_pages_fts_idx on book_pages using gin (to_tsvector('simple', content));

alter table books enable row level security;
alter table book_pages enable row level security;
