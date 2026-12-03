import { expect, test } from "nsh/test";
import {
  cookieFromSetCookie,
  normalizeBaseUrl,
  parseRpcResponse,
  projectAssistantStreamFrames,
  projectSessionRecords,
  projectSessionRunning,
} from "./dsh";

test("normalizes a DSH base URL and strips credentials from the URL", () => {
  expect(normalizeBaseUrl("192.168.1.10:3080")).toBe("http://192.168.1.10:3080/");
  expect(normalizeBaseUrl("https://dsh.example.test/mount?token=secret#fragment")).toBe("https://dsh.example.test/mount/");
});

test("selects the non-empty DSH authentication cookie", () => {
  expect(cookieFromSetCookie([
    "dsh-auth-old=; Max-Age=0; Path=/",
    "other=value; Path=/",
    "dsh-auth-current=signed-value; Max-Age=86400; Path=/; HttpOnly",
  ])).toBe("dsh-auth-current=signed-value");
});

test("validates RPC correlation and preserves remote failures", () => {
  expect(parseRpcResponse({
    type: "server-response",
    rpcId: "rpc-1",
    result: { ok: true, value: { sessionId: "session-1" } },
  }, "rpc-1")).toEqual({ ok: true, value: { sessionId: "session-1" } });

  expect(parseRpcResponse({
    type: "server-response",
    rpcId: "rpc-2",
    result: { ok: false, error: { code: "session/not-found", message: "missing", details: {} } },
  }, "rpc-2")).toEqual({
    ok: false,
    error: { code: "session/not-found", message: "missing", details: {} },
  });
});

test("projects durable user and assistant events into native chat messages", () => {
  const messages = projectSessionRecords([
    {
      type: "event",
      event: {
        type: "user/message",
        seq: 1,
        time: 100,
        data: {
          id: "user-1",
          role: "user",
          content: [{ type: "text", text: "你好" }, { type: "image", attachment: {} }],
          source: { kind: "user", rpcId: "request-1" },
        },
      },
    },
    {
      type: "event",
      event: {
        type: "assistant/message",
        seq: 2,
        time: 200,
        data: {
          turn: 1,
          step: 1,
          message: {
            id: "assistant-1",
            role: "assistant",
            content: [
              { type: "reasoning", text: "先理解问题" },
              { type: "text", text: "你好，我在。" },
              { type: "tool-call", id: "call-1", name: "ls", arguments: "{}" },
            ],
            source: { kind: "model", provider: "deepseek", model: "deepseek-chat" },
          },
        },
      },
    },
  ]);

  expect(messages).toHaveLength(2);
  expect(messages[0]).toMatchObject({ kind: "user", text: "你好\n[图片]", status: "sent", requestId: "request-1" });
  expect(messages[1]).toMatchObject({
    kind: "assistant",
    text: "你好，我在。",
    reasoning: "先理解问题",
    status: "done",
    model: "deepseek-chat",
  });
});

test("applies surface replacements instead of duplicating compacted history", () => {
  const messages = projectSessionRecords([
    {
      type: "event",
      event: {
        type: "user/message",
        seq: 1,
        time: 100,
        data: { id: "u1", role: "user", content: [{ type: "text", text: "旧消息" }], source: { kind: "user" } },
      },
    },
    {
      type: "event",
      event: {
        type: "assistant/message",
        seq: 2,
        time: 200,
        data: { turn: 1, step: 1, message: { id: "a1", role: "assistant", content: [{ type: "text", text: "旧回答" }], source: { kind: "model", provider: "p", model: "m" } } },
      },
    },
    {
      type: "event",
      event: {
        type: "user/message",
        seq: 3,
        time: 300,
        surfaceOp: { op: "replace", startSeq: 2, endSeq: 2 },
        data: { id: "u2", role: "user", content: [{ type: "text", text: "压缩后的上下文" }], source: { kind: "user" } },
      },
    },
  ]);
  expect(messages).toHaveLength(2);
  expect(messages[1]).toMatchObject({ kind: "user", text: "压缩后的上下文", seq: 3 });
});

test("keeps the turn running while a tool is still executing", () => {
  const records = [
    {
      type: "event",
      event: { type: "turn/start", seq: 1, time: 1, data: { turn: 1 } },
    },
    {
      type: "event",
      event: {
        type: "assistant/message",
        seq: 2,
        time: 2,
        data: { turn: 1, step: 1, message: { id: "a", role: "assistant", content: [{ type: "tool-call", id: "call", name: "long-task", arguments: "{}" }], source: { kind: "model", provider: "p", model: "m" } } },
      },
    },
    {
      type: "event",
      event: { type: "tool/call", seq: 3, time: 3, data: { turn: 1, step: 1, callId: "call", name: "long-task", arguments: "{}" } },
    },
  ];
  expect(projectSessionRunning(records)).toBe(true);
  expect(projectSessionRunning([
    ...records,
    { type: "event", event: { type: "turn/end", seq: 4, time: 4, data: { turn: 1, reason: { kind: "completed" } } } },
  ])).toBe(false);
});

