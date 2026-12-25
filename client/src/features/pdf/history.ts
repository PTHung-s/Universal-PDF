export type Snapshot = { file: File; label: string }
export type History = { entries: Snapshot[]; index: number }

// Keep the immutable input even when recent changes exceed the memory budget.
export function append(history: History, entry: Snapshot): History {
  const entries = [...history.entries.slice(0, history.index + 1), entry]
  let bytes = entries.reduce((sum, item) => sum + item.file.size, 0)
  while (entries.length > 2 && (entries.length > 18 || bytes > 192 * 1024 ** 2)) {
    bytes -= entries.splice(1, 1)[0].file.size
  }
  return { entries, index: entries.length - 1 }
}

export function pdfFile(data: Uint8Array, name: string) {
  if (String.fromCharCode(...data.subarray(0, 5)) !== "%PDF-") throw Error("Invalid PDF")
  return new File([new Uint8Array(data)], name, {type: "application/pdf"})
}

export async function inspectFile(file: File) {
  if (file.size > 128 * 1024 ** 2) return "size"
  if (!(await file.slice(0, 5).text()).startsWith("%PDF-")) return "format"
  // A positive match is a reason to warn, never a certificate authenticity check.
  const reader = file.stream().getReader()
  let tail = ""
  const decoder = new TextDecoder("latin1")
  try {
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      const chunk = tail + decoder.decode(value)
      if (/\/ByteRange\b|\/FT\s*\/Sig\b/.test(chunk)) return "signature"
      tail = chunk.slice(-64)
    }
  } finally { await reader.cancel() }
  return "ok"
}
