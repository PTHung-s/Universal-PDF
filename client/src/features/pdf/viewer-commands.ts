import type { CommandScope } from "@embedpdf/snippet";

// Keep the palette limited to viewer controls. PDF actions, links and destructive
// commands must never become executable through a matching title or typed ID.
const controls = [
  "panel:toggle-search", "panel:toggle-sidebar", "panel:toggle-comment",
  "zoom:in", "zoom:out", "zoom:fit-page", "zoom:fit-width", "zoom:marquee",
  "scroll:next-page", "scroll:previous-page", "scroll:vertical", "scroll:horizontal",
  "spread:none", "spread:odd", "spread:even", "rotate:clockwise", "rotate:counter-clockwise",
  "pan:toggle", "pointer:toggle", "document:fullscreen",
];

export type ViewerCommand = { label: string; run: () => void };
export type OutlineEntry = { title: string; page: number };
export type PaletteSource = {
  commands: ViewerCommand[];
  pageCount: number;
  goTo: (page: number) => void;
};

export function viewerCommands(scope: CommandScope, fullscreen: boolean): ViewerCommand[] {
  return controls.flatMap(id => {
    if (id === "document:fullscreen" && !fullscreen) return [];
    const command = scope.resolve(id);
    if (!command.visible || command.disabled) return [];
    return [{ label: command.label, run() {
      const latest = scope.resolve(id);
      if (latest.visible && !latest.disabled) scope.execute(id, "ui");
    } }];
  });
}

function normalize(value: string) {
  return value.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ", "d");
}

export function paletteResults(source: PaletteSource, outline: OutlineEntry[], query: string, lang: "vi" | "en") {
  const { commands, pageCount, goTo } = source;
  const term = normalize(query);
  const page = Number(/^(?:(?:page|trang|#)\s*)?(\d+)$/.exec(term)?.[1]);
  const results: (ViewerCommand & { page?: number })[] = [];
  if (page >= 1 && page <= pageCount) {
    results.push({ label: `${lang === "vi" ? "Đến trang" : "Go to page"} ${page}`, run: () => goTo(page) });
  }
  for (const command of commands) {
    if (normalize(command.label).includes(term)) results.push(command);
  }
  for (const entry of outline) {
    if (entry.page >= 1 && entry.page <= pageCount && Number.isInteger(entry.page) && normalize(entry.title).includes(term)) {
      results.push({ label: entry.title, page: entry.page, run: () => goTo(entry.page) });
    }
    if (results.length >= 80) break;
  }
  return results;
}
