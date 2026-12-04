export type BookMeta = {
  title: string;
  author: string | null;
  file_name: string;
  page_count: number;
  language: string | null;
};

export type BookPage = {
  page_number: number;
  chapter: string | null;
  content: string;
  char_count: number;
};

export type BookJson = {
  book: BookMeta;
  pages: BookPage[];
};
