// http://localhost:3000/notes
import type { Metadata, PageProps } from "ferrojs";
import { Notes } from "@/components/Notes";
import { db } from "@/lib/firebase";
import { getNotes } from "@/lib/notes";

export const metadata: Metadata = { title: "Notes", description: "Notes stored in Firebase." };

// The first list is loaded on the server, so visitors and search engines see it at once.
export async function load() {
  return { notes: db ? await getNotes() : null };
}

export default function NotesPage({ data }: PageProps<typeof load>) {
  return (
    <>
      <h1 className="text-4xl font-bold tracking-tight">Notes</h1>
      {data.notes ? (
        <Notes start={data.notes} />
      ) : (
        <ol className="mt-6 list-decimal space-y-2 pl-5 text-stone-700">
          <li>Create a project at console.firebase.google.com and add a web app.</li>
          <li>Create a Firestore database and paste in the file <code>firestore.rules</code>.</li>
          <li>
            Copy <code>.env.example</code> to <code>.env</code> and fill in the values.
          </li>
          <li>Stop the app with Ctrl+C and start it again.</li>
        </ol>
      )}
    </>
  );
}
