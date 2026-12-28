import { makeRows, Table } from "../../../Table";
export const render = "incremental";
export const cache = { maxAge: 600 };
export default ({ params }) => <Table title={`Cached ${params.id}`} rows={makeRows()} />;
