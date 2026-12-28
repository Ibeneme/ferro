import { Counter } from "../Counter";
import { makeRows, Table } from "../Table";
export const render = "static";
export default () => (
  <>
    <Table title="Static" rows={makeRows()} />
    <Counter />
  </>
);
