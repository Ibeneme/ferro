"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { add, addNote, check, signIn } from "@/app/actions";

export default function Tools() {
  const [sum, setSum] = useState<number | string>("");
  const [state, send] = useActionState(check, "start");
  const [chat, setChat] = useState<string[]>([]);
  const socket = useRef<WebSocket>(null);
  useEffect(() => {
    const ws = new WebSocket(`/live/lobby`.replace(/^/, location.origin.replace(/^http/, "ws")));
    ws.onmessage = (event) => setChat((old) => [...old, String(event.data)]);
    socket.current = ws;
    return () => ws.close();
  }, []);
  return (
    <>
      <button onClick={async () => setSum(await add(2, 3))}>Add</button><output id="sum">{sum}</output>
      <button onClick={async () => setSum(await signIn("ada"))}>Sign in</button>
      <button onClick={() => addNote(Object.assign(new FormData()) as FormData).catch((e) => setSum(e.message))}>Empty</button>
      <form action={send}><input name="text" aria-label="Text" /><button>Check</button><output id="state">{state}</output></form>
      <form action={addNote}><input name="text" aria-label="Note" /><button>Save</button></form>
      <button onClick={() => socket.current?.send("hello")}>Say hello</button><output id="chat">{chat.join(",")}</output>
    </>
  );
}
