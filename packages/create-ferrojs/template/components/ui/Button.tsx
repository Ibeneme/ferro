import type { ButtonHTMLAttributes } from "react";

export function Button({ className = "", type = "button", ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      className={`rounded-lg bg-stone-900 px-4 py-2 font-medium text-white hover:bg-accent ${className}`}
      {...props}
    />
  );
}
