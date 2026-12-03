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
  const apiKey = signal(props.config?.apiKey ?? "");
  const model = signal(props.config?.model ?? "deepseek-chat");
  const canSubmit = () => apiKey().trim() !== "" && !props.busy;
  const submit = () => {
    if (!canSubmit()) return;
    void props.onConnect({ apiKey: apiKey().trim(), model: model() }).catch(() => undefined);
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
            <Text style={{ fontSize: 14, color: colors.mutedForeground }}>NSH 原生界面 · 内置 DSH</Text>
          </View>
        </If>
      </View>

      <Card>
        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 18, fontWeight: "600", color: colors.foreground }}>配置 DeepSeek</Text>
          <Text style={{ fontSize: 13, lineHeight: 19, color: colors.mutedForeground }}>
            DSH 后端已打包在 APK 内，启动时会自动运行。只需要填写 DeepSeek API Key。
          </Text>
        </View>
        <View style={{ gap: 8 }}>
          <Text style={{ fontSize: 13, fontWeight: "600", color: colors.foreground }}>DeepSeek API Key</Text>
          <Field
            value={apiKey()}
            onChange={({ value }) => apiKey.set(value)}
            placeholder="sk-…"
            accessibilityLabel="DeepSeek API Key"
            masked
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmit={submit}
            readonly={props.busy}
          />
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.mutedForeground }}>
            Key 只保存在本机 NSH Storage 中，不会写入 APK 或上传到其他服务。
          </Text>
        </View>
        <View style={{ gap: 8 }}>
          <Text style={{ fontSize: 13, fontWeight: "600", color: colors.foreground }}>模型</Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              label="DeepSeek Chat"
              size="small"
              variant={model() === "deepseek-chat" ? "primary" : "secondary"}
              onPress={() => model.set("deepseek-chat")}
              style={{ flex: 1 }}
            />
            <Button
              label="Reasoner"
              size="small"
              variant={model() === "deepseek-reasoner" ? "primary" : "secondary"}
              onPress={() => model.set("deepseek-reasoner")}
              style={{ flex: 1 }}
            />
          </View>
        </View>
        <If when={props.error}>
          <View style={{ backgroundColor: colors.destructiveTint, borderRadius: radius.control, padding: 12 }}>
            <Text style={{ fontSize: 13, lineHeight: 19, color: colors.destructive }}>{props.error ?? ""}</Text>
          </View>
        </If>
        <Button label={props.busy ? "正在启动内置 DSH…" : "保存并开始聊天"} onPress={submit} disabled={!canSubmit()} />
      </Card>

      <View style={{ gap: 6, paddingHorizontal: 4 }}>
        <Text style={{ fontSize: 12, fontWeight: "600", color: colors.faint }}>运行方式</Text>
        <Text style={{ fontSize: 12, lineHeight: 18, color: colors.mutedForeground }}>
          前端由 NSH 原生渲染；后端由 APK 内的 libnode 与 DSH SDK 运行时执行，不连接外部服务器。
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
