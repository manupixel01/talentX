export const STUDENT_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const STUDENT_IMPORT_MAX_ROWS = 1000;
const MAX_EXPANDED_BYTES = 30 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2000;

// Check the ZIP directory before handing an Excel file to the workbook parser.
export function validateWorkbookArchive(buffer: ArrayBuffer): void {
  const view = new DataView(buffer);
  const length = view.byteLength;
  if (length > STUDENT_IMPORT_MAX_BYTES) throw new Error('Import file must be 5 MB or smaller');
  let end = -1;
  for (let offset = length - 22; offset >= Math.max(0, length - 65557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50 &&
        offset + 22 + view.getUint16(offset + 20, true) === length) {
      end = offset;
      break;
    }
  }
  if (end < 0) throw new Error('Invalid Excel workbook');
  const count = view.getUint16(end + 10, true);
  const size = view.getUint32(end + 12, true);
  let offset = view.getUint32(end + 16, true);
  if (view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 6, true) !== 0 ||
      view.getUint16(end + 8, true) !== count || count > MAX_ZIP_ENTRIES ||
      offset + size > end) throw new Error('Unsupported Excel workbook');
  const directoryEnd = offset + size;
  let expanded = 0;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > directoryEnd || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error('Invalid Excel workbook');
    }
    if (view.getUint16(offset + 8, true) & 1) throw new Error('Encrypted workbooks are not supported');
    expanded += view.getUint32(offset + 24, true);
    if (expanded > MAX_EXPANDED_BYTES) throw new Error('Excel workbook expands beyond the 30 MB limit');
    offset += 46 + view.getUint16(offset + 28, true) + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  if (offset !== directoryEnd) throw new Error('Invalid Excel workbook');
}
