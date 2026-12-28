// http://localhost:3000/blog/hello-world
// [slug] matches any text in the URL. It arrives as params.slug.
import { Link, notFound, type LoadArgs, type MetadataArgs, type PageProps } from "ferrojs";
import { getPost, getPosts } from "@/lib/posts";

export const render = "static";

// Lists every page to make during the build.
export async function paths() {
  const posts = await getPosts();
  return posts.map((post) => ({ slug: post.slug }));
}

export async function load({ params }: LoadArgs<"/blog/[slug]">) {
  const post = await getPost(params.slug);
  if (!post) notFound();
  return { post };
}

export const metadata = ({ data }: MetadataArgs<typeof load>) => ({
  title: data.post.title,
  description: data.post.summary,
  modified: data.post.date,
  openGraph: { type: "article", publishedTime: data.post.date },
  // Tells search engines that this is an article.
  jsonLd: {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: data.post.title,
    datePublished: data.post.date,
  },
});

export default function PostPage({ data }: PageProps<typeof load>) {
  return (
    <article>
      <h1 className="text-4xl font-bold tracking-tight">{data.post.title}</h1>
      <p className="mt-6 text-lg leading-relaxed text-stone-700">{data.post.body}</p>
      <Link href="/blog" className="mt-10 inline-block font-medium text-accent underline">
        Back to the blog
      </Link>
    </article>
  );
}
