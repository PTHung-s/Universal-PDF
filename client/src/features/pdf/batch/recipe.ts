import {z} from 'zod'

const page = '(?:[1-9]\\d{0,3}(?:\\s*-\\s*[1-9]\\d{0,3})?|odd|even|all)'
const selection = z.string().max(500).regex(new RegExp(`^\\s*${page}(?:\\s*,\\s*${page})*\\s*$`, 'i'))
export const recipeSchema = z.strictObject({
  version: z.literal(1),
  pages: selection,
  reverse: z.boolean(),
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  numbers: z.boolean(),
  overlay: z.boolean(),
  clearInfo: z.boolean(),
  attachments: z.enum(['none','attach','portfolio']),
  split: z.discriminatedUnion('by', [
    z.strictObject({by:z.literal('none')}),
    z.strictObject({by:z.literal('ranges'), ranges:z.string().max(1000).refine(value => {
      const groups = value.split(';')
      return groups.length <= 100 && groups.every(group => selection.safeParse(group).success)
    })}),
    z.strictObject({by:z.literal('pages'), count:z.number().int().min(1).max(1000)}),
    z.strictObject({by:z.literal('size'), kib:z.number().int().min(1).max(51200)}),
  ]),
})
export type Recipe = z.infer<typeof recipeSchema>
export const initial: Recipe = {
  version:1, overlay:false, pages:'all', reverse:false, rotation:0, numbers:false, clearInfo:false,
  attachments:'none', split:{by:'none'},
}
export const MiB = 1024 * 1024
export type Job = {files:File[]; attachments:File[]; overlay?:File; recipe:Recipe}
export function withinLimits(files: File[], attachments: File[], overlay?:File) {
  return files.length > 0 && files.length <= 25 && attachments.length <= 10 &&
    [...files,...attachments,...(overlay?[overlay]:[])].reduce((total,file) => total + file.size, 0) <= 50 * MiB
}
export type Failure = 'invalid'|'protected'|'range'|'limit'|'oversize'|'attachment'
export type Update = {index:number; state:'working'|'done'|Failure; parts:number} | {zip:Uint8Array|null}
