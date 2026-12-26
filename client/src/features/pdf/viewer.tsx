"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { useTheme } from "next-themes";
import { transformSize, PdfActionType, PdfErrorCode, PdfPermissionFlag, type PdfBookmarkObject } from "@embedpdf/models";
import type {
  RenderPlugin, AnnotationPlugin, AnnotationScope, BookmarkPlugin, CommandsPlugin, DocumentManagerPlugin, EmbedPdfContainer,
  ExportPlugin, FormPlugin, FullscreenPlugin, I18nPlugin, RedactionPlugin, ScrollPlugin, SelectionPlugin, UIPlugin,
} from "@embedpdf/snippet";
import { decodeAnnotations, decodeXfdf, encodeAnnotations, encodeXfdf, maxTransferBytes } from "./viewer-annotations";
import { ArrowLeft, ArrowRight, Maximize } from "lucide-react";
import { ViewerPalette } from "./viewer-palette";
import { viewerCommands, type PaletteSource } from "./viewer-commands";
import { pageHistory } from "./viewer-navigation";
import { vietnamese } from "./viewer-vi";

export type PageSource = {
  count: number;
  current: () => number;
  size: (page: number) => {width: number; height: number};
  render: (page: number, pixels: number) => Promise<Blob>;
};

export type ViewerHandle = {
  snapshot: () => Promise<Uint8Array>;
  goTo: (page: number) => void;
  selection: () => Promise<string>;
};

type ViewerProps = {
  file: File;
  lang: "vi" | "en";
  onDirty: () => void;
  onReady: (source: PageSource) => void;
  onError: (message: string) => void;
};

type Session = ViewerHandle & {
  palette: () => PaletteSource;
  navigate: (key: string) => void;
  fullscreen: () => void;
  transfer: (format: "json" | "xfdf", source?: File) => Promise<void>;
};

// A concurrent auto-commit can hold the lock and make commit() resolve early.
async function flush(scope: AnnotationScope, signal: AbortSignal) {
  if (!await scope.commit().toPromise()) throw new Error();
  signal.throwIfAborted();
  if (!scope.getState().hasPendingChanges) return;
  await new Promise<void>((resolve, reject) => {
    const finish = (failed: boolean) => {
      clearTimeout(timeout);
      unsubscribe();
      signal.removeEventListener("abort", abort);
      if (failed) reject(new Error());
      else resolve();
    };
    const abort = () => finish(true);
    const timeout = setTimeout(abort, 30000);
    const unsubscribe = scope.onStateChange(state => {
      if (!state.hasPendingChanges) finish(false);
    });
    signal.addEventListener("abort", abort);
  });
}

