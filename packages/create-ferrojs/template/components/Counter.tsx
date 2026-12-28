"use client"; // This component runs in the browser, so it can use state and clicks.

import { useState } from "react";
import { Button } from "@/components/ui/Button";

export function Counter({ start }: { start: number }) {
  const [count, setCount] = useState(start);
  return (
    <div className="mt-4">
      <Button onClick={() => setCount(count + 1)}>Clicked {count} times</Button>
    </div>
  );
}
