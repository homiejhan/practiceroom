/**
 * A PDF on the board is its pages, as pictures.
 *
 * The tutor's browser opens the PDF with pdf.js, draws each page onto a canvas
 * and hands it on as an ordinary picture. From there a page is stored, shared
 * and shown exactly like a screenshot: the student needs nothing extra to see
 * it, ink goes on top of it, and a region check or an export includes it.
 *
 * pdf.js is large, so it is loaded only when someone actually adds a PDF.
 */

import { MAX_PICTURE_SIDE, encodePicture, type PreparedImage } from './imageUpload'

/** Pages taken from one PDF. Each is a stored picture, counted against the daily allowance. */
export const MAX_PDF_PAGES = 10
/** The whole file is read into memory to open it. */
export const MAX_PDF_BYTES = 40 * 1024 * 1024

export type PdfProblem = 'too-large' | 'password' | 'unreadable'

export class PdfError extends Error {
  constructor(readonly problem: PdfProblem) {
    super(problem)
  }
}

/** Some browsers leave the type of a dragged file empty, so the name counts too. */
export const isPdf = (file: { type: string; name?: string }): boolean =>
  file.type === 'application/pdf' || (!file.type && /\.pdf$/i.test(file.name ?? ''))

/** How many of a PDF's pages are put on the board. */
export const pagesShown = (total: number): number => Math.min(total, MAX_PDF_PAGES)

export interface PdfPage {
  image: PreparedImage
  /** This page's number, from 1. */
  page: number
  /** How many pages will be produced, and how many the PDF has. */
  shown: number
  total: number
}

/**
 * The pages of a PDF as pictures, one at a time, so that each can be uploaded
 * before the next is drawn.
 *
 * @throws PdfError when the file is too large, locked, or not a readable PDF.
 */
export async function* pdfPages(file: Blob): AsyncGenerator<PdfPage> {
  if (file.size > MAX_PDF_BYTES) throw new PdfError('too-large')

  // The "legacy" build runs on older browsers too, older iPads among them.
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default

  // The loading task owns the worker; destroying it at the end releases both.
  const loading = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  let document_: Awaited<typeof loading.promise>
  try {
    document_ = await loading.promise
  } catch (error) {
    void loading.destroy()
    const locked = (error as { name?: string } | null)?.name === 'PasswordException'
    throw new PdfError(locked ? 'password' : 'unreadable')
  }

  try {
    const total = document_.numPages
    const shown = pagesShown(total)
    for (let number = 1; number <= shown; number++) {
      const page = await document_.getPage(number)
      // A PDF page is measured in points, not pixels: draw it at the size the
      // board keeps pictures at, so its text is as sharp as a screenshot's.
      const natural = page.getViewport({ scale: 1 })
      const scale = Math.min(4, MAX_PICTURE_SIDE / Math.max(natural.width, natural.height))
      const viewport = page.getViewport({ scale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(viewport.width))
      canvas.height = Math.max(1, Math.round(viewport.height))
      try {
        await page.render({ canvas, viewport }).promise
      } catch {
        throw new PdfError('unreadable')
      }
      const image = encodePicture(canvas, canvas.width, canvas.height)
      page.cleanup()
      yield { image, page: number, shown, total }
    }
  } finally {
    void loading.destroy()
  }
}
