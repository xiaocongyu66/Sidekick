import type { ChatMessage, ToolSummary } from "../dsh";
import { Text, View } from "nsh";
import { Avatar, Button, IconButton } from "./controls";
import { Markdown } from "./markdown";
import { alpha, colors, radius } from "./tokens";

function clock(time: number): string {
  const date = new Date(time);
  const hours = `${date.getHours()}`.padStart(2, "0");
  const minutes = `${date.getMinutes()}`.padStart(2, "0");
  return `${hours}:${minutes}`;
}

function ToolCard(props: { tool: ToolSummary }) {
  const status = () => props.tool.status === "done" ? "完成" : props.tool.status === "error" ? "失败" : "运行中";
  const tint = () => props.tool.status === "error" ? colors.destructive : props.tool.status === "running" ? colors.warn : colors.up;
  return (
    <View style={{ backgroundColor: colors.inset, borderWidth: 1, borderColor: colors.border, borderRadius: radius.inset, padding: 10, gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ flex: 1, fontSize: 12, fontFamily: "monospace", color: colors.foreground }}>{props.tool.name}</Text>
        <Text style={{ fontSize: 11, color: tint() }}>{status()}</Text>
      </View>
      <If when={props.tool.arguments !== ""}>
        <Text style={{ numberOfLines: 4, fontSize: 11, lineHeight: 16, fontFamily: "monospace", color: colors.mutedForeground }}>{props.tool.arguments}</Text>
      </If>
    </View>
  );
}

export function MessageRow(props: {
  item: () => ChatMessage;
  reasoningOpen: (id: string) => boolean;
  onToggleReasoning: (id: string) => void;
  copiedId: string | null;
  onCopy: (message: Extract<ChatMessage, { kind: "assistant" }>) => void;
  onRetry: (message: Extract<ChatMessage, { kind: "assistant" }>) => void;
}) {
  const user = () => {
    const message = props.item();
    return message.kind === "user" ? message : undefined;
  };
  const assistant = () => {
    const message = props.item();
    return message.kind === "assistant" ? message : undefined;
  };
  const notice = () => {
    const message = props.item();
    return message.kind === "notice" ? message : undefined;
  };

  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 7 }}>
      <If when={user()}>
        {(message) => (
          <View style={{ alignItems: "flex-end", gap: 5 }}>
            <View style={{
              maxWidth: "86%",
              backgroundColor: colors.brandTint,
              borderWidth: 1,
              borderColor: alpha(colors.brand, 0.22),
              borderRadius: 20,
              borderBottomRightRadius: 6,
              borderCurve: "continuous",
              paddingHorizontal: 14,
              paddingVertical: 10,
            }}>
              <Text style={{ fontSize: 15, lineHeight: 22, color: colors.foreground, userSelect: "text" }}>{message().text}</Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <If when={message().status === "sending"}>
                <Text style={{ fontSize: 11, color: colors.warn }}>发送中</Text>
              </If>
              <If when={message().status === "failed"}>
                <Text style={{ fontSize: 11, color: colors.destructive }}>{message().error ?? "发送失败"}</Text>
              </If>
              <Text style={{ fontSize: 11, color: colors.faint }}>{clock(message().time)}</Text>
            </View>
          </View>
        )}
      </If>

      <If when={assistant()}>
        {(message) => (
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Avatar name="DSH" size={28} />
              <Text style={{ flex: 1, fontSize: 12, fontWeight: "600", color: colors.mutedForeground }}>{message().model ?? "DeepSeek Harness"}</Text>
              <If when={message().status === "streaming"}>
                <Text style={{ fontSize: 11, color: colors.primary }}>生成中</Text>
              </If>
              <If when={message().status === "stopped"}>
                <Text style={{ fontSize: 11, color: colors.warn }}>已停止</Text>
              </If>
              <Text style={{ fontSize: 11, color: colors.faint }}>{clock(message().time)}</Text>
            </View>

            <If when={message().reasoning !== ""}>
              <View style={{ gap: 6 }}>
                <View
                  role="button"
                  accessibilityLabel={props.reasoningOpen(message().id) ? "收起思考过程" : "展开思考过程"}
                  accessibilityState={{ selected: props.reasoningOpen(message().id) }}
                  onPress={() => props.onToggleReasoning(message().id)}
                  style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32, alignSelf: "flex-start", paddingHorizontal: 8, borderRadius: radius.control, backgroundColor: colors.muted }}
                >
                  <Text style={{ fontSize: 13, color: colors.mutedForeground }}>思考过程</Text>
                  <Text style={{ fontSize: 12, color: colors.faint, transform: props.reasoningOpen(message().id) ? "rotate(0deg)" : "rotate(-90deg)" }}>⌄</Text>
                </View>
                <If when={props.reasoningOpen(message().id)}>
                  <View style={{ borderLeftWidth: 2, borderLeftColor: colors.border, paddingLeft: 10 }}>
                    <Text style={{ fontSize: 13, lineHeight: 19, color: colors.mutedForeground, userSelect: "text" }}>{message().reasoning}</Text>
                  </View>
                </If>
              </View>
            </If>

            <If when={message().text !== "" || message().status === "streaming"} else={<Text style={{ fontSize: 14, color: colors.faint }}>等待模型输出…</Text>}>
              <Markdown text={message().text} streaming={message().status === "streaming"} />
            </If>

            <If when={message().tools.length > 0}>
              <View style={{ gap: 6 }}>
                <Each of={message().tools} key={(tool) => tool.id}>
                  {(tool) => <ToolCard tool={tool()} />}
                </Each>
              </View>
            </If>

            <If when={message().status === "error"}>
              <View style={{ backgroundColor: colors.destructiveTint, borderRadius: radius.control, padding: 10, gap: 8 }}>
                <Text style={{ fontSize: 13, lineHeight: 19, color: colors.destructive }}>{message().error ?? "生成失败"}</Text>
                <Button label="重试" variant="secondary" size="small" onPress={() => props.onRetry(message())} />
              </View>
            </If>

            <If when={message().status !== "streaming" && message().status !== "error" && message().text !== ""}>
              <View style={{ flexDirection: "row", gap: 2, marginLeft: -8 }}>
                <IconButton
                  label={props.copiedId === message().id ? "已复制" : "复制回答"}
                  glyph={props.copiedId === message().id ? "✓" : "⧉"}
                  onPress={() => props.onCopy(message())}
                  style={{ width: 36, height: 36 }}
                />
                <IconButton label="重试此问题" glyph="↻" onPress={() => props.onRetry(message())} style={{ width: 36, height: 36 }} />
              </View>
            </If>
          </View>
        )}
      </If>

      <If when={notice()}>
        {(message) => (
          <View style={{ alignItems: "center", paddingVertical: 4 }}>
            <View style={{ maxWidth: "90%", backgroundColor: colors.muted, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 7 }}>
              <Text style={{ fontSize: 12, lineHeight: 18, color: colors.mutedForeground, textAlign: "center" }}>{message().text}</Text>
            </View>
          </View>
        )}
      </If>
    </View>
  );
}
