import { randomUUID } from "crypto";
import { connect, type WebSocketConnection } from "websocket";

export type ConnectionStatus =
  | "idle"
  | "authenticating"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "offline"
  | "error";

export interface DshConfig {
  readonly baseUrl: string;
  readonly token: string;
}

export interface SessionSummary {
  readonly sessionId: string;
  readonly updatedAt: number;
  readonly running: boolean;
  readonly blank: boolean;
  readonly cwd?: string;
}

export interface ModelCatalog {
  readonly default: { readonly provider: string; readonly model: string };
  readonly groups: readonly {
    readonly id: string;
    readonly name: string;
    readonly models: readonly { readonly id: string; readonly name: string }[];
  }[];
  readonly failures: readonly { readonly id: string; readonly name: string; readonly message: string }[];
}

export interface ToolSummary {
  readonly id: string;
  readonly name: string;
  readonly arguments: string;
  readonly status: "running" | "done" | "error";
}

export type ChatMessage =
  | {
    readonly id: string;
    readonly kind: "user";
    readonly text: string;
    readonly time: number;
    readonly status: "sending" | "sent" | "failed";
    readonly seq?: number;
    readonly requestId?: string;
    readonly error?: string;
  }
  | {
    readonly id: string;
    readonly kind: "assistant";
    readonly text: string;
    readonly reasoning: string;
    readonly tools: readonly ToolSummary[];
    readonly time: number;
    readonly status: "streaming" | "done" | "stopped" | "error";
    readonly seq?: number;
    readonly model?: string;
    readonly turn?: number;
    readonly step?: number;
    readonly error?: string;
  }
  | {
    readonly id: string;
    readonly kind: "notice";
    readonly text: string;
    readonly time: number;
    readonly seq?: number;
  };

export interface DshEvents {
  readonly onStatus: (status: ConnectionStatus) => void;
  readonly onMessages: (messages: readonly ChatMessage[]) => void;
  readonly onRunning: (running: boolean) => void;
  readonly onSessions: (sessions: readonly SessionSummary[]) => void;
  readonly onCurrentSession: (sessionId: string | null) => void;
  readonly onError: (message: string | null) => void;
}

type JsonRecord = Record<string, unknown>;

interface WireEvent {
  readonly type: string;
  readonly seq: number;
  readonly time: number;
  readonly data: unknown;
  readonly surfaceOp?: unknown;
}

interface RpcFailure {
  readonly code: string;
  readonly message: string;
  readonly details: unknown;
}

