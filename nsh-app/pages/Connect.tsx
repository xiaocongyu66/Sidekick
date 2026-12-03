import { safeAreaInsets, Scroll, signal, Text, View } from "nsh";
import type { DshConfig } from "../dsh";
import { Button, Card, Field } from "../ui/controls";
import { alpha, colors, radius } from "../ui/tokens";

export function ConnectionForm(props: {
  config: DshConfig | null;
  busy: boolean;
  error: string | null;
  onConnect: (config: DshConfig) => Promise<void>;
  embedded?: boolean;
}) {
  const baseUrl = signal(props.config?.baseUrl ?? "http://127.0.0.1:3080/");
  const token = signal(props.config?.token ?? "");
  const canSubmit = () => baseUrl().trim() !== "" && token().trim() !== "" && !props.busy;
  const submit = () => {
    if (!canSubmit()) return;
    void props.onConnect({ baseUrl: baseUrl().trim(), token: token().trim() }).catch(() => undefined);
  };

  const content = (
    <View style={{ padding: 20, paddingTop: props.embedded ? 0 : safeAreaInsets()().top + 28, paddingBottom: props.embedded ? 0 : safeAreaInsets()().bottom + 28, gap: 18 }}>
      <View style={{ alignItems: "center", gap: 12, paddingVertical: 12 }}>
        <View style={{
          width: 76,
          height: 76,
          borderRadius: 38,
          backgroundColor: colors.brandTint,
          borderWidth: 1,
          borderColor: alpha(colors.brand, 0.3),
          alignItems: "center",
          justifyContent: "center",
        }}>
          <Text style={{ fontSize: 30, fontWeight: "700", color: colors.brand }}>灯</Text>
        </View>
        <If when={!props.embedded}>
          <View style={{ alignItems: "center", gap: 6 }}>
            <Text style={{ fontSize: 28, fontWeight: "700", letterSpacing: -0.6, color: colors.foreground }}>Sidekick</Text>
            <Text style={{ fontSize: 14, color: colors.mutedForeground }}>NSH 原生界面 · DSH 后端</Text>
          </View>
        </If>
      </View>

      <Card>
        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 18, fontWeight: "600", color: colors.foreground }}>连接 DeepSeek Harness</Text>
          <Text style={{ fontSize: 13, lineHeight: 19, color: colors.mutedForeground }}>
            输入 DSH 服务地址和启动日志中的 token。连接后，会话、模型与工具都由 DSH 执行。
          </Text>
        </View>
        <View style={{ gap: 8 }}>
          <Text style={{ fontSize: 13, fontWeight: "600", color: colors.foreground }}>服务地址</Text>
          <Field
            value={baseUrl()}
            onChange={({ value }) => baseUrl.set(value)}
            placeholder="http://192.168.1.10:3080/"
            accessibilityLabel="DSH 服务地址"
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="next"
            readonly={props.busy}
          />
        </View>
        <View style={{ gap: 8 }}>
          <Text style={{ fontSize: 13, fontWeight: "600", color: colors.foreground }}>启动 Token</Text>
          <Field
            value={token()}
            onChange={({ value }) => token.set(value)}
            placeholder="粘贴 DSH 启动 URL 中的 token"
            accessibilityLabel="DSH 启动 Token"
            masked
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmit={submit}
            readonly={props.busy}
          />
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.mutedForeground }}>
            Token 只保存在本机 NSH Storage 中，用于换取 DSH 的浏览器会话 cookie。
          </Text>
        </View>
        <If when={props.error}>
          <View style={{ backgroundColor: colors.destructiveTint, borderRadius: radius.control, padding: 12 }}>
            <Text style={{ fontSize: 13, lineHeight: 19, color: colors.destructive }}>{props.error ?? ""}</Text>
          </View>
        </If>
        <Button label={props.busy ? "正在连接…" : "连接并开始聊天"} onPress={submit} disabled={!canSubmit()} />
      </Card>

      <View style={{ gap: 6, paddingHorizontal: 4 }}>
        <Text style={{ fontSize: 12, fontWeight: "600", color: colors.faint }}>模型与 API Key</Text>
        <Text style={{ fontSize: 12, lineHeight: 18, color: colors.mutedForeground }}>
          模型 Provider、API Key、插件与工具配置保留在 DSH 端。本应用只连接 DSH，不复制另一套后端。
        </Text>
      </View>
    </View>
  );
  if (props.embedded) return content;
  return (
    <Scroll style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
      {content}
    </Scroll>
  );
}

export function ConnectPage(props: {
  config: DshConfig | null;
  busy: boolean;
  error: string | null;
  onConnect: (config: DshConfig) => Promise<void>;
}) {
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ConnectionForm {...props} />
    </View>
  );
}
