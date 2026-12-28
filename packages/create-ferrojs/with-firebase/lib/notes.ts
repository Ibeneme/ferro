import { addDoc, collection, getDocs, limit, orderBy, query, serverTimestamp } from "firebase/firestore/lite";
import { db, type Note } from "./firebase";

export async function getNotes(): Promise<Note[]> {
  const found = await getDocs(query(collection(db!, "notes"), orderBy("createdAt", "desc"), limit(50)));
  return found.docs.map((doc) => ({ id: doc.id, text: String(doc.data().text) }));
}

export async function addNote(text: string): Promise<Note> {
  const added = await addDoc(collection(db!, "notes"), { text, createdAt: serverTimestamp() });
  return { id: added.id, text };
}
