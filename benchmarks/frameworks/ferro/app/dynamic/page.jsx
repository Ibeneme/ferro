import { getCookies } from "ferrojs";
import { makeRows, Table } from "../../Table";
export const load = ({ request }) => ({ user: getCookies(request).user, rows: makeRows() });
export default ({ data }) => <Table title={`Dynamic ${data.user}`} rows={data.rows} />;
