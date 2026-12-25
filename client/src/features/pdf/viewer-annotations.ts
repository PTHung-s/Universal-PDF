import {
  PdfAnnotationSubtype as Kind, PdfAnnotationFlagName, PdfAnnotationReplyType,
  PdfAnnotationBorderStyle, PdfAnnotationState, PdfAnnotationStateModel, type PdfDocumentObject, type Rect,
} from "@embedpdf/models";
import type { AnnotationTransferItem } from "@embedpdf/snippet";
import { z } from "zod";

export const maxTransferBytes = 16 * 1024 * 1024;
const portable = new Set([
  Kind.TEXT, Kind.FREETEXT, Kind.LINE, Kind.SQUARE, Kind.CIRCLE, Kind.POLYGON,
  Kind.POLYLINE, Kind.HIGHLIGHT, Kind.UNDERLINE, Kind.SQUIGGLY, Kind.STRIKEOUT,
  Kind.STAMP, Kind.CARET, Kind.INK, Kind.REDACT,
]);
const coordinate = z.number().min(-1e6).max(1e6);
const point = z.object({ x: coordinate, y: coordinate });
const dimension = z.number().min(0).max(1e6);
const rect = z.object({ origin: point, size: z.object({ width: dimension, height: dimension }) });
const forbidden = new Set(Object.getOwnPropertyNames(Object.prototype).concat("prototype"));
const transfer = z.array(z.object({
  annotation: z.looseObject({
    id: z.string().min(1).max(512).refine(id => !forbidden.has(id)),
    type: z.number().int().refine(type => portable.has(type)),
    pageIndex: z.number().int().nonnegative(), rect,
    created: z.coerce.date().optional(), modified: z.coerce.date().optional(),
    author: z.string().optional(), contents: z.string().optional(),
    vertices: z.array(point).optional(), segmentRects: z.array(rect).optional(),
    linePoints: z.object({ start: point, end: point }).optional(),
    unrotatedRect: rect.optional(), rotation: coordinate.optional(),
    fontSize: dimension.optional(), strokeWidth: dimension.optional(),
    inReplyToId: z.string().refine(id => !forbidden.has(id)).optional(),
    inkList: z.array(z.looseObject({ points: z.array(point).min(1) })).optional(),
  }),
  ctx: z.object({
    data: z.string().min(1).transform(value => Uint8Array.from(atob(value), c => c.charCodeAt(0)).buffer),
    mimeType: z.enum(["application/pdf", "image/png", "image/jpeg", "image/webp"]).optional(),
  }).optional(),
})).max(10000);

export function encodeAnnotations(items: AnnotationTransferItem[]) {
  const data = items.filter(item => portable.has(item.annotation.type));
  const json = JSON.stringify(data, (_, value) => {
    if (!(value instanceof ArrayBuffer)) return value;
    const bytes = new Uint8Array(value);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
  });
  const blob = new Blob([json], { type: "application/json" });
  if (blob.size > maxTransferBytes || data.length > 10000) throw new RangeError();
  return blob;
}

