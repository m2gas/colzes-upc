/**
 * Our own PDF text extraction, used when UPCommons has no TEXT bundle for an
 * Exam. `unpdf` bundles pdf.js as plain JavaScript (no native modules), so it
 * works under `npx`. Pages are separated by a blank line. Scanned PDFs yield
 * little or no text (OCR is out of scope).
 *
 * Imported lazily on first extraction so startup and TEXT-bundle reads never
 * pay pdf.js's load time or memory footprint.
 */
export async function extractPdfText(pdf: Uint8Array): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  // pdf.js takes ownership of (detaches) the buffer it is given; pass a copy.
  const doc = await getDocumentProxy(new Uint8Array(pdf));
  try {
    const { text } = await extractText(doc, { mergePages: false });
    return text.map((page) => page.trim()).join("\n\n").trim();
  } finally {
    await doc.loadingTask.destroy();
  }
}
