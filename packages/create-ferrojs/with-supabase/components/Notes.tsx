"use client"; // Talks to Supabase directly from the browser.

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { addNote } from "@/lib/notes";
import type { Note } from "@/lib/supabase";

export function Notes({ start }: { start: Note[] }) {
  const [notes, setNotes] = useState(start);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const note = await addNote(text);
      setNotes((old) => [note, ...old]);
      setText("");
    } catch (problem) {
      console.error(problem);
      setError("The note was not saved. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form onSubmit={submit} className="mt-8 flex max-w-md items-end gap-3">
        <label className="flex-1 font-medium">
          New note
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            required
            maxLength={200}
            className="mt-1 block w-full rounded-lg border border-stone-400 bg-white px-3 py-2"
          />
        </label>
        <Button type="submit" disabled={busy}>
          {busy ? "Saving" : "Add"}
        </Button>
      </form>
      <p role="alert" className="mt-2 text-red-700">
        {error}
      </p>
      <ul className="mt-6 divide-y divide-stone-200">
        {notes.map((note) => (
          <li key={note.id} className="py-3">
            {note.text}
          </li>
        ))}
      </ul>
    </>
  );
}
