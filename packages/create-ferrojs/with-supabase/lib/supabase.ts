// Works on the server (in `load`) and in the browser (in "use client" components).
import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.FERRO_PUBLIC_SUPABASE_URL;
const key = import.meta.env.FERRO_PUBLIC_SUPABASE_KEY;

/** null until both values are in .env */
export const supabase = url && key ? createClient(url, key) : null;

export interface Note {
  id: string;
  text: string;
}
