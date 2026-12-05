import type { OperationReport } from '../../domain/operation-report'

self.onmessage = async (event: MessageEvent<{ report: OperationReport; format: 'pdf' | 'xlsx' }>) => {
  try {
    const { report, format } = event.data
    const bytes = format === 'pdf' ? (await import('./export-pdf')).exportPdf(report)
      : await (await import('./export-excel')).exportExcel(report)
    self.postMessage(bytes, { transfer: [bytes] })
  } catch {
    self.postMessage(null)
  }
}
