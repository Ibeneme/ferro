import type { ErrorProps } from "ferrojs";
export default function ErrorPage({ error }: ErrorProps) { return <p data-testid="error">custom error {error.digest}</p>; }
