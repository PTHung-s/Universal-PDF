import { execute } from './engine'
import type { Job } from './model'

async function readFont() {
  const response = await fetch(new URL('./NotoSans-Regular.ttf', import.meta.url))
  if (!response.ok) throw Error('font')
  return new Uint8Array(await response.arrayBuffer())
}

self.onmessage = async ({ data }: MessageEvent<Job>) => {
  try {
    const result = await execute(data, readFont)
    self.postMessage(result, { transfer: 'bytes' in result ? [result.bytes.buffer] : [] })
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'input' })
  }
}
