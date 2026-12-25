import { test } from 'node:test'
import assert from 'node:assert/strict'
import { paletteResults, viewerCommands } from './viewer-commands.ts'

test('palette restricts commands to available viewer controls and rechecks before executing', () => {
  let locked = false
  const executed = []
  const scope = {
    resolve(id) {
      return { label: id, visible: id !== 'zoom:out', disabled: locked || id === 'zoom:fit-width' }
    },
    execute(id) { executed.push(id) },
  }
  const commands = viewerCommands(scope, false)
  const labels = commands.map(command => command.label)
  for (const blocked of ['document:fullscreen', 'document:open', 'annotation:goto-link', 'redaction:apply-all', 'zoom:out', 'zoom:fit-width']) {
    assert.ok(!labels.includes(blocked))
  }
  const zoom = commands.find(command => command.label === 'zoom:in')
  zoom.run()
  locked = true
  zoom.run()
  assert.deepEqual(executed, ['zoom:in'])
})

test('page jumps accept bilingual prefixes and reject invalid page numbers', () => {
  const pages = []
  const source = { commands: [], pageCount: 12, goTo: page => pages.push(page) }
  for (const query of ['12', 'Page 1', '#5', 'trang 09']) paletteResults(source, [], query, 'vi')[0].run()
  assert.deepEqual(pages, [12, 1, 5, 9])
  for (const query of ['13', '0', '-1', '1.2', '12abc', '1e1']) assert.deepEqual(paletteResults(source, [], query, 'en'), [])
})

test('diacritic-insensitive filtering finds commands and bookmarks and only navigates internally', () => {
  const pages = []
  const source = { commands: [{ label: 'Phóng to' }], pageCount: 10, goTo: page => pages.push(page) }
  const outline = [{ title: '· Đề cương', page: 7 }, { title: 'Đề cương', page: 11 }]
  assert.equal(paletteResults(source, outline, 'PHONG', 'vi')[0].label, 'Phóng to')
  const matches = paletteResults(source, outline, 'de cuong', 'vi')
  assert.equal(matches.length, 1)
  matches[0].run()
  assert.deepEqual(pages, [7])
})
