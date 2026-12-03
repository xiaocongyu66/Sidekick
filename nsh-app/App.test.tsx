import { expect, open, test } from "nsh/test";

test("opens on the native DSH connection screen", async () => {
  const app = await open("./App.tsx");
  await app.waitFor("连接 DeepSeek Harness");
  expect(app.shows("NSH 原生界面 · DSH 后端")).toBe(true);
  expect(app.enabled("role:button[连接并开始聊天]")).toBe(false);
});
