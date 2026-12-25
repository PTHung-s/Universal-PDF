import {runBatch} from './process'
import type {Job} from './recipe'

self.onmessage = ({data}:MessageEvent<Job>) => {
  runBatch(data, update => {
    self.postMessage(update,{transfer:'zip' in update && update.zip ? [update.zip.buffer] : []})
  }).catch(() => self.postMessage({error:true}))
}
