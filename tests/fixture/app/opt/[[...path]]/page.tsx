export const render = "dynamic"; export default ({ params }: { params: { path: string[] } }) => <p>opt={JSON.stringify(params.path)}</p>;
