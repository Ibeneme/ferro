import { makeRows, Table } from "../../../Table";
export const revalidate = 600;
export const generateStaticParams = () => [];
export default async function Page({ params }) {
  return <Table title={`Cached ${(await params).id}`} rows={makeRows()} />;
}
