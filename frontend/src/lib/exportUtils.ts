import fileSaver from 'file-saver';
import { jsPDF } from 'jspdf';
import type { Event, Registration } from '../types';
import { formatChestNumber, formatDate, formatDateTime } from './utils.ts';

const saveAs: typeof fileSaver.saveAs = (fileSaver as any).saveAs || fileSaver;

function exportValue(item: any, key: string): any {
  const value = item?.[key] ?? '';
  return /chest/i.test(key) && value !== '' ? formatChestNumber(value) : value;
}

function sanitizeCsvCell(raw: any): string {
  const str = raw == null ? '' : String(raw);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const exportToCSV = (data: any[], columns: { header: string; key: string }[], filename: string) => {
  const headerLine = columns.map((c) => sanitizeCsvCell(c.header)).join(',');
  const rows = data.map((item) => columns.map((c) => sanitizeCsvCell(exportValue(item, c.key))).join(','));
  const csv = [headerLine, ...rows].join('\r\n');
  saveAs(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' }), `${filename}.csv`);
};

export const exportToExcel = async (data: any[], columns: { header: string; key: string }[], filename: string) => {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Data');
  sheet.columns = columns.map((c) => ({ header: c.header, key: c.key, width: 24 }));
  data.forEach((item) => sheet.addRow(Object.fromEntries(columns.map((c) => [c.key, exportValue(item, c.key)]))));
  const buffer = await workbook.xlsx.writeBuffer();
  saveAs(
    new Blob([buffer as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `${filename}.xlsx`
  );
};

export interface PDFColumn {
  header: string;
  key: string;
  minWidth?: number;
  maxWidth?: number;
  weight?: number;
}

interface ComputedPDFColumn extends PDFColumn {
  width: number;
  minWidth: number;
}

const PDF_MARGIN = 14;
const PDF_BOTTOM_MARGIN = 16;
const PORTRAIT_PRINTABLE_WIDTH = 210 - 2 * PDF_MARGIN; // 182mm
const LINE_HEIGHT_MM = 4.3;

function estimateColumnWidths(data: any[], columns: PDFColumn[]): { cols: ComputedPDFColumn[]; totalEstimatedWidth: number } {
  let totalEstimatedWidth = 0;
  const cols = columns.map((col) => {
    let maxLen = col.header.length;
    data.forEach((item) => {
      const val = String(exportValue(item, col.key));
      if (val.length > maxLen) maxLen = val.length;
    });
    const minW = col.minWidth ?? Math.max(12, Math.min(col.header.length * 2.1 + 5, 34));
    const maxW = col.maxWidth ?? 80;
    const est = Math.min(Math.max(maxLen * 2.2 + 5, minW), maxW);
    totalEstimatedWidth += est;
    return { ...col, minWidth: minW, width: est };
  });
  return { cols, totalEstimatedWidth };
}

function fitColumnsToWidth(cols: ComputedPDFColumn[], targetWidth: number): ComputedPDFColumn[] {
  const result = cols.map((c) => ({ ...c }));
  const total = result.reduce((sum, c) => sum + c.width, 0);
  if (total <= 0) return result;

  const diff = targetWidth - total;
  if (diff > 0) {
    const totalWeight = result.reduce((sum, c) => sum + (c.weight ?? c.width), 0);
    if (totalWeight > 0) {
      result.forEach((c) => {
        const w = c.weight ?? c.width;
        c.width += diff * (w / totalWeight);
      });
    }
    return result;
  }

  if (diff < 0) {
    const excess = -diff;
    const shrinkable = result.reduce((sum, c) => sum + Math.max(0, c.width - c.minWidth), 0);
    if (shrinkable >= excess && shrinkable > 0) {
      result.forEach((c) => {
        const room = Math.max(0, c.width - c.minWidth);
        c.width -= excess * (room / shrinkable);
      });
    } else {
      const scale = targetWidth / total;
      result.forEach((c) => {
        c.width *= scale;
      });
    }
  }
  return result;
}

function drawTableHeader(doc: jsPDF, colWidths: ComputedPDFColumn[], startY: number, margin: number, pageWidth: number): number {
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  let maxHeaderLines = 1;
  const wrappedHeaders = colWidths.map((col) => {
    const lines = doc.splitTextToSize(col.header, Math.max(6, col.width - 3)) as string[];
    if (lines.length > maxHeaderLines) maxHeaderLines = lines.length;
    return lines;
  });
  const headerHeight = maxHeaderLines * LINE_HEIGHT_MM + 4;

  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.rect(margin, startY, pageWidth - 2 * margin, headerHeight, 'FD');

  doc.setTextColor(30, 41, 59);
  let x = margin;
  wrappedHeaders.forEach((lines, i) => {
    doc.text(lines, x + 1.5, startY + 4.5);
    x += colWidths[i].width;
  });
  doc.setTextColor(17, 24, 39);
  return startY + headerHeight;
}

function drawTableRows(
  doc: jsPDF,
  data: any[],
  colWidths: ComputedPDFColumn[],
  startY: number,
  margin: number,
  onNewPage?: () => number
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  let y = startY;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);

  data.forEach((item, index) => {
    let maxLines = 1;
    const rowValues = colWidths.map((col) => {
      const val = String(exportValue(item, col.key));
      const lines = doc.splitTextToSize(val, Math.max(6, col.width - 3)) as string[];
      if (lines.length > maxLines) maxLines = lines.length;
      return lines;
    });

    const rowHeight = Math.max(1, maxLines) * LINE_HEIGHT_MM + 3.5;

    if (y + rowHeight > pageHeight - PDF_BOTTOM_MARGIN) {
      doc.addPage();
      y = margin;
      if (onNewPage) {
        y = onNewPage();
      }
      y = drawTableHeader(doc, colWidths, y, margin, pageWidth);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
    }

    if (index % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, pageWidth - 2 * margin, rowHeight, 'F');
    }

    let x = margin;
    doc.setTextColor(17, 24, 39);
    rowValues.forEach((lines, i) => {
      doc.text(lines, x + 1.5, y + 4.3);
      x += colWidths[i].width;
    });

    y += rowHeight;
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y, pageWidth - margin, y);
  });

  return y;
}

function addPageFooters(doc: jsPDF, margin: number, generatedText: string): void {
  const totalPages = (doc.internal as any).getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`TalentX | Generated: ${generatedText}`, margin, pageHeight - 7);
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - margin, pageHeight - 7, { align: 'right' });
  }
  doc.setTextColor(17, 24, 39);
}

