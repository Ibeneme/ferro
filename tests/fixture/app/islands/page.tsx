import Env, { Counter, Frame, OnlyBrowser, Panel } from "@/components/Island";
export default function Islands() {
  return (
    <main>
      <Counter name="load" start={5} />
      <Counter name="idle" client:idle />
      <Counter name="media" client:media="(max-width: 500px)" />
      <OnlyBrowser client:only />
      <Env />
      <Panel><em>server text &lt;b&gt;</em></Panel>
      <Frame><Counter name="inside" /></Frame>
      <div style={{ height: 3000 }} />
      <Counter name="visible" client:visible />
    </main>
  );
}
