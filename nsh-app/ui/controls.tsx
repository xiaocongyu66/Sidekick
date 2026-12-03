import type { JSX, ViewStyle } from "nsh";
import { Text, View } from "nsh";
import { Button as BaseButton, Input, type InputProps } from "nsh/base";
import { alpha, colors, focusRing, pressFeedback, radius } from "./tokens";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

export function Button(props: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: "small" | "medium";
  disabled?: boolean;
  selected?: boolean;
  style?: ViewStyle;
}) {
  const variant = () => props.variant ?? "primary";
  const background = () => {
    if (variant() === "primary") return colors.primary;
    if (variant() === "danger") return colors.destructive;
    if (variant() === "secondary") return colors.secondary;
    return "transparent";
  };
  const foreground = () => {
    if (variant() === "primary") return colors.primaryForeground;
    if (variant() === "danger") return colors.card;
    if (variant() === "secondary") return colors.secondaryForeground;
    return colors.foreground;
  };
  return (
    <BaseButton
      onPress={props.onPress}
      disabled={props.disabled}
      selected={props.selected}
      accessibilityLabel={props.label}
      activeStyle={props.disabled ? undefined : pressFeedback}
      focusVisibleStyle={focusRing()}
      style={[
        {
          minHeight: props.size === "small" ? 36 : 44,
          paddingHorizontal: props.size === "small" ? 12 : 18,
          paddingVertical: props.size === "small" ? 6 : 10,
          borderRadius: radius.control,
          borderCurve: "continuous",
          borderWidth: variant() === "ghost" ? 0 : 1,
          borderColor: variant() === "secondary" ? colors.border : "transparent",
          backgroundColor: props.selected && variant() === "ghost" ? colors.accent : background(),
          alignItems: "center",
          justifyContent: "center",
          opacity: props.disabled ? 0.4 : 1,
          transitionProperty: "background-color, opacity",
          transitionDuration: 140,
        },
        props.style ?? null,
      ]}
    >
      <Text style={{ fontSize: props.size === "small" ? 13 : 15, fontWeight: "600", color: foreground() }}>
        {props.label}
      </Text>
    </BaseButton>
  );
}

export function IconButton(props: {
  label: string;
  glyph: string;
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
  tone?: "default" | "primary" | "danger";
  color?: string;
  style?: ViewStyle;
}) {
  const tint = () => props.color ?? (props.tone === "primary" ? colors.primary : props.tone === "danger" ? colors.destructive : colors.foreground);
  return (
    <BaseButton
      onPress={props.onPress}
      disabled={props.disabled}
      selected={props.selected}
      accessibilityLabel={props.label}
      activeStyle={props.disabled ? undefined : pressFeedback}
      focusVisibleStyle={focusRing()}
      style={[
        {
          width: 44,
          height: 44,
          borderRadius: radius.control,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: props.selected ? colors.accent : "transparent",
          opacity: props.disabled ? 0.35 : 1,
          transitionProperty: "background-color, opacity",
          transitionDuration: 140,
        },
        props.style ?? null,
      ]}
    >
      <Text style={{ fontSize: 22, lineHeight: 24, fontWeight: "500", color: tint() }}>{props.glyph}</Text>
    </BaseButton>
  );
}

type FieldProps = Pick<InputProps,
  | "value"
  | "onChange"
  | "placeholder"
  | "accessibilityLabel"
  | "multiline"
  | "masked"
  | "keyboardType"
  | "returnKeyType"
  | "onSubmit"
  | "autoCapitalize"
  | "autoCorrect"
  | "editable"
  | "testID"
>;

export function Field(props: FieldProps & { style?: ViewStyle }) {
  return (
    <View
      style={[
        {
          backgroundColor: colors.field,
          borderWidth: 1,
          borderColor: colors.input,
          borderRadius: radius.control,
          paddingHorizontal: 14,
          paddingVertical: 11,
          minHeight: 46,
        },
        props.style ?? null,
      ]}
    >
      <Input
        value={props.value}
        onChange={props.onChange}
        placeholder={props.placeholder}
        accessibilityLabel={props.accessibilityLabel}
        multiline={props.multiline}
        masked={props.masked}
        keyboardType={props.keyboardType}
        returnKeyType={props.returnKeyType}
        onSubmit={props.onSubmit}
        autoCapitalize={props.autoCapitalize}
        autoCorrect={props.autoCorrect}
        editable={props.editable}
        testID={props.testID}
        style={{
          color: colors.foreground,
          placeholderColor: colors.mutedForeground,
          caretColor: colors.primary,
          selectionColor: alpha(colors.primary, 0.22),
          fontSize: 15,
          lineHeight: 21,
        }}
      />
    </View>
  );
}

export function Avatar(props: { name: string; size?: number }) {
  const size = () => props.size ?? 40;
  const label = () => props.name.trim().slice(0, 1).toUpperCase() || "?";
  return (
    <View
      accessibilityLabel={props.name}
      style={{
        width: size(),
        height: size(),
        borderRadius: size() / 2,
        backgroundColor: colors.brandTint,
        borderWidth: 1,
        borderColor: alpha(colors.brand, 0.28),
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ fontSize: size() * 0.38, fontWeight: "700", color: colors.brand }}>{label()}</Text>
    </View>
  );
}

export function StatusDot(props: { tone: "up" | "warn" | "down" | "faint"; label?: string }) {
  const tint = () => props.tone === "up" ? colors.up : props.tone === "warn" ? colors.warn : props.tone === "down" ? colors.down : colors.faint;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: tint(), transitionProperty: "background-color", transitionDuration: 160 }} />
      <If when={props.label}>
        <Text style={{ fontSize: 12, color: colors.mutedForeground }}>{props.label}</Text>
      </If>
    </View>
  );
}

export function Divider(props: { inset?: number }) {
  return <View style={{ height: 1, marginHorizontal: props.inset ?? 0, backgroundColor: colors.line }} />;
}

export function Card(props: { children: JSX.Element; style?: ViewStyle }) {
  return (
    <View
      style={[
        {
          backgroundColor: colors.card,
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: radius.card,
          borderCurve: "continuous",
          padding: 16,
          gap: 12,
        },
        props.style ?? null,
      ]}
    >
      {props.children}
    </View>
  );
}