test("preserves known running state when a snapshot window omits turn start", () => {
  const records = [
    {
      type: "event",
      event: {
        type: "assistant/message",
        seq: 2,
        time: 2,
        data: { turn: 1, step: 1, message: { id: "a", role: "assistant", content: [{ type: "text", text: "tool running" }], source: { kind: "model", model: "m" } } },
      },
    },
    {
      type: "event",
      event: { type: "tool/call", seq: 3, time: 3, data: { turn: 1, step: 1, callId: "call", name: "long-task", arguments: "{}" } },
    },
  ];
  expect(projectSessionRunning(records, true)).toBe(true);
  expect(projectSessionRunning([
    ...records,
    { type: "event", event: { type: "turn/end", seq: 4, time: 4, data: { turn: 1, reason: { kind: "completed" } } } },
  ], true)).toBe(false);
});

test("projects a durable live text chunk without inventing a final message", () => {
  const messages = projectSessionRecords([
    {
      type: "event",
      event: {
        type: "assistant/live-chunk",
        seq: 3,
        time: 300,
        data: { turn: 1, step: 1, chunk: { type: "text-delta", index: 0, text: "流式" } },
      },
    },
  ]);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatchObject({ kind: "assistant", text: "流式", status: "streaming" });
});

test("projects raw DSH assistant-stream frames into native draft content", () => {
  const messages = projectAssistantStreamFrames([
    { type: "start", attemptId: "attempt-live", revision: 1, turn: 1, step: 1 },
    { type: "chunk", attemptId: "attempt-live", revision: 2, index: 0, time: 1, chunk: { type: "text-delta", index: 0, text: "流式" } },
    { type: "chunk", attemptId: "attempt-live", revision: 3, index: 1, time: 2, chunk: { type: "reasoning-delta", index: 1, text: "先理解" } },
    { type: "chunk", attemptId: "attempt-live", revision: 4, index: 2, time: 3, chunk: { type: "tool-call-delta", index: 2, id: "call-live", name: "ls", argumentsDelta: "{}" } },
  ]);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatchObject({
    kind: "assistant",
    text: "流式",
    reasoning: "先理解",
    status: "streaming",
    tools: [{ id: "call-live", name: "ls", arguments: "{}", status: "running" }],
  });
});

test("surfaces live finish failures that do not carry a block index", () => {
  const messages = projectAssistantStreamFrames([
    { type: "start", attemptId: "attempt-error", revision: 1, turn: 1, step: 1 },
    { type: "chunk", attemptId: "attempt-error", revision: 2, index: 0, time: 1, chunk: { type: "text-delta", index: 0, text: "部分输出" } },
    { type: "chunk", attemptId: "attempt-error", revision: 3, index: 1, time: 2, chunk: { type: "finish", reason: { kind: "error", failure: { message: "模型连接中断" } } } },
  ]);
  expect(messages[0]).toMatchObject({ kind: "assistant", text: "部分输出", status: "error", error: "模型连接中断" });
});

test("scopes tool lifecycle updates to their assistant turn and step", () => {
  const records = [
    {
      type: "event",
      event: {
        type: "assistant/message",
        seq: 1,
        time: 1,
        data: { turn: 1, step: 1, message: { id: "a1", role: "assistant", content: [{ type: "text", text: "first answer" }], source: { kind: "model", model: "m" } } },
      },
    },
    {
      type: "event",
      event: {
        type: "assistant/message",
        seq: 2,
        time: 2,
        data: { turn: 2, step: 1, message: { id: "a2", role: "assistant", content: [{ type: "text", text: "checking" }, { type: "tool-call", id: "call-2", name: "read_file", arguments: "{}" }], source: { kind: "model", model: "m" } } },
      },
    },
    {
      type: "event",
      event: { type: "tool/call", seq: 3, time: 3, data: { turn: 2, step: 1, callId: "call-2", name: "read_file", arguments: "{}" } },
    },
  ];
  expect(projectSessionRecords(records)).toMatchObject([
    { id: "assistant:a1", tools: [] },
    { id: "assistant:a2", tools: [{ id: "call-2", name: "read_file", arguments: "{}", status: "running" }] },
  ]);
  expect(projectSessionRecords([
    ...records,
    {
      type: "event",
      event: {
        type: "tool/result",
        seq: 4,
        time: 4,
        data: { turn: 2, step: 1, message: { source: { callId: "call-2" }, isError: false } },
      },
    },
  ])).toMatchObject([
    { id: "assistant:a1", tools: [] },
    { id: "assistant:a2", tools: [{ id: "call-2", name: "read_file", arguments: "{}", status: "done" }] },
  ]);
});
