// ============================================================
// ui/report.js — a printable Self Assessment report for a tax
// year, built so you can file your own return without an
// accountant. It maps every figure to the exact SA103S box you
// type it into on HMRC, and (optionally) includes a full records
// pack — every income and expense line — for HMRC's 5-year
// record-keeping rule. Save as PDF from the Print dialog.
// ============================================================
import { el, fmtGBP, fmtNum, fmtPct, fmtDate, todayISO, fmtMiles, round2 } from '../util.js';
import { earnings, expenses } from '../db.js';
import { getSettings, availableYears, VEHICLE_LABELS, REGION_LABELS, EXPENSE_CATEGORIES, stationById } from '../store.js';
import { computeTaxYear } from '../tax.js';
import { icon, toast } from './shared.js';
import { printSheet } from '../pdf.js';
import { bus } from '../bus.js';

export async function render() {
  const s = getSettings();
  const [allE, allX] = await Promise.all([earnings.all(), expenses.all()]);
  const sum = computeTaxYear(allE, allX, s);
  const root = el('div');

  // toolbar (hidden when printing)
  const toolbar = el('div', { class: 'row row--between no-print', style: 'margin:4px 2px 14px' }, [
    el('h2', { style: 'font-size:22px', text: 'SA report' }),
    yearSelect(s),
  ]);
  root.append(toolbar);

  root.append(el('div', { class: 'callout callout--info no-print', html: `${icon('info')}<div>This is built so you can file your own Self Assessment. Each figure shows the <b>SA103S</b> box to type it into on HMRC. Save as a PDF from the <b>Print</b> dialog (choose “Save as PDF”). Always confirm figures on HMRC.</div>` }));

  // action buttons (hidden when printing)
  const btns = el('div', { class: 'btn-grid no-print', style: 'margin-bottom:14px' });
  const pdfBtn = el('button', { class: 'btn btn--primary', type: 'button' });
  pdfBtn.innerHTML = icon('download') + '<span>Save report (PDF)</span>';
  pdfBtn.onclick = () => printSheet(buildReportSheet(sum, s, { allE }), { title: `Kerb SA report ${sum.taxYear.replace('/', '-')}` });
  const packBtn = el('button', { class: 'btn btn--sub', type: 'button' });
  packBtn.innerHTML = icon('note') + '<span>Save full records (PDF)</span>';
  packBtn.onclick = () => {
    if (!allE.length && !allX.length) { toast('No records to export yet', 'warn'); return; }
    printSheet(buildReportSheet(sum, s, { records: true, allE, allX }), { title: `Kerb records ${sum.taxYear.replace('/', '-')}` });
  };
  btns.append(pdfBtn, packBtn);
  root.append(btns);

  // the printable sheet (on-screen preview = the summary)
  root.append(buildReportSheet(sum, s, { allE }));
  return root;
}

