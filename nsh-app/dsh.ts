import { randomUUID } from "crypto";
import { Backend } from "sidekick/native";

export type ConnectionStatus =
  | "idle"
  | "authenticating"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "offline"
  | "error";

export interface DshConfig {
  readonly apiKey: string;
  readonly model: string;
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

  restore(messages: readonly ChatMessage[]): void {
    this.messages = [...messages];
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
      this.messages = this.messages.filter((item) =>
        !(item.kind === "user" && item.seq === undefined && item.status !== "failed" && item.text === text));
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

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message !== "") return error.message;
  return String(error);
}

export class DshClient {
  private sessions: SessionSummary[] = [];
  private currentSessionId: string | null = null;
  private readonly projection = new MessageProjection();
  private readonly history = new Map<string, ChatMessage[]>();
  private closed = false;
  private connected = false;
  private creatingSession: Promise<void> | undefined;

  constructor(private readonly config: DshConfig, private readonly events: DshEvents) {}

  get sessionId(): string | null {
    return this.currentSessionId;
  }

  async connect(): Promise<void> {
    this.events.onStatus("connecting");
    await Backend.start(this.config.apiKey, this.config.model);
    if (this.closed) return;
    void Backend.onNotification((frame) => this.handleNotification(frame));
    const value = await this.rpc("initialize", {
      cwd: "",
      provider: "deepseek-official",
      model: this.config.model,
      approvalRequests: false,
      capabilities: { userQuestions: false },
    });
    if (this.closed) return;
    if (!isRecord(value) || !isRecord(value.serverInfo)) throw new Error("DSH 初始化响应无效");
    this.connected = true;
    this.events.onStatus("connected");
    this.events.onError(null);
    if (this.sessions.length === 0) await this.newSession();
    else await this.openSession(this.sessions[0].sessionId);
  }

  restoreSessions(sessions: readonly SessionSummary[]): void {
    if (this.sessions.length === 0 && sessions.length > 0) this.sessions = [...sessions];
    this.events.onSessions(this.sessions);
  }

  async refreshSessions(): Promise<void> {
    this.events.onSessions(this.sessions);
  }

  async modelCatalog(): Promise<ModelCatalog> {
    return {
      default: { provider: "deepseek-official", model: this.config.model },
      groups: [{
        id: "deepseek",
        name: "DeepSeek",
        models: [
          { id: "deepseek-chat", name: "DeepSeek Chat" },
          { id: "deepseek-reasoner", name: "DeepSeek Reasoner" },
        ],
      }],
      failures: [],
    };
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
    if (this.currentSessionId !== null) {
      this.history.set(this.currentSessionId, this.projection.snapshot());
    }
    const sessionId = `session-${randomUUID()}`;
    this.sessions = [{
      sessionId,
      updatedAt: Date.now(),
      running: false,
      blank: true,
    }, ...this.sessions];
    this.currentSessionId = sessionId;
    this.projection.clear();
    this.events.onCurrentSession(sessionId);
    this.events.onSessions(this.sessions);
    this.emitMessages();
  }

  async openSession(sessionId: string): Promise<void> {
    if (this.currentSessionId === sessionId) return;
    if (this.currentSessionId !== null) {
      this.history.set(this.currentSessionId, this.projection.snapshot());
    }
    this.currentSessionId = sessionId;
    this.projection.clear();
    const restored = this.history.get(sessionId);
    if (restored !== undefined) this.projection.restore(restored);
    this.events.onCurrentSession(sessionId);
    this.emitMessages();
    const summary = this.sessions.find((session) => session.sessionId === sessionId);
    if (summary?.blank === false) {
      try {
        await this.rpc("session/resume", { sessionId });
      } catch {
        // A local summary can outlive a cleared DSH home; the next prompt recreates it.
      }
    }
  }

  async send(text: string): Promise<void> {
    const trimmed = text.trim();
    const sessionId = this.currentSessionId;
    if (trimmed === "" || sessionId === null) return;
    const requestId = randomUUID();
    this.projection.addOptimistic(trimmed, requestId);
    this.emitMessages();
    try {
      await this.rpc("session/prompt", {
        sessionId,
        contentBlocks: [{ type: "text", text: trimmed }],
      });
      this.projection.settleOptimistic(requestId);
      this.updateSummary(sessionId, { blank: false, updatedAt: Date.now() });
    } catch (error) {
      this.projection.settleOptimistic(requestId, errorMessage(error));
      this.events.onError(errorMessage(error));
    }
    this.emitMessages();
  }

  async cancel(): Promise<void> {
    this.projection.cancelStreaming();
    this.projection.setRunning(false);
    this.emitMessages();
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
    this.connected = false;
    this.events.onStatus("offline");
  }

  private async rpc(method: string, payload: unknown): Promise<unknown> {
    if (!this.connected && method !== "initialize") throw new Error("尚未启动内置 DSH");
    const raw = await Backend.request(method, JSON.stringify(payload));
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      throw new Error("内置 DSH 返回了无效 JSON");
    }
  }

  private handleNotification(raw: string): void {
    if (this.closed) return;
    let frame: unknown;
    try {
      frame = JSON.parse(raw);
    } catch {
      return;
    }
    if (!isRecord(frame)) return;
    const method = stringValue(frame.method);
    const params = isRecord(frame.params) ? frame.params : undefined;
    if (method === "sidekick/error") {
      this.events.onError(stringValue(params?.message) ?? "内置 DSH 启动失败");
      return;
    }
    if (params === undefined) return;
    const sessionId = stringValue(params.sessionId);
    if (method === "session/status" && sessionId !== undefined) {
      const running = params.status === "running";
      this.updateSummary(sessionId, { running, updatedAt: Date.now() });
      if (sessionId === this.currentSessionId) {
        this.projection.setRunning(running);
        this.emitMessages();
      }
      return;
    }
    if (method !== "session.event" || sessionId === undefined) return;
    this.updateSummary(sessionId, { updatedAt: Date.now() });
    if (sessionId !== this.currentSessionId) return;
    this.projection.applyRecord({ type: "event", event: params.event });
    this.emitMessages();
  }

  private updateSummary(sessionId: string, patch: Partial<SessionSummary>): void {
    this.sessions = this.sessions.map((session) =>
      session.sessionId === sessionId ? { ...session, ...patch } : session);
    this.events.onSessions(this.sessions);
  }

  private emitMessages(): void {
    this.events.onMessages(this.projection.snapshot());
    this.events.onRunning(this.projection.isRunning());
  }
}
