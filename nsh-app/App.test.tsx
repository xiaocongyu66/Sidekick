import { expect, open, test } from "nsh/test";

test("opens on the embedded DSH setup screen", async () => {
  const app = await open("./App.tsx");
  await app.waitFor("配置 DeepSeek");
  expect(app.shows("NSH 原生界面 · 内置 DSH")).toBe(true);
  expect(app.enabled("role:button[保存并开始聊天]")).toBe(false);
});
