import { setColorScheme, signal, Storage } from "nsh";
import {
  DshClient,
  type ChatMessage,
  type ConnectionStatus,
  type DshConfig,
  type ModelCatalog,
  type SessionSummary,
} from "./dsh";

const CONFIG_KEY = "sidekick.dsh.config.v1";
const APPEARANCE_KEY = "sidekick.appearance.v1";

export type Appearance = "system" | "light" | "dark";

const config = signal<DshConfig | null>(null);
const status = signal<ConnectionStatus>("idle");
const running = signal(false);
const messages = signal<readonly ChatMessage[]>([]);
const sessions = signal<readonly SessionSummary[]>([]);
const currentSessionId = signal<string | null>(null);
const error = signal<string | null>(null);
const catalog = signal<ModelCatalog | null>(null);
const appearance = signal<Appearance>("system");
const ready = signal(false);

let client: DshClient | undefined;
let initialization: Promise<void> | undefined;
let connectionGeneration = 0;

export const getConfig = () => config();
export const getStatus = () => status();
export const isRunning = () => running();
export const getMessages = () => messages();
export const getSessions = () => sessions();
export const getCurrentSessionId = () => currentSessionId();
export const getError = () => error();
export const getCatalog = () => catalog();
export const getAppearance = () => appearance();
export const isReady = () => ready();

export function connectionTone(): "up" | "warn" | "down" | "faint" {
  if (status() === "connected") return "up";
  if (status() === "authenticating" || status() === "connecting" || status() === "reconnecting") return "warn";
  if (status() === "error") return "down";
  return "faint";
}

export function connectionLabel(): string {
  switch (status()) {
    case "connected": return "已连接";
    case "authenticating": return "认证中";
    case "connecting": return "连接中";
    case "reconnecting": return "重连中";
    case "error": return "连接失败";
    case "offline": return "已断开";
    default: return "未连接";
  }
}

export function sessionTitle(sessionId: string): string {
  if (sessionId === currentSessionId()) {
    const firstUser = messages().find((message) => message.kind === "user");
    if (firstUser?.kind === "user") {
      const line = firstUser.text.split("\n").find((part) => part.trim() !== "")?.trim() ?? "新对话";
      return line.length > 22 ? `${line.slice(0, 22)}…` : line;
    }
  }
  return `会话 ${sessionId.slice(0, 8)}`;
}

function parseConfig(value: string | null): DshConfig | null {
  if (value === null) return null;
  try {
    const decoded: unknown = JSON.parse(value);
    if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) return null;
    const record = decoded as Record<string, unknown>;
    if (typeof record.baseUrl !== "string" || typeof record.token !== "string" || record.token === "") return null;
    return { baseUrl: record.baseUrl, token: record.token };
  } catch {
    return null;
  }
}

function parseAppearance(value: string | null): Appearance {
  return value === "light" || value === "dark" ? value : "system";
}

export function initialize(): Promise<void> {
  if (initialization !== undefined) return initialization;
  initialization = (async () => {
    const [storedConfig, storedAppearance] = await Promise.all([
      Storage.getItem(CONFIG_KEY),
      Storage.getItem(APPEARANCE_KEY),
    ]);
    const nextAppearance = parseAppearance(storedAppearance);
    appearance.set(nextAppearance);
    setColorScheme(nextAppearance);
    const nextConfig = parseConfig(storedConfig);
    config.set(nextConfig);
    ready.set(true);
    if (nextConfig !== null) await connect(nextConfig, false);
  })();
  return initialization;
}

export async function connect(next: DshConfig, persist = true): Promise<void> {
  const generation = ++connectionGeneration;
  client?.disconnect();
  client = undefined;
  error.set(null);
  catalog.set(null);
  running.set(false);
  messages.set([]);
  sessions.set([]);
  currentSessionId.set(null);
  status.set("authenticating");

  const nextClient = new DshClient(next, {
    onStatus: (value) => { if (generation === connectionGeneration) status.set(value); },
    onRunning: (value) => { if (generation === connectionGeneration) running.set(value); },
    onMessages: (value) => { if (generation === connectionGeneration) messages.set([...value]); },
    onSessions: (value) => { if (generation === connectionGeneration) sessions.set([...value]); },
    onCurrentSession: (value) => { if (generation === connectionGeneration) currentSessionId.set(value); },
    onError: (value) => { if (generation === connectionGeneration) error.set(value); },
  });
  client = nextClient;
  try {
    await nextClient.connect();
    if (generation !== connectionGeneration) {
      nextClient.disconnect();
      return;
    }
    config.set(next);
    if (persist) {
      try {
        await Storage.setItem(CONFIG_KEY, JSON.stringify(next));
      } catch {
        error.set("已连接 DSH，但无法保存本机配置");
      }
    }
    void nextClient.modelCatalog().then(
      (value) => { if (generation === connectionGeneration) catalog.set(value); },
      () => undefined,
    );
  } catch (cause) {
    if (generation !== connectionGeneration) return;
    status.set("error");
    error.set(cause instanceof Error ? cause.message : String(cause));
    throw cause;
  }
}

export async function newSession(): Promise<void> {
  const activeClient = client;
  const generation = connectionGeneration;
  if (activeClient === undefined) return;
  error.set(null);
  try {
    await activeClient.newSession();
  } catch (cause) {
    if (activeClient !== client || generation !== connectionGeneration) return;
    error.set(cause instanceof Error ? cause.message : String(cause));
  }
}

export async function openSession(sessionId: string): Promise<void> {
  if (client === undefined) return;
  error.set(null);
  try {
    await client.openSession(sessionId);
  } catch (cause) {
    error.set(cause instanceof Error ? cause.message : String(cause));
  }
}

export async function send(text: string): Promise<void> {
  await client?.send(text);
}

export async function cancel(): Promise<void> {
  await client?.cancel();
}

export async function retry(messageId: string): Promise<void> {
  await client?.retry(messageId);
}

export async function refreshCatalog(): Promise<void> {
  const activeClient = client;
  const generation = connectionGeneration;
  if (activeClient === undefined) return;
  try {
    const value = await activeClient.modelCatalog();
    if (activeClient !== client || generation !== connectionGeneration) return;
    catalog.set(value);
  } catch (cause) {
    if (activeClient !== client || generation !== connectionGeneration) return;
    error.set(cause instanceof Error ? cause.message : String(cause));
  }
}

export function disconnect(): void {
  connectionGeneration++;
  client?.disconnect();
  client = undefined;
  status.set("offline");
  running.set(false);
  currentSessionId.set(null);
  messages.set([]);
}

export async function forgetConfig(): Promise<void> {
  disconnect();
  config.set(null);
  status.set("idle");
  error.set(null);
  sessions.set([]);
  catalog.set(null);
  try {
    await Storage.removeItem(CONFIG_KEY);
  } catch {
    error.set("无法清除本机 Token，请重试");
  }
}

export async function changeAppearance(next: Appearance): Promise<void> {
  appearance.set(next);
  setColorScheme(next);
  await Storage.setItem(APPEARANCE_KEY, next).catch(() => undefined);
}