export const Viewer = forwardRef<ViewerHandle, ViewerProps>(function Viewer(props, ref) {
  const { file, lang } = props;
  const { resolvedTheme } = useTheme();
  const embed = useRef<EmbedPdfContainer | null>(null);
  useEffect(() => {
    embed.current?.setTheme(resolvedTheme === "dark" ? "dark" : "light");
  }, [resolvedTheme]);
  const host = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const callbacks = useRef(props);
  const session = useRef<Session | null>(null);
  const locale = useRef<ReturnType<I18nPlugin["provides"]> | null>(null);
  const [outline, setOutline] = useState<{title:string; page:number}[]>([]);
  const [navigation, setNavigation] = useState<{ back: boolean; forward: boolean; fullscreen: boolean }>();
  const [annotationsReady, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [format, setFormat] = useState<"json" | "xfdf">("json");
  const [skipped, setSkipped] = useState(0);
  useEffect(() => {
    callbacks.current = props;
    locale.current?.setLocale(lang);
  }, [props, lang]);

  useImperativeHandle(ref, () => ({
    async snapshot() {
      const current = session.current;
      if (!current) throw new Error(lang === "vi" ? "PDF chưa sẵn sàng." : "PDF is not ready.");
      return current.snapshot();
    },
    goTo: page => session.current?.goTo(page),
    selection: async () => session.current?.selection() ?? "",
  }), [lang]);

  useEffect(() => {
    const target = host.current!;
    const controller = new AbortController();
    const { signal } = controller;
    const off: Array<() => void> = [];
    let container: EmbedPdfContainer | undefined;
    let startup: ReturnType<typeof setTimeout> | undefined;
    const text = (vi: string, en: string) => callbacks.current.lang === "vi" ? vi : en;
    const fail = () => {
      if (!signal.aborted) callbacks.current.onError(text("Không thể mở PDF. Hãy kiểm tra tệp và thử lại.", "Unable to open PDF. Check the file and try again."));
    };
    const dirty = () => { if (!signal.aborted) callbacks.current.onDirty(); };

    async function start() {
      const sdk = await import("@embedpdf/snippet");
      if (signal.aborted) return;
      container = sdk.default.init({
        type: "container", target, worker: true,
        wasmUrl: new URL(`/pdfium.wasm?v=${sdk.version}`, window.location.origin).href,
        theme: {
          preference: document.documentElement.classList.contains("dark") ? "dark" : "light",
          light: {
            background: { app: "#e8ebef" },
            accent: { primary: "#c63129", primaryHover: "#a32520", primaryLight: "#ffefed" },
            interactive: { selected: "#ffefed", focus: "#c63129" },
          },
          dark: {
            background: { app: "#111318", surface: "#1c1e24", surfaceAlt: "#292c34" },
            accent: { primary: "#ff9088", primaryLight: "#402725", primaryForeground: "#23100f" },
            interactive: { selected: "#402725", focus: "#ff9088" },
          },
        },
        fontFallback: null,
        fonts: { ui: null, signature: { stylesheetUrl: null, fonts: [
          { name: "Cursive", family: "cursive" }, { name: "Serif", family: "serif" },
          { name: "Sans", family: "sans-serif" },
        ] } },
        stamp: { manifests: [] },
        permissions: { enforceDocumentPermissions: true },
        tabBar: "never", documentManager: { maxDocuments: 1 },
        disabledCategories: ["document-open", "document-close", "document-protect", "document-export"],
        i18n: { fallbackLocale: "en" },
        zoom: { defaultZoomLevel: sdk.ZoomMode.Automatic },
        search: { showAllResults: true },
        signature: { mode: sdk.SignatureMode.SignatureAndInitials },
        annotations: { autoOpenLinks: false, autoCommit: true },
        export: { defaultFileName: file.name },
      });
      if (!container) throw new Error();
      embed.current = container;
      container.style.cssText = "display:block;width:100%;height:100%";
      // Engine initialization failures can leave the registry promise unresolved.
      startup = setTimeout(fail, 45000);
      const registry = await container.registry;
      await registry.pluginsReady();
      clearTimeout(startup);
      if (signal.aborted) return;
      const docs = registry.getPlugin<DocumentManagerPlugin>(sdk.DocumentManagerPlugin.id)!.provides();
      const i18n = registry.getPlugin<I18nPlugin>(sdk.I18nPlugin.id)!.provides();
      i18n.registerLocale(vietnamese);
      i18n.setLocale(callbacks.current.lang);
      locale.current = i18n;
      // 2.15.1's outline opens arbitrary PDF URI actions outside autoOpenLinks.
      const ui = registry.getPlugin<UIPlugin>(sdk.UIPlugin.id)!.provides();
      const panel = ui.getSchema().sidebars?.["sidebar-panel"];
      if (panel) ui.mergeSchema({ sidebars: {
        "sidebar-panel": { ...panel, content: { type: "component", componentId: "thumbnails-sidebar" } },
      } });
      const annotations = registry.getPlugin<AnnotationPlugin>(sdk.AnnotationPlugin.id)!.provides();
      const forms = registry.getPlugin<FormPlugin>(sdk.FormPlugin.id)!.provides();
      const redaction = registry.getPlugin<RedactionPlugin>(sdk.RedactionPlugin.id)!.provides();
      const exporter = registry.getPlugin<ExportPlugin>(sdk.ExportPlugin.id)!.provides();
      const scroll = registry.getPlugin<ScrollPlugin>(sdk.ScrollPlugin.id)!.provides();
      const selection = registry.getPlugin<SelectionPlugin>(sdk.SelectionPlugin.id)!.provides();
      off.push(docs.onDocumentError(error => {
        if (error.code !== PdfErrorCode.Password && error.reason?.code !== PdfErrorCode.Password) fail();
      }));
      off.push(docs.onDocumentOpened(({ document: pdf }) => {
        if (!pdf || signal.aborted || session.current) return;
        const { id, pageCount } = pdf;
        const scope = annotations.forDocument(id);
        const viewport = scroll.forDocument(id);
        const commands = registry.getPlugin<CommandsPlugin>(sdk.CommandsPlugin.id)!.provides().forDocument(id);
        const fullscreen = registry.getPlugin<FullscreenPlugin>(sdk.FullscreenPlugin.id)?.provides();
        // The scroll plugin may still be initializing when document-open fires.
        const history = pageHistory(pageCount);
        const syncNavigation = () => setNavigation({
          back: history.canBack, forward: history.canForward,
          fullscreen: Boolean(fullscreen && document.fullscreenEnabled),
        });
        syncNavigation();
        off.push(viewport.onPageChange(({ pageNumber }) => {
          if (!signal.aborted && history.visit(pageNumber)) syncNavigation();
        }));
        function goTo(page: number) {
          if (Number.isInteger(page) && page >= 1 && page <= pageCount) {
            viewport.scrollToPage({ pageNumber: page, behavior: "instant" });
          }
        }
        const bookmarks = registry.getPlugin<BookmarkPlugin>(sdk.BookmarkPlugin.id)?.provides();
        void bookmarks?.forDocument(id).getBookmarks().toPromise().then(({bookmarks}) => {
          if (signal.aborted) return;
          const entries: {title:string; page:number}[] = [];
          let remaining = 2000;
          function visit(nodes: PdfBookmarkObject[], depth = 0) {
            if (depth > 24) return;
            for (const {target, title, children} of nodes) {
              if (--remaining < 0) return;
              const dest = target?.type === 'destination' ? target.destination :
                target?.action.type === PdfActionType.Goto ? target.action.destination : undefined;
              if (dest && Number.isInteger(dest.pageIndex) && dest.pageIndex >= 0 && dest.pageIndex < pageCount) {
                entries.push({title: '· '.repeat(depth) + title.slice(0, 160), page: dest.pageIndex + 1});
              }
              if (children) visit(children, depth + 1);
            }
          }
          visit(bookmarks);
          setOutline(entries);
        }).catch(() => setOutline([]));
        off.push(scope.onAnnotationEvent(event => {
          if (event.type === "loaded") setReady(true);
          else if (!event.committed) dirty();
        }), forms.forDocument(id).onFieldValueChange(dirty),
        redaction.forDocument(id).onRedactionEvent(event => {
          if (event.type === "commit" && event.success) dirty();
        }));
        session.current = {
          async snapshot() {
            try {
              await flush(scope, signal);
              if (pdf.isEncrypted && !pdf.isOwnerUnlocked) throw new Error();
              const bytes = await exporter.forDocument(id).saveAsCopy().toPromise();
              signal.throwIfAborted();
              return new Uint8Array(bytes);
            } catch {
              throw new Error(text("Không thể lưu các thay đổi vào PDF.", "Could not save changes to the PDF."));
            }
          },
          goTo,
          palette: () => ({ pageCount, goTo, commands: viewerCommands(commands, Boolean(fullscreen && document.fullscreenEnabled)) }),
          fullscreen: () => fullscreen?.toggleFullscreen(),
          navigate(key) {
            switch (key) {
              case "Home": return goTo(1);
              case "End": return goTo(pageCount);
              case "PageUp": return goTo(history.page - 1);
              case "PageDown": return goTo(history.page + 1);
              case "ArrowLeft":
              case "ArrowRight": {
                const page = history.move(key === "ArrowLeft" ? -1 : 1);
                if (page !== undefined) {
                  syncNavigation();
                  goTo(page);
                }
              }
            }
          },
          async selection() {
            if (!pdf.isOwnerUnlocked && !(pdf.permissions & PdfPermissionFlag.CopyContents)) return '';
            const lines = await selection.forDocument(id).getSelectedText().toPromise().catch(() => []);
            return signal.aborted ? "" : lines.join("\n");
          },
          async transfer(format, source) {
            const doc = docs.getDocument(id);
            const permission = source ? PdfPermissionFlag.ModifyAnnotations : PdfPermissionFlag.CopyContents;
            if (!doc || (!doc.isOwnerUnlocked && !(doc.permissions & permission))) {
              callbacks.current.onError(text("Tài liệu không cho phép thao tác này.", "Document permissions prohibit this action."));
              return;
            }
            await flush(scope, signal);
            if (source) {
              if (source.size > maxTransferBytes) throw new RangeError();
              const data = await source.text();
              signal.throwIfAborted();
              const ids = new Set(Object.keys(scope.getState().byUid));
              const items = format === "xfdf" ? decodeXfdf(data, pdf, ids) : decodeAnnotations(data, pdf.pageCount, ids);
              if (items.length) {
                scope.importAnnotations(items);
                dirty();
                await flush(scope, signal);
              }
            } else {
              const items = await scope.exportAnnotations().toPromise();
              signal.throwIfAborted();
              const link = document.createElement("a");
              const result = format === "xfdf" ? encodeXfdf(items, pdf) : { blob: encodeAnnotations(items), skipped: 0 };
              setSkipped(result.skipped);
              link.href = URL.createObjectURL(result.blob);
              link.download = `${file.name.replace(/\.pdf$/i, "")}.annotations.${format}`;
              try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(link.href), 1000); }
            }
          },
        };
        const renderer = registry.getPlugin<RenderPlugin>(sdk.RenderPlugin.id)!.provides().forDocument(id);
        callbacks.current.onReady({
          count: pageCount,
          current: () => viewport.getCurrentPage() || 1,
          size: page => {
            const { size, rotation } = pdf.pages[page - 1];
            return transformSize(size, rotation, 1);
          },
          async render(page, pixels) {
            signal.throwIfAborted();
            const { width, height } = pdf.pages[page - 1].size;
            const scaleFactor = pixels / Math.max(width, height);
            return renderer.renderPage({pageIndex: page - 1, options: {
              scaleFactor, rotation: pdf.pages[page - 1].rotation, dpr: 1, withAnnotations: true, withForms: true,
            }}).toPromise();
          },
        });
      }));
      const buffer = await file.arrayBuffer();
      if (!signal.aborted) await docs.openDocumentBuffer({ buffer, name: file.name }).toPromise();
    }
    void start().catch(fail);
    return () => {
      controller.abort();
      clearTimeout(startup);
      off.forEach(unsubscribe => unsubscribe());
      session.current = null;
      locale.current = null;
      // disconnectedCallback unmounts Preact, destroys the registry and closes PDFium.
      embed.current = null;
      container?.remove();
    };
  }, [file]);

  async function transfer(source?: File) {
    const current = session.current;
    if (!current || busy) return;
    setBusy(true);
    setSkipped(0);
    try { await current.transfer(format, source); }
    catch {
      if (session.current === current) callbacks.current.onError(lang === "vi"
        ? `Không thể chuyển chú thích. Kiểm tra loại chú thích, định dạng ${format.toUpperCase()}, trang, mã trùng và giới hạn 16 MiB.`
        : `Annotation transfer failed. Check annotation types, ${format.toUpperCase()} format, page numbers, duplicate IDs and the 16 MiB limit.`);
    } finally { if (session.current === current) setBusy(false); }
  }

  const back = lang === "vi" ? "Quay lại" : "Back";
  const forward = lang === "vi" ? "Tiến tới" : "Forward";
  const fullscreen = lang === "vi" ? "Toàn màn hình" : "Fullscreen";
  return <div className="flex h-full w-full min-h-0 min-w-0 flex-col" lang={lang} tabIndex={0}
    onKeyDownCapture={event => {
      if (!session.current || event.defaultPrevented || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const keys = event.altKey ? ["ArrowLeft", "ArrowRight"] : ["PageUp", "PageDown", "Home", "End"];
      if (!keys.includes(event.key)) return;
      // EmbedPDF renders form fields and editors inside an open shadow root.
      if (event.nativeEvent.composedPath().some(node => node instanceof HTMLElement &&
        (node.isContentEditable || node.matches('input, textarea, select, [role="textbox"], [role="slider"], [role="listbox"], [role="menu"], [role="dialog"]')))) return;
      event.preventDefault();
      event.stopPropagation();
      session.current.navigate(event.key);
    }}>
    <div ref={host} className="min-h-0 min-w-0 flex-1" />
    <div className="ps-view-controls">
      {navigation && <ViewerPalette lang={lang} outline={outline} getSource={() => session.current?.palette()} />}
      <div className="mr-auto flex items-center gap-1">
        <button type="button" className="p-1" title={`${back} (Alt+←)`} aria-label={back} aria-keyshortcuts="Alt+ArrowLeft" disabled={!navigation?.back} onClick={() => session.current?.navigate("ArrowLeft")}><ArrowLeft size={16}/></button>
        <button type="button" className="p-1" title={`${forward} (Alt+→)`} aria-label={forward} aria-keyshortcuts="Alt+ArrowRight" disabled={!navigation?.forward} onClick={() => session.current?.navigate("ArrowRight")}><ArrowRight size={16}/></button>
        {navigation?.fullscreen && <button type="button" className="p-1" title={`${fullscreen} (F11)`} aria-label={fullscreen} onClick={() => session.current?.fullscreen()}><Maximize size={16}/></button>}
      </div>
      {outline.length > 0 && <select className="mr-auto max-w-[40%] min-w-0 bg-background" value="" aria-label={lang === 'vi' ? 'Mục lục' : 'Outline'} onChange={event => session.current?.goTo(Number(event.target.value))}>
        <option value="" disabled>{lang === 'vi' ? 'Mục lục' : 'Outline'}</option>
        {outline.map(({title,page}, i) => <option key={i} value={page}>{page} · {title}</option>)}
      </select>}
      {skipped > 0 && <span role="status">{lang === "vi" ? `Đã bỏ qua ${skipped} chú thích không hỗ trợ XFDF` : `Skipped ${skipped} annotations unsupported by XFDF export`}</span>}
      <details className="ps-transfer" onKeyDown={event => {
        if (event.key === "Escape") {
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
        }
      }} onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
      }}>
        <summary>{lang === "vi" ? "Tệp chú thích" : "Annotation files"}</summary>
        <div>
          <label>{lang === "vi" ? "Chú thích" : "Annotations"} <select className="bg-background" value={format} disabled={busy}
            onChange={event => { setFormat(event.target.value === "xfdf" ? "xfdf" : "json"); setSkipped(0); }}>
            <option value="json">JSON</option><option value="xfdf">XFDF</option>
          </select></label>
          <input hidden ref={picker} type="file" accept={format === "xfdf" ? ".xfdf,application/vnd.adobe.xfdf" : ".json,application/json"} onChange={event => {
            const source = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (source) void transfer(source);
          }} />
          <button type="button" className="p-1 hover:underline disabled:opacity-50" disabled={!annotationsReady || busy} onClick={() => picker.current?.click()}>{lang === "vi" ? "Nhập" : "Import"}</button>
          <button type="button" className="p-1 hover:underline disabled:opacity-50" disabled={!annotationsReady || busy} onClick={() => void transfer()}>{lang === "vi" ? "Xuất" : "Export"}</button>
        </div>
      </details>
    </div>
  </div>;
});
