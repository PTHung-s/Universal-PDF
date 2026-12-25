// Recovery is deliberately scoped to this tab. Closing it drops the decryption key.
const keyName = "universal-pdf.draft.v1"
const retention = 24 * 3600_000
interface Entry { expires: number; iv: Uint8Array<ArrayBuffer>; bytes: ArrayBuffer }

async function transaction<T>(operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("universal-pdf", 1)
    request.onupgradeneeded = () => request.result.createObjectStore("drafts")
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("drafts", "readwrite")
      const request = operation(tx.objectStore("drafts"))
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

async function key(raw: string) {
  return crypto.subtle.importKey("raw", Uint8Array.from(atob(raw), c => c.charCodeAt(0)), "AES-GCM", false, ["encrypt", "decrypt"])
}

export async function recoverDraft() {
  await transaction(store => {
    const cursor = store.openCursor()
    cursor.onsuccess = () => {
      const item = cursor.result
      if (!item) return
      if (item.value.expires < Date.now()) item.delete()
      item.continue()
    }
    return cursor
  })
  const ref = sessionStorage.getItem(keyName)
  if (!ref) return null
  const [id, secret] = ref.split(".")
  const entry: Entry | undefined = await transaction(store => store.get(id))
  if (!entry || entry.expires <= Date.now()) return null
  const bytes = await crypto.subtle.decrypt({name: "AES-GCM", iv: entry.iv}, await key(secret), entry.bytes)
  return new File([bytes], "recovered.pdf", {type: "application/pdf"})
}

export async function saveDraft(file: File, current: () => boolean) {
  const secret = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
  const id = crypto.randomUUID()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const bytes = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(secret), await file.arrayBuffer())
  if (!current()) return
  await transaction(store => store.put({ iv, bytes, expires: Date.now() + retention }, id))
  if (!current()) return transaction(store => store.delete(id))
  const old = sessionStorage.getItem(keyName)?.split(".")[0]
  sessionStorage.setItem(keyName, `${id}.${secret}`)
  if (old) await transaction(store => store.delete(old))
}

export async function clearDraft() {
  const id = sessionStorage.getItem(keyName)?.split(".")[0]
  sessionStorage.removeItem(keyName)
  if (id) await transaction(store => store.delete(id))
}
