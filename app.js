// ============================================================================
// LOGIKA BISNIS WEB ADMIN KPSPAMS "TIRTA MUDA WISESA"
// Mendukung Penyimpanan Lokal (Demo Langsung) & Adapter Sinkronisasi Cloud API
// ============================================================================

const STORAGE_KEY = 'kpspams_tmw_data_v1';

const defaultState = {
  tariff: {
    abonemen: 10000,
    tier1Rate: 1500, // 0 - 10 m3
    tier2Rate: 2000, // 11 - 20 m3
    tier3Rate: 2500  // > 20 m3
  },
  customers: [
    { id: 'c1', noSr: 'TMW-08-001', name: 'H. Asep Saepuloh', rtRw: 'RT 03/RW 08', address: 'Kp. Citamperas', wa: '081323110001', lastMeter: 142, status: 'aktif' },
    { id: 'c2', noSr: 'TMW-08-002', name: 'Dede Kurniawan', rtRw: 'RT 03/RW 08', address: 'Kp. Citamperas', wa: '081323110002', lastMeter: 98, status: 'aktif' },
    { id: 'c3', noSr: 'TMW-08-003', name: 'Siti Aminah', rtRw: 'RT 04/RW 08', address: 'Kp. Citamperas', wa: '081323110003', lastMeter: 215, status: 'aktif' }
  ],
  readings: [
    { id: 'r1', customerId: 'c1', period: '2026-12', prev: 128, curr: 142, usage: 14, date: '2026-12-18', notes: 'Meteran normal' },
    { id: 'r2', customerId: 'c2', period: '2026-12', prev: 89, curr: 98, usage: 9, date: '2026-12-18', notes: '' }
  ],
  invoices: [
    { id: 'inv1', invNo: 'INV/202612/TMW-08-001', customerId: 'c1', period: '2026-12', usage: 14, abonemen: 10000, usageCost: 23000, total: 33000, status: 'paid', paidDate: '2026-12-27' },
    { id: 'inv2', invNo: 'INV/202612/TMW-08-002', customerId: 'c2', period: '2026-12', usage: 9, abonemen: 10000, usageCost: 13500, total: 23500, status: 'unpaid', paidDate: null }
  ],
  ledger: [
    { id: 'tx1', date: '2026-12-01', code: '1.1', name: 'Saldo Awal Kas', type: 'debit', amount: 4250000, desc: 'Saldo kas rekening KPSPAMS bulan lalu' },
    { id: 'tx2', date: '2026-12-27', code: '1.1', name: 'Iuran Pemakaian Air', type: 'debit', amount: 33000, desc: 'Pembayaran INV/202612/TMW-08-001 (H. Asep Saepuloh)' },
    { id: 'tx3', date: '2026-12-28', code: '2.3', name: 'Pemeliharaan Pipa & Jaringan', type: 'kredit', amount: 185000, desc: 'Pembelian lem PVC, sock 1.5 inch, dan seal tape' }
  ],
  reports: [
    { id: 'rep1', code: 'TKT-2612-01', reporter: 'Dede Kurniawan (TMW-08-002)', type: 'pipa_bocor', location: 'Pertigaan jalan menuju bak penampung RT 03/08', status: 'open' }
  ]
};

let state = JSON.parse(localStorage.getItem(STORAGE_KEY)) || defaultState;

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  renderAll();
}

function formatRupiah(num) {
  return 'Rp ' + Number(num || 0).toLocaleString('id-ID');
}

// Perhitungan Tarif Progresif PAMSIMAS (Cost Recovery)
function calculateProgressiveWaterBill(usageM3, tariff) {
  let usageCost = 0;
  if (usageM3 <= 10) {
    usageCost = usageM3 * tariff.tier1Rate;
  } else if (usageM3 <= 20) {
    usageCost = (10 * tariff.tier1Rate) + ((usageM3 - 10) * tariff.tier2Rate);
  } else {
    usageCost = (10 * tariff.tier1Rate) + (10 * tariff.tier2Rate) + ((usageM3 - 20) * tariff.tier3Rate);
  }
  return {
    abonemen: Number(tariff.abonemen),
    usageCost,
    total: Number(tariff.abonemen) + usageCost
  };
}

// Navigasi Tab
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('bg-sky-700', 'font-medium'));
    btn.classList.add('bg-sky-700', 'font-medium');
    const target = btn.getAttribute('data-tab');
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));
    document.getElementById('tab-' + target).classList.remove('hidden');
  });
});

