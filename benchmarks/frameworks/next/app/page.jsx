import { Counter } from "../Counter";
import { makeRows, Table } from "../Table";
export default function Page() {
  return (
    <>
      <Table title="Static" rows={makeRows()} />
      <Counter />
    </>
  );
}
