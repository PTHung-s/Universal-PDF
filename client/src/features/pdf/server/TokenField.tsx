import { useState } from 'react'
import { getToken, setToken } from '@/lib/api-client'
import { input } from './ToolForm'

export function TokenField({ lang }: { lang: 'vi' | 'en' }) {
  const [value, setValue] = useState(getToken)
  return <label className="block text-sm">
    {lang === 'vi' ? 'Mã truy cập máy chủ' : 'Server access token'}
    <input type="password" className={input} autoComplete="off" spellCheck={false}
      value={value} onChange={event => {
        setToken(event.target.value)
        setValue(getToken())
      }} />
    <small className="text-muted-foreground">{lang === 'vi'
      ? 'Chỉ giữ trong bộ nhớ đến khi tải lại trang. Nhập mã không kèm “Bearer”.'
      : 'Held in memory until reload. Enter the token without “Bearer”.'}</small>
  </label>
}
