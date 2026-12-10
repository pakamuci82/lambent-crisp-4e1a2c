// ============================================================================
// OPERASIONAL WEB ADMIN KPSPAMS "TIRTA MUDA WISESA" (FULL CLOUD SUPABASE)
// Terhubung penuh ke tabel: customers, meter_readings, invoices,
// cash_ledger, disturbance_reports, tariff_configs, dan profiles
// ============================================================================

const cfg = window.KPSPAMS_CONFIG || {};
const isSupabaseConfigured =
  Boolean(cfg.supabaseUrl) &&
  Boolean(cfg.supabaseKey) &&
  !cfg.supabaseKey.includes('TEMPEL_PUBLISHABLE_KEY');

const supabaseClient = isSupabaseConfigured && window.supabase
  ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey)
  : null;

let currentAuthUser = null;

// Cache memori untuk rendering cepat setelah ditarik dari Supabase
let state = {
  tariffId: null,
  tariff: {
    abonemen: 10000,
    tier1Rate: 1500,
    tier2Rate: 2000,
    tier3Rate: 2500
  },
  customers: [],
  readings: [],
  invoices: [],
  ledger: [],
  reports: []
};

// ============================================================================
// 1. MODUL OTENTIKASI SUPABASE AUTH
// ============================================================================

function normalizeToEmail(usernameInput) {
  const clean = usernameInput.trim().toLowerCase();
  if (clean.includes('@')) return clean;
  const domain = cfg.usernameDomain || 'kpspams-tmw.id';
  return `${clean}@${domain}`;
}

function showLoginError(message) {
  const alertBox = document.getElementById('login-alert');
  alertBox.textContent = message;
  alertBox.classList.remove('hidden');
}

function hideLoginError() {
  document.getElementById('login-alert').classList.add('hidden');
}

function setSyncStatus(text, isError = false) {
  const badge = document.getElementById('cloud-sync-status');
  if (!badge) return;
  badge.textContent = text;
  badge.className = isError
    ? 'text-xs px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-700 font-medium'
    : 'text-xs px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-medium';
}

async function unlockDashboard(userInfo) {
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
  document.getElementById('logged-user-name').textContent = userInfo.name;
  document.getElementById('logged-user-role').textContent = userInfo.role.toUpperCase();
  document.getElementById('auth-mode-badge').textContent = 'Supabase Cloud';
  await syncFromCloud();
}

function lockDashboard() {
  currentAuthUser = null;
  document.getElementById('app-shell').classList.add('hidden');
  document.getElementById('login-screen').classList.remove('hidden');
  document.getElementById('login-password').value = '';
}

document.getElementById('toggle-password').addEventListener('click', () => {
  const pwdInput = document.getElementById('login-password');
  const toggleBtn = document.getElementById('toggle-password');
  if (pwdInput.type === 'password') {
    pwdInput.type = 'text';
    toggleBtn.textContent = 'Tutup';
  } else {
    pwdInput.type = 'password';
    toggleBtn.textContent = 'Lihat';
  }
});

async function initAuthSession() {
  if (!supabaseClient) {
    showLoginError('Konfigurasi belum lengkap: Tempelkan Publishable Key Supabase pada file web-admin/config.js.');
    return;
  }

  const { data: { session } } = await supabaseClient.auth.getSession();
  if (session?.user) {
    await verifySupabaseAdminRole(session.user);
  } else {
    lockDashboard();
  }
}

async function verifySupabaseAdminRole(user) {
  const { data: profile, error } = await supabaseClient
    .from('profiles')
    .select('full_name, role, is_active')
    .eq('id', user.id)
    .maybeSingle();

  if (error) {
    showLoginError('Gagal memeriksa profil pengurus: ' + error.message);
    return false;
  }

  if (!profile) {
    await supabaseClient.auth.signOut();
    showLoginError('Akun ini belum terdaftar pada tabel profiles sebagai Pengurus. Jalankan SQL setup_admin_auth.sql terlebih dahulu.');
    return false;
  }

  if (!profile.is_active) {
    await supabaseClient.auth.signOut();
    showLoginError('Akun pengurus Anda sedang dinonaktifkan.');
    return false;
  }

  if (!['admin', 'bendahara', 'petugas'].includes(profile.role)) {
    await supabaseClient.auth.signOut();
    showLoginError('Akses ditolak: Akun pelanggan air hanya dapat masuk melalui Aplikasi Android.');
    return false;
  }

  currentAuthUser = user;
  await unlockDashboard({
    name: profile.full_name || user.email,
    role: profile.role
  });
  return true;
}

