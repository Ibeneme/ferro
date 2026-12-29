import { addNote } from "../actions";
import { notes } from "@/lib/db.server";
export const render = "dynamic";
export const load = () => ({ notes: notes() });
export default function Plain({ data }: { data: { notes: string } }) {
  return <form action={addNote}><input name="text" aria-label="Note" /><button>Save</button><p id="notes">{data.notes}</p></form>;
}
