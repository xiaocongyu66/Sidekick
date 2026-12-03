import { List, mount, Scroll, signal, Text, View, windowSize } from "nsh";
import { Sheet } from "nsh/base";
import type { DshConfig } from "./dsh";
import { ChatPage } from "./pages/Chat";
import { ConnectPage, ConnectionForm } from "./pages/Connect";
import {
  changeAppearance,
  connect,
  disconnect,
  forgetConfig,
  getAppearance,
  getCatalog,
  getConfig,
  getCurrentSessionId,
  getError,
  getSessions,
  getStatus,
  initialize,
  isReady,
  newSession,
  openSession,
  refreshCatalog,
  sessionTitle,
} from "./store";
import { Avatar, Button, Card, Divider, IconButton, StatusDot } from "./ui/controls";
import { alpha, colors, radius } from "./ui/tokens";

void initialize().catch(() => undefined);

function updatedLabel(time: number): string {
  const date = new Date(time);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return `${`${date.getHours()}`.padStart(2, "0")}:${`${date.getMinutes()}`.padStart(2, "0")}`;
  }
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function Splash() {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background, gap: 14 }}>
      <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: colors.brandTint, alignItems: "center", justifyContent: "center" }}>
        <Text style={{ fontSize: 28, fontWeight: "700", color: colors.brand }}>灯</Text>
      </View>
      <Text style={{ fontSize: 15, color: colors.mutedForeground }}>正在唤醒暖灯…</Text>
    </View>
  );
}

function Drawer(props: { open: boolean; onOpenChange: (open: boolean) => void; onSettings: () => void }) {
  const width = () => Math.min(324, windowSize().width - 52);
  return (
    <Sheet
      open={props.open}
      onOpenChange={({ open }) => props.onOpenChange(open)}
      side="left"
      accessibilityLabel="主菜单"
      closeOnSwipe
      popupStyle={{ width: width(), backgroundColor: colors.sidebar, borderRightWidth: 1, borderRightColor: colors.sidebarBorder, padding: 14, gap: 14 }}
      backdropStyle={{ backgroundColor: alpha(colors.foreground, 0.3) }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 4, paddingTop: 4 }}>
        <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: colors.brandTint, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ fontSize: 18, fontWeight: "700", color: colors.brand }}>灯</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 18, fontWeight: "700", color: colors.sidebarForeground }}>Sidekick</Text>
          <Text style={{ fontSize: 11, color: colors.mutedForeground }}>NSH 原生 · DSH 后端</Text>
        </View>
        <IconButton label="关闭菜单" glyph="×" onPress={() => props.onOpenChange(false)} />
      </View>

      <Button label="＋  新对话" onPress={() => { props.onOpenChange(false); void newSession(); }} style={{ alignItems: "center" }} />

      <View style={{ flex: 1, gap: 8, minHeight: 120 }}>
        <Text style={{ fontSize: 11, fontWeight: "700", letterSpacing: 0.5, color: colors.faint, paddingHorizontal: 6 }}>最近会话</Text>
        <If when={getSessions().length > 0} else={<Text style={{ fontSize: 13, lineHeight: 19, color: colors.mutedForeground, padding: 6 }}>还没有会话。发送第一条消息即可开始。</Text>}>
          <List
            each={getSessions()}
            keyExtractor={(session) => session.sessionId}
            estimatedItemSize={58}
            style={{ flex: 1 }}
            contentStyle={{ paddingBottom: 8 }}
          >
            {(session) => (
              <View
                role="button"
                accessibilityLabel={sessionTitle(session().sessionId)}
                accessibilityState={{ selected: getCurrentSessionId() === session().sessionId }}
                onPress={() => { props.onOpenChange(false); void openSession(session().sessionId); }}
                style={{
                  minHeight: 52,
                  justifyContent: "center",
                  gap: 3,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  borderRadius: radius.control,
                  backgroundColor: getCurrentSessionId() === session().sessionId ? colors.sidebarAccent : "transparent",
                }}
              >
                <Text style={{ numberOfLines: 1, fontSize: 14, fontWeight: getCurrentSessionId() === session().sessionId ? "600" : "500", color: colors.sidebarForeground }}>{sessionTitle(session().sessionId)}</Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <StatusDot tone={session().running ? "up" : "faint"} />
                  <Text style={{ flex: 1, fontSize: 11, color: colors.mutedForeground }}>{updatedLabel(session().updatedAt)}</Text>
                  <Text style={{ fontSize: 10, fontFamily: "monospace", color: colors.faint }}>{session().sessionId.slice(0, 6)}</Text>
                </View>
              </View>
            )}
          </List>
        </If>
      </View>

      <Divider />
      <View style={{ gap: 8 }}>
        <Text style={{ fontSize: 11, fontWeight: "700", letterSpacing: 0.5, color: colors.faint, paddingHorizontal: 6 }}>外观</Text>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <Each of={["system", "light", "dark"] as const}>
            {(value) => (
              <Button
                label={value() === "system" ? "跟随系统" : value() === "light" ? "浅色" : "深色"}
                size="small"
                variant={getAppearance() === value() ? "primary" : "secondary"}
                onPress={() => { void changeAppearance(value()); }}
                style={{ flex: 1, paddingHorizontal: 6 }}
              />
            )}
          </Each>
        </View>
      </View>

      <Button label="模型与 API 设置" variant="secondary" onPress={props.onSettings} />

      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: colors.sidebarAccent, borderRadius: radius.control, padding: 10 }}>
        <Avatar name="你" size={36} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 13, fontWeight: "600", color: colors.sidebarForeground }}>本地用户</Text>
          <Text style={{ numberOfLines: 1, fontSize: 10, color: colors.mutedForeground }}>{getConfig()?.model ?? "未配置"}</Text>
        </View>
        <IconButton label="关闭当前会话" glyph="⏏" onPress={disconnect} />
      </View>
    </Sheet>
  );
}