// ---------------------------------------------------------------
// Build the full printable report sheet. With { records, allE, allX }
// it also appends a complete income & expense record pack.
// ---------------------------------------------------------------
export function buildReportSheet(sum, s, { records = false, allE = [], allX = [] } = {}) {
  const sheet = el('div', { class: 'report card' });

  // header
  sheet.append(el('div', { class: 'report__head' }, [
    el('div', {}, [
      el('div', { class: 'report__title', text: 'Self Assessment Report' }),
      el('div', { class: 'report__sub', text: `Tax year ${sum.taxYear} (6 Apr ${sum.ty.startYear} – 5 Apr ${sum.ty.startYear + 1})` }),
    ]),
    el('div', { class: 'report__brand' }, [el('img', { src: 'icons/icon.svg', width: 34, height: 34, alt: '' }), el('span', { text: 'Kerb' })]),
  ]));

  // who / basis
  sheet.append(grid2([
    ['Name', s.traderName || '—'],
    ['UTR', s.utr || '—'],
    ['Business', 'Self-employed delivery driver'],
    ['Region', REGION_LABELS[s.region]],
    ['Accounting basis', 'Cash basis'],
    ['Vehicle', VEHICLE_LABELS[s.vehicle]],
    ['Expense method', s.expenseMethod === 'mileage' ? 'Simplified (mileage)' : 'Actual costs'],
    ['Prepared', fmtDate(todayISO(), { withYear: true })],
  ]));

  // ---- What to enter on your return (the key numbers, with boxes) ----
  sheet.append(section('What to enter on your SA103S'));
  const tEnter = table();
  addRow(tEnter, 'Your turnover — total takings', fmtGBP(sum.grossIncome), 'Box 9', true);
  if (sum.usedTradingAllowance) {
    addRow(tEnter, 'Trading income allowance (instead of expenses)', fmtGBP(sum.effectiveDeduction), 'Box 10.1');
  } else {
    addRow(tEnter, 'Total allowable business expenses', fmtGBP(sum.rawDeductions), 'Box 20');
  }
  addRow(tEnter, 'Net profit', fmtGBP(Math.max(0, sum.netProfit)), 'Box 21', true);
  if (sum.lossThisYear > 0) addRow(tEnter, 'Net loss for the year', fmtGBP(sum.lossThisYear), 'losses section');
  if (sum.lossUsed > 0) addRow(tEnter, 'Loss brought forward, set against this year', fmtGBP(sum.lossUsed), 'losses section');
  addRow(tEnter, 'Taxable profit', fmtGBP(sum.taxableProfit), 'Box 31');
  if (sum.lossCarriedForward > 0) addRow(tEnter, 'Total loss to carry forward', fmtGBP(sum.lossCarriedForward), 'losses section');
  addRow(tEnter, sum.class2.credited ? 'Class 2 NIC — profits above Small Profits Threshold' : 'Class 2 NIC', sum.class2.credited ? 'Treated as paid' : 'Voluntary', 'Box 36');
  sheet.append(tEnter);
  sheet.append(el('div', { class: 'report__note', text: sum.usedTradingAllowance
    ? 'Your takings are low enough that the £1,000 trading allowance beats your actual expenses, so claim the allowance in box 10.1 (you then do not deduct expenses).'
    : 'Turnover is your total takings before any costs. Put the single total of your allowable expenses in box 20 (the short form does not need them itemised while turnover is under £90,000).' }));

  // ---- Income & expenses detail ----
  sheet.append(section('How the profit is worked out'));
  const t1 = table();
  addRow(t1, 'Turnover (all delivery income incl. tips)', fmtGBP(sum.grossIncome), 'Box 9');
  if (sum.usedTradingAllowance) {
    addRow(t1, 'Trading income allowance', '−' + fmtGBP(sum.effectiveDeduction), 'Box 10.1');
  } else {
    if (sum.mileageDed && (sum.mileageRows || []).length > 1) {
      sum.mileageRows.forEach(r => addRow(t1, `Business mileage — ${r.label} (${fmtMiles(r.miles)} miles)`, '−' + fmtGBP(r.amount), 'in Box 20'));
    } else if (sum.mileageDed) {
      addRow(t1, `Business mileage (${fmtNum(sum.businessMiles)} miles)`, '−' + fmtGBP(sum.mileageDed), 'in Box 20');
    }
    if (sum.otherDeductible) addRow(t1, 'Other allowable expenses', '−' + fmtGBP(sum.otherDeductible), 'in Box 20');
    if (sum.homeDed) addRow(t1, 'Use of home (simplified)', '−' + fmtGBP(sum.homeDed), 'in Box 20');
    addRow(t1, 'Total allowable expenses', '−' + fmtGBP(sum.rawDeductions), 'Box 20', true);
  }
  if (sum.lossUsed > 0 || sum.lossThisYear > 0) {
    addRow(t1, sum.lossThisYear > 0 ? 'Net loss for the year' : 'Net profit', fmtGBP(sum.lossThisYear > 0 ? sum.lossThisYear : sum.netProfit), 'Box 21', true);
    if (sum.lossUsed > 0) addRow(t1, 'Less: loss brought forward from earlier years', '−' + fmtGBP(sum.lossUsed));
    addRow(t1, 'Taxable profit', fmtGBP(sum.taxableProfit), 'Box 31', true);
  } else {
    addRow(t1, 'Net profit (taxable)', fmtGBP(sum.netProfit), 'Box 21 / 31', true);
  }
  sheet.append(t1);
  if (sum.lossCarriedForward > 0) {
    sheet.append(el('div', { class: 'report__note', text: `A trading loss of ${fmtGBP(sum.lossCarriedForward)} remains to carry forward against profits of the same trade in future years. Record it in the losses section of your SA103S so HMRC carries it over.` }));
  }
  if (s.expenseMethod === 'mileage') {
    const perVeh = (sum.mileageRows || []).length > 1
      ? ' Each vehicle has its own first 10,000 business miles at the higher rate, which is why they are listed separately.'
      : '';
    // An estimate with a stated method is a record; the same figure with
    // nothing behind it is a guess. If HMRC asks how the mileage was arrived
    // at, this is the answer, and it belongs on the document itself.
    if ((s.mileageBasis || '').trim()) {
      // The label and the driver's own words are separate elements on purpose.
      // Joined into one string, the whole thing carries user text, so it can
      // never match a translation key and the label ships in English however
      // many languages the app has. Split, the label translates and the note
      // stays verbatim — which it must, since it is read by HMRC.
      //
      // dir="auto" because the note is whatever language the driver wrote it
      // in. An English paragraph left to inherit an Arabic page's direction
      // has its full stop dragged to the wrong end of the last line, which on
      // a document being filed looks like a broken one.
      sheet.append(el('div', { class: 'report__note' }, [
        el('span', { text: 'How the mileage was worked out:' }),
      ]));
      sheet.append(el('div', { class: 'report__note report__verbatim', dir: 'auto', text: s.mileageBasis.trim() }));
    }
    // A count of what is a reading and what is an estimate. The prose note
    // above states a method; this states the facts behind it, taken from the
    // records rather than written by hand, so it cannot claim more than the
    // data holds. It is the answer to the question that follows "how did you
    // work this out", and understating it is not possible.
    const ev = sum.evidence;
    if (ev && ev.shifts > 0) {
      const txt = ev.measuredShifts === 0
        ? `None of the ${fmtNum(ev.shifts)} shifts claimed this year had its mileage read from an odometer or tracked; every figure is an estimate arrived at as described above.`
        : ev.measuredShifts === ev.shifts
          ? `All ${fmtNum(ev.shifts)} shifts claimed this year had their mileage read from an odometer or tracked at the time.`
          : `Of the ${fmtNum(ev.shifts)} shifts claimed this year, ${fmtNum(ev.measuredShifts)} had their mileage read from an odometer or tracked at the time (${fmtMiles(ev.measuredMiles)} miles); the remaining ${fmtMiles(ev.estimatedMiles)} miles are estimates arrived at as described above.`;
      sheet.append(el('div', { class: 'report__note', text: txt }));
    }
    // The readings behind the measured shifts, shift by shift. "Measured" is a
    // word; two dated numbers and the distance between them are a record, and
    // this is the part of the document an inspector can actually check.
    const read = allE.filter(r => r.date >= sum.ty.start && r.date <= sum.ty.end
      && r.milesSource === 'odometer' && r.odoStart != null && r.odoEnd != null)
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    if (read.length) {
      sheet.append(section('Odometer readings behind the measured shifts'));
      const t = recordTable(['Date', 'Station', 'Start', 'End', 'Miles']);
      read.forEach((r) => {
        const st = r.stationId ? stationById(r.stationId) : null;
        recRow(t, [fmtDate(r.date, { withYear: true }), st ? st.label : '—',
          fmtNum(r.odoStart), fmtNum(r.odoEnd), fmtMiles(round2(r.odoEnd - r.odoStart))]);
      });
      sheet.append(t);
      sheet.append(el('div', { class: 'report__note', text: 'Each line is the dashboard reading taken at the start and at the end of that shift. The miles claimed for it are the difference between them.' }));
    }
    if (sum.baseLeg && sum.baseLeg.miles > 0) {
      sheet.append(el('div', { class: 'report__note', text: `Of ${fmtNum(sum.businessMiles)} business miles, ${fmtMiles(sum.baseLeg.miles)} are the outbound drive from home to a pickup station, across stations at differing distances. Return journeys begin at the final delivery point and are not included in that figure.` }));
    }
    sheet.append(el('div', { class: 'report__note', text: `Mileage is claimed at HMRC's simplified rate. For a car that is 55p/mile for the first 10,000 business miles and 25p after.${perVeh} When you claim mileage you cannot also claim fuel, insurance or repairs for the same vehicle.` }));
  }

  // expense breakdown by category (for records / to justify box 20)
  const catRows = expenseByCategory(allX.length ? allX : [], sum, s);
  if (catRows.length) {
    sheet.append(section('Expense breakdown (supports box 20)'));
    const t2 = table();
    catRows.forEach(([label, val, note]) => addRow(t2, label + (note ? ` — ${note}` : ''), fmtGBP(val)));
    sheet.append(t2);
  }

  // ---- Employment (PAYE), if any — for the SA102 employment page ----
  if (sum.base > 0) {
    sheet.append(section('Employment (PAYE) — SA102'));
    const tE = table();
    addRow(tE, 'Pay from employment (from your P60/P45)', fmtGBP(sum.base), 'SA102 box 1');
    // Box 2 is the tax the employer actually took — a figure off the P45 or
    // P60, which nothing here can derive. Until it is entered, the tax DUE on
    // that salary is the closest stand-in available, but it is a different
    // number, and a year whose job ended early can differ by hundreds. So it
    // is never passed off as the deducted figure under a named box.
    const rec = sum.payeRecon;
    addRow(tE, 'Tax taken off that pay', fmtGBP(rec.known ? rec.taxPaid : sum.incomeTaxBase), 'SA102 box 2');
    sheet.append(tE);
    sheet.append(el('div', { class: 'report__note', text: rec.known
      ? 'Your employer already deducted this tax. It is entered on the employment page so your Personal Allowance is shared correctly across both incomes — it is not extra tax to pay.'
      : 'Figure shown is the tax DUE on this salary, not the tax deducted — Kerb has not been given the deducted amount. Take box 2 from your P45 or P60, and enter it in Settings so the rest of this report can settle it.' }));
  }

  // ---- what PAYE took, against what the year turned out to need ----
  // Deliberately two tables, not one. The employment and the delivery work
  // are taxed on their own terms and meet in a single closing line; blending
  // them earlier would hide which side each figure came from, which is the
  // one thing an accountant reading this needs to see.
  if (sum.payeRecon.known) {
    const rec = sum.payeRecon;
    const over = rec.difference >= 0;
    sheet.append(section('PAYE already deducted — how it settles'));
    const tR = table();
    addRow(tR, 'Tax due on the employment income', fmtGBP(rec.taxDue));
    addRow(tR, 'Tax actually deducted by the employer', fmtGBP(rec.taxPaid));
    addRow(tR, over ? 'Overpaid through PAYE' : 'Underpaid through PAYE', fmtGBP(Math.abs(rec.difference)), '', true);
    sheet.append(tR);
    const tN = table();
    addRow(tN, 'Self Assessment due on the delivery work', fmtGBP(sum.totalSETax));
    addRow(tN, over ? 'Less: overpaid through PAYE' : 'Plus: underpaid through PAYE', (over ? '−' : '+') + fmtGBP(Math.abs(rec.difference)));
    addRow(tN, rec.net >= 0 ? 'Net — payable to HMRC' : 'Net — repayable by HMRC', fmtGBP(Math.abs(rec.net)), '', true);
    sheet.append(tN);
    sheet.append(el('div', { class: 'report__note', text: rec.net < 0
      ? 'A repayment does not arrive on its own: nobody registered for Self Assessment is sent a P800, so this is claimed on the return itself, and only reaches a bank account if the repayment box is completed.'
      : 'The employment side is already settled through payroll; the closing line is what the return leaves to pay.' }));
  }

  // tax computation
  sheet.append(section('Your tax & National Insurance'));
  const t3 = table();
  if (sum.base > 0) {
    addRow(t3, 'Employment income (PAYE)', fmtGBP(sum.base));
    addRow(t3, 'Self-employment profit', fmtGBP(Math.max(0, sum.netProfit)));
    addRow(t3, 'Total income', fmtGBP(sum.totalIncome), '', true);
  }
  addRow(t3, 'Personal allowance', fmtGBP(sum.personalAllowance));
  addRow(t3, 'Income tax on self-employment', fmtGBP(sum.incomeTaxSE));
  addRow(t3, 'Class 4 NIC', fmtGBP(sum.class4));
  addRow(t3, 'Class 2 NIC', sum.class2.credited ? '£0.00 (auto-credited)' : 'Voluntary');
  if (sum.studentLoanSE) addRow(t3, 'Student loan', fmtGBP(sum.studentLoanSE));
  addRow(t3, 'Total to set aside for HMRC', fmtGBP(sum.totalSETax), '', true);
  addRow(t3, 'Estimated take-home', fmtGBP(Math.max(0, sum.netTakeHome)));
  addRow(t3, 'Effective rate on profit', fmtPct(sum.effectiveSERate));
  sheet.append(t3);

  // payments on account
  if (sum.poa.applies) {
    sheet.append(section('Payments on account'));
    const t4 = table();
    addRow(t4, `1st payment on account — by ${fmtDate(sum.deadlines.onlineFileAndPay, { withYear: true })}`, fmtGBP(sum.poa.each));
    addRow(t4, `2nd payment on account — by ${fmtDate(sum.deadlines.secondPOA, { withYear: true })}`, fmtGBP(sum.poa.each));
    sheet.append(t4);
    sheet.append(el('div', { class: 'report__note', text: 'Because your bill is over £1,000 and little tax is collected at source, HMRC asks for two advance payments towards next year on top of this year’s bill.' }));
  }

  // key dates
  sheet.append(section('Key dates'));
  const t5 = table();
  addRow(t5, 'Register with HMRC by', fmtDate(sum.deadlines.registerBy, { withYear: true }));
  addRow(t5, 'File online & pay by', fmtDate(sum.deadlines.onlineFileAndPay, { withYear: true }));
  if (sum.poa.applies) addRow(t5, '2nd payment on account by', fmtDate(sum.deadlines.secondPOA, { withYear: true }));
  sheet.append(t5);
  sheet.append(el('div', { class: 'report__note', text: 'Keep this report and your records for at least 5 years after the 31 January filing deadline, in case HMRC asks to see them.' }));

  // ---- full records pack (every line) ----
  if (records) {
    const inTy = (d) => d >= sum.ty.start && d <= sum.ty.end;
    const incRows = allE.filter(e => inTy(e.date)).sort((a, b) => (a.date < b.date ? -1 : 1));
    const expRows = allX.filter(x => inTy(x.date)).sort((a, b) => (a.date < b.date ? -1 : 1));

    sheet.append(pageBreak());
    sheet.append(section(`Income records — ${incRows.length} entr${incRows.length === 1 ? 'y' : 'ies'}`));
    if (incRows.length) {
      const ti = recordTable(['Date', 'Platform', 'Earnings', 'Tips', 'Miles']);
      let iAmt = 0, iTips = 0, iMiles = 0;
      incRows.forEach(e => {
        iAmt += (e.amount || 0); iTips += (e.tips || 0); iMiles += (e.miles || 0);
        recRow(ti, [fmtDate(e.date, { withYear: true }), platformName(e.platform), fmtGBP(e.amount || 0), fmtGBP(e.tips || 0), fmtMiles(e.miles || 0)]);
      });
      recRow(ti, ['Total', '', fmtGBP(iAmt), fmtGBP(iTips), fmtMiles(iMiles)], true);
      sheet.append(ti);
    } else sheet.append(el('div', { class: 'report__note', text: 'No income recorded in this tax year.' }));

    sheet.append(section(`Expense records — ${expRows.length} entr${expRows.length === 1 ? 'y' : 'ies'}`));
    if (expRows.length) {
      const te = recordTable(['Date', 'Category', 'Vendor', 'Paid', 'Biz%', 'Claimable']);
      let ePaid = 0, eClaim = 0;
      expRows.forEach(x => {
        const cat = EXPENSE_CATEGORIES.find(c => c.id === x.category);
        const vehicle = cat ? cat.vehicle : false;
        const bizPct = (x.bizPct != null ? x.bizPct : (cat ? cat.defaultBizPct : 100));
        const claim = (s.expenseMethod === 'mileage' && vehicle) ? 0 : (x.amount || 0) * bizPct / 100;
        ePaid += (x.amount || 0); eClaim += claim;
        recRow(te, [fmtDate(x.date, { withYear: true }), cat ? cat.label : x.category, (x.vendor || '').slice(0, 22), fmtGBP(x.amount || 0), bizPct + '%', (s.expenseMethod === 'mileage' && vehicle) ? '— mileage' : fmtGBP(claim)]);
      });
      recRow(te, ['Total', '', '', fmtGBP(ePaid), '', fmtGBP(eClaim)], true);
      sheet.append(te);
    } else sheet.append(el('div', { class: 'report__note', text: 'No expenses recorded in this tax year.' }));
  }

  sheet.append(el('div', { class: 'report__foot', text: 'Estimates generated by Kerb to help you prepare and file. Not formal tax advice — confirm all figures on your HMRC Self Assessment. Kerb keeps your records digital and export-ready but is not HMRC-recognised filing software.' }));
  return sheet;
}

