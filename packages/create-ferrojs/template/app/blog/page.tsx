// http://localhost:3000/blog
import { Link, type Metadata, type PageProps } from "ferrojs";
import { getPosts } from "@/lib/posts";

export const metadata: Metadata = { title: "Blog", description: "All posts, newest first." };
// Make this page once, during the build.
export const render = "static";

// Runs on the server before the page is shown. Its result arrives as `data`.
export async function load() {
  return { posts: await getPosts() };
}

export default function BlogPage({ data }: PageProps<typeof load>) {
  return (
    <>
      <h1 className="text-4xl font-bold tracking-tight">Blog</h1>
      <ul className="mt-8 divide-y divide-stone-200">
        {data.posts.map((post) => (
          <li key={post.slug} className="py-5">
            <Link href={`/blog/${post.slug}`} className="text-xl font-semibold hover:text-accent hover:underline">
              {post.title}
            </Link>
            <p className="mt-1 text-stone-600">{post.summary}</p>
          </li>
        ))}
      </ul>
    </>
  );
}