document.getElementById('period-selector').addEventListener('change', (e) => {
  document.getElementById('active-period-label').textContent = e.target.value;
  renderAll();
});

// Tambah Pelanggan SR
document.getElementById('form-add-customer').addEventListener('submit', (e) => {
  e.preventDefault();
  const newCust = {
    id: 'c_' + Date.now(),
    noSr: document.getElementById('cust-no-sr').value.trim(),
    name: document.getElementById('cust-name').value.trim(),
    rtRw: document.getElementById('cust-rtrw').value.trim(),
    address: document.getElementById('cust-address').value.trim(),
    wa: document.getElementById('cust-wa').value.trim(),
    lastMeter: parseInt(document.getElementById('cust-meter').value, 10) || 0,
    status: 'aktif'
  };
  state.customers.push(newCust);
  e.target.reset();
  saveState();
});

// Input Catat Meter & Generate Tagihan Otomatis
document.getElementById('form-add-reading').addEventListener('submit', (e) => {
  e.preventDefault();
  const period = document.getElementById('period-selector').value;
  const customerId = document.getElementById('read-customer').value;
  const curr = parseInt(document.getElementById('read-curr').value, 10);
  const notes = document.getElementById('read-notes').value.trim();

  const customer = state.customers.find(c => c.id === customerId);
  if (!customer) return;

  if (curr < customer.lastMeter) {
    alert(`Gagal: Stand meter baru (${curr}) tidak boleh lebih kecil dari stand bulan lalu (${customer.lastMeter}).`);
    return;
  }

  const existing = state.readings.find(r => r.customerId === customerId && r.period === period);
  if (existing) {
    alert(`Pelanggan ${customer.name} sudah dicatat untuk periode ${period}.`);
    return;
  }

  const usage = curr - customer.lastMeter;
  const bill = calculateProgressiveWaterBill(usage, state.tariff);
  const readingId = 'r_' + Date.now();

  state.readings.push({
    id: readingId,
    customerId,
    period,
    prev: customer.lastMeter,
    curr,
    usage,
    date: new Date().toISOString().slice(0, 10),
    notes
  });

  state.invoices.push({
    id: 'inv_' + Date.now(),
    invNo: `INV/${period.replace('-', '')}/${customer.noSr}`,
    customerId,
    period,
    usage,
    abonemen: bill.abonemen,
    usageCost: bill.usageCost,
    total: bill.total,
    status: 'unpaid',
    paidDate: null
  });

  customer.lastMeter = curr;
  e.target.reset();
  saveState();
  alert(`Tersimpan! Pemakaian: ${usage} m³ | Total Tagihan: ${formatRupiah(bill.total)}`);
});

// Pelunasan Tagihan -> Otomatis Masuk ke Buku Kas Umum (BKU)
window.markInvoicePaid = function(invId) {
  const inv = state.invoices.find(i => i.id === invId);
  if (!inv || inv.status === 'paid') return;

  const cust = state.customers.find(c => c.id === inv.customerId);
  inv.status = 'paid';
  inv.paidDate = new Date().toISOString().slice(0, 10);

  state.ledger.unshift({
    id: 'tx_' + Date.now(),
    date: inv.paidDate,
    code: '1.1',
    name: 'Iuran Pemakaian Air',
    type: 'debit',
    amount: inv.total,
    desc: `Pembayaran ${inv.invNo} (${cust ? cust.name : 'Pelanggan'})`
  });

  saveState();
};

// Cetak Slip Tagihan Resmi
window.previewSlip = function(invId) {
  const inv = state.invoices.find(i => i.id === invId);
  const cust = state.customers.find(c => c.id === inv.customerId);
  if (!inv || !cust) return;

  const container = document.getElementById('print-slip-container');
  const body = document.getElementById('slip-body');
  container.classList.remove('hidden');

  body.innerHTML = `
    <div class="flex justify-between"><span>No. Slip:</span><strong>${inv.invNo}</strong></div>
    <div class="flex justify-between"><span>Periode Tagihan:</span><strong>${inv.period}</strong></div>
    <div class="flex justify-between"><span>No. SR / Nama:</span><strong>${cust.noSr} - ${cust.name}</strong></div>
    <div class="flex justify-between"><span>Alamat:</span><span>${cust.rtRw}, ${cust.address}</span></div>
    <hr class="my-2 border-slate-400" />
    <div class="flex justify-between"><span>Volume Pemakaian:</span><strong>${inv.usage} m³</strong></div>
    <div class="flex justify-between"><span>Biaya Beban (Abonemen):</span><span>${formatRupiah(inv.abonemen)}</span></div>
    <div class="flex justify-between"><span>Biaya Pemakaian Air:</span><span>${formatRupiah(inv.usageCost)}</span></div>
    <hr class="my-2 border-slate-800" />
    <div class="flex justify-between text-base"><strong>TOTAL TAGIHAN:</strong><strong>${formatRupiah(inv.total)}</strong></div>
    <div class="flex justify-between text-xs mt-2"><span>Status:</span><strong>${inv.status === 'paid' ? 'LUNAS (' + inv.paidDate + ')' : 'BELUM LUNAS (Bayar Tgl 26 - 10)'}</strong></div>
  `;
  container.scrollIntoView({ behavior: 'smooth' });
};

