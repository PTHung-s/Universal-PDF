import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const dynamic = "force-static";

// Next's static export copies this exact version of the snippet's engine.
export async function GET() {
  const wasm = await readFile(join(process.cwd(), "node_modules/@embedpdf/snippet/dist/pdfium.wasm"));
  return new Response(new Uint8Array(wasm), {
    headers: { "Content-Type": "application/wasm", "X-Content-Type-Options": "nosniff" },
  });
}