document.getElementById('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  hideLoginError();

  if (!supabaseClient) {
    showLoginError('Publishable Key Supabase di config.js belum diisi.');
    return;
  }

  const usernameRaw = document.getElementById('login-username').value.trim();
  const passwordRaw = document.getElementById('login-password').value;
  const submitBtn = document.getElementById('btn-login-submit');

  submitBtn.disabled = true;
  submitBtn.textContent = 'Memverifikasi ke Supabase...';

  try {
    const email = normalizeToEmail(usernameRaw);
    const { data, error } = await supabaseClient.auth.signInWithPassword({
      email,
      password: passwordRaw
    });

    if (error) {
      showLoginError('Login gagal: ' + error.message);
      return;
    }

    if (data?.user) {
      await verifySupabaseAdminRole(data.user);
    }
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Masuk ke Dashboard Admin';
  }
});

document.getElementById('btn-logout').addEventListener('click', async () => {
  if (supabaseClient) {
    await supabaseClient.auth.signOut();
  }
  lockDashboard();
});

// ============================================================================
// 2. SINKRONISASI PENUH KE DATABASE CLOUD SUPABASE (SELECT)
// ============================================================================

window.syncFromCloud = async function() {
  if (!supabaseClient) return;
  setSyncStatus('Menyinkronkan data...');

  try {
    const [
      tariffRes,
      custRes,
      readRes,
      invRes,
      ledRes,
      repRes
    ] = await Promise.all([
      supabaseClient.from('tariff_configs').select('*').eq('is_active', true).order('effective_date', { ascending: false }).limit(1),
      supabaseClient.from('customers').select('*').order('no_sr', { ascending: true }),
      supabaseClient.from('meter_readings').select('*').order('created_at', { ascending: false }),
      supabaseClient.from('invoices').select('*').order('created_at', { ascending: false }),
      supabaseClient.from('cash_ledger').select('*').order('tx_date', { ascending: false }).order('created_at', { ascending: false }),
      supabaseClient.from('disturbance_reports').select('*').order('created_at', { ascending: false })
    ]);

    const firstError = [tariffRes.error, custRes.error, readRes.error, invRes.error, ledRes.error, repRes.error].find(Boolean);
    if (firstError) {
      throw firstError;
    }

    // Tarif
    if (tariffRes.data && tariffRes.data.length > 0) {
      const t = tariffRes.data[0];
      state.tariffId = t.id;
      state.tariff = {
        abonemen: Number(t.abonemen_fee),
        tier1Rate: Number(t.tier_1_rate),
        tier2Rate: Number(t.tier_2_rate),
        tier3Rate: Number(t.tier_3_rate)
      };
    }

    // Pelanggan SR
    state.customers = (custRes.data || []).map(c => ({
      id: c.id,
      noSr: c.no_sr,
      name: c.customer_name,
      rtRw: c.rt_rw || '-',
      address: c.address || '-',
      wa: c.phone_wa || '-',
      lastMeter: Number(c.last_meter_value || 0),
      status: c.status || 'aktif'
    }));

    // Catat Meter
    state.readings = (readRes.data || []).map(r => ({
      id: r.id,
      customerId: r.customer_id,
      period: r.period_month,
      prev: Number(r.prev_meter),
      curr: Number(r.curr_meter),
      usage: Number(r.usage_m3),
      date: (r.recorded_at || '').slice(0, 10),
      notes: r.notes || ''
    }));

    // Tagihan
    state.invoices = (invRes.data || []).map(inv => ({
      id: inv.id,
      invNo: inv.invoice_no,
      customerId: inv.customer_id,
      period: inv.period_month,
      usage: Number(inv.usage_m3),
      abonemen: Number(inv.abonemen_fee),
      usageCost: Number(inv.usage_charge),
      total: Number(inv.total_amount),
      status: inv.status,
      paidDate: inv.paid_at ? inv.paid_at.slice(0, 10) : null
    }));

    // Buku Kas Umum (BKU)
    state.ledger = (ledRes.data || []).map(tx => ({
      id: tx.id,
      date: tx.tx_date,
      code: tx.account_code,
      name: tx.account_name,
      type: tx.tx_type,
      amount: Number(tx.amount),
      desc: tx.description
    }));

    // Laporan Gangguan
    state.reports = (repRes.data || []).map(rep => ({
      id: rep.id,
      code: rep.ticket_code,
      customerId: rep.customer_id,
      type: rep.category,
      location: rep.location_desc || rep.description || '-',
      status: rep.status
    }));

    renderAll();
    const nowTime = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setSyncStatus(`Tersinkron Cloud (${nowTime})`);
  } catch (err) {
    console.error('Supabase sync error:', err);
    setSyncStatus('Gagal sinkron: ' + err.message, true);
  }
};