// Tambah Transaksi BKU Manual
document.getElementById('form-add-ledger').addEventListener('submit', (e) => {
  e.preventDefault();
  const [code, name, type] = document.getElementById('bku-account').value.split('|');
  const amount = parseFloat(document.getElementById('bku-amount').value);
  const desc = document.getElementById('bku-desc').value.trim();

  state.ledger.unshift({
    id: 'tx_' + Date.now(),
    date: new Date().toISOString().slice(0, 10),
    code,
    name,
    type,
    amount,
    desc
  });

  e.target.reset();
  saveState();
});

// Selesaikan Tiket Gangguan
window.resolveReport = function(repId) {
  const rep = state.reports.find(r => r.id === repId);
  if (rep) {
    rep.status = 'resolved';
    saveState();
  }
};

// Simpan Pengaturan Tarif
document.getElementById('form-tariff').addEventListener('submit', (e) => {
  e.preventDefault();
  state.tariff = {
    abonemen: parseInt(document.getElementById('tar-abonemen').value, 10),
    tier1Rate: parseInt(document.getElementById('tar-tier1').value, 10),
    tier2Rate: parseInt(document.getElementById('tar-tier2').value, 10),
    tier3Rate: parseInt(document.getElementById('tar-tier3').value, 10)
  };
  saveState();
  alert('Struktur tarif berhasil diperbarui.');
});

// Ekspor CSV Laporan Bulanan
window.exportAllCSV = function() {
  const period = document.getElementById('period-selector').value;
  let csv = 'No_Tagihan,No_SR,Nama_Pelanggan,Periode,Pemakaian_m3,Abonemen,Biaya_Pakai,Total,Status\n';
  state.invoices.filter(i => i.period === period).forEach(inv => {
    const cust = state.customers.find(c => c.id === inv.customerId);
    csv += `${inv.invNo},${cust ? cust.noSr : ''},"${cust ? cust.name : ''}",${inv.period},${inv.usage},${inv.abonemen},${inv.usageCost},${inv.total},${inv.status}\n`;
  });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `Laporan_Tagihan_KPSPAMS_${period}.csv`;
  link.click();
};

