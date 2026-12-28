// Receives the contact form: POST http://localhost:3000/api/contact
import { redirect } from "ferrojs";

export async function POST(request: Request) {
  const form = await request.formData();
  const email = String(form.get("email") ?? "");
  const message = String(form.get("message") ?? "").trim();

  // Always check input on the server. Anyone can send anything here.
  if (!/^\S+@\S+\.\S+$/.test(email) || !message) {
    return new Response("Please enter a valid email and a message.", { status: 400 });
  }

  // Save the message or send an email here.
  console.log(`New message (${message.length} characters)`);
  redirect("/contact/thanks");
}
