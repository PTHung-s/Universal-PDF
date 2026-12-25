import { notFound } from 'next/navigation'
import { PdfWorkspace } from '@/features/pdf/workspace'

export default async function PdfPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  if (locale !== 'vi' && locale !== 'en') notFound()
  return <PdfWorkspace lang={locale} />
}
