import type { Tokens, ViewStyle } from "nsh";
import { token } from "nsh";

function palette<K extends string>(names: Record<K, keyof Tokens>): Record<K, string> {
  const result = {} as Record<K, string>;
  for (const key of Object.keys(names) as K[]) {
    Object.defineProperty(result, key, {
      enumerable: true,
      get: () => token(names[key]),
    });
  }
  return result;
}

export const colors = palette({
  background: "background",
  foreground: "foreground",
  card: "card",
  cardForeground: "card-foreground",
  popover: "popover",
  popoverForeground: "popover-foreground",
  primary: "primary",
  primaryForeground: "primary-foreground",
  secondary: "secondary",
  secondaryForeground: "secondary-foreground",
  muted: "muted",
  mutedForeground: "muted-foreground",
  accent: "accent",
  accentForeground: "accent-foreground",
  destructive: "destructive",
  border: "border",
  input: "input",
  ring: "ring",
  sidebar: "sidebar",
  sidebarForeground: "sidebar-foreground",
  sidebarAccent: "sidebar-accent",
  sidebarAccentForeground: "sidebar-accent-foreground",
  sidebarBorder: "sidebar-border",
  inset: "inset",
  raised: "raised",
  field: "field",
  line: "line",
  hover: "hover",
  faint: "faint",
  brand: "brand",
  brandTint: "brand-tint",
  track: "track",
  knob: "knob",
  code: "code",
  info: "info",
  warn: "warn",
  up: "up",
  down: "down",
  infoTint: "info-tint",
  warnTint: "warn-tint",
  destructiveTint: "destructive-tint",
  upTint: "up-tint",
  downTint: "down-tint",
});

export const radius = {
  get control() { return token("radius-control"); },
  get card() { return token("radius-card"); },
  get inset() { return token("radius"); },
};

export const motion = {
  quick: 140,
  normal: 220,
  settle: 280,
} as const;

export function alpha(color: string, amount: number): string {
  return `color-mix(in srgb, ${color} ${Math.round(amount * 100)}%, transparent)`;
}

export const pressFeedback: ViewStyle = { opacity: 0.72 };

export function focusRing(): ViewStyle {
  return {
    borderColor: colors.ring,
    outlineStyle: "solid",
    outlineWidth: 2,
    outlineColor: alpha(colors.ring, 0.35),
    outlineOffset: 2,
  };
}

export function composerSurface(): ViewStyle {
  return {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 24,
    borderCurve: "continuous",
  };
}
