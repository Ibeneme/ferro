// Data and helper functions live in lib. Replace this list with a database or an API.
export interface Post {
  slug: string;
  title: string;
  date: string;
  summary: string;
  body: string;
}

const posts: Post[] = [
  {
    slug: "hello-world",
    title: "Hello, world",
    date: "2026-12-28",
    summary: "The first post on this site.",
    body: "Edit lib/posts.ts to change this text or to add another post. Each post gets its own page.",
  },
  {
    slug: "how-pages-work",
    title: "How pages work",
    date: "2026-12-27",
    summary: "One file can make many pages.",
    body: "The file app/blog/[slug]/page.tsx makes one page for every post in the list.",
  },
];

export async function getPosts() {
  return posts;
}

export async function getPost(slug: string) {
  return posts.find((post) => post.slug === slug);
}
