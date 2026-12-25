import axios from 'axios'

// This module runs in the client only. Reloading the page clears the token.
let token = ''
export function getToken() { return token }
export function setToken(value: string) { token = value.trim() }
export class MissingToken extends Error {}

export const apiClient = axios.create({
  adapter: 'fetch',
  timeout: 175000,
  fetchOptions: { redirect: 'error', mode: 'same-origin' },
})

apiClient.interceptors.request.use(config => {
  if (!token) throw new MissingToken()
  if (config.baseURL || !config.url?.startsWith('/api/pdf/documents') ||
      !/^\/api\/pdf\/documents(?:\/[a-zA-Z0-9_-]+)*$/.test(config.url)) {
    throw new Error('Invalid PDF endpoint')
  }
  config.headers.set('Authorization', `Bearer ${token}`)
  return config
})
