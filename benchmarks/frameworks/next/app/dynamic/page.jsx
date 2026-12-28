import { cookies } from "next/headers";
import { makeRows, Table } from "../../Table";
export default async function Page() {
  return <Table title={`Dynamic ${(await cookies()).get("user")?.value}`} rows={makeRows()} />;
}