function SettingsSheet(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const busy = () => getStatus() === "authenticating" || getStatus() === "connecting";
  const submit = async (next: DshConfig) => {
    await connect(next);
    props.onOpenChange(false);
  };
  const clear = async () => {
    await forgetConfig();
    props.onOpenChange(false);
  };
  return (
    <Sheet
      open={props.open}
      onOpenChange={({ open }) => props.onOpenChange(open)}
      side="bottom"
      accessibilityLabel="模型与 API 设置"
      closeOnSwipe
      popupStyle={{ maxHeight: windowSize().height * 0.9, backgroundColor: colors.card, borderTopLeftRadius: 26, borderTopRightRadius: 26, padding: 18, gap: 14 }}
      backdropStyle={{ backgroundColor: alpha(colors.foreground, 0.3) }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ flex: 1, fontSize: 19, fontWeight: "700", color: colors.foreground }}>模型与 API</Text>
        <IconButton label="关闭设置" glyph="×" onPress={() => props.onOpenChange(false)} />
      </View>
      <Scroll style={{ flexShrink: 1 }} contentStyle={{ gap: 14, paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
        <ConnectionForm config={getConfig()} busy={busy()} error={getError()} onConnect={submit} embedded />
        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={{ fontSize: 15, fontWeight: "600", color: colors.foreground }}>DSH 模型目录</Text>
              <Text style={{ fontSize: 12, color: colors.mutedForeground }}>API Key 保存在本机，DSH 在 APK 内运行</Text>
            </View>
            <Button label="刷新" size="small" variant="secondary" onPress={() => { void refreshCatalog(); }} />
          </View>
          <If when={getCatalog()} else={<Text style={{ fontSize: 13, color: colors.mutedForeground }}>连接后加载模型目录。</Text>}>
            {(catalog) => (
              <View style={{ gap: 8 }}>
                <Text style={{ fontSize: 12, color: colors.mutedForeground }}>默认：{catalog().default.provider} / {catalog().default.model}</Text>
                <Each of={catalog().groups} key={(group) => group.id}>
                  {(group) => (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <Text style={{ flex: 1, fontSize: 13, color: colors.foreground }}>{group().name}</Text>
                      <Text style={{ fontSize: 12, color: colors.mutedForeground }}>{group().models.length} 个模型</Text>
                    </View>
                  )}
                </Each>
                <If when={catalog().failures.length > 0}>
                  <Text style={{ fontSize: 12, lineHeight: 18, color: colors.warn }}>{catalog().failures.length} 个 Provider 加载失败</Text>
                </If>
              </View>
            )}
          </If>
        </Card>
        <Button label="断开并清除本机配置" variant="danger" onPress={() => { void clear(); }} />
      </Scroll>
    </Sheet>
  );
}

function App() {
  const drawerOpen = signal(false);
  const settingsOpen = signal(false);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <If when={isReady()} else={<Splash />}>
        <If when={getConfig() !== null} else={
          <ConnectPage
            config={null}
            busy={getStatus() === "authenticating" || getStatus() === "connecting"}
            error={getError()}
            onConnect={connect}
          />
        }>
          <View style={{ flex: 1, backgroundColor: colors.background }}>
            <ChatPage
              onMenu={() => drawerOpen.set(true)}
              onNewChat={() => { void newSession(); }}
              onSettings={() => settingsOpen.set(true)}
            />
            <Drawer open={drawerOpen()} onOpenChange={(open) => drawerOpen.set(open)} onSettings={() => { drawerOpen.set(false); settingsOpen.set(true); }} />
            <SettingsSheet open={settingsOpen()} onOpenChange={(open) => settingsOpen.set(open)} />
          </View>
        </If>
      </If>
    </View>
  );
}

mount(App);