export class DshRpcError extends Error {
  constructor(readonly code: string, message: string, readonly details: unknown) {
    super(message);
    this.name = "DshRpcError";
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function arrayValue(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

export function normalizeBaseUrl(input: string): string {
  const trimmed = input.trim();
  if (trimmed === "") throw new Error("请输入 DSH 地址");
  const candidate = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//u.test(trimmed) ? trimmed : `http://${trimmed}`;
  const url = new URL(candidate);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("DSH 地址只支持 http 或 https");
  }
  if (url.username !== "" || url.password !== "") {
    throw new Error("DSH 地址不能包含用户名或密码");
  }
  url.search = "";
  url.hash = "";
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url.href;
}

export function cookieFromSetCookie(values: readonly string[]): string {
  for (const value of values) {
    const pair = value.split(";", 1)[0]?.trim() ?? "";
    const at = pair.indexOf("=");
    if (at <= 0) continue;
    const name = pair.slice(0, at).trim();
    const cookieValue = pair.slice(at + 1).trim();
    if (name.startsWith("dsh-auth-") && cookieValue !== "") return `${name}=${cookieValue}`;
  }
  throw new Error("DSH 没有签发浏览器会话 cookie");
}

export function parseRpcResponse(value: unknown, rpcId: string): { ok: true; value: unknown } | { ok: false; error: RpcFailure } {
  if (!isRecord(value) || value.type !== "server-response" || value.rpcId !== rpcId || !isRecord(value.result)) {
    throw new Error("DSH 返回了无效的 RPC 响应");
  }
  if (value.result.ok === true) return { ok: true, value: value.result.value };
  if (value.result.ok !== false || !isRecord(value.result.error)) {
    throw new Error("DSH 返回了无效的 RPC 结果");
  }
  const error = value.result.error;
  const code = stringValue(error.code);
  const message = stringValue(error.message);
  if (code === undefined || message === undefined) throw new Error("DSH 返回了无效的 RPC 错误");
  return { ok: false, error: { code, message, details: error.details } };
}

function textFromContent(content: unknown): string {
  const parts: string[] = [];
  for (const item of arrayValue(content)) {
    if (!isRecord(item)) continue;
    if (item.type === "text") {
      const text = stringValue(item.text);
      if (text !== undefined) parts.push(text);
    } else if (item.type === "image") {
      parts.push("[图片]");
    } else if (item.type === "file") {
      const attachment = isRecord(item.attachment) ? item.attachment : undefined;
      const name = stringValue(attachment?.name);
      parts.push(name === undefined ? "[文件]" : `[文件：${name}]`);
    }
  }
  return parts.join("\n");
}

function toolsFromContent(content: unknown): ToolSummary[] {
  const tools: ToolSummary[] = [];
  for (const item of arrayValue(content)) {
    if (!isRecord(item) || item.type !== "tool-call") continue;
    const id = stringValue(item.id);
    const name = stringValue(item.name);
    if (id === undefined || name === undefined) continue;
    tools.push({ id, name, arguments: stringValue(item.arguments) ?? "", status: "done" });
  }
  return tools;
}

function reasoningFromContent(content: unknown): string {
  const parts: string[] = [];
  for (const item of arrayValue(content)) {
    if (isRecord(item) && item.type === "reasoning") {
      const text = stringValue(item.text);
      if (text !== undefined) parts.push(text);
    }
  }
  return parts.join("\n");
}

function wireEvent(record: unknown): WireEvent | undefined {
  if (!isRecord(record) || !isRecord(record.event)) return undefined;
  const event = record.event;
  const type = stringValue(event.type);
  const seq = numberValue(event.seq);
  const time = numberValue(event.time);
  if (type === undefined || seq === undefined || time === undefined) return undefined;
  return { type, seq, time, data: event.data, surfaceOp: event.surfaceOp };
}

type DraftBlock =
  | { kind: "text"; text: string }
  | { kind: "reasoning"; text: string }
  | { kind: "tool-call"; id: string; name: string; arguments: string }
  | { kind: "other" };

interface AssistantDraft {
  readonly id: string;
  readonly attemptId: string;
  readonly turn: number;
  readonly step: number;
  readonly time: number;
  readonly blocks: Map<number, DraftBlock>;
  error?: string;
}

function emptyDraft(attemptId: string, turn: number, step: number, time: number): AssistantDraft {
  return {
    id: `live:${attemptId}`,
    attemptId,
    turn,
    step,
    time,
    blocks: new Map(),
  };
}

function applyChunk(draft: AssistantDraft, value: unknown): void {
  if (!isRecord(value)) return;
  const type = stringValue(value.type);
  if (type === "finish" && isRecord(value.reason)) {
    const kind = stringValue(value.reason.kind);
    if (kind === "error" || kind === "aborted") {
      const failure = isRecord(value.reason.failure) ? value.reason.failure : undefined;
      draft.error = stringValue(failure?.message) ?? "模型生成中断";
    }
    return;
  }
  const index = numberValue(value.index);
  if (index === undefined) return;
  if (type === "block-start") {
    const blockType = stringValue(value.blockType);
    if (blockType === "text") draft.blocks.set(index, { kind: "text", text: "" });
    else if (blockType === "reasoning") draft.blocks.set(index, { kind: "reasoning", text: "" });
    else if (blockType === "tool-call") draft.blocks.set(index, { kind: "tool-call", id: "", name: "", arguments: "" });
    else draft.blocks.set(index, { kind: "other" });
    return;
  }
  if (type === "text-delta" || type === "reasoning-delta") {
    const text = stringValue(value.text) ?? "";
    const previous = draft.blocks.get(index);
    const kind = type === "text-delta" ? "text" : "reasoning";
    const priorText = previous !== undefined && previous.kind === kind ? previous.text : "";
    draft.blocks.set(index, { kind, text: priorText + text });
    return;
  }
  if (type === "tool-call-delta") {
    const previous = draft.blocks.get(index);
    const prior = previous !== undefined && previous.kind === "tool-call"
      ? previous
      : { kind: "tool-call" as const, id: "", name: "", arguments: "" };
    draft.blocks.set(index, {
      kind: "tool-call",
      id: stringValue(value.id) ?? prior.id,
      name: stringValue(value.name) ?? prior.name,
      arguments: prior.arguments + (stringValue(value.argumentsDelta) ?? ""),
    });
    return;
  }
  if (type === "block-end" && isRecord(value.block)) {
    const block = value.block;
    const blockType = stringValue(block.type);
    if (blockType === "text") draft.blocks.set(index, { kind: "text", text: stringValue(block.text) ?? "" });
    else if (blockType === "reasoning") draft.blocks.set(index, { kind: "reasoning", text: stringValue(block.text) ?? "" });
    else if (blockType === "tool-call") {
      draft.blocks.set(index, {
        kind: "tool-call",
        id: stringValue(block.id) ?? "",
        name: stringValue(block.name) ?? "",
        arguments: stringValue(block.arguments) ?? "",
      });
    } else draft.blocks.set(index, { kind: "other" });
    return;
  }
}

function applyStreamRecord(draft: AssistantDraft, value: unknown): void {
  if (!isRecord(value)) return;
  const type = stringValue(value.type);
  if (type === "chunk") {
    applyChunk(draft, value.chunk);
    return;
  }
  const index = numberValue(value.index);
  if (index === undefined) return;
  if (type === "text-chunks" || type === "reasoning-chunks") {
    const kind = type === "text-chunks" ? "text" : "reasoning";
    const previous = draft.blocks.get(index);
    let text = previous !== undefined && previous.kind === kind ? previous.text : "";
    for (const item of arrayValue(value.texts)) {
      const chunk = stringValue(item);
      if (chunk !== undefined) text += chunk;
    }
    draft.blocks.set(index, { kind, text });
    return;
  }
  if (type === "tool-call-chunks") {
    const previous = draft.blocks.get(index);
    const prior = previous !== undefined && previous.kind === "tool-call"
      ? previous
      : { kind: "tool-call" as const, id: stringValue(value.id) ?? "", name: stringValue(value.name) ?? "", arguments: "" };
    let argumentsText = prior.arguments;
    for (const item of arrayValue(value.args)) {
      const chunk = stringValue(item);
      if (chunk !== undefined) argumentsText += chunk;
    }
    draft.blocks.set(index, {
      kind: "tool-call",
      id: stringValue(value.id) ?? prior.id,
      name: stringValue(value.name) ?? prior.name,
      arguments: argumentsText,
    });
  }
}

function draftMessage(draft: AssistantDraft): Extract<ChatMessage, { kind: "assistant" }> {
  let text = "";
  let reasoning = "";
  const tools: ToolSummary[] = [];
  const ordered = [...draft.blocks.entries()].sort(([left], [right]) => left - right);
  for (const [, block] of ordered) {
    if (block.kind === "text") text += block.text;
    else if (block.kind === "reasoning") reasoning += block.text;
    else if (block.kind === "tool-call" && block.id !== "") {
      tools.push({ id: block.id, name: block.name, arguments: block.arguments, status: "running" });
    }
  }
  return {
    id: draft.id,
    kind: "assistant",
    text,
    reasoning,
    tools,
    time: draft.time,
    status: draft.error === undefined ? "streaming" : "error",
    turn: draft.turn,
    step: draft.step,
    ...(draft.error === undefined ? {} : { error: draft.error }),
  };
}

class MessageProjection {
  private messages: ChatMessage[] = [];
  private readonly drafts = new Map<string, AssistantDraft>();
  private running = false;

  snapshot(): ChatMessage[] {
    return this.messages;
  }

  isRunning(): boolean {
    return this.running;
  }

  setRunning(value: boolean): void {
    this.running = value;
  }

  clear(): void {
    this.messages = [];
    this.drafts.clear();
    this.running = false;
  }

  replaceHistory(records: readonly unknown[]): void {
    const pending = this.messages.filter((message): message is Extract<ChatMessage, { kind: "user" }> =>
      message.kind === "user" && (message.status === "sending" || message.status === "failed"));
    const runningBefore = this.running;
    this.messages = [];
    this.drafts.clear();
    this.running = false;
    let lastTurnEnd = -1;
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      this.applyRecord(record);
      if (wireEvent(record)?.type === "turn/end") lastTurnEnd = index;
    }
    const hasActivityAfterEnd = records.slice(lastTurnEnd + 1).some((record) => {
      const type = wireEvent(record)?.type;
      return type === "assistant/message"
        || type === "assistant/live-chunk"
        || type === "tool/call"
        || type === "tool/result";
    });
    if (runningBefore && (lastTurnEnd === -1 || hasActivityAfterEnd)) this.running = true;
    for (const message of pending) {
      if (message.requestId !== undefined && this.messages.some((item) =>
        item.kind === "user" && item.requestId === message.requestId)) continue;
      this.upsert(message);
    }
  }

  addOptimistic(text: string, requestId: string): void {
    this.upsert({
      id: `pending:${requestId}`,
      kind: "user",
      text,
      time: Date.now(),
      status: "sending",
      requestId,
    });
  }

  settleOptimistic(requestId: string, error?: string): void {
    this.messages = this.messages.map((message) =>
      message.kind === "user" && message.requestId === requestId
        ? { ...message, status: error === undefined ? "sent" : "failed", ...(error === undefined ? {} : { error }) }
        : message);
  }

  applyRecord(record: unknown): void {
    const event = wireEvent(record);
    if (event === undefined) return;
    if (isRecord(event.surfaceOp) && event.surfaceOp.op === "replace") {
      const start = numberValue(event.surfaceOp.startSeq);
      const end = numberValue(event.surfaceOp.endSeq);
      if (start !== undefined && end !== undefined) {
        this.messages = this.messages.filter((message) => {
          const seq = message.seq;
          return seq === undefined || seq < start || seq > end;
        });
      }
    }
    const data = isRecord(event.data) ? event.data : undefined;
    if (event.type === "turn/start") {
      this.running = true;
      return;
    }
    if (event.type === "turn/end") {
      this.running = false;
      if (data !== undefined && isRecord(data.reason) && data.reason.kind === "error") {
        const failure = isRecord(data.reason.error) ? data.reason.error : undefined;
        const message = stringValue(failure?.message) ?? "DSH 会话执行失败";
        this.upsert({ id: `turn-error:${event.seq}`, kind: "notice", text: `请求失败：${message}`, time: event.time, seq: event.seq });
      }
      return;
    }
    if (event.type === "user/message" && data !== undefined) {
      this.applyUserMessage(event, data);
      return;
    }
    if (event.type === "assistant/message" && data !== undefined) {
      this.applyAssistantMessage(event, data);
      return;
    }
    if (event.type === "assistant/live-chunk" && data !== undefined) {
      const turn = numberValue(data.turn) ?? 0;
      const step = numberValue(data.step) ?? 0;
      const attemptId = `durable:${turn}:${step}`;
      let draft = this.drafts.get(attemptId);
      if (draft === undefined) {
        draft = emptyDraft(attemptId, turn, step, event.time);
        this.drafts.set(attemptId, draft);
      }
      applyChunk(draft, data.chunk);
      this.upsert(draftMessage(draft));
      return;
    }
    if (event.type === "tool/call" && data !== undefined) {
      this.updateTool(data, "running");
      return;
    }
    if (event.type === "tool/result" && data !== undefined && isRecord(data.message)) {
      const source = isRecord(data.message.source) ? data.message.source : undefined;
      this.updateTool(
        { callId: source?.callId, turn: data.turn, step: data.step },
        data.message.isError === true ? "error" : "done",
      );
      return;
    }
  }

  applyAssistantFrame(value: unknown): void {
    if (!isRecord(value)) return;
    const type = stringValue(value.type);
    const attemptId = stringValue(value.attemptId);
    if (attemptId === undefined) return;
    if (type === "start") {
      this.running = true;
      const turn = numberValue(value.turn) ?? 0;
      const step = numberValue(value.step) ?? 0;
      const draft = emptyDraft(attemptId, turn, step, Date.now());
      this.drafts.set(attemptId, draft);
      this.upsert(draftMessage(draft));
      return;
    }
    if (type === "chunk") {
      let draft = this.drafts.get(attemptId);
      if (draft === undefined) {
        draft = emptyDraft(attemptId, numberValue(value.turn) ?? 0, numberValue(value.step) ?? 0, numberValue(value.time) ?? Date.now());
        this.drafts.set(attemptId, draft);
      }
      applyChunk(draft, value.chunk);
      this.upsert(draftMessage(draft));
      return;
    }
    if (type === "end") {
      const draft = this.drafts.get(attemptId);
      if (draft === undefined) return;
      const message = draftMessage(draft);
      if (isRecord(value.outcome) && value.outcome.kind === "abandoned") {
        if (message.text === "" && message.reasoning === "" && message.tools.length === 0) {
          this.messages = this.messages.filter((item) => item.id !== draft.id);
        } else {
          this.upsert({ ...message, status: "stopped" });
        }
      } else {
        this.messages = this.messages.filter((item) => item.id !== draft.id);
      }
      this.drafts.delete(attemptId);
    }
  }

  applyBaseline(value: unknown): void {
    if (!isRecord(value) || !isRecord(value.activeAttempt)) return;
    const attempt = value.activeAttempt;
    const attemptId = stringValue(attempt.attemptId);
    if (attemptId === undefined) return;
    this.running = true;
    const turn = numberValue(attempt.turn) ?? 0;
    const step = numberValue(attempt.step) ?? 0;
    for (const [key, existing] of this.drafts) {
      if (existing.turn === turn && existing.step === step) {
        this.messages = this.messages.filter((item) => item.id !== existing.id);
        this.drafts.delete(key);
      }
    }
    const draft = emptyDraft(attemptId, turn, step, Date.now());
    for (const record of arrayValue(attempt.stream)) applyStreamRecord(draft, record);
    this.drafts.set(attemptId, draft);
    this.upsert(draftMessage(draft));
  }

  cancelStreaming(): void {
    for (const draft of this.drafts.values()) {
      const message = draftMessage(draft);
      if (message.text !== "" || message.reasoning !== "" || message.tools.length > 0) {
        this.upsert({ ...message, status: "stopped" });
      } else {
        this.messages = this.messages.filter((item) => item.id !== draft.id);
      }
    }
    this.drafts.clear();
  }

  private applyUserMessage(event: WireEvent, data: JsonRecord): void {
    const message = isRecord(data) ? data : undefined;
    const source = isRecord(message?.source) ? message.source : undefined;
    const kind = stringValue(source?.kind);
    const text = textFromContent(message?.content);
    if (kind === "user") {
      const requestId = stringValue(source?.rpcId);
      const id = stringValue(message?.id) ?? `user:${event.seq}`;
      if (requestId !== undefined) {
        this.messages = this.messages.filter((item) => !(item.kind === "user" && item.requestId === requestId));
      }
      this.upsert({ id, kind: "user", text, time: event.time, status: "sent", seq: event.seq, ...(requestId === undefined ? {} : { requestId }) });
      return;
    }
    if (kind === "retry" || text === "") return;
    const summary = stringValue(source?.summary);
    this.upsert({ id: `notice:${stringValue(message?.id) ?? event.seq}`, kind: "notice", text: summary ?? text, time: event.time, seq: event.seq });
  }

  private applyAssistantMessage(event: WireEvent, data: JsonRecord): void {
    const message = isRecord(data.message) ? data.message : undefined;
    if (message === undefined) return;
    const turn = numberValue(data.turn);
    const step = numberValue(data.step);
    for (const [attemptId, draft] of this.drafts) {
      if ((turn === undefined || draft.turn === turn) && (step === undefined || draft.step === step)) {
        this.messages = this.messages.filter((item) => item.id !== draft.id);
        this.drafts.delete(attemptId);
      }
    }
    const source = isRecord(message.source) ? message.source : undefined;
    this.upsert({
      id: `assistant:${stringValue(message.id) ?? event.seq}`,
      kind: "assistant",
      text: textFromContent(message.content),
      reasoning: reasoningFromContent(message.content),
      tools: toolsFromContent(message.content),
      time: event.time,
      status: data.interrupted === true ? "stopped" : "done",
      seq: event.seq,
      ...(turn === undefined ? {} : { turn }),
      ...(step === undefined ? {} : { step }),
      ...(stringValue(source?.model) === undefined ? {} : { model: stringValue(source?.model) }),
    });
  }

  private updateTool(data: JsonRecord, status: ToolSummary["status"]): void {
    const callId = stringValue(data.callId);
    if (callId === undefined) return;
    const turn = numberValue(data.turn);
    const step = numberValue(data.step);
    const name = stringValue(data.name);
    const argumentsText = stringValue(data.arguments);
    let changed = false;
    this.messages = this.messages.map((message) => {
      if (message.kind !== "assistant") return message;
      if (turn !== undefined && message.turn !== turn) return message;
      if (step !== undefined && message.step !== step) return message;
      let found = false;
      const tools = message.tools.map((tool) => {
        if (tool.id !== callId) return tool;
        found = true;
        return { ...tool, status, ...(name === undefined ? {} : { name }), ...(argumentsText === undefined ? {} : { arguments: argumentsText }) };
      });
      if (!found && name !== undefined && (turn !== undefined || step !== undefined)) {
        found = true;
        tools.push({ id: callId, name, arguments: argumentsText ?? "", status });
      }
      if (!found) return message;
      changed = true;
      return { ...message, tools };
    });
    if (!changed) {
      for (const draft of this.drafts.values()) {
        if (turn !== undefined && draft.turn !== turn) continue;
        if (step !== undefined && draft.step !== step) continue;
        for (const [index, block] of draft.blocks) {
          if (block.kind !== "tool-call" || block.id !== callId) continue;
          draft.blocks.set(index, { ...block, name: name ?? block.name, arguments: argumentsText ?? block.arguments });
          this.upsert(draftMessage(draft));
          break;
        }
      }
    }
  }

  private upsert(message: ChatMessage): void {
    const index = this.messages.findIndex((item) => item.id === message.id);
    if (index === -1) this.messages = [...this.messages, message];
    else this.messages = this.messages.map((item, itemIndex) => itemIndex === index ? message : item);
  }
}

export function projectSessionRecords(records: readonly unknown[]): ChatMessage[] {
  const projection = new MessageProjection();
  for (const record of records) projection.applyRecord(record);
  return projection.snapshot();
}

export function projectAssistantStreamFrames(frames: readonly unknown[]): ChatMessage[] {
  const projection = new MessageProjection();
  for (const frame of frames) projection.applyAssistantFrame(frame);
  return projection.snapshot();
}

export function projectSessionRunning(records: readonly unknown[], previousRunning = false): boolean {
  const projection = new MessageProjection();
  projection.setRunning(previousRunning);
  projection.replaceHistory(records);
  return projection.isRunning();
}

function parseSessions(value: unknown): SessionSummary[] {
  if (!isRecord(value)) return [];
  const sessions: SessionSummary[] = [];
  for (const item of arrayValue(value.items)) {
    if (!isRecord(item)) continue;
    const sessionId = stringValue(item.sessionId);
    const updatedAt = numberValue(item.updatedAt);
    if (sessionId === undefined || updatedAt === undefined) continue;
    sessions.push({
      sessionId,
      updatedAt,
      running: item.running === true,
      blank: item.blank === true,
      ...(stringValue(item.cwd) === undefined ? {} : { cwd: stringValue(item.cwd) }),
    });
  }
  return sessions;
}

function parseModelCatalog(value: unknown): ModelCatalog {
  if (!isRecord(value)) throw new Error("DSH 返回了无效的模型目录");
  const defaultSelection = isRecord(value.default) ? value.default : undefined;
  const provider = stringValue(defaultSelection?.provider);
  const model = stringValue(defaultSelection?.model);
  if (provider === undefined || model === undefined) throw new Error("DSH 模型目录缺少默认模型");
  const groups: ModelCatalog["groups"][number][] = [];
  for (const item of arrayValue(value.groups)) {
    if (!isRecord(item)) continue;
    const id = stringValue(item.id);
    const name = stringValue(item.name);
    if (id === undefined || name === undefined) continue;
    const models: { id: string; name: string }[] = [];
    for (const entry of arrayValue(item.models)) {
      if (!isRecord(entry)) continue;
      const modelId = stringValue(entry.id);
      const modelName = stringValue(entry.name);
      if (modelId !== undefined && modelName !== undefined) models.push({ id: modelId, name: modelName });
    }
    groups.push({ id, name, models });
  }
  const failures: ModelCatalog["failures"][number][] = [];
  for (const item of arrayValue(value.failures)) {
    if (!isRecord(item)) continue;
    const id = stringValue(item.id);
    const name = stringValue(item.name);
    const message = stringValue(item.message);
    if (id !== undefined && name !== undefined && message !== undefined) failures.push({ id, name, message });
  }
  return { default: { provider, model }, groups, failures };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message !== "") return error.message;
  return String(error);
}