// ============================================================================
// 3. UTILITAS & NAVIGASI
// ============================================================================

function formatRupiah(num) {
  return 'Rp ' + Number(num || 0).toLocaleString('id-ID');
}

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

// ============================================================================
// 4. OPERASI TULIS KE SUPABASE (INSERT & UPDATE)
// ============================================================================

// A. Tambah Pelanggan SR -> tabel `customers`
document.getElementById('form-add-customer').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('btn-save-customer');
  btn.disabled = true;
  btn.textContent = 'Menyimpan ke Supabase...';

  try {
    const payload = {
      no_sr: document.getElementById('cust-no-sr').value.trim().toUpperCase(),
      customer_name: document.getElementById('cust-name').value.trim(),
      rt_rw: document.getElementById('cust-rtrw').value.trim(),
      address: document.getElementById('cust-address').value.trim(),
      phone_wa: document.getElementById('cust-wa').value.trim(),
      last_meter_value: parseInt(document.getElementById('cust-meter').value, 10) || 0,
      status: 'aktif'
    };

    const { error } = await supabaseClient.from('customers').insert(payload);
    if (error) {
      alert('Gagal menyimpan pelanggan: ' + error.message);
      return;
    }

    e.target.reset();
    await syncFromCloud();
    alert('Data pelanggan SR berhasil disimpan ke database cloud.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Simpan Pelanggan SR ke Cloud';
  }
});

