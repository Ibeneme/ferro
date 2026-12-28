export const render = "incremental";
export const cache = { maxAge: 60 };
let calls = 0;
export function load() { calls++; throw new Error(`call ${calls}`); }
export default () => <p>never</p>;
