import {runBatch} from './process'
import type {Job} from './recipe'

import {manageAttachments, type AttachmentJob} from './attachments'

self.onmessage = ({data}:MessageEvent<Job|AttachmentJob>) => {
  if ('action' in data) {
    manageAttachments(data).then(result=>{
      self.postMessage(result,{transfer:'bytes' in result ? [result.bytes.buffer] : []})
    }).catch(()=>self.postMessage({error:true}))
    return
  }
  runBatch(data, update => {
    self.postMessage(update,{transfer:'zip' in update && update.zip ? [update.zip.buffer] : []})
  }).catch(() => self.postMessage({error:true}))
}
