import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { extractSource, extractXmlParagraphs } from '../bundle/source-extract.mjs';

function file(name, bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new TextEncoder().encode(bytes);
  return { name, size: data.length, arrayBuffer: async () => data.slice().buffer };
}

test('extracts editable DOCX paragraphs and XML entities', async () => {
  const zip = new JSZip();
  zip.file('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>研究 &amp; 方法</w:t></w:r></w:p><w:p><w:r><w:t>结论</w:t></w:r></w:p></w:body></w:document>');
  const source = await extractSource(file('paper.docx', await zip.generateAsync({ type: 'uint8array' })), JSZip);
  assert.equal(source.text, '研究 & 方法\n结论');
  assert.equal(source.truncated, false);
});

test('extracts PPTX slide text in numeric slide order', async () => {
  const zip = new JSZip();
  zip.file('ppt/slides/slide10.xml', '<p:sld><a:p><a:r><a:t>第十页</a:t></a:r></a:p></p:sld>');
  zip.file('ppt/slides/slide2.xml', '<p:sld><a:p><a:r><a:t>第二页</a:t></a:r></a:p></p:sld>');
  const source = await extractSource(file('draft.pptx', await zip.generateAsync({ type: 'uint8array' })), JSZip);
  assert.ok(source.text.indexOf('第二页') < source.text.indexOf('第十页'));
  assert.match(source.text, /第 1 页\n第二页/);
});

test('rejects unsupported or unreadable documents', async () => {
  await assert.rejects(extractSource(file('legacy.doc', 'x'), JSZip), /支持 PDF/);
  await assert.rejects(extractSource(file('empty.txt', '  '), JSZip), /未提取到文字/);
  assert.equal(extractXmlParagraphs('<w:p><w:t>A</w:t><w:t>B</w:t></w:p>', 'w'), 'AB');
});

function simplePdf() {
  const stream = 'BT /F1 18 Tf 50 100 Td (Hello PDF) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, body] of objects.entries()) { offsets.push(pdf.length); pdf += `${index + 1} 0 obj\n${body}\nendobj\n`; }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return pdf;
}

test('extracts selectable text from a PDF', async () => {
  const source = await extractSource(file('paper.pdf', simplePdf()));
  assert.match(source.text, /Hello PDF/);
});
