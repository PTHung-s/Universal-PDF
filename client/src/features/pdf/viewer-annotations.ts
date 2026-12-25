import { PdfAnnotationSubtype as Kind } from "@embedpdf/models";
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
