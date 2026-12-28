import { useNonce } from "ferrojs";
export const render = "dynamic";
const evil = `<script>window.evil = 1</script><img src="/x.svg" onerror="window.evil = 2"><script nonce="">window.evil = 3</script>`;
export default function Page() {
  const mine = "window.mine = '<b>&'";
  return <main><div dangerouslySetInnerHTML={{ __html: evil }} /><script nonce={useNonce()} dangerouslySetInnerHTML={{ __html: mine }} /></main>;
}
