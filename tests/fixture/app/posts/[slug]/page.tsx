export const render = "static";
export const paths = () => [{ slug: "one" }, { slug: "two words" }];
export default ({ params }: { params: { slug: string } }) => <p>post={params.slug}</p>;
