import type { OperationReport, PdfMode } from '../../domain/operation-report'

self.onmessage = async (event: MessageEvent<{ report: OperationReport; format: 'pdf' | 'xlsx'; mode: PdfMode }>) => {
  try {
    const { report, format, mode } = event.data
    const bytes = format === 'pdf' ? (await import('./export-pdf')).exportPdf(report, mode)
      : await (await import('./export-excel')).exportExcel(report)
    self.postMessage(bytes, { transfer: [bytes] })
  } catch {
    self.postMessage(null)
  }
}