export const buildPDFDoc = (
  data: any[],
  columns: PDFColumn[],
  title: string,
  filters: string = ''
): jsPDF => {
  const { cols, totalEstimatedWidth } = estimateColumnWidths(data, columns);
  const orientation = totalEstimatedWidth > PORTRAIT_PRINTABLE_WIDTH ? 'landscape' : 'portrait';
  const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4' });

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = PDF_MARGIN;
  const colWidths = fitColumnsToWidth(cols, pageWidth - 2 * margin);
  const generatedText = formatDateTime(new Date().toISOString());

  let y = margin + 2;

  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text(title, margin, y);
  y += 7;

  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(`Generated: ${generatedText}`, margin, y);
  y += 5;
  doc.text(`Selected Records: ${data.length}`, margin, y);
  y += 5;
  if (filters) {
    const filterLines = doc.splitTextToSize(`Filters: ${filters}`, pageWidth - 2 * margin) as string[];
    doc.text(filterLines, margin, y);
    y += filterLines.length * 4.5 + 1;
  }
  doc.setTextColor(17, 24, 39);
  y += 3;

  y = drawTableHeader(doc, colWidths, y, margin, pageWidth);
  drawTableRows(doc, data, colWidths, y, margin);
  addPageFooters(doc, margin, generatedText);

  return doc;
};

export const exportToPDF = (
  data: any[],
  columns: PDFColumn[],
  filename: string,
  title: string,
  filters: string = ''
) => {
  const doc = buildPDFDoc(data, columns, title, filters);
  doc.save(`${filename}.pdf`);
};

export interface EventRosterExportItem {
  event: Event;
  participants: Registration[];
}

export interface EventRosterPDFOptions {
  filename?: string;
  title?: string;
  filters?: string;
  generatedAt?: string;
}

