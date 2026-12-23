import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
import { validateWorkbookArchive, STUDENT_IMPORT_MAX_BYTES } from '../src/lib/studentImportFile.ts';

const require = createRequire(new URL('../package.json', import.meta.url));
const ExcelJS = require('exceljs');
const asArrayBuffer = (buffer) => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);

test('accepts a normal student workbook and rejects oversized or invalid archives', async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Students').addRows([['name', 'prn'], ['Student', 'PRN123']]);
  const buffer = asArrayBuffer(await workbook.xlsx.writeBuffer());
  assert.doesNotThrow(() => validateWorkbookArchive(buffer));
  assert.throws(() => validateWorkbookArchive(new ArrayBuffer(12)), /Invalid/);
  assert.throws(() => validateWorkbookArchive(new ArrayBuffer(STUDENT_IMPORT_MAX_BYTES + 1)), /5 MB/);

  const view = new DataView(buffer.slice(0));
  const end = view.byteLength - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50);
  const directory = view.getUint32(end + 16, true);
  view.setUint32(directory + 24, 31 * 1024 * 1024, true);
  assert.throws(() => validateWorkbookArchive(view.buffer), /30 MB/);
});

test('rejects encrypted and malformed workbook directories', async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Students').addRow(['name']);
  const view = new DataView(asArrayBuffer(await workbook.xlsx.writeBuffer()));
  const directory = view.getUint32(view.byteLength - 6, true);
  view.setUint16(directory + 8, view.getUint16(directory + 8, true) | 1, true);
  assert.throws(() => validateWorkbookArchive(view.buffer), /Encrypted/);
});

test('ExcelJS can read a workbook through its streaming ZIP reader', async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Students').addRows([['name', 'prn'], ['Student', 'PRN123']]);
  const bytes = await workbook.xlsx.writeBuffer();
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from([bytes]), {
    worksheets: 'emit', sharedStrings: 'cache',
  });
  const rows = [];
  for await (const sheet of reader) {
    for await (const row of sheet) rows.push(row.values.slice(1));
  }
  assert.deepEqual(rows, [['name', 'prn'], ['Student', 'PRN123']]);
});
