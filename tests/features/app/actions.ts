"use server";
import { getCookies, getRequest, publish, redirect, revalidateTag, setCookie } from "ferrojs";
import { SECRET, saveNote } from "@/lib/db.server";

export async function addNote(form: FormData) {
  const text = String(form.get("text"));
  if (text === "fail") throw new Error(`private detail ${SECRET}`);
  if (text === "go") redirect("/plain?done");
  saveNote(text);
}
export async function add(a: number, b: number) {
  return a + b;
}
export async function check(previous: string, form: FormData) {
  const files = form.getAll("file") as File[];
  return `${previous}+${form.get("text")}+${files.length ? await files[0].text() : ""}`;
}
export async function signIn(name: string) {
  setCookie("user", name, { maxAge: 60 });
  return getCookies(getRequest()).user ?? "nobody";
}
export async function refresh(id: string) {
  await revalidateTag(`story:${id}`);
  publish("news", `new:${id}`);
}