function isRelayEventLike(event: Event): boolean {
  const cat = String(event.category_name || '').trim().toLowerCase();
  const isAth = /\bathletic/i.test(cat) || /\btrack\b/i.test(cat);
  if (!isAth) return false;
  return /\brelay\b/i.test(event.name || '') || Number(event.group_size || 1) > 1;
}

function getRelayTeamSizeDisplay(event: Event): number {
  const gs = Number(event.group_size || 1);
  if (Number.isInteger(gs) && gs > 1) return gs;
  const match = String(event.name || '').match(/\b(\d+)\s*x\s*\d+/i);
  if (match) {
    const n = parseInt(match[1], 10);
    if (Number.isInteger(n) && n > 1) return n;
  }
  return 4;
}

function formatEventTypeLabel(event: Event): string {
  if (isRelayEventLike(event)) {
    return `Relay (Team of ${getRelayTeamSizeDisplay(event)})`;
  }
  const groupSize = Number(event.group_size || 1);
  if (groupSize > 1) {
    return `Group (${groupSize} members)`;
  }
  return 'Individual';
}

function formatEventDateTimeLabel(event: Event): string {
  if (event.date && event.time) {
    const combined = `${event.date}T${event.time}`;
    const formatted = formatDateTime(combined);
    return formatted && formatted !== 'Invalid Date' ? formatted : `${event.date} ${event.time}`;
  }
  if (event.date) {
    const formatted = formatDate(event.date);
    return formatted && formatted !== 'Invalid Date' ? formatted : event.date;
  }
  if (event.time) return event.time;
  return 'Date & Time TBA';
}

function formatRegistrationStatus(status?: string): string {
  const map: Record<string, string> = {
    registered: 'Registered',
    confirmed: 'Confirmed',
    pending_group: 'Pending Group',
    withdrawal_pending: 'Withdrawal Pending',
    withdrawn: 'Withdrawn',
    cancelled: 'Cancelled',
  };
  if (!status) return '-';
  return map[status] || status;
}

function formatDepartmentDisplay(reg: Registration): string {
  const code = (reg.department_code || reg.department || '').trim();
  const name = (reg.department_name || '').trim();
  if (code && name && name.toUpperCase() !== code.toUpperCase()) {
    return `${code} - ${name}`;
  }
  return name || code || '-';
}

function formatTeamNameDisplay(reg: Registration): string {
  const explicit = (reg.team_name || '').trim();
  if (explicit) return explicit;
  if (reg.group_reg_id) {
    return reg.group_leader_name ? `${reg.group_leader_name}'s Team (#${reg.group_reg_id})` : `Team #${reg.group_reg_id}`;
  }
  return '-';
}

function sortEventParticipants(participants: Registration[]): Registration[] {
  return [...participants].sort((a, b) => {
    const teamA = (a.team_name || (a.group_reg_id ? `Team #${a.group_reg_id}` : '')).toLowerCase();
    const teamB = (b.team_name || (b.group_reg_id ? `Team #${b.group_reg_id}` : '')).toLowerCase();
    if (teamA !== teamB) {
      if (!teamA) return 1;
      if (!teamB) return -1;
      return teamA.localeCompare(teamB);
    }
    const gidA = a.group_reg_id ?? Number.MAX_SAFE_INTEGER;
    const gidB = b.group_reg_id ?? Number.MAX_SAFE_INTEGER;
    if (gidA !== gidB) return gidA - gidB;
    const chestA = String(a.chest_number || '');
    const chestB = String(b.chest_number || '');
    if (chestA !== chestB) {
      if (!chestA) return 1;
      if (!chestB) return -1;
      return chestA.localeCompare(chestB, undefined, { numeric: true });
    }
    return String(a.student_name || '').localeCompare(String(b.student_name || ''));
  });
}

