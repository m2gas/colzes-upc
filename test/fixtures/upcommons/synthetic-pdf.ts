/**
 * Builds a tiny, valid one-page PDF whose text layer holds `lines`.
 *
 * The stub serves these instead of real Exam PDFs: real ones are large and
 * almost all restricted (ADR 0001), and a synthetic one lets a test know exactly
 * what our own text extraction should find. Text is Latin-1 (WinAnsi), so
 * Catalan accents work; keep lines short enough to fit on an A4 page.
 */
export function syntheticPdf(lines: string[]): Buffer {
  const escape = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const stream = [
    "BT",
    "/F1 12 Tf",
    "16 TL",
    "72 770 Td",
    ...lines.map((l, i) => `${i === 0 ? "" : "T* "}(${escape(l)}) Tj`),
    "ET",
  ].join("\n");
  const streamBytes = Buffer.from(stream, "latin1");

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< /Length ${streamBytes.length} >>\nstream\n${stream}\nendstream`,
  ];

  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let offset = parts[0]!.length;
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    const chunk = Buffer.from(`${i + 1} 0 obj\n${body}\nendobj\n`, "latin1");
    offsets.push(offset);
    parts.push(chunk);
    offset += chunk.length;
  });
  const xref = [
    "xref",
    `0 ${objects.length + 1}`,
    "0000000000 65535 f ",
    ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n `),
    "trailer",
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    "startxref",
    String(offset),
    "%%EOF",
    "",
  ].join("\n");
  parts.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(parts);
}
