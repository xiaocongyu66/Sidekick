import { computed, Text, View } from "nsh";
import { alpha, colors, radius } from "./tokens";

type MarkdownBlock =
  | { id: string; kind: "paragraph"; text: string }
  | { id: string; kind: "heading"; level: number; text: string }
  | { id: string; kind: "list"; text: string }
  | { id: string; kind: "code"; language: string; text: string };

export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n/gu, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];
  let cursor = 0;
  let nextBlockId = 0;

  const flush = () => {
    if (paragraph.length === 0) return;
    blocks.push({ id: `p-${nextBlockId++}`, kind: "paragraph", text: paragraph.join("\n") });
    paragraph = [];
  };

  while (cursor < lines.length) {
    const line = lines[cursor] ?? "";
    const fence = /^```([A-Za-z0-9_+-]*)\s*$/u.exec(line);
    if (fence !== null) {
      flush();
      const language = fence[1] ?? "";
      const code: string[] = [];
      cursor++;
      while (cursor < lines.length && !/^```\s*$/u.test(lines[cursor] ?? "")) {
        code.push(lines[cursor] ?? "");
        cursor++;
      }
      if (cursor < lines.length) cursor++;
      blocks.push({ id: `c-${nextBlockId++}`, kind: "code", language, text: code.join("\n") });
      continue;
    }

    const heading = /^(#{1,4})\s+(.+)$/u.exec(line);
    if (heading !== null) {
      flush();
      blocks.push({ id: `h-${nextBlockId++}`, kind: "heading", level: heading[1]?.length ?? 1, text: heading[2] ?? "" });
      cursor++;
      continue;
    }

    const list = /^\s*[-*]\s+(.+)$/u.exec(line);
    if (list !== null) {
      flush();
      blocks.push({ id: `l-${nextBlockId++}`, kind: "list", text: list[1] ?? "" });
      cursor++;
      continue;
    }

    if (line.trim() === "") flush();
    else paragraph.push(line);
    cursor++;
  }
  flush();
  return blocks;
}

export function Markdown(props: { text: string; streaming?: boolean }) {
  const blocks = computed(() => parseMarkdown(props.text));
  return (
    <View style={{ gap: 8 }}>
      <Each of={blocks()} key={(block) => block.id}>
        {(block) => {
          const kind = () => block().kind;
          return (
            <View>
              <If when={kind() === "code"} else={
                <If when={kind() === "heading"} else={
                  <If when={kind() === "list"} else={
                    <Text style={{ fontSize: 15, lineHeight: 22, color: colors.foreground }}>{block().kind === "paragraph" ? block().text : ""}</Text>
                  }>
                    <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
                      <Text style={{ fontSize: 15, lineHeight: 22, color: colors.brand }}>•</Text>
                      <Text style={{ flex: 1, fontSize: 15, lineHeight: 22, color: colors.foreground }}>{block().kind === "list" ? block().text : ""}</Text>
                    </View>
                  </If>
                }>
                  <Text style={{
                    fontSize: block().kind === "heading" && block().level === 1 ? 22 : block().kind === "heading" && block().level === 2 ? 19 : 17,
                    lineHeight: 26,
                    fontWeight: "600",
                    color: colors.foreground,
                  }}>
                    {block().kind === "heading" ? block().text : ""}
                  </Text>
                </If>
              }>
                <View style={{ backgroundColor: colors.inset, borderWidth: 1, borderColor: colors.border, borderRadius: radius.inset, padding: 12, gap: 6 }}>
                  <If when={block().kind === "code" && block().language !== ""}>
                    <Text style={{ fontSize: 11, fontFamily: "monospace", color: colors.mutedForeground }}>{block().kind === "code" ? block().language : ""}</Text>
                  </If>
                  <Text style={{ fontSize: 13, lineHeight: 19, fontFamily: "monospace", color: colors.code, userSelect: "text" }}>
                    {block().kind === "code" ? block().text : ""}
                  </Text>
                </View>
              </If>
              <If when={props.streaming && block().id === blocks()[blocks().length - 1]?.id}>
                <Text style={{ fontSize: 15, lineHeight: 22, color: alpha(colors.primary, 0.75) }}>▍</Text>
              </If>
            </View>
          );
        }}
      </Each>
    </View>
  );
}
