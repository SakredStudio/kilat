// Pure ES module for Bonrapi "Rekap Bulanan" (1080x1350 itemized monthly customer statement PNG).
// Bonrapi only records: the statement summarises recorded credit and payment entries for one month.

import { rp, formatDateId } from './format.js';
import { computeCustomerSummary, bookView } from './ledger.js';
import { activeBook, isProActive, shareLineEnabled } from './books.js';
import { ensureShareLine } from './wa.js';
import { watermarkFor } from './share-card.js';
import { drawRoundedRect, fillTextRight, canvasToPngBlob, shareOrDownloadBlob } from './canvas-share.js';

export const REKAP_WIDTH = 1080;
export const REKAP_HEIGHT = 1350;
export const MAX_REKAP_ROWS = 10;

function localMonthKey(ref) {
  if (typeof ref === 'string' && /^\d{4}-\d{2}/.test(ref)) return ref.slice(0, 7);
  const d = ref instanceof Date ? ref : new Date(ref);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Shift a 'YYYY-MM' month key by `delta` months (e.g. -1 = previous month, +1 = next month). */
export function shiftMonthKey(monthKey, delta) {
  const m = String(monthKey || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return localMonthKey(new Date());
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + Math.round(Number(delta) || 0), 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Build a pure data model for a customer's itemized monthly statement (Rekap Bulanan).
 * @param {object} state
 * @param {{ customerId: string, monthKey?: string|null, book?: 'customer'|'supplier' }} ref
 * @param {string|Date} [referenceDate]
 */
export function buildRekapModel(state, { customerId, monthKey = null, book = 'customer' }, referenceDate = new Date()) {
  const { customers, debts, payments } = bookView(state, book);
  const customer = customers.find((c) => c.id === customerId);
  if (!customer) throw new Error(`Customer not found: ${customerId}`);

  const periodKey = monthKey && /^\d{4}-\d{2}$/.test(String(monthKey))
    ? String(monthKey)
    : localMonthKey(referenceDate);
  const periodLabel = formatDateId(`${periodKey}-01`).replace(/^\d+\s+/, '');
  const periodLabelId = formatDateId(`${periodKey}-01`, 'id').replace(/^\d+\s+/, '');

  const custDebts = debts.filter((d) => d.customerId === customerId && String(d.date || '').slice(0, 7) === periodKey);
  const custPayments = payments.filter((p) => p.customerId === customerId && String(p.date || '').slice(0, 7) === periodKey);

  const allEntries = [
    ...custDebts.map((d) => ({
      type: 'debt',
      id: d.id,
      date: d.date,
      dateLabel: formatDateId(d.date).replace(/\s+\d{4}$/, ''),
      note: String(d.note || 'Utang').trim() || 'Utang',
      amountIdr: Math.round(Number(d.amountIdr) || 0),
      amountFormatted: `+${rp(d.amountIdr, { spaced: true })}`
    })),
    ...custPayments.map((p) => ({
      type: 'payment',
      id: p.id,
      date: p.date,
      dateLabel: formatDateId(p.date).replace(/\s+\d{4}$/, ''),
      note: String(p.note || 'Bayar').trim() || 'Bayar',
      amountIdr: Math.round(Number(p.amountIdr) || 0),
      amountFormatted: `-${rp(p.amountIdr, { spaced: true })}`
    }))
  ].sort((a, b) => String(a.date).localeCompare(String(b.date)) || (a.type === b.type ? 0 : a.type === 'debt' ? -1 : 1));

  const periodDebt = custDebts.reduce((acc, d) => acc + Math.round(Number(d.amountIdr) || 0), 0);
  const periodPaid = custPayments.reduce((acc, p) => acc + Math.round(Number(p.amountIdr) || 0), 0);
  // Balance at the end of the chosen month (for the current month that is today's balance).
  const upTo = (x) => String(x.date || '').slice(0, 7) <= periodKey;
  const overall = computeCustomerSummary(customer, debts.filter(upTo), payments.filter(upTo), referenceDate);
  const isCurrentPeriod = periodKey === localMonthKey(referenceDate);
  const balanceLabel = isCurrentPeriod ? 'Sisa saldo saat ini' : `Sisa saldo akhir ${periodLabelId}`;

  const warungName = String(activeBook(state)?.warung?.name || 'Warung').trim();
  const isPro = isProActive(state);
  const visibleEntries = allEntries.slice(0, MAX_REKAP_ROWS);
  const overflowCount = Math.max(0, allEntries.length - MAX_REKAP_ROWS);

  const lines = [
    `📄 *REKAP BULANAN — ${warungName.toUpperCase()}*`,
    `Pelanggan: ${customer.name}`,
    `Periode: ${periodLabelId}`,
    `Utang bulan ini: ${rp(periodDebt, { spaced: true })}`,
    `Dibayar bulan ini: ${rp(periodPaid, { spaced: true })}`,
    overall.balance === 0
      ? `${balanceLabel}: *LUNAS* ✅`
      : `${balanceLabel}: *${rp(overall.balance, { spaced: true })}*`,
    '',
    'Rekap ini dicatat oleh pemilik warung. Pembayaran tetap langsung di warung.'
  ];

  return {
    width: REKAP_WIDTH,
    height: REKAP_HEIGHT,
    warungName,
    customerId: customer.id,
    customerName: customer.name,
    periodKey,
    periodLabel,
    entries: visibleEntries,
    totalEntriesCount: allEntries.length,
    overflowCount,
    periodDebt,
    periodDebtFormatted: rp(periodDebt, { spaced: true }),
    periodPaid,
    periodPaidFormatted: rp(periodPaid, { spaced: true }),
    remainingBalance: overall.balance,
    remainingFormatted: rp(overall.balance, { spaced: true }),
    isLunas: overall.balance === 0,
    isCurrentPeriod,
    showWatermark: !isPro,
    watermarkText: !isPro ? watermarkFor('card') : '',
    shareText: ensureShareLine(lines.join('\n'), { surface: 'card', enabled: shareLineEnabled(state) })
  };
}

/**
 * Render the 1080x1350 itemized monthly statement PNG onto a <canvas>.
 */
export function drawRekapToCanvas(canvas, model) {
  canvas.width = REKAP_WIDTH;
  canvas.height = REKAP_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  // Light paper background
  const grad = ctx.createLinearGradient(0, 0, 0, REKAP_HEIGHT);
  grad.addColorStop(0, '#F9F7F3');
  grad.addColorStop(1, '#EFEAE0');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, REKAP_WIDTH, REKAP_HEIGHT);

  const padX = 72;

  // Header band
  ctx.fillStyle = '#0D9488';
  ctx.fillRect(0, 0, REKAP_WIDTH, 220);

  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.font = '700 26px "DM Sans", sans-serif';
  ctx.fillText('REKAP BULANAN PELANGGAN', padX, 82);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 52px "DM Serif Display", Georgia, serif';
  ctx.fillText(model.warungName, padX, 152, REKAP_WIDTH - padX * 2);

  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = '700 32px "DM Sans", sans-serif';
  fillTextRight(ctx, model.periodLabel.toUpperCase(), REKAP_WIDTH - padX, 148);

  // Customer & Summary card
  const sumY = 256;
  const sumH = 228;
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRect(ctx, padX, sumY, REKAP_WIDTH - padX * 2, sumH, 28);
  ctx.fill();

  ctx.fillStyle = '#57534E';
  ctx.font = '500 24px "DM Sans", sans-serif';
  ctx.fillText('Pelanggan', padX + 40, sumY + 48);
  ctx.fillStyle = '#1C1917';
  ctx.font = '700 38px "DM Sans", sans-serif';
  ctx.fillText(model.customerName, padX + 40, sumY + 92, REKAP_WIDTH - padX * 2 - 80);

  // 3-column totals row
  const colW = (REKAP_WIDTH - padX * 2 - 80) / 3;
  const colY = sumY + 146;
  const cols = [
    { label: 'Utang Bulan Ini', val: model.periodDebtFormatted, color: '#DC2626' },
    { label: 'Dibayar Bulan Ini', val: model.periodPaidFormatted, color: '#0D9488' },
    { label: model.isCurrentPeriod === false ? 'Saldo Akhir Bulan' : 'Sisa Saldo', val: model.isLunas ? 'LUNAS ✅' : model.remainingFormatted, color: model.isLunas ? '#0D9488' : '#D97706' }
  ];
  cols.forEach((col, i) => {
    const cx = padX + 40 + i * colW;
    ctx.fillStyle = '#78716C';
    ctx.font = '500 22px "DM Sans", sans-serif';
    ctx.fillText(col.label, cx, colY);
    ctx.fillStyle = col.color;
    ctx.font = '700 32px "DM Sans", sans-serif';
    ctx.fillText(col.val, cx, colY + 42);
  });

  // Itemized entries card
  const listY = 516;
  const listH = 660;
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRect(ctx, padX, listY, REKAP_WIDTH - padX * 2, listH, 28);
  ctx.fill();

  ctx.fillStyle = '#57534E';
  ctx.font = '700 24px "DM Sans", sans-serif';
  ctx.fillText(`RINCIAN TRANSAKSI (${model.periodLabel.toUpperCase()})`, padX + 40, listY + 52);

  ctx.strokeStyle = '#E7E2D8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX + 40, listY + 72);
  ctx.lineTo(REKAP_WIDTH - padX - 40, listY + 72);
  ctx.stroke();

  if (model.entries.length === 0) {
    ctx.fillStyle = '#A8A29E';
    ctx.font = '500 28px "DM Sans", sans-serif';
    ctx.fillText('Tidak ada transaksi tercatat pada bulan ini.', padX + 40, listY + 150);
  } else {
    let rowY = listY + 116;
    for (const entry of model.entries) {
      const isDebt = entry.type === 'debt';
      ctx.fillStyle = '#78716C';
      ctx.font = '600 23px "DM Sans", sans-serif';
      ctx.fillText(entry.dateLabel, padX + 40, rowY);

      ctx.fillStyle = '#1C1917';
      ctx.font = '500 25px "DM Sans", sans-serif';
      const noteChars = Array.from(entry.note); // by character, so an emoji is never cut in half
      const noteText = noteChars.length > 34 ? `${noteChars.slice(0, 33).join('')}…` : entry.note;
      ctx.fillText(noteText, padX + 190, rowY);

      ctx.fillStyle = isDebt ? '#DC2626' : '#0D9488';
      ctx.font = '700 26px "DM Sans", sans-serif';
      fillTextRight(ctx, entry.amountFormatted, REKAP_WIDTH - padX - 40, rowY);

      rowY += 52;
    }
    if (model.overflowCount > 0) {
      ctx.fillStyle = '#78716C';
      ctx.font = '600 22px "DM Sans", sans-serif';
      ctx.fillText(`+ ${model.overflowCount} transaksi lainnya di bulan ini`, padX + 40, rowY + 6);
    }
  }

  // Footer
  ctx.fillStyle = '#78716C';
  ctx.font = '500 24px "DM Sans", sans-serif';
  ctx.fillText('Catatan dibuat oleh pemilik warung. Pembayaran terjadi langsung di warung.', padX, 1232);
  ctx.fillStyle = '#A8A29E';
  ctx.font = '600 24px "DM Sans", sans-serif';
  ctx.fillText(model.showWatermark ? model.watermarkText : `Rekap Resmi · ${model.warungName}`, padX, 1284);

  return canvas;
}

/** Share or download the 1080x1350 monthly statement PNG. */
export async function shareOrDownloadRekap(canvas, model, options = {}) {
  drawRekapToCanvas(canvas, model);
  const blob = await canvasToPngBlob(canvas);
  const slug = model.customerName.replace(/\s+/g, '-').toLowerCase();
  const filename = `bonrapi-rekap-${slug}-${model.periodKey}.png`;
  return shareOrDownloadBlob({
    blob,
    filename,
    title: `Rekap Bulanan ${model.customerName} — ${model.periodLabel}`,
    text: model.shareText,
    forceDownload: Boolean(options.forceDownload)
  });
}