// B. Input Catat Meter -> tabel `meter_readings` + `invoices` + update `customers`
document.getElementById('form-add-reading').addEventListener('submit', async (e) => {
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

  const btn = document.getElementById('btn-save-reading');
  btn.disabled = true;
  btn.textContent = 'Menyimpan & Menerbitkan...';

  try {
    const usage = curr - customer.lastMeter;
    const bill = calculateProgressiveWaterBill(usage, state.tariff);

    // 1. Insert ke meter_readings
    const { data: readingData, error: readErr } = await supabaseClient
      .from('meter_readings')
      .insert({
        customer_id: customerId,
        period_month: period,
        prev_meter: customer.lastMeter,
        curr_meter: curr,
        notes: notes || null,
        recorded_by: currentAuthUser ? currentAuthUser.id : null
      })
      .select('id')
      .single();

    if (readErr) {
      alert('Gagal menyimpan catatan meter: ' + readErr.message);
      return;
    }

    // 2. Insert otomatis ke invoices (Tagihan)
    const invNo = `INV/${period.replace('-', '')}/${customer.noSr}`;
    const { error: invErr } = await supabaseClient
      .from('invoices')
      .insert({
        invoice_no: invNo,
        customer_id: customerId,
        reading_id: readingData.id,
        period_month: period,
        usage_m3: usage,
        abonemen_fee: bill.abonemen,
        usage_charge: bill.usageCost,
        total_amount: bill.total,
        status: 'unpaid'
      });

    if (invErr) {
      alert('Catatan meter masuk, tetapi gagal membuat tagihan: ' + invErr.message);
      return;
    }

    // 3. Update last_meter_value pada tabel customers
    const { error: custErr } = await supabaseClient
      .from('customers')
      .update({ last_meter_value: curr })
      .eq('id', customerId);

    if (custErr) {
      console.warn('Gagal update last_meter_value:', custErr.message);
    }

    e.target.reset();
    await syncFromCloud();
    alert(`Tersimpan ke Cloud! Pemakaian: ${usage} m³ | Total Tagihan: ${formatRupiah(bill.total)}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Simpan & Terbitkan Tagihan';
  }
});

// C. Pelunasan Tagihan -> update `invoices` + insert otomatis ke `cash_ledger` (BKU)
window.markInvoicePaid = async function(invId) {
  const inv = state.invoices.find(i => i.id === invId);
  if (!inv || inv.status === 'paid') return;

  const cust = state.customers.find(c => c.id === inv.customerId);
  if (!confirm(`Konfirmasi pelunasan tagihan ${inv.invNo} sebesar ${formatRupiah(inv.total)}?`)) return;

  setSyncStatus('Mencatat pelunasan ke BKU...');

  const nowIso = new Date().toISOString();
  const todayDate = nowIso.slice(0, 10);

  // 1. Update status tagihan menjadi paid
  const { error: invErr } = await supabaseClient
    .from('invoices')
    .update({
      status: 'paid',
      paid_at: nowIso,
      payment_method: 'tunai_sekretariat',
      verified_by: currentAuthUser ? currentAuthUser.id : null
    })
    .eq('id', invId);

  if (invErr) {
    alert('Gagal memperbarui status tagihan: ' + invErr.message);
    return;
  }

  // 2. Masukkan otomatis sebagai Debit (Kas Masuk) di tabel cash_ledger (BKU)
  const { error: ledErr } = await supabaseClient
    .from('cash_ledger')
    .insert({
      tx_date: todayDate,
      account_code: '1.1',
      account_name: 'Iuran Pemakaian Air',
      tx_type: 'debit',
      amount: inv.total,
      description: `Pembayaran ${inv.invNo} (${cust ? cust.name : 'Pelanggan'})`,
      reference_invoice_id: inv.id,
      recorded_by: currentAuthUser ? currentAuthUser.id : null
    });

  if (ledErr) {
    alert('Tagihan lunas, namun gagal mencatat ke BKU: ' + ledErr.message);
  }

  await syncFromCloud();
};

// D. Cetak Slip Tagihan Resmi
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

// E. Tambah Transaksi BKU Manual -> tabel `cash_ledger`
document.getElementById('form-add-ledger').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('btn-save-ledger');
  btn.disabled = true;
  btn.textContent = 'Menyimpan...';

  try {
    const [code, name, type] = document.getElementById('bku-account').value.split('|');
    const amount = parseFloat(document.getElementById('bku-amount').value);
    const desc = document.getElementById('bku-desc').value.trim();

    const { error } = await supabaseClient
      .from('cash_ledger')
      .insert({
        tx_date: new Date().toISOString().slice(0, 10),
        account_code: code,
        account_name: name,
        tx_type: type,
        amount: amount,
        description: desc,
        recorded_by: currentAuthUser ? currentAuthUser.id : null
      });

    if (error) {
      alert('Gagal menyimpan transaksi BKU: ' + error.message);
      return;
    }

    e.target.reset();
    await syncFromCloud();
  } finally {
    btn.disabled = false;
    btn.textContent = 'Simpan ke BKU';
  }
});

// F. Selesaikan Tiket Gangguan -> tabel `disturbance_reports`
window.resolveReport = async function(repId) {
  const { error } = await supabaseClient
    .from('disturbance_reports')
    .update({
      status: 'resolved',
      resolved_at: new Date().toISOString()
    })
    .eq('id', repId);

  if (error) {
    alert('Gagal memperbarui status tiket: ' + error.message);
    return;
  }

  await syncFromCloud();
};

// G. Simpan Pengaturan Tarif -> tabel `tariff_configs`
document.getElementById('form-tariff').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('btn-save-tariff');
  btn.disabled = true;
  btn.textContent = 'Menyimpan Tarif...';

  try {
    const payload = {
      abonemen_fee: parseInt(document.getElementById('tar-abonemen').value, 10),
      tier_1_rate: parseInt(document.getElementById('tar-tier1').value, 10),
      tier_2_rate: parseInt(document.getElementById('tar-tier2').value, 10),
      tier_3_rate: parseInt(document.getElementById('tar-tier3').value, 10),
      is_active: true
    };

    let res;
    if (state.tariffId) {
      res = await supabaseClient.from('tariff_configs').update(payload).eq('id', state.tariffId);
    } else {
      res = await supabaseClient.from('tariff_configs').insert({
        ...payload,
        effective_date: new Date().toISOString().slice(0, 10)
      });
    }

    if (res.error) {
      alert('Gagal menyimpan tarif: ' + res.error.message);
      return;
    }

    await syncFromCloud();
    alert('Struktur tarif Perdes berhasil diperbarui di database cloud.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Simpan Perubahan Tarif ke Cloud';
  }
});

// H. Ekspor CSV Laporan Bulanan
window.exportAllCSV = function() {
  const period = document.getElementById('period-selector').value;
  let csv = 'No_Tagihan,No_SR,Nama_Pelanggan,Periode,Pemakaian_m3,Abonemen,Biaya_Pakai,Total,Status
';
  state.invoices.filter(i => i.period === period).forEach(inv => {
    const cust = state.customers.find(c => c.id === inv.customerId);
    csv += `${inv.invNo},${cust ? cust.noSr : ''},"${cust ? cust.name : ''}",${inv.period},${inv.usage},${inv.abonemen},${inv.usageCost},${inv.total},${inv.status}
`;
  });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `Laporan_Tagihan_KPSPAMS_${period}.csv`;
  link.click();
};

// ============================================================================
// 5. RENDERING ANTARMUKA DARI DATA SUPABASE
// ============================================================================

function renderAll() {
  const period = document.getElementById('period-selector').value;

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

  // Tabel Pelanggan
  const custTbody = document.getElementById('table-customers');
  const readSelect = document.getElementById('read-customer');
  custTbody.innerHTML = '';
  readSelect.innerHTML = '<option value="">-- Pilih Pelanggan SR --</option>';

  if (state.customers.length === 0) {
    custTbody.innerHTML = '<tr><td colspan="6" class="p-4 text-center text-slate-400">Belum ada data pelanggan di database cloud. Silakan tambahkan pelanggan pertama di formulir atas.</td></tr>';
  } else {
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
  }

  // Tabel Catat Meter
  const readTbody = document.getElementById('table-readings');
  readTbody.innerHTML = '';
  const periodReadings = state.readings.filter(r => r.period === period);
  if (periodReadings.length === 0) {
    readTbody.innerHTML = `<tr><td colspan="6" class="p-4 text-center text-slate-400">Belum ada pencatatan meter untuk periode ${period}.</td></tr>`;
  } else {
    periodReadings.forEach(r => {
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
  }

  // Tabel Tagihan
  const invTbody = document.getElementById('table-invoices');
  invTbody.innerHTML = '';
  if (periodInvoices.length === 0) {
    invTbody.innerHTML = `<tr><td colspan="6" class="p-4 text-center text-slate-400">Belum ada tagihan diterbitkan untuk periode ${period}.</td></tr>`;
  } else {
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
  }

  // Tabel BKU
  const ledTbody = document.getElementById('table-ledger');
  ledTbody.innerHTML = '';
  if (state.ledger.length === 0) {
    ledTbody.innerHTML = '<tr><td colspan="5" class="p-4 text-center text-slate-400">Belum ada transaksi di Buku Kas Umum (BKU).</td></tr>';
  } else {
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
  }

  // Tabel Laporan Gangguan
  const repTbody = document.getElementById('table-reports');
  repTbody.innerHTML = '';
  if (state.reports.length === 0) {
    repTbody.innerHTML = '<tr><td colspan="6" class="p-4 text-center text-slate-400">Tidak ada laporan gangguan jaringan.</td></tr>';
  } else {
    state.reports.forEach(r => {
      const c = state.customers.find(x => x.id === r.customerId);
      const reporterText = c ? `${c.name} (${c.noSr})` : 'Warga / Umum';
      repTbody.innerHTML += `
        <tr>
          <td class="p-3 font-semibold">${r.code}</td>
          <td class="p-3">${reporterText}</td>
          <td class="p-3">${r.type}</td>
          <td class="p-3">${r.location}</td>
          <td class="p-3">${r.status === 'resolved' ? 'Selesai' : 'Terbuka'}</td>
          <td class="p-3">
            ${r.status !== 'resolved' ? `<button onclick="resolveReport('${r.id}')" class="px-2.5 py-1 bg-sky-700 text-white rounded text-xs">Tandai Selesai</button>` : '-'}
          </td>
        </tr>
      `;
    });
  }

  document.getElementById('tar-abonemen').value = state.tariff.abonemen;
  document.getElementById('tar-tier1').value = state.tariff.tier1Rate;
  document.getElementById('tar-tier2').value = state.tariff.tier2Rate;
  document.getElementById('tar-tier3').value = state.tariff.tier3Rate;
}

// Jalankan pemeriksaan sesi login saat halaman dimuat
initAuthSession();
