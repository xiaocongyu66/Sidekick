import { expect, test } from "nsh/test";
import { parseMarkdown } from "./ui/markdown";

test("keeps every paragraph, heading body, and fenced code line", () => {
  expect(parseMarkdown("first\n\nsecond").map((block) => block.text)).toEqual(["first", "second"]);
  expect(parseMarkdown("para\n# head\nbody").map((block) => block.text)).toEqual(["para", "head", "body"]);
  expect(parseMarkdown("para\n```ts\nconst x = 1;\n```").map((block) => block.text)).toEqual(["para", "const x = 1;"]);
});