function buildEventRosterColumns(includeTeamColumn: boolean): PDFColumn[] {
  const cols: PDFColumn[] = [
    { header: 'S.No', key: 'serial_no', minWidth: 12, maxWidth: 15, weight: 0.3 },
    { header: 'Student Name', key: 'student_name', minWidth: 34, maxWidth: 64, weight: 2.2 },
    { header: 'PRN', key: 'prn', minWidth: 24, maxWidth: 34, weight: 1.0 },
    { header: 'Chest #', key: 'chest_number', minWidth: 18, maxWidth: 24, weight: 0.7 },
    { header: 'Department', key: 'department', minWidth: 32, maxWidth: 66, weight: 2.2 },
    { header: 'Sem', key: 'semester', minWidth: 13, maxWidth: 17, weight: 0.4 },
  ];
  if (includeTeamColumn) {
    cols.push({ header: 'Team Name', key: 'team_name', minWidth: 28, maxWidth: 52, weight: 1.6 });
  }
  cols.push({ header: 'Status', key: 'status', minWidth: 22, maxWidth: 32, weight: 0.9 });
  return cols;
}

function prepareEventRosterRows(event: Event, participants: Registration[]) {
  const active = sortEventParticipants(
    participants.filter(
      (p) => p.event_id === event.id && !['withdrawn', 'cancelled'].includes(p.status) && p.group_status !== 'cancelled'
    )
  );
  const isGroupOrRelay =
    isRelayEventLike(event) ||
    Number(event.group_size || 1) > 1 ||
    active.some((p) => Boolean(p.team_name || p.group_reg_id));

  const rows = active.map((p, idx) => ({
    serial_no: String(idx + 1),
    student_name: p.student_name || '-',
    prn: p.prn || '-',
    chest_number: formatChestNumber(p.chest_number || '-') || '-',
    department: formatDepartmentDisplay(p),
    semester: p.semester != null ? String(p.semester) : '-',
    team_name: formatTeamNameDisplay(p),
    status: formatRegistrationStatus(p.status),
  }));

  return { rows, isGroupOrRelay, totalParticipants: active.length };
}