export function decodeAnnotations(json: string, pages: number, ids: Set<string>): AnnotationTransferItem[] {
  if (json.length > maxTransferBytes) throw new RangeError();
  const items = transfer.parse(JSON.parse(json, (key, value) => {
    if (forbidden.has(key) || (typeof value === "number" && !Number.isFinite(value)) ||
        (typeof value === "string" && /url\s*\(/i.test(value) && key !== "contents")) throw new TypeError();
    return value;
  }));
  for (const { annotation: a, ctx } of items) {
    if (a.pageIndex >= pages || ids.has(a.id) || (ctx && a.type !== Kind.STAMP) ||
        (a.type === Kind.INK && !a.inkList?.length) ||
        (a.type === Kind.LINE && !a.linePoints) ||
        (a.type === Kind.FREETEXT && a.contents === undefined) ||
        ([Kind.HIGHLIGHT, Kind.STRIKEOUT, Kind.SQUIGGLY, Kind.UNDERLINE, Kind.REDACT].includes(a.type) && !a.segmentRects) ||
        ([Kind.POLYGON, Kind.POLYLINE].includes(a.type) && (a.vertices?.length ?? 0) < 2)) throw new TypeError();
    ids.add(a.id);
  }
  // Each subtype carries additional SDK-specific appearance properties.
  return items as AnnotationTransferItem[];
}

const namespace = "http://ns.adobe.com/xfdf/";
const tags = new Map([
  [Kind.TEXT, "text"], [Kind.SQUARE, "square"], [Kind.CIRCLE, "circle"],
  [Kind.HIGHLIGHT, "highlight"], [Kind.UNDERLINE, "underline"],
  [Kind.SQUIGGLY, "squiggly"], [Kind.STRIKEOUT, "strikeout"],
]);
const flagNames = new Map(Object.values(PdfAnnotationFlagName).map(flag => [flag.toLowerCase(), flag]));
type Pages = Pick<PdfDocumentObject, "pages" | "normalizedRotation">;

// Match PDFium's device coordinates and the PDF user space used by XFDF.
function coordinates(doc: Pages, index: number) {
  const page = doc.pages[index];
  if (!page) throw new RangeError();
  const { width, height } = page.size;
  const { left, bottom } = page.boxes?.crop ?? { left: 0, bottom: 0 };
  const rotation = doc.normalizedRotation ? 0 : page.rotation;
  function transform(x: number, y: number, inverse: boolean) {
    switch (rotation) {
      case 1: return [y, x];
      case 2: return [width - x, y];
      case 3: return inverse ? [width - y, height - x] : [height - y, width - x];
      default: return [x, height - y];
    }
  }
  return {
    fromPdf([l, b, r, t]: number[]) {
      if (!(l < r && b < t)) throw new RangeError();
      const [x, y] = transform(l - left, b - bottom, true);
      const [u, v] = transform(r - left, t - bottom, true);
      return { origin: { x: Math.min(x, u), y: Math.min(y, v) }, size: { width: Math.abs(x - u), height: Math.abs(y - v) } };
    },
    toPdf({ origin: { x, y }, size }: Rect) {
      const [a, b] = transform(x, y, false);
      const [c, d] = transform(x + size.width, y + size.height, false);
      return [left + Math.min(a, c), bottom + Math.min(b, d), left + Math.max(a, c), bottom + Math.max(b, d)];
    },
  };
}

function numbers(value: string | null) {
  if (!value) throw new TypeError();
  return value.trim().split(/\s*,\s*|\s+/).map(part => {
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(part) || Math.abs(Number(part)) > 1e6) throw new RangeError();
    return Number(part);
  });
}

function children(element: Element) {
  const elements: Element[] = [];
  for (const node of Array.from(element.childNodes)) {
    if (node.nodeType === 3 && !node.textContent?.trim()) continue;
    if (node.nodeType !== 1 || (node as Element).namespaceURI !== namespace) throw new TypeError();
    elements.push(node as Element);
  }
  return elements;
}

