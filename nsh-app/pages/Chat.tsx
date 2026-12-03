import {
  batch,
  Clipboard,
  createAnimatedValue,
  cleanup,
  effect,
  keyboardFrame,
  LayoutAnimation,
  type InputRef,
  type ListRef,
  List,
  reduceMotion,
  safeAreaInsets,
  signal,
  Text,
  View,
} from "nsh";
import { Input } from "nsh/base";
import type { ChatMessage } from "../dsh";
import {
  cancel,
  connectionLabel,
  connectionTone,
  getCatalog,
  getCurrentSessionId,
  getError,
  getMessages,
  isRunning,
  retry,
  send as sendMessage,
} from "../store";
import { MessageRow } from "../ui/chat";
import { Avatar, Button, IconButton, StatusDot } from "../ui/controls";
import { alpha, colors, composerSurface, radius } from "../ui/tokens";

const suggestions = ["解释一段代码", "帮我排查一个问题", "制定一个实现计划"];

export function ChatPage(props: {
  onMenu: () => void;
  onNewChat: () => void;
  onSettings: () => void;
}) {
  const draft = signal("");
  const inputHeight = signal(22);
  const following = signal(true);
  const reasoningOpen = signal<Record<string, boolean>>({});
  const copiedId = signal<string | null>(null);
  const jump = createAnimatedValue(0);
  let list: ListRef | undefined;
  let input: InputRef | undefined;
  let dragging = false;
  let copiedTimer: number | undefined;

  const scrollToEnd = (animated = true) => {
    following.set(true);
    list?.scrollToEnd({ animated });
  };

  const send = () => {
    const text = draft().trim();
    if (text === "" || isRunning() || getCurrentSessionId() === null) return;
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    batch(() => {
      draft.set("");
      following.set(true);
    });
    void sendMessage(text);
    requestAnimationFrame(() => scrollToEnd(true));
  };

  const stop = () => {
    void cancel();
  };

  const copy = (message: Extract<ChatMessage, { kind: "assistant" }>) => {
    Clipboard.writeText(message.text);
    copiedId.set(message.id);
    if (copiedTimer !== undefined) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => copiedId.set(null), 1400);
  };

  const toggleReasoning = (id: string) => {
    reasoningOpen.update((value) => ({ ...value, [id]: value[id] !== true }));
  };

  const chooseSuggestion = (text: string) => {
    draft.set(text);
    input?.focus();
  };

  cleanup(() => {
    if (copiedTimer !== undefined) clearTimeout(copiedTimer);
  });

  effect(() => {
    const messages = getMessages();
    const last = messages[messages.length - 1];
    const tail = last?.kind === "assistant" ? last.text.length + last.reasoning.length : 0;
    void tail;
    if (following()) requestAnimationFrame(() => list?.scrollToEnd({ animated: true }));
  });

  effect(() => {
    const target = following() ? 0 : 1;
    if (reduceMotion()) jump.set(target);
    else void jump.spring(target, { stiffness: 320, damping: 30 });
  });

  const empty = (
    <View style={{ flex: 1, justifyContent: "center", paddingHorizontal: 24, paddingBottom: 28, gap: 22 }}>
      <View style={{ alignItems: "center", gap: 12 }}>
        <View style={{ width: 68, height: 68, borderRadius: 34, backgroundColor: colors.brandTint, borderWidth: 1, borderColor: alpha(colors.brand, 0.28), alignItems: "center", justifyContent: "center" }}>
          <Text style={{ fontSize: 27, fontWeight: "700", color: colors.brand }}>灯</Text>
        </View>
        <Text style={{ fontSize: 23, fontWeight: "700", color: colors.foreground }}>今天想聊什么？</Text>
        <Text style={{ fontSize: 14, lineHeight: 21, color: colors.mutedForeground, textAlign: "center" }}>
          消息会发送到已连接的 DSH。模型、工具和 API 配置都由 DSH 管理。
        </Text>
      </View>
      <View style={{ gap: 8 }}>
        <Each of={suggestions}>
          {(suggestion) => (
            <Button label={suggestion()} variant="secondary" onPress={() => chooseSuggestion(suggestion())} style={{ alignItems: "flex-start" }} />
          )}
        </Each>
      </View>
    </View>
  );

  const modelLabel = () => {
    const selected = getCatalog()?.default;
    return selected === undefined ? "DSH" : selected.model;
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ paddingTop: safeAreaInsets()().top, backgroundColor: colors.background, borderBottomWidth: 1, borderBottomColor: colors.line }}>
        <View style={{ height: 56, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8 }}>
          <IconButton label="打开菜单" glyph="☰" onPress={props.onMenu} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ numberOfLines: 1, fontSize: 16, fontWeight: "700", color: colors.foreground }}>Sidekick</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <StatusDot tone={connectionTone()} />
              <Text style={{ numberOfLines: 1, fontSize: 11, color: colors.mutedForeground }}>{connectionLabel()}</Text>
            </View>
          </View>
          <IconButton label="新对话" glyph="＋" onPress={props.onNewChat} />
          <IconButton label="连接设置" glyph="⋯" onPress={props.onSettings} />
        </View>
      </View>

      <View style={{ flex: 1 }}>
        <If when={getMessages().length > 0} else={empty}>
          <List
            ref={list}
            each={getMessages()}
            keyExtractor={(message) => message.id}
            estimatedItemSize={132}
            alignment="bottom"
            style={{ flex: 1 }}
            contentStyle={{ paddingTop: 8, paddingBottom: 18 }}
            keyboardDismissMode="interactive"
            maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 40 }}
            scrollEventThrottle={100}
            onScrollDragStart={() => { dragging = true; }}
            onScroll={(event) => {
              if (dragging) following.set(event.offset.y + event.size.height >= event.contentSize.height - 40);
            }}
            onMomentumEnd={() => { dragging = false; }}
            onScrollEnd={() => { dragging = false; }}
          >
            {(item) => (
              <MessageRow
                item={item}
                reasoningOpen={(id) => reasoningOpen()[id] === true}
                onToggleReasoning={toggleReasoning}
                copiedId={copiedId()}
                onCopy={copy}
                onRetry={(message) => { void retry(message.id); }}
              />
            )}
          </List>
        </If>

        <View
          style={{
            pointerEvents: following() ? "none" : "auto",
            position: "absolute",
            right: 18,
            bottom: 14,
            opacity: jump,
            scale: jump.interpolate({ inputRange: [0, 1], outputRange: [0.72, 1] }),
          }}
        >
          <IconButton label="回到最新消息" glyph="↓" onPress={() => scrollToEnd(true)} style={{ backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 22 }} />
        </View>

        <If when={getError()}>
          <View style={{ pointerEvents: "none", position: "absolute", top: 8, left: 12, right: 12, backgroundColor: colors.destructiveTint, borderWidth: 1, borderColor: alpha(colors.destructive, 0.25), borderRadius: radius.control, paddingHorizontal: 12, paddingVertical: 9 }}>
            <Text style={{ numberOfLines: 3, fontSize: 12, lineHeight: 17, color: colors.destructive }}>{getError() ?? ""}</Text>
          </View>
        </If>
      </View>

      <View style={{ paddingHorizontal: 14, paddingTop: 8, paddingBottom: keyboardFrame().height > 0 ? 8 : safeAreaInsets()().bottom + 8, gap: 6 }}>
        <View style={{ ...composerSurface(), padding: 6, gap: 4 }}>
          <Input
            ref={input}
            value={draft()}
            onChange={({ value }) => draft.set(value)}
            multiline
            submitBehavior="newline"
            placeholder="发送消息给 DSH"
            accessibilityLabel="消息输入框"
            onContentSizeChange={({ size }) => inputHeight.set(Math.min(104, Math.max(22, size.height)))}
            style={{
              height: inputHeight() + 18,
              paddingHorizontal: 10,
              paddingVertical: 9,
              fontSize: 15,
              lineHeight: 21,
              color: colors.foreground,
              placeholderColor: colors.mutedForeground,
              caretColor: colors.primary,
              selectionColor: alpha(colors.primary, 0.22),
            }}
          />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 2 }}>
            <Avatar name="你" size={28} />
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={{ numberOfLines: 1, fontSize: 12, fontWeight: "600", color: colors.foreground }}>{modelLabel()}</Text>
              <Text style={{ numberOfLines: 1, fontSize: 10, color: colors.faint }}>{getCurrentSessionId()?.slice(0, 8) ?? "等待会话"}</Text>
            </View>
            <If when={isRunning()} else={
              <View style={{ opacity: draft().trim() === "" ? 0.35 : 1 }}>
                <IconButton label="发送消息" glyph="↑" onPress={send} color={colors.primaryForeground} style={{ backgroundColor: colors.primary, borderRadius: 22 }} />
              </View>
            }>
              <IconButton label="停止生成" glyph="■" onPress={stop} style={{ backgroundColor: colors.raised, borderRadius: 22 }} />
            </If>
          </View>
        </View>
      </View>
    </View>
  );
}