function websocketUrl(baseUrl: string): string {
  const url = new URL("api/remote.mux", baseUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.search = "";
  url.hash = "";
  return url.href;
}

export class DshClient {
  private baseUrl = "";
  private cookie = "";
  private sessions: SessionSummary[] = [];
  private currentSessionId: string | null = null;
  private readonly projection = new MessageProjection();
  private followController: AbortController | undefined;
  private socket: WebSocketConnection | undefined;
  private closed = false;
  private generation = 0;
  private reconnectAttempt = 0;
  private creatingSession: Promise<void> | undefined;

  constructor(private readonly config: DshConfig, private readonly events: DshEvents) {}

  get sessionId(): string | null {
    return this.currentSessionId;
  }

  async connect(): Promise<void> {
    this.events.onStatus("authenticating");
    this.baseUrl = normalizeBaseUrl(this.config.baseUrl);
    const tokenUrl = new URL(`?token=${encodeURIComponent(this.config.token)}`, this.baseUrl);
    const response = await fetch(tokenUrl.href, {
      method: "GET",
      redirect: "manual",
      headers: { accept: "text/html" },
    });
    if (this.closed) return;
    if (response.status !== 303 && response.status !== 302) {
      throw new Error(response.status === 401 ? "DSH token 无效或已过期" : `DSH 认证失败：HTTP ${response.status}`);
    }
    const setCookies = typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
    this.cookie = cookieFromSetCookie(setCookies);
    await this.refreshSessions();
    if (this.closed) return;
    this.events.onStatus("connected");
    const first = this.sessions[0];
    if (first !== undefined) await this.openSession(first.sessionId);
    else await this.newSession();
  }

  async refreshSessions(): Promise<void> {
    const value = await this.rpc("list", {});
    this.sessions = parseSessions(value);
    this.events.onSessions(this.sessions);
    if (this.currentSessionId !== null) {
      const current = this.sessions.find((session) => session.sessionId === this.currentSessionId);
      if (current !== undefined) {
        this.projection.setRunning(current.running);
        this.emitMessages();
      }
    }
  }

  async modelCatalog(): Promise<ModelCatalog> {
    return parseModelCatalog(await this.rpc("modelCatalog", {}));
  }

  newSession(): Promise<void> {
    if (this.creatingSession !== undefined) return this.creatingSession;
    const task = this.createSession();
    this.creatingSession = task;
    const clear = () => {
      if (this.creatingSession === task) this.creatingSession = undefined;
    };
    void task.then(clear, clear);
    return task;
  }

  private async createSession(): Promise<void> {
    const generation = this.generation;
    const value = await this.rpc("create", {});
    if (this.closed || generation !== this.generation) return;
    if (!isRecord(value) || typeof value.sessionId !== "string" || value.sessionId === "") {
      throw new Error("DSH 创建会话失败");
    }
    await this.refreshSessions();
    if (this.closed || generation !== this.generation) return;
    await this.openSession(value.sessionId);
  }

  async openSession(sessionId: string): Promise<void> {
    const generation = ++this.generation;
    this.stopFollow();
    this.projection.clear();
    this.currentSessionId = sessionId;
    const summary = this.sessions.find((session) => session.sessionId === sessionId);
    this.projection.setRunning(summary?.running ?? false);
    this.events.onCurrentSession(sessionId);
    this.emitMessages();
    this.reconnectAttempt = 0;
    this.events.onStatus("connecting");
    void this.startFollow(generation, sessionId);
  }

  async send(text: string): Promise<void> {
    const trimmed = text.trim();
    const sessionId = this.currentSessionId;
    const generation = this.generation;
    if (trimmed === "" || sessionId === null) return;
    const requestId = randomUUID();
    this.projection.addOptimistic(trimmed, requestId);
    this.emitMessages();
    try {
      await this.rpc("prompt", {
        requestId,
        sessionId,
        mode: "queue",
        content: [{ type: "text", text: trimmed }],
      });
      if (!this.isCurrent(generation, sessionId)) return;
      this.projection.settleOptimistic(requestId);
    } catch (error) {
      if (!this.isCurrent(generation, sessionId)) return;
      this.projection.settleOptimistic(requestId, errorMessage(error));
      this.events.onError(errorMessage(error));
    }
    this.emitMessages();
  }

  async cancel(): Promise<void> {
    const sessionId = this.currentSessionId;
    const generation = this.generation;
    if (sessionId === null) return;
    try {
      await this.rpc("cancel", { sessionId });
      if (!this.isCurrent(generation, sessionId)) return;
      this.projection.cancelStreaming();
      this.emitMessages();
    } catch (error) {
      if (this.isCurrent(generation, sessionId)) this.events.onError(errorMessage(error));
    }
  }

  async retry(assistantId: string): Promise<void> {
    const messages = this.projection.snapshot();
    const index = messages.findIndex((message) => message.id === assistantId);
    if (index === -1) return;
    for (let cursor = index - 1; cursor >= 0; cursor--) {
      const message = messages[cursor];
      if (message?.kind === "user") {
        await this.send(message.text);
        return;
      }
    }
  }

  disconnect(): void {
    this.closed = true;
    this.generation++;
    this.stopFollow();
    this.events.onStatus("offline");
  }

  private async rpc(method: string, payload: unknown): Promise<unknown> {
    if (this.cookie === "") throw new Error("尚未连接 DSH");
    const endpoint = method.startsWith("session/") ? method : `session/${method}`;
    const rpcId = randomUUID();
    const response = await fetch(new URL(`api/${endpoint}`, this.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: this.cookie,
      },
      body: JSON.stringify({ type: "client-request", rpcId, method: endpoint, payload }),
    });
    const body = await response.text();
    let decoded: unknown;
    try {
      decoded = JSON.parse(body);
    } catch {
      throw new Error(`DSH ${endpoint} 返回了非 JSON 响应：HTTP ${response.status}`);
    }
    const result = parseRpcResponse(decoded, rpcId);
    if (!result.ok) throw new DshRpcError(result.error.code, result.error.message, result.error.details);
    return result.value;
  }

  private isCurrent(generation: number, sessionId: string): boolean {
    return !this.closed && generation === this.generation && sessionId === this.currentSessionId;
  }

  private async startFollow(generation: number, sessionId: string): Promise<void> {
    if (!this.isCurrent(generation, sessionId)) return;
    const controller = new AbortController();
    this.followController = controller;
    try {
      await this.followOnce(generation, sessionId, controller.signal);
      this.reconnectAttempt = 0;
      if (this.isCurrent(generation, sessionId) && !controller.signal.aborted) this.events.onStatus("offline");
    } catch (error) {
      if (controller.signal.aborted || !this.isCurrent(generation, sessionId)) return;
      this.reconnectAttempt++;
      if (this.reconnectAttempt > 5) {
        this.events.onStatus("error");
        this.events.onError(errorMessage(error));
        return;
      }
      this.events.onStatus("reconnecting");
      this.events.onError(errorMessage(error));
      const delay = Math.min(5000, 400 * 2 ** (this.reconnectAttempt - 1));
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
      if (!controller.signal.aborted && this.isCurrent(generation, sessionId)) {
        await this.startFollow(generation, sessionId);
      }
    }
  }

  private async followOnce(generation: number, sessionId: string, signal: AbortSignal): Promise<void> {
    const socket = await connect(websocketUrl(this.baseUrl), { headers: { Cookie: this.cookie } });
    if (signal.aborted || !this.isCurrent(generation, sessionId)) {
      await socket.close().catch(() => undefined);
      return;
    }
    this.socket = socket;
    const streamId = randomUUID();
    try {
      await socket.write(JSON.stringify({
        type: "open",
        streamId,
        endpoint: "session/follow",
        payload: {
          address: { kind: "session", sessionId },
          activate: true,
          assistantStream: true,
          maxMessages: 80,
        },
      }));
      this.events.onStatus("connected");
      this.events.onError(null);
      while (!signal.aborted && this.isCurrent(generation, sessionId)) {
        const raw = await socket.read();
        if (raw === null) return;
        if (signal.aborted || !this.isCurrent(generation, sessionId)) return;
        const frame: unknown = JSON.parse(String(raw));
        if (!isRecord(frame) || frame.streamId !== streamId) continue;
        if (frame.type === "item") {
          this.handleFollowFrame(frame.value);
        } else if (frame.type === "error") {
          const failure = isRecord(frame.error) ? frame.error : undefined;
          throw new DshRpcError(
            stringValue(failure?.code) ?? "gateway/stream-error",
            stringValue(failure?.message) ?? "DSH 流式连接失败",
            failure?.details,
          );
        } else if (frame.type === "end") {
          return;
        }
      }
    } finally {
      if (this.socket === socket) this.socket = undefined;
      if (!signal.aborted) await socket.close().catch(() => undefined);
    }
  }

  private handleFollowFrame(value: unknown): void {
    if (!isRecord(value)) return;
    const type = stringValue(value.type);
    if (type === "snapshot") {
      this.projection.replaceHistory(arrayValue(value.records));
      this.projection.applyBaseline(value.assistantStream);
      this.emitMessages();
      return;
    }
    if (type === "assistant-stream") {
      this.projection.applyAssistantFrame(value.frame);
      this.emitMessages();
      return;
    }
    this.projection.applyRecord(value);
    this.emitMessages();
  }

  private stopFollow(): void {
    this.followController?.abort();
    this.followController = undefined;
    const socket = this.socket;
    this.socket = undefined;
    if (socket !== undefined) void socket.close().catch(() => undefined);
  }

  private emitMessages(): void {
    this.events.onMessages(this.projection.snapshot());
    this.events.onRunning(this.projection.isRunning());
  }
}
