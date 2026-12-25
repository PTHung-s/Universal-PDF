import { useEffect, useId, useRef, useState } from "react";
import { Bookmark, Command, Search, X } from "lucide-react";
import { paletteResults, type PaletteSource, type OutlineEntry } from "./viewer-commands";

type Props = {
  lang: "vi" | "en";
  outline: OutlineEntry[];
  getSource: () => PaletteSource | undefined;
};

export function ViewerPalette({ lang, outline, getSource }: Props) {
  const vi = lang === "vi";
  const title = vi ? "Lệnh PDF" : "PDF commands";
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<PaletteSource>();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const items = source ? paletteResults(source, outline, query, lang) : [];
  const active = Math.min(index, items.length - 1);

  function open() {
    const current = getSource();
    if (!current || !dialog.current) return;
    setQuery("");
    setIndex(0);
    setSource(current);
    // Native modal focus containment and restoration also cover shadow DOM callers.
    dialog.current.showModal();
    input.current?.focus();
  }

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.shiftKey ||
        !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      const button = trigger.current;
      if (!button || button.closest("[hidden], [inert]") || !button.getClientRects().length || document.querySelector(":modal")) return;
      if (event.composedPath().some(node => node instanceof HTMLElement &&
        (node.isContentEditable || node.matches('input, textarea, select, [role="textbox"], [role="dialog"]')))) return;
      event.preventDefault();
      button.click();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  useEffect(() => {
    if (source) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId, source, query]);

  function choose(position: number) {
    if (!items[position]) return;
    dialog.current?.close();
    items[position].run();
  }

  return <>
    <button ref={trigger} type="button" className="flex items-center gap-1 p-1" aria-keyshortcuts="Control+k Meta+k"
      title={`${title} (Ctrl/⌘ K)`} aria-label={title} aria-haspopup="dialog" onClick={open}>
      <Command size={15}/><span className="hidden sm:inline">{title}</span>
    </button>
    <dialog ref={dialog} aria-label={title} className="m-auto w-[min(30rem,92vw)] rounded-xl border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/40"
      onClose={() => setSource(undefined)} onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape" || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")) {
          event.preventDefault();
          dialog.current?.close();
        } else if (event.target === input.current && ["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) {
          event.preventDefault();
          if (event.key === "Enter") choose(active);
          else if (items.length) setIndex((active + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length);
        }
      }}>
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <Search size={16}/>
        <input ref={input} role="combobox" aria-expanded={!!source} aria-autocomplete="list" aria-label={title} aria-controls={listId}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined} autoComplete="off" className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none"
          placeholder={vi ? "Tìm lệnh, mục lục hoặc nhập số trang…" : "Search commands, bookmarks or type a page…"}
          value={query} onChange={event => { setQuery(event.target.value); setIndex(0); }}/>
        <button type="button" className="p-1" aria-label={vi ? "Đóng" : "Close"} onClick={() => dialog.current?.close()}><X size={16}/></button>
      </div>
      <div id={listId} role="listbox" aria-label={title} className="max-h-[50dvh] overflow-y-auto p-1 text-sm">
        {items.map((item, i) => <div key={i} id={`${listId}-${i}`} role="option" aria-selected={active === i}
          className="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 hover:bg-muted aria-selected:bg-primary aria-selected:text-primary-foreground"
          onMouseDown={event => event.preventDefault()} onClick={() => choose(i)}>
          {item.page && <Bookmark size={14} className="shrink-0"/>}<span className="truncate">{item.label}</span>
          {item.page && <span className="ml-auto shrink-0 text-xs">{vi ? "Trang" : "Page"} {item.page}</span>}
        </div>)}
      </div>
      {!items.length && <p role="status" className="p-3">{vi ? "Không có kết quả" : "No matches"}</p>}
      <div className="flex justify-between border-t px-3 py-2 text-xs text-muted-foreground">
        <span>↑ ↓ · Enter · Esc</span><span>{vi ? "Trang" : "Pages"} 1–{source?.pageCount}</span>
      </div>
    </dialog>
  </>;
}
