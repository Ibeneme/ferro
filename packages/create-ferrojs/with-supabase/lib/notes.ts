import { supabase, type Note } from "./supabase";

export async function getNotes(): Promise<Note[]> {
  const { data, error } = await supabase!.from("notes").select("id, text").order("created_at", { ascending: false }).limit(50);
  if (error) throw new Error(`Supabase: ${error.message}`);
  return data;
}

export async function addNote(text: string): Promise<Note> {
  const { data, error } = await supabase!.from("notes").insert({ text }).select("id, text").single();
  if (error) throw new Error(`Supabase: ${error.message}`);
  return data;
}