function renderAll() {
  const period = document.getElementById('period-selector').value;

  // KPI
  const activeCusts = state.customers.filter(c => c.status === 'aktif').length;
  const periodInvoices = state.invoices.filter(i => i.period === period);
  const totalUsage = periodInvoices.reduce((acc, i) => acc + i.usage, 0);
  const paidSum = periodInvoices.filter(i => i.status === 'paid').reduce((acc, i) => acc + i.total, 0);
  const unpaidSum = periodInvoices.filter(i => i.status !== 'paid').reduce((acc, i) => acc + i.total, 0);
  const cashBalance = state.ledger.reduce((acc, tx) => tx.type === 'debit' ? acc + tx.amount : acc - tx.amount, 0);
  const openTickets = state.reports.filter(r => r.status !== 'resolved').length;

  document.getElementById('kpi-customers').textContent = `${activeCusts} SR`;
  document.getElementById('kpi-usage').textContent = `${totalUsage} m³`;
  document.getElementById('kpi-paid').textContent = formatRupiah(paidSum);
  document.getElementById('kpi-unpaid').textContent = `Tunggakan: ${formatRupiah(unpaidSum)}`;
  document.getElementById('kpi-cash').textContent = formatRupiah(cashBalance);
  document.getElementById('kpi-tickets').textContent = `${openTickets} gangguan terbuka`;

  // Pelanggan Table & Select
  const custTbody = document.getElementById('table-customers');
  const readSelect = document.getElementById('read-customer');
  custTbody.innerHTML = '';
  readSelect.innerHTML = '<option value="">-- Pilih Pelanggan SR --</option>';

  state.customers.forEach(c => {
    custTbody.innerHTML += `
      <tr>
        <td class="p-3 font-semibold">${c.noSr}</td>
        <td class="p-3">${c.name}</td>
        <td class="p-3">${c.rtRw} - ${c.address}</td>
        <td class="p-3">${c.wa}</td>
        <td class="p-3 font-mono">${c.lastMeter} m³</td>
        <td class="p-3"><span class="px-2 py-0.5 rounded-full text-xs bg-emerald-100 text-emerald-700">${c.status}</span></td>
      </tr>
    `;
    readSelect.innerHTML += `<option value="${c.id}">${c.noSr} - ${c.name} (Stand Lalu: ${c.lastMeter} m³)</option>`;
  });

  // Readings Table
  const readTbody = document.getElementById('table-readings');
  readTbody.innerHTML = '';
  state.readings.filter(r => r.period === period).forEach(r => {
    const c = state.customers.find(x => x.id === r.customerId);
    readTbody.innerHTML += `
      <tr>
        <td class="p-3 font-semibold">${c ? c.noSr : '-'}</td>
        <td class="p-3">${c ? c.name : '-'}</td>
        <td class="p-3 font-mono">${r.prev}</td>
        <td class="p-3 font-mono">${r.curr}</td>
        <td class="p-3 font-bold text-sky-700">${r.usage} m³</td>
        <td class="p-3">${r.date}</td>
      </tr>
    `;
  });

  // Invoices Table
  const invTbody = document.getElementById('table-invoices');
  invTbody.innerHTML = '';
  periodInvoices.forEach(inv => {
    const c = state.customers.find(x => x.id === inv.customerId);
    const badge = inv.status === 'paid'
      ? '<span class="px-2 py-0.5 rounded-full text-xs bg-emerald-100 text-emerald-700">Lunas</span>'
      : '<span class="px-2 py-0.5 rounded-full text-xs bg-amber-100 text-amber-700">Belum Bayar</span>';

    invTbody.innerHTML += `
      <tr>
        <td class="p-3 font-semibold">${inv.invNo}</td>
        <td class="p-3">${c ? c.name : '-'}</td>
        <td class="p-3">${inv.usage} m³</td>
        <td class="p-3 font-bold">${formatRupiah(inv.total)}</td>
        <td class="p-3">${badge}</td>
        <td class="p-3 space-x-1">
          <button onclick="previewSlip('${inv.id}')" class="px-2.5 py-1 bg-slate-200 hover:bg-slate-300 rounded text-xs font-medium">Slip</button>
          ${inv.status !== 'paid' ? `<button onclick="markInvoicePaid('${inv.id}')" class="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-medium">Lunasi</button>` : ''}
        </td>
      </tr>
    `;
  });

  // Ledger Table
  const ledTbody = document.getElementById('table-ledger');
  ledTbody.innerHTML = '';
  state.ledger.forEach(tx => {
    ledTbody.innerHTML += `
      <tr>
        <td class="p-3">${tx.date}</td>
        <td class="p-3 font-semibold">${tx.code} - ${tx.name}</td>
        <td class="p-3">${tx.desc}</td>
        <td class="p-3 text-right text-emerald-700 font-medium">${tx.type === 'debit' ? formatRupiah(tx.amount) : '-'}</td>
        <td class="p-3 text-right text-rose-700 font-medium">${tx.type === 'kredit' ? formatRupiah(tx.amount) : '-'}</td>
      </tr>
    `;
  });

  // Reports Table
  const repTbody = document.getElementById('table-reports');
  repTbody.innerHTML = '';
  state.reports.forEach(r => {
    repTbody.innerHTML += `
      <tr>
        <td class="p-3 font-semibold">${r.code}</td>
        <td class="p-3">${r.reporter}</td>
        <td class="p-3">${r.type}</td>
        <td class="p-3">${r.location}</td>
        <td class="p-3">${r.status === 'resolved' ? 'Selesai' : 'Terbuka'}</td>
        <td class="p-3">
          ${r.status !== 'resolved' ? `<button onclick="resolveReport('${r.id}')" class="px-2.5 py-1 bg-sky-700 text-white rounded text-xs">Tandai Selesai</button>` : '-'}
        </td>
      </tr>
    `;
  });

  // Tariff Form Values
  document.getElementById('tar-abonemen').value = state.tariff.abonemen;
  document.getElementById('tar-tier1').value = state.tariff.tier1Rate;
  document.getElementById('tar-tier2').value = state.tariff.tier2Rate;
  document.getElementById('tar-tier3').value = state.tariff.tier3Rate;
}

renderAll();