export function decodeXfdf(xml: string, doc: Pages, ids: Set<string>): AnnotationTransferItem[] {
  if (xml.length > maxTransferBytes || /<!|<\?(?!xml\s)/i.test(xml)) throw new TypeError();
  const root = new DOMParser().parseFromString(xml, "application/xml").documentElement;
  if (root.namespaceURI !== namespace || root.localName !== "xfdf") throw new TypeError();
  const sections = children(root);
  if (sections.length !== 1 || sections[0].localName !== "annots") throw new TypeError();
  const nodes = children(sections[0]);
  if (!nodes.length || nodes.length > 10000) throw new RangeError();
  const items = nodes.map(node => {
    const type = Array.from(tags).find(([, name]) => name === node.localName)?.[0];
    const attr = (name: string) => node.getAttribute(name);
    if (type === undefined || !/^\d+$/.test(attr("page") ?? "")) throw new TypeError();
    const pageIndex = Number(attr("page"));
    const { fromPdf } = coordinates(doc, pageIndex);
    const box = numbers(attr("rect"));
    if (box.length !== 4) throw new TypeError();
    const content = children(node);
    if (content.length > 1 || content.some(el => el.localName !== "contents" || el.getElementsByTagName("*").length)) throw new TypeError();
    const color = attr("color") ?? (type === Kind.HIGHLIGHT || type === Kind.TEXT ? "#FFFF00" : "#FF0000");
    const fill = attr("interior-color");
    const opacity = numbers(attr("opacity") ?? "1");
    const width = numbers(attr("width") ?? "1");
    if (![color, fill ?? color].every(c => /^#[a-f\d]{6}$/i.test(c)) || opacity.length !== 1 ||
        opacity[0] < 0 || opacity[0] > 1 || width.length !== 1 || width[0] < 0 || width[0] > 1000) throw new TypeError();
    const flags = (attr("flags") || "print").split(",").map(value => {
      const flag = flagNames.get(value.trim().toLowerCase());
      if (!flag) throw new TypeError();
      return flag;
    });
    const inReplyToId = attr("inreplyto") ?? undefined;
    if (attr("replyType") && attr("replyType") !== "R") throw new TypeError();
    const base = {
      id: attr("name") ?? crypto.randomUUID(), type, pageIndex, rect: fromPdf(box), flags,
      contents: content[0]?.textContent ?? "", author: attr("title") ?? "", subject: attr("subject") ?? "",
      inReplyToId, replyType: inReplyToId ? PdfAnnotationReplyType.Reply : undefined,
      color, strokeColor: color, opacity: opacity[0],
    };
    if (type === Kind.TEXT) {
      const state = attr("state");
      const stateModel = attr("statemodel");
      if (state === null && stateModel === null) return { annotation: base };
      return { annotation: { ...base, state: z.enum(PdfAnnotationState).parse(state),
        stateModel: z.enum(PdfAnnotationStateModel).parse(stateModel) } };
    }
    if (type === Kind.CIRCLE || type === Kind.SQUARE) return { annotation: {
      ...base, color: fill ?? "transparent", strokeStyle: PdfAnnotationBorderStyle.SOLID, strokeWidth: width[0],
    } };
    const points = numbers(attr("coords"));
    if (points.length % 8 || points.length > 8 * 10000) throw new TypeError();
    const segmentRects = [];
    for (let i = 0; i < points.length; i += 8) {
      const [l, t, r, top, left, b, right, bottom] = points.slice(i, i + 8);
      if (l !== left || r !== right || t !== top || b !== bottom) throw new TypeError();
      segmentRects.push(fromPdf([l, b, r, t]));
    }
    return { annotation: { ...base, segmentRects } };
  });
  // Validate the whole batch before the SDK sees any edits. Replies must resolve within it.
  const batch = new Map(items.map(({ annotation }) => [annotation.id, annotation]));
  for (const { annotation } of items) {
    let current = annotation;
    for (let depth = 0; current.inReplyToId !== undefined; depth++) {
      const parent = batch.get(current.inReplyToId);
      if (!parent || parent.pageIndex !== annotation.pageIndex || depth >= 64) throw new TypeError();
      current = parent;
    }
  }
  return decodeAnnotations(JSON.stringify(items), doc.pages.length, ids);
}

function escapeXml(value: string) {
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(value)) throw new TypeError();
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("\r", "&#13;").replaceAll("\n", "&#10;").replaceAll("\t", "&#9;");
}

export function encodeXfdf(items: AnnotationTransferItem[], doc: Pages) {
  const rows: string[] = [];
  for (const { annotation: a } of items) {
    const tag = tags.get(a.type);
    if (!tag) continue;
    const { toPdf } = coordinates(doc, a.pageIndex);
    const attrs: Record<string, string> = { page: String(a.pageIndex), name: a.id, rect: toPdf(a.rect).join(",") };
    if (a.author) attrs.title = a.author;
    if (a.subject) attrs.subject = a.subject;
    if (a.flags?.length) attrs.flags = a.flags.join(",").toLowerCase();
    if (a.inReplyToId) {
      if (a.replyType === PdfAnnotationReplyType.Group) throw new TypeError();
      attrs.inreplyto = a.inReplyToId;
      attrs.replyType = "R";
    }
    if ("opacity" in a && a.opacity !== undefined) attrs.opacity = String(a.opacity);
    if (a.type === Kind.TEXT && a.state && a.stateModel) {
      attrs.state = a.state;
      attrs.statemodel = a.stateModel;
    }
    if ("strokeColor" in a && a.strokeColor && a.strokeColor !== "transparent") attrs.color = a.strokeColor;
    if (a.type === Kind.SQUARE || a.type === Kind.CIRCLE) {
      if (a.color && a.color !== "transparent") attrs["interior-color"] = a.color;
      attrs.width = String(a.strokeWidth);
    } else if ("color" in a && a.color && a.color !== "transparent") attrs.color = a.color;
    if ("segmentRects" in a) attrs.coords = a.segmentRects.flatMap(rect => {
      const [l, b, r, t] = toPdf(rect);
      return [l, t, r, t, l, b, r, b];
    }).join(",");
    const attributes = Object.entries(attrs).map(([key, value]) => `${key}="${escapeXml(value)}"`).join(" ");
    rows.push(`<${tag} ${attributes}><contents>${escapeXml(a.contents ?? "")}</contents></${tag}>`);
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?><xfdf xmlns="${namespace}" xml:space="preserve"><annots>${rows.join("")}</annots></xfdf>`;
  const blob = new Blob([xml], { type: "application/vnd.adobe.xfdf" });
  if (blob.size > maxTransferBytes) throw new RangeError();
  decodeXfdf(xml, doc, new Set());
  return { blob, skipped: items.length - rows.length };
}
