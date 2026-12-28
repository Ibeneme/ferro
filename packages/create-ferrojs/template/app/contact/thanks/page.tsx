// http://localhost:3000/contact/thanks
export const metadata = { title: "Message sent" };

export default function ThanksPage() {
  return (
    <>
      <h1 className="text-4xl font-bold tracking-tight">Message sent</h1>
      <p className="mt-4 text-lg text-stone-600">Thank you. We will reply by email.</p>
    </>
  );
}