// ---- helpers ----
function yearSelect(s) {
  const sel = el('select', { class: 'select', 'aria-label': 'Tax year', style: 'min-height:36px;padding:6px 30px 6px 10px;font-size:13px' });
  availableYears().forEach(y => { const o = el('option', { value: y, text: y }); if (y === s.taxYear) o.selected = true; sel.append(o); });
  sel.onchange = () => { import('../store.js').then(m => { m.saveSettings({ taxYear: sel.value }); bus.refresh(); }); };
  return sel;
}
function section(title) { return el('div', { class: 'report__section', text: title }); }
function pageBreak() { return el('div', { class: 'report__break' }); }
function grid2(pairs) {
  const g = el('div', { class: 'report__meta' });
  pairs.forEach(([k, v]) => g.append(el('div', { class: 'report__metaItem' }, [el('span', { class: 'k', text: k }), el('span', { class: 'v', text: v })])));
  return g;
}
function table() { return el('table', { class: 'brk report__table' }); }
function addRow(t, label, value, note = '', strong = false) {
  const tr = el('tr', { class: strong ? 'total' : '' });
  tr.append(el('td', { html: escapeText(label) + (note ? ` <span class="report__box">${escapeText(note)}</span>` : '') }), el('td', { text: value }));
  t.append(tr);
}
function recordTable(headers) {
  const t = el('table', { class: 'brk report__table report__data' });
  const tr = el('tr', { class: 'report__dhead' });
  headers.forEach((h, i) => tr.append(el('th', { text: h, style: i ? 'text-align:right' : '' })));
  t.append(tr);
  return t;
}
function recRow(t, cells, strong = false) {
  const tr = el('tr', { class: strong ? 'total' : '' });
  cells.forEach((c, i) => tr.append(el('td', { text: String(c), style: i ? 'text-align:right;white-space:nowrap' : '' })));
  t.append(tr);
}
function escapeText(s) { return String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function platformName(id) { const p = ({ amazonflex: 'Amazon Flex', ubereats: 'Uber Eats', deliveroo: 'Deliveroo', justeat: 'Just Eat' })[id]; return p || id; }
function expenseByCategory(allX, sum, s) {
  const inTy = allX.filter(x => x.date >= sum.ty.start && x.date <= sum.ty.end);
  const map = new Map();
  for (const x of inTy) map.set(x.category, (map.get(x.category) || 0) + (x.amount || 0));
  return Array.from(map.entries())
    .map(([id, val]) => {
      const cat = EXPENSE_CATEGORIES.find(c => c.id === id);
      const vehicle = cat ? cat.vehicle : false;
      const note = (s.expenseMethod === 'mileage' && vehicle) ? 'covered by mileage' : '';
      return [cat ? cat.label : id, val, note];
    })
    .sort((a, b) => b[1] - a[1]);
}
