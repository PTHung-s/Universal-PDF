import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apiClient, MissingToken, setToken } from './api-client.ts'

test('only PDF requests can use the in-memory bearer token', async () => {
  const path = '/api/pdf/documents'
  const requests = []
  const adapter = async config => {
    requests.push(config)
    return { data: {}, headers: {}, status: 200, statusText: 'OK', config }
  }
  await assert.rejects(apiClient.post(path, 'private', { adapter }), MissingToken)
  setToken(' sample-token ')
  for (const url of ['https://example.org', '//example.org', '/api/other', `${path}/../admin`]) {
    await assert.rejects(apiClient.get(url, { adapter }), /Invalid PDF endpoint/)
  }
  await assert.rejects(apiClient.get(path, { adapter, baseURL: 'https://example.org' }), /Invalid PDF endpoint/)
  assert.equal(requests.length, 0)
  await apiClient.get(`${path}/a-123/file`, { adapter })
  assert.equal(requests[0].headers.get('Authorization'), 'Bearer sample-token')
  assert.equal(requests[0].fetchOptions.redirect, 'error')
  assert.equal(requests[0].fetchOptions.mode, 'same-origin')
  setToken('')
  await assert.rejects(apiClient.get(path, { adapter }), MissingToken)
  assert.equal(requests.length, 1)
})
