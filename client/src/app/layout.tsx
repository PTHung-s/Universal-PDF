import { ThemeProvider } from 'next-themes'
import './globals.css'

export const metadata = { title: 'Universal PDF', robots: { index: false } }

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="vi" suppressHydrationWarning>
    <body><ThemeProvider attribute="class">{children}</ThemeProvider></body>
  </html>
}