export const buildEventRosterPDFDoc = (
  rosters: EventRosterExportItem[],
  options: EventRosterPDFOptions = {}
): jsPDF => {
  const title = options.title || (rosters.length === 1 ? `${rosters[0].event.name} - Participant Roster` : 'TalentX - Event Participant Roster Report');
  const filters = options.filters || '';
  const generatedText = options.generatedAt || formatDateTime(new Date().toISOString());

  const prepared = rosters.map(({ event, participants }) => {
    const data = prepareEventRosterRows(event, participants);
    const cols = buildEventRosterColumns(data.isGroupOrRelay);
    const layout = estimateColumnWidths(data.rows, cols);
    return { event, ...data, cols, layout };
  });

  const maxRequiredWidth = prepared.reduce((max, item) => Math.max(max, item.layout.totalEstimatedWidth), 0);
  const orientation = maxRequiredWidth > PORTRAIT_PRINTABLE_WIDTH ? 'landscape' : 'portrait';
  const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4' });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = PDF_MARGIN;
  const printableWidth = pageWidth - 2 * margin;

  let y = margin + 2;

  // Report Header
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  const titleLines = doc.splitTextToSize(title, printableWidth) as string[];
  doc.text(titleLines, margin, y);
  y += titleLines.length * 6.5 + 1;

  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(`Generated: ${generatedText}`, margin, y);
  y += 5;

  const totalRosterCount = prepared.reduce((sum, item) => sum + item.totalParticipants, 0);
  doc.text(`Events Included: ${prepared.length} | Total Registered Participants: ${totalRosterCount}`, margin, y);
  y += 5;

  if (filters) {
    const filterLines = doc.splitTextToSize(`Filters: ${filters}`, printableWidth) as string[];
    doc.text(filterLines, margin, y);
    y += filterLines.length * 4.5 + 1;
  }
  y += 3;

  if (prepared.length === 0) {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.rect(margin, y, printableWidth, 14, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(71, 85, 105);
    doc.text('No events match the current selection or active filters.', margin + 4, y + 8.5);
    addPageFooters(doc, margin, generatedText);
    return doc;
  }

  prepared.forEach((item) => {
    const { event, rows, totalParticipants, layout } = item;
    const colWidths = fitColumnsToWidth(layout.cols, printableWidth);

    const halfWidth = (printableWidth - 10) / 2;
    const eventIdText = `#${event.id}`;
    const categoryText = event.category_name || '-';
    const dateTimeText = formatEventDateTimeLabel(event);
    const venueText = event.venue || 'TBA';
    const typeText = formatEventTypeLabel(event);
    const countText = String(totalParticipants);
    const statusText = String(event.status || 'upcoming').toUpperCase();

    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    const evTitleLines = doc.splitTextToSize(event.name, printableWidth - 36) as string[];

    doc.setFontSize(9);
    const idLines = doc.splitTextToSize(`Event ID: ${eventIdText}`, halfWidth) as string[];
    const catLines = doc.splitTextToSize(`Category: ${categoryText}`, halfWidth) as string[];
    const typeLines = doc.splitTextToSize(`Event Type: ${typeText}`, halfWidth) as string[];
    const dateLines = doc.splitTextToSize(`Date & Time: ${dateTimeText}`, halfWidth) as string[];
    const venueLines = doc.splitTextToSize(`Venue: ${venueText}`, halfWidth) as string[];
    const countLines = doc.splitTextToSize(`Total Registered Participants: ${countText}`, halfWidth) as string[];

    const row1Lines = Math.max(catLines.length, typeLines.length);
    const row2Lines = Math.max(dateLines.length, venueLines.length);
    const row3Lines = Math.max(countLines.length, idLines.length);

    const headerBannerHeight = Math.max(1, evTitleLines.length) * 5.2 + 4;
    const metaBodyHeight = (row1Lines + row2Lines + row3Lines) * 4.5 + 5;
    const infoBoxHeight = headerBannerHeight + metaBodyHeight;

    // Ensure Event Info + either table header+1 row or empty notice stays together
    const minFollowingHeight = rows.length > 0 ? 22 : 16;
    if (y + infoBoxHeight + minFollowingHeight > pageHeight - PDF_BOTTOM_MARGIN) {
      doc.addPage();
      y = margin;
    }

    // Event Information Card
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.rect(margin, y, printableWidth, infoBoxHeight, 'FD');

    doc.setFillColor(238, 242, 255);
    doc.rect(margin, y, printableWidth, headerBannerHeight, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(30, 41, 59);
    doc.text(evTitleLines, margin + 3, y + 5.5);

    doc.setFontSize(8.5);
    doc.setTextColor(67, 56, 202);
    doc.text(`Status: ${statusText}`, pageWidth - margin - 3, y + 5.5, { align: 'right' });

    let metaY = y + headerBannerHeight + 4.8;
    const leftX = margin + 3;
    const rightX = margin + 3 + halfWidth + 4;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);

    doc.text(catLines, leftX, metaY);
    doc.text(typeLines, rightX, metaY);
    metaY += row1Lines * 4.5 + 1;

    doc.text(dateLines, leftX, metaY);
    doc.text(venueLines, rightX, metaY);
    metaY += row2Lines * 4.5 + 1;

    doc.setFont('helvetica', 'bold');
    doc.text(countLines, leftX, metaY);
    doc.setFont('helvetica', 'normal');
    doc.text(idLines, rightX, metaY);

    y += infoBoxHeight + 3;

    if (rows.length === 0) {
      doc.setFillColor(255, 251, 235);
      doc.setDrawColor(253, 230, 138);
      doc.rect(margin, y, printableWidth, 11, 'FD');
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(9.5);
      doc.setTextColor(146, 64, 14);
      doc.text('No participants registered for this event.', margin + 3, y + 7);
      doc.setTextColor(17, 24, 39);
      y += 17;
      return;
    }

    y = drawTableHeader(doc, colWidths, y, margin, pageWidth);
    y = drawTableRows(doc, rows, colWidths, y, margin, () => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(71, 85, 105);
      doc.text(`${event.name} (continued)`, margin, margin + 3.5);
      doc.setTextColor(17, 24, 39);
      return margin + 6;
    });

    y += 8;
  });

  addPageFooters(doc, margin, generatedText);
  return doc;
};

export const exportEventRosterToPDF = (
  rosters: EventRosterExportItem[],
  options: EventRosterPDFOptions = {}
) => {
  const doc = buildEventRosterPDFDoc(rosters, options);
  const defaultName =
    rosters.length === 1
      ? `${rosters[0].event.name.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'Event'}_Participants`
      : 'Events_Participant_Roster';
  doc.save(`${options.filename || defaultName}.pdf`);
};
