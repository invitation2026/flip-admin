// File: script.js
// Flipkart Admin Panel — Full Script
// Salary System v3: Paid Cycle Snapshot + Undo + Revert + Delete + Adjustment History
// + Per-activity incentive override (added)

// ================================================================
// FIREBASE CONFIG
// ================================================================
const firebaseConfig = {
  apiKey: "AIzaSyDGJWdgj2GBL-44gXZ9W0mWnOfsczwPXdw",
  authDomain: "mobile-shop-9ea44.firebaseapp.com",
  databaseURL: "https://mobile-shop-9ea44-default-rtdb.firebaseio.com",
  projectId: "mobile-shop-9ea44",
  storageBucket: "mobile-shop-9ea44.firebasestorage.app",
  messagingSenderId: "902893829958",
  appId: "1:902893829958:web:f2f429ad9290c56f4d6f47",
  measurementId: "G-V4JQT7Z8T9"
};

firebase.initializeApp(firebaseConfig);
const db = firebase.database();
const storage = firebase.storage();

// ================================================================
// HELPERS
// ================================================================
const $ = (id) => document.getElementById(id);

const setText = (id, value) => {
  const el = $(id);
  if (el) el.textContent = value;
};

const setHTML = (id, value) => {
  const el = $(id);
  if (el) el.innerHTML = value;
};

const setVal = (id, value) => {
  const el = $(id);
  if (el) el.value = value;
};

const getVal = (id) => {
  const el = $(id);
  return el ? el.value : '';
};

const formatINR = (num) => {
  if (num === undefined || num === null || isNaN(num)) return '₹0';
  return '₹' + new Intl.NumberFormat('en-IN').format(Math.round(num));
};

function getLocalYMD(d = new Date()) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(dateStr, n) {
  if (!dateStr) return getLocalYMD();
  const d = new Date(dateStr + 'T00:00:00');
  if (isNaN(d)) return getLocalYMD();
  d.setDate(d.getDate() + n);
  return getLocalYMD(d);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function refreshIcons() {
  if (window.lucide) lucide.createIcons();
}

function debounce(fn, delay = 250) {
  let t;
  return function (...args) {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), delay);
  };
}

function isAfter12Local(ts) {
  const d = new Date(ts);
  if (isNaN(d)) return false;
  return d.getHours() > 12 || (d.getHours() === 12 && (d.getMinutes() > 0 || d.getSeconds() > 0));
}

function formatAttTime(ts) {
  const d = new Date(ts);
  if (isNaN(d)) return '';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

function getStatusClass(item) {
  const status = item.status || 'unknown';
  if (status === 'pickup') {
    if (item.returned) return 'returned';
    return item.sold ? 'sold' : 'pickup';
  }
  if (status === 'rejected') return 'rejected';
  if (status === 'on_hold') return 'on_hold';
  return 'reschedule';
}

function getStatusDisplay(item) {
  const status = item.status || 'unknown';

  if (status === 'pickup') {
    if (item.returned) return 'Returned';
    return item.sold ? 'Sold' : 'Pickup';
  }
  if (status === 'rejected') return 'Rejected';

  if (status === 'on_hold') {
    if (item.previous_status) {
      const prev = item.previous_status === 'pickup'
        ? (item.sold ? 'Sold' : 'Pickup')
        : item.previous_status;
      return `Hold (was ${prev})`;
    }
    return 'Hold';
  }

  return 'Pending';
}

function normalizeImei(value) {
  return String(value ?? '').replace(/\s+/g, '').trim();
}

async function findDuplicateImei(imei, excludeOrderId = null, ownOutsideKey = null) {
  const requested = (Array.isArray(imei) ? imei : [imei])
    .map(normalizeImei).filter(Boolean);
  const normalized = [...new Set(requested)];
  if (!normalized.length) return null;

  const [pickupsSnap, outsideSnap] = await Promise.all([
    db.ref('pickups').once('value'),
    db.ref('outside_pickups').once('value')
  ]);
  const matches = item => [item && item.imei, item && item.imei2]
    .map(normalizeImei).some(v => v && normalized.includes(v));

  const pickups = pickupsSnap.val() || {};
  for (const [key, item] of Object.entries(pickups)) {
    if (excludeOrderId && String(key) === String(excludeOrderId)) continue;
    if (!item || typeof item !== 'object') continue;
    const status = String(item.status || '').toLowerCase();
    const isPickupLedger = status === 'pickup' || (status === 'on_hold' && item.previous_status === 'pickup');
    if (!isPickupLedger) continue;
    if (matches(item)) return { source: 'pickups', orderId: key, item };
  }

  const outsidePickups = outsideSnap.val() || {};
  for (const [key, item] of Object.entries(outsidePickups)) {
    if ((excludeOrderId && String(key) === String(excludeOrderId)) || (ownOutsideKey && String(key) === String(ownOutsideKey))) continue;
    if (!item || typeof item !== 'object') continue;
    const status = String(item.status || 'pending').toLowerCase();
    if (status === 'rejected') continue;
    if (matches(item)) return { source: 'outside_pickups', orderId: key, item };
  }
  return null;
}

async function findDuplicateOrderId(displayOrderId, excludePickupKey = null, ownOutsideKey = null) {
  const target = String(displayOrderId || '').trim().toLowerCase();
  if (!target) return null;
  const [pickupsSnap, outsideSnap, pendingSnap] = await Promise.all([
    db.ref('pickups').once('value'),
    db.ref('outside_pickups').once('value'),
    db.ref('pending').once('value')
  ]);
  for (const [key, item] of Object.entries(pickupsSnap.val() || {})) {
    if (excludePickupKey && String(key) === String(excludePickupKey)) continue;
    if (item && String(item.orderId || key).trim().toLowerCase() === target) {
      return { source: 'pickups', key, item };
    }
  }
  for (const [key, item] of Object.entries(outsideSnap.val() || {})) {
    if (ownOutsideKey && String(key) === String(ownOutsideKey)) continue;
    if (item && String(item.orderId || key).trim().toLowerCase() === target) {
      return { source: 'outside_pickups', key, item };
    }
  }
  for (const [key, item] of Object.entries(pendingSnap.val() || {})) {
    if (excludePickupKey && String(key) === String(excludePickupKey)) continue;
    if (item && String(item.orderId || key).trim().toLowerCase() === target) {
      return { source: 'pending', key, item };
    }
  }
  return null;
}

// ================================================================
// CACHE
// ================================================================
let cacheVersion = 0;
const CACHE_TTL = 60000;

const cache = {
  pickups: null,
  pending: null,
  users: null,
  deposits: null,
  attendance: null,
  salary_payments: null,
  outside_pickups: null,
  returns: null,
  commission_config: null,
  commission_history: null
};

const cacheTime = {
  pickups: 0,
  pending: 0,
  users: 0,
  deposits: 0,
  attendance: 0,
  salary_payments: 0,
  outside_pickups: 0,
  returns: 0,
  commission_config: 0,
  commission_history: 0
};

function invalidate(...nodes) {
  nodes.forEach((n) => {
    cache[n] = null;
    cacheTime[n] = 0;
  });
  cacheVersion++;
}

// commission_config is stored as { versions: { <id>: {...}, ... } }. The
// version list is the `versions` child — never the parent node itself.
// (A flat legacy layout, where the children are the versions, still loads.)
function extractCommissionVersions(rawConfig) {
  if (!rawConfig || typeof rawConfig !== 'object') return {};
  if (rawConfig.versions && typeof rawConfig.versions === 'object') return rawConfig.versions;
  const flat = {};
  Object.entries(rawConfig).forEach(([key, v]) => {
    if (v && typeof v === 'object' && v.effectiveDate && Array.isArray(v.brackets)) flat[key] = v;
  });
  return flat;
}

function applyCommissionConfig(rawConfig) {
  commissionVersionsCache = normalizeVersionList(extractCommissionVersions(rawConfig));
}

// Phone commissions resolve against the loaded versions, so they must be
// loaded whenever phone records are — not only when the Commission page is
// opened. On a failed read the versions already in memory are kept.
async function ensureCommissionVersions(force = false) {
  try {
    await getData('commission_config', force);
  } catch (e) {
    console.error('Commission versions load failed (keeping the ones already loaded):', e);
  }
}

async function getData(node, force = false) {
  if (node === 'pickups' || node === 'returns') await ensureCommissionVersions(force);

  const isFresh = cache[node] && (Date.now() - cacheTime[node] < CACHE_TTL);

  if (!force && isFresh) return cache[node];

  const snap = await db.ref(node).once('value');
  cache[node] = snap.val() || {};
  cacheTime[node] = Date.now();
  if (node === 'commission_config') applyCommissionConfig(cache[node]);
  return cache[node];
}

// Value a sold phone exactly the way the Sales table does. Dashboard, Sales and
// the detail modal all use this, otherwise the same phone shows two different
// Final Net Profit figures (legacy records store `profit` with a different
// commission than the bracket rule computes today).
function getSoldValuation(item, overhead) {
  const purchase = Number(item.value) || 0;
  const outsidePickup = isOutsidePickupItem(item);
  const isExchangeSale = isExchangeSaleArtifact(item);
  const commission = getItemCommission(item, purchase);
  // Exchange hand-outs are inventory movements, not cash sales. Their sale
  // event stays at ₹0, while their original pickup commission remains in the
  // pickup/deposit ledger through getPickupCommission().
  if (isExchangeSale) {
    return { commission: 0, grossProfit: 0, finalNetProfit: 0, effectiveOverhead: 0 };
  }
  const grossProfit = (Number(item.salePrice) || 0) - purchase - commission;

  // Preserve the overhead charged to this phone, but do not preserve an old
  // final-profit snapshot that was calculated with a stale commission.
  const previousGross = Number(item.grossProfit);
  const previousFinal = Number(item.finalNetProfit);
  const hasExplicitOverhead = item.overheadPerPhone !== undefined
    && item.overheadPerPhone !== null
    && Number.isFinite(Number(item.overheadPerPhone));
  const hasProfitSnapshot = item.grossProfit !== undefined && item.grossProfit !== null
    && item.finalNetProfit !== undefined && item.finalNetProfit !== null
    && Number.isFinite(previousGross) && Number.isFinite(previousFinal);
  const snapshotOverhead = hasProfitSnapshot ? previousGross - previousFinal : NaN;
  const effectiveOverhead = hasExplicitOverhead
    ? Number(item.overheadPerPhone)
    : (Number.isFinite(snapshotOverhead) ? snapshotOverhead : (Number(overhead) || 0));
  const finalNetProfit = grossProfit - effectiveOverhead;

  return { commission, grossProfit, finalNetProfit, effectiveOverhead };
}

// ================================================================
// HISTORY BACKFILL — for records created before history tracking
// ----------------------------------------------------------------
// saleHistory / returnHistory are append-only. Records written before
// they existed get a synthesized, read-only entry so the detail modal
// can show the full cycle without mutating old records.
// ================================================================
function buildDisplaySaleHistory(item) {
  const purchase = Number(item && item.value) || 0;
  const outsidePickup = isOutsidePickupItem(item);
  const pickupCommission = outsidePickup ? 0 : getPickupCommission(item, purchase);
  const resolveEntry = entry => {
    if (!entry) return entry;
    // Reverted entries are immutable audit records. Active and returned sale
    // events continue to follow the phone's original pickup-date policy.
    if (entry.status === 'reverted') return entry;
    const isExchangeEvent = entry.soldVia === 'exchange' || Number(entry.salePrice) === 0;
    const commission = outsidePickup || isExchangeEvent ? 0 : pickupCommission;
    const salePrice = Number(entry.salePrice) || 0;
    const grossProfit = isExchangeEvent ? 0 : salePrice - purchase - commission;
    const oldGross = Number(entry.grossProfit);
    const oldFinal = Number(entry.finalNetProfit);
    const hasOverhead = entry.overheadPerPhone !== undefined && entry.overheadPerPhone !== null
      && Number.isFinite(Number(entry.overheadPerPhone));
    const hasSnapshot = entry.grossProfit !== undefined && entry.grossProfit !== null
      && entry.finalNetProfit !== undefined && entry.finalNetProfit !== null
      && Number.isFinite(oldGross) && Number.isFinite(oldFinal);
    const overhead = hasOverhead ? Number(entry.overheadPerPhone)
      : (hasSnapshot ? oldGross - oldFinal : null);
    return {
      ...entry,
      commission,
      grossProfit,
      ...(isExchangeEvent ? { finalNetProfit: 0 } : (overhead !== null ? { finalNetProfit: grossProfit - overhead } : {}))
    };
  };

  if (Array.isArray(item && item.saleHistory) && item.saleHistory.length > 0) {
    return item.saleHistory.map(resolveEntry);
  }

  const commission = outsidePickup ? 0 : getItemCommission(item, purchase);
  // Currently sold → live sale fields describe the active sale.
  if (item && item.sold === true && (Number(item.salePrice) || item.salePrice === 0)) {
    const salePrice = Number(item.salePrice) || 0;
    const isExchangeEvent = isExchangeSaleArtifact(item);
    const gross = isExchangeEvent ? 0 : salePrice - purchase - commission;
    const oldGross = Number(item.grossProfit);
    const oldFinal = Number(item.finalNetProfit);
    const hasOverhead = item.overheadPerPhone !== undefined && item.overheadPerPhone !== null
      && Number.isFinite(Number(item.overheadPerPhone));
    const savedOverhead = item.grossProfit !== undefined && item.grossProfit !== null
      && item.finalNetProfit !== undefined && item.finalNetProfit !== null
      && Number.isFinite(oldGross) && Number.isFinite(oldFinal) ? oldGross - oldFinal : null;
    const overhead = hasOverhead ? Number(item.overheadPerPhone) : savedOverhead;
    return [{
      saleId: 'legacy_sale_' + (item.saleTimestamp || item.timestamp || 0),
      salePrice,
      commission,
      grossProfit: gross,
      finalNetProfit: isExchangeEvent ? 0 : (overhead === null ? null : gross - overhead),
      buyerName: item.buyerName || '',
      buyerContact: item.buyerContact || '',
      saleDate: item.saleDate || '',
      saleTimestamp: item.saleTimestamp || '',
      soldVia: item.soldVia || 'admin',
      status: 'active', returnedVia: null, revertedAt: null,
      createdAt: item.saleTimestamp ? new Date(item.saleTimestamp).getTime() : (item.timestamp || 0),
      isLegacyBackfill: true
    }];
  }

  // Returned phone → the last-sale snapshot written when the return happened.
  if (item && item.returned === true && Number(item.lastSalePrice)) {
    const salePrice = Number(item.lastSalePrice) || 0;
    const isExchangeEvent = item.soldVia === 'exchange';
    const saleCommission = outsidePickup || isExchangeEvent ? 0 : pickupCommission;
    const gross = isExchangeEvent ? 0 : salePrice - purchase - saleCommission;
    return [{
      saleId: 'legacy_sale_' + (item.lastSaleTimestamp || item.timestamp || 0),
      salePrice,
      commission: saleCommission,
      grossProfit: gross,
      finalNetProfit: isExchangeEvent ? 0 : null,
      buyerName: item.lastBuyerName || '', buyerContact: '',
      saleDate: item.lastSaleDate || '', saleTimestamp: item.lastSaleTimestamp || '',
      soldVia: item.soldVia || 'admin', status: 'returned',
      returnedVia: item.returnId || null, revertedAt: null,
      createdAt: item.lastSaleTimestamp ? new Date(item.lastSaleTimestamp).getTime() : (item.timestamp || 0),
      isLegacyBackfill: true
    }];
  }
  return [];
}

function buildDisplayReturnHistory(item, allReturns) {
  const purchase = Number(item && item.value) || 0;
  const outsidePickup = isOutsidePickupItem(item);
  const pickupCommission = outsidePickup ? 0 : getPickupCommission(item, purchase);
  if (Array.isArray(item.returnHistory) && item.returnHistory.length > 0) {
    return item.returnHistory.map(entry => {
      if (!entry || entry.status !== 'active') return entry;
      const salePrice = Number(entry.salePriceAtReturn) || 0;
      const linkedReturn = (allReturns || {})[entry.returnId] || {};
      const isExchangeSale = (linkedReturn.originalSoldVia || entry.originalSoldVia) === 'exchange';
      const saleCommission = isExchangeSale ? 0 : pickupCommission;
      const oldGross = Number(entry.grossProfitAtReturn);
      const oldFinal = Number(entry.finalNetProfitAtReturn);
      const hasReturnProfitSnapshot = entry.grossProfitAtReturn !== undefined && entry.grossProfitAtReturn !== null
        && entry.finalNetProfitAtReturn !== undefined && entry.finalNetProfitAtReturn !== null
        && Number.isFinite(oldGross) && Number.isFinite(oldFinal);
      const overhead = hasReturnProfitSnapshot ? oldGross - oldFinal : null;
      const gross = isExchangeSale ? 0 : (salePrice - purchase - saleCommission);
      return { ...entry, commissionAtReturn: saleCommission, pickupCommissionAtReturn: pickupCommission, grossProfitAtReturn: gross,
        ...(isExchangeSale ? { finalNetProfitAtReturn: 0 } : (overhead !== null ? { finalNetProfitAtReturn: gross - overhead } : {})) };
    });
  }

  const arr = [];
  Object.values(allReturns || {}).forEach(r => {
    if (!r) return;

    const pid = item.id || item.orderId;
    if (r.originalPickupId !== pid) return;

    const isExchangeSale = r.originalSoldVia === 'exchange' || item.soldVia === 'exchange';
    const commission = outsidePickup ? 0 : (isExchangeSale ? 0 : pickupCommission);

    arr.push({
      returnId: r.returnId || r.id,
      returnType: r.returnType,
      returnAmount: Number(r.returnAmount) || 0,
      returnDate: r.returnDate || '',
      salePriceAtReturn: Number(r.originalSalePrice) || 0,
      commissionAtReturn: commission,
      pickupCommissionAtReturn: pickupCommission,
      grossProfitAtReturn: r.originalGrossProfit !== undefined && r.originalGrossProfit !== null
        ? Number(r.originalGrossProfit)
        : null,
      finalNetProfitAtReturn: r.originalFinalNetProfit !== undefined && r.originalFinalNetProfit !== null
        ? Number(r.originalFinalNetProfit)
        : null,
      originalBuyerName: r.originalBuyerName || '',
      exchangeOrderId: r.exchangeOrderId || null,
      exchangeModel: r.exchangeModel || null,
      exchangeImei: r.exchangeImei || null,
      status: 'active',
      revertedAt: null,
      createdAt: r.createdAt || 0,
      isLegacyBackfill: true
    });
  });

  return arr.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

// ================================================================
// OVERHEAD PER PHONE — single source of truth
// ----------------------------------------------------------------
// Dashboard and Sales used to compute this independently (Dashboard used
// Deposits, Sales used Salaries + Incentives), so their "Final Net Profit"
// never matched. Both now call this one helper.
//
// `prefetched` lets a caller that already loaded pickups/users/attendance
// pass them in, so this never triggers extra network reads.
// ================================================================
async function computeLiveOverheadPerPhone(force = false, prefetched = null) {
  if (!force && overheadCache.version === cacheVersion && overheadCache.value > 0) {
    return overheadCache.value;
  }

  let data;
  let users;
  let allAttendance;

  if (prefetched) {
    ({ data, users, allAttendance } = prefetched);
  } else {
    [data, users, allAttendance] = await Promise.all([
      getData('pickups', force),
      getData('users', force),
      getData('attendance', force)
    ]);
  }

  data = data || {};
  users = users || {};
  allAttendance = allAttendance || {};

  let totalOverhead = 0;
  const today = new Date();

  // 1) Salaries — attendance based
  for (const [uname, uData] of Object.entries(users)) {
    if (!uData || (uData.role || 'agent') !== 'agent') continue;

    const perDay = (uData.salary || 0) / 30;
    const joinDate = uData.joinDate ? new Date(uData.joinDate + 'T00:00:00')
                   : uData.createdAt ? new Date(uData.createdAt)
                   : new Date(today);

    const userAtt = allAttendance[uname] || {};
    const joinDateStr = getLocalYMD(joinDate);
    const todayStr = getLocalYMD(today);

    for (const [dateStr, att] of Object.entries(userAtt)) {
      if (!att || att.status !== 'present' || att.salary_counted === false) continue;
      if (dateStr < joinDateStr || dateStr > todayStr) continue;
      totalOverhead += att.half_day === true ? perDay * 0.5 : perDay;
    }
  }

  // 2) Activity incentives (honours per-activity overrides)
  Object.values(data).forEach(item => {
    if (!item || !item.agent) return;
    const activityStatus = item.status === 'on_hold' ? item.previous_status : item.status;
    if (item.status === 'on_hold' && activityStatus !== 'pickup' && activityStatus !== 'rejected') return;

    const u = users[item.agent];
    if (!u || (u.role || 'agent') !== 'agent') return;

    if (activityStatus === 'pickup') {
      totalOverhead += getActivityIncentive(item, u, 'pickup');
    } else if (activityStatus === 'rejected' && Boolean(item.incentive_approved)) {
      totalOverhead += getActivityIncentive(item, u, 'reject');
    }
  });

  let soldCount = 0;
  Object.values(data).forEach(item => {
    if (item && commissionApplies(item) && item.sold) soldCount++;
  });

  const result = soldCount > 0 ? totalOverhead / soldCount : 0;

  overheadCache = { version: cacheVersion, value: result };
  overheadPerPhone = result;

  return result;
}

// ================================================================
// COMMISSION — effective-date aware
// ----------------------------------------------------------------
// The commission policy is a list of versions stored at
// commission_config/versions/{id}: { effectiveDate: 'YYYY-MM-DD',
// brackets: [{ min, max, type, value }] }.
//
// A phone's applicable version is the latest one whose effectiveDate is
// on or before the phone's ORIGINAL PICKUP DATE (from the pickup's
// preserved timestamp). Phones picked up before the earliest configured
// version fall back to the built-in default structure below — the
// historic hardcoded brackets. All display and calculation paths resolve
// commission through getItemCommission / calculateCommission, so the
// effective-date rule is applied in exactly one place and can never be
// bypassed by the latest-rate shortcut.
// ================================================================
const COMMISSION_BRACKETS = [
  { min: 0, max: 10000, type: 'percentage', value: 10 },
  { min: 10001, max: 31000, type: 'percentage', value: 8 },
  { min: 31001, max: Infinity, type: 'fixed', value: 2500 }
];

// Built-in fallback policy: the pre-configuration structure that has
// always been in effect, used when no configured version covers a pickup
// date yet. Never written to the database — the app behaves exactly as
// before until the first commission version is saved.
const DEFAULT_COMMISSION_CONFIG = {
  id: 'default',
  effectiveDate: '2000-01-01',
  brackets: COMMISSION_BRACKETS
};

// Normalized versions currently loaded from commission_config/versions.
let commissionVersionsCache = [];

// Firebase cannot store Infinity, so stored brackets use max: null for
// the unlimited top slab. normalizeConfigVersion converts one stored
// version back into the in-memory shape.
function normalizeConfigVersion(raw, key) {
  if (!raw || typeof raw !== 'object') return null;
  const rawBrackets = Array.isArray(raw.brackets) ? raw.brackets : [];
  const brackets = rawBrackets
    .map(b => ({
      min: Number(b && b.min) || 0,
      max: (!b || b.max === null || b.max === undefined || b.max === '') ? Infinity : (Number(b.max) || 0),
      type: (b && b.type === 'fixed') ? 'fixed' : 'percentage',
      value: Number(b && b.value) || 0
    }))
    .filter(b => b.max === Infinity || b.max >= b.min);
  return {
    id: String(raw.id || key || ''),
    effectiveDate: String(raw.effectiveDate || ''),
    brackets,
    note: raw.note ? String(raw.note) : '',
    createdAt: Number(raw.createdAt) || 0,
    createdBy: raw.createdBy ? String(raw.createdBy) : 'admin',
    createdByName: raw.createdByName ? String(raw.createdByName) : 'Admin'
  };
}

function sortCommissionVersions(versions) {
  return (versions || []).slice().sort((a, b) =>
    String(a.effectiveDate).localeCompare(String(b.effectiveDate)) ||
    (a.createdAt || 0) - (b.createdAt || 0));
}

function normalizeVersionList(raw) {
  return sortCommissionVersions(
    Object.entries(raw || {})
      .map(([key, v]) => normalizeConfigVersion(v, key))
      .filter(Boolean)
      .filter(v => v.brackets.length > 0)
  );
}

// The applicable version for a pickup date: the latest one with
// effectiveDate <= that date (createdAt breaks same-day ties), falling
// back to the built-in default when none covers the date.
function getConfigForDate(versions, pickupYMD) {
  const list = sortCommissionVersions(versions || []);
  const ymd = String(pickupYMD || '');
  let match = null;
  for (const v of list) {
    if (v.effectiveDate && v.effectiveDate <= ymd) match = v;
  }
  return match || DEFAULT_COMMISSION_CONFIG;
}

// A phone's original pickup date, derived from its preserved pickup
// timestamp with the same getLocalYMD convention the rest of the app
// uses for order dates.
// Today's calendar date in IST (the app's business timezone).
function getTodayIST() {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  return ist.getUTCFullYear() + '-' + String(ist.getUTCMonth() + 1).padStart(2, '0') + '-' + String(ist.getUTCDate()).padStart(2, '0');
}

// Returns null when the record has no valid pickup date. It NEVER falls back
// to today's date or any other guess — callers treat null as "Needs Review".
// The calendar day is taken in IST (the app's business timezone).
function getPickupDateYMD(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.pickupDate && /^\d{4}-\d{2}-\d{2}$/.test(String(item.pickupDate))) {
    return String(item.pickupDate);
  }
  let ts = item.timestamp;
  if (typeof ts === 'string' && /^\d{10,}$/.test(ts.trim())) ts = Number(ts);
  if (ts === undefined || ts === null || ts === '' || ts === 0) return null;
  const d = new Date(ts);
  const ms = d.getTime();
  if (isNaN(ms) || ms <= 0 || d.getUTCFullYear() < 2000) return null;
  const ist = new Date(ms + 5.5 * 60 * 60 * 1000);
  return ist.getUTCFullYear() + '-' + String(ist.getUTCMonth() + 1).padStart(2, '0') + '-' + String(ist.getUTCDate()).padStart(2, '0');
}

// Rate info for display: the bracket that matches price in this config.
// percentage → { percent: 10, label: '10%' } · fixed → { percent: null, label: '₹2,500 flat' }
// The one place that decides which slab a purchase price falls in. A price
// with paise (e.g. 10,000.50) that lands in the 1-rupee gap between two
// whole-rupee slabs belongs to the upper slab; wider gaps stay uncovered.
function findCommissionBracket(config, price) {
  const maxOf = b => (b.max === null || b.max === undefined) ? Infinity : b.max;
  const list = ((config && config.brackets) || COMMISSION_BRACKETS)
    .slice().sort((a, b) => (Number(a.min) || 0) - (Number(b.min) || 0));
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (price >= b.min && price <= maxOf(b)) return b;
    const prev = list[i - 1];
    if (prev && price > maxOf(prev) && price < b.min && (b.min - maxOf(prev)) <= 1) return b;
  }
  return null;
}

function rateInfoFor(config, price) {
  const bracket = findCommissionBracket(config, Number(price) || 0);
  if (!bracket) return { percent: null, label: '0%' };
  if (bracket.type === 'percentage') return { percent: Number(bracket.value), label: bracket.value + '%' };
  return { percent: null, label: formatINR(bracket.value) + ' flat' };
}

// purchasePrice + optional config. Callers that know the phone resolve
// the config from the phone's original pickup date (getItemCommission
// below); a bare call keeps the built-in default structure.
function calculateCommission(purchasePrice, config) {
  if (!purchasePrice || purchasePrice <= 0) return 0;

  const bracket = findCommissionBracket(config, purchasePrice);
  if (!bracket) return 0;
  if (bracket.type === 'percentage') return Math.round((purchasePrice * bracket.value) / 100);
  return bracket.value;
}

// Resolve commission consistently. Outside pickups always have ₹0 commission,
// including legacy Firebase records that still contain a previous commission.
// The computed fallback rate follows the effective-date rules — the config
// that applies to THIS phone's original pickup date, never blindly the
// latest configured rate.
function hasStoredCommission(item) {
  return !!item && item.commission !== undefined && item.commission !== null && Number.isFinite(Number(item.commission));
}

// Phone records whose commission is meaningful: live inventory / sold /
// returned pickups (and held ones that were pickups). Rejected and pending
// orders carry no commission.
function commissionApplies(item) {
  if (!item) return false;
  // Only live pickups count in stock / commission / balance. A phone put on
  // HOLD is not counted anywhere (it comes back when it is un-held).
  return item.status === 'pickup';
}

function pickupDateMissing(item) {
  return !isOutsidePickupItem(item) && !getPickupDateYMD(item);
}

// True when this record's commission cannot be determined because the
// original pickup date is missing/invalid. Such a record is never given a
// guessed commission version.
function commissionNeedsReview(item) {
  return commissionApplies(item) && pickupDateMissing(item);
}

const NEEDS_REVIEW_BADGE_HTML = '<span class="text-[10px] font-bold text-red-600 bg-red-50 border border-red-200 rounded px-1.5 py-0.5" data-testid="needs-review-badge" title="Original pickup date is missing or invalid">Needs Review</span>';

// Commission cell: the amount, plus a small "Needs Review" flag when the
// pickup date is missing. With no date and no stored amount only the flag shows.
function commissionDisplayHtml(item, commission) {
  if (!commissionNeedsReview(item)) return formatINR(commission);
  return hasStoredCommission(item) ? (formatINR(commission) + ' ' + NEEDS_REVIEW_BADGE_HTML) : NEEDS_REVIEW_BADGE_HTML;
}

// Purchase price, the commission actually applicable to this phone, and their
// total — all taken from the phone's own record (pickup date + amount slab).
// commission/total are null when not applicable or not determinable.
function getPhoneFinancials(item, purchaseOverride) {
  const purchase = Number(purchaseOverride !== undefined ? purchaseOverride : (item && item.value)) || 0;
  if (!commissionApplies(item)) return { purchase, commission: null, total: null, needsReview: false };
  if (commissionNeedsReview(item) && !hasStoredCommission(item)) return { purchase, commission: null, total: null, needsReview: true };
  const commission = getPickupCommission(item, purchase);
  return { purchase, commission, total: purchase + commission, needsReview: commissionNeedsReview(item) };
}

// `versions` defaults to the loaded cache; the recalculation planner passes
// the version list that was in force BEFORE the change being previewed.
function isExchangeSaleArtifact(item) {
  return !!item && item.sold === true && (
    item.soldVia === 'exchange' || !!item.exchangeForReturnId || Number(item.salePrice) === 0
  );
}

function getStoredPickupCommission(item) {
  if (!item || typeof item !== 'object') return 0;
  if (item.pickupCommission !== undefined && item.pickupCommission !== null && Number.isFinite(Number(item.pickupCommission))) {
    return Number(item.pickupCommission) || 0;
  }
  return hasStoredCommission(item) ? (Number(item.commission) || 0) : 0;
}

function getItemCommission(item, fallbackPrice, versions) {
  if (!item || isOutsidePickupItem(item)) return 0;

  // Exchange phones are deliberately booked at ₹0 commission. Do not apply
  // the normal pickup-date slab to an exchange-sale artifact.
  if (isExchangeSaleArtifact(item)) return 0;

  const pickupYMD = getPickupDateYMD(item);
  // Missing pickup date: never guess a version. Preserve a previously booked
  // amount for display/review, otherwise leave the commission unresolved as ₹0.
  if (!pickupYMD) return hasStoredCommission(item) ? Number(item.commission) : 0;

  // IMPORTANT: a phone's date-version is authoritative. An old `commission`
  // field may have been written by a previous sale flow or an earlier policy;
  // it must not override the version that applies to the original pickup date.
  const price = fallbackPrice !== undefined ? fallbackPrice : item.value;
  return calculateCommission(Number(price) || 0, getConfigForDate(versions || commissionVersionsCache, pickupYMD));
}

// ----------------------------------------------------------------
// PICKUP COMMISSION (balance-safe) — used by Deposits balance + Dashboard total
//
// Commission belongs to the PICKUP, not to the sale. Selling a phone (normal
// sale, exchange hand-out, revert, return) must never move Commission /
// Stock Value / Balance — only a new pickup may.
//
// getItemCommission() deliberately returns ₹0 for an exchange-sale artifact
// (so the Sales page books a ₹0 sale). Totals that feed the balance must NOT
// use that ₹0, otherwise the commission total drops the moment a phone is
// handed out as an exchange and the balance jumps. This always resolves from
// the phone's own pickup date + purchase price, whatever its sale state is.
// ----------------------------------------------------------------
function getPickupCommission(item, fallbackPrice) {
  if (!item || isOutsidePickupItem(item)) return 0;
  const pickupYMD = getPickupDateYMD(item);
  // No valid pickup date → never guess a policy version. Preserve a stored
  // pickup-specific amount when available (including legacy exchange records).
  if (!pickupYMD) return getStoredPickupCommission(item);
  const price = fallbackPrice !== undefined ? fallbackPrice : item.value;
  return calculateCommission(Number(price) || 0, getConfigForDate(commissionVersionsCache, pickupYMD));
}

// ----------------------------------------------------------------
// RECALCULATION PLANNER — pure computation, no writes
//
// Works out which existing phone records a commission version change
// affects. `oldVersions` is the version list as currently stored (the
// policy in force before the change), `candidate` is the version being
// saved. A record is affected when the commission resolved for its
// ORIGINAL PICKUP DATE differs between the two policies. Outside
// pickups are never touched (₹0 preserved by the existing rule), and
// exchange-sale artifacts (commission deliberately ₹0) are skipped.
// ----------------------------------------------------------------
const CANDIDATE_VERSION_ID = '__candidate__';

function planCommissionRecalc(oldVersions, candidate, pickups, returnsMap) {
  const changes = [];
  const counts = { affected: 0, unsold: 0, sold: 0, returned: 0, outside: 0, unchanged: 0, skipped: 0, needsReview: 0, beforeEffective: 0, futureDated: 0, superseded: 0 };
  const todayYMD = getTodayIST();
  const merged = sortCommissionVersions((oldVersions || []).concat([
    Object.assign({ createdAt: Date.now(), id: CANDIDATE_VERSION_ID }, candidate)
  ]));

  Object.entries(pickups || {}).forEach(([id, item]) => {
    if (!item || typeof item !== 'object' || !commissionApplies(item)) { counts.skipped++; return; }
    if (isOutsidePickupItem(item)) { counts.outside++; return; }

    const value = Number(item.value) || 0;
    const pickupDate = getPickupDateYMD(item);
    if (!pickupDate) { counts.needsReview++; return; }
    if (pickupDate < candidate.effectiveDate) { counts.beforeEffective++; return; }
    if (pickupDate > todayYMD) { counts.futureDated++; return; }

    const oldConfig = getConfigForDate(oldVersions, pickupDate);
    const newConfig = getConfigForDate(merged, pickupDate);
    if (newConfig.id !== CANDIDATE_VERSION_ID) { counts.superseded++; return; }

    const previousPickupCommission = calculateCommission(value, oldConfig);
    const newPickupCommission = calculateCommission(value, newConfig);
    if (previousPickupCommission === newPickupCommission) { counts.unchanged++; return; }

    const isReturned = item.returned === true;
    const isSold = item.sold === true;
    const recordStatus = isReturned ? 'returned' : (isSold ? 'sold' : 'unsold');
    const isExchangeSale = isExchangeSaleArtifact(item) || (isSold && item.soldVia === 'exchange');
    const prevRate = rateInfoFor(oldConfig, value);
    const newRate = rateInfoFor(newConfig, value);

    const change = {
      pickupId: id,
      orderId: item.orderId || id,
      model: item.phoneModel || '—',
      imei: item.imei || '',
      recordStatus,
      pickupDate,
      effectiveDate: newConfig.effectiveDate,
      previousPercent: prevRate.percent,
      newPercent: newRate.percent,
      previousRateLabel: prevRate.label,
      newRateLabel: newRate.label,
      previousCommission: previousPickupCommission,
      newCommission: newPickupCommission,
      storedOnRecord: recordStatus !== 'unsold' || hasStoredCommission(item),
      exchangeSale: isExchangeSale
    };

    if (recordStatus === 'sold' && !isExchangeSale) {
      const salePrice = Number(item.salePrice) || 0;
      const oldGross = Number(item.grossProfit);
      const oldFinal = Number(item.finalNetProfit);
      const overhead = (Number.isFinite(oldGross) && Number.isFinite(oldFinal))
        ? oldGross - oldFinal : (Number(item.overheadPerPhone) || Number(overheadPerPhone) || 0);
      const newGross = salePrice - value - newPickupCommission;
      change.previousGrossProfit = Number.isFinite(oldGross) ? oldGross : null;
      change.previousFinalNetProfit = Number.isFinite(oldFinal) ? oldFinal : null;
      change.newGrossProfit = newGross;
      change.newFinalNetProfit = newGross - overhead;
      if (Array.isArray(item.saleHistory)) {
        change.newSaleHistory = item.saleHistory.map(entry => (entry && entry.status === 'active')
          ? { ...entry, commission: newPickupCommission, grossProfit: newGross, finalNetProfit: newGross - overhead }
          : entry);
      }
    }

    if (recordStatus === 'returned') {
      const ret = item.returnId ? ((returnsMap || {})[item.returnId] || null) : null;
      const originalSoldVia = (ret && ret.originalSoldVia) || item.soldVia || 'admin';
      const returnIsExchange = originalSoldVia === 'exchange';
      const salePrice = Number(ret && ret.originalSalePrice !== undefined ? ret.originalSalePrice : item.lastSalePrice) || 0;
      const saleCommission = returnIsExchange ? 0 : newPickupCommission;
      const oldReturnCommission = ret && ret.originalCommission !== undefined && ret.originalCommission !== null
        ? (Number(ret.originalCommission) || 0) : (returnIsExchange ? 0 : previousPickupCommission);
      const oldGross = ret && ret.originalGrossProfit !== undefined && ret.originalGrossProfit !== null
        ? Number(ret.originalGrossProfit) : NaN;
      const oldFinal = ret && ret.originalFinalNetProfit !== undefined && ret.originalFinalNetProfit !== null
        ? Number(ret.originalFinalNetProfit) : NaN;
      const overhead = (Number.isFinite(oldGross) && Number.isFinite(oldFinal))
        ? oldGross - oldFinal : (Number(item.overheadPerPhone) || Number(overheadPerPhone) || 0);
      const newGross = returnIsExchange ? 0 : salePrice - value - saleCommission;
      const newFinal = returnIsExchange ? 0 : newGross - overhead;

      change.returnId = item.returnId || null;
      change.exchangeSale = returnIsExchange;
      change.previousReturnOriginalCommission = oldReturnCommission;
      change.newReturnOriginalCommission = saleCommission;
      change.previousGrossProfit = Number.isFinite(oldGross) ? oldGross : null;
      change.previousFinalNetProfit = Number.isFinite(oldFinal) ? oldFinal : null;
      change.newReturnOriginalGrossProfit = newGross;
      change.newReturnOriginalFinalNetProfit = newFinal;
      if (ret) {
        change.previousOriginalPickupCommission = ret.originalPickupCommission === undefined || ret.originalPickupCommission === null
          ? previousPickupCommission : (Number(ret.originalPickupCommission) || 0);
      }
      if (Array.isArray(item.returnHistory)) {
        change.newReturnHistory = item.returnHistory.map(entry => (entry && entry.returnId === item.returnId && entry.status === 'active')
          ? { ...entry, commissionAtReturn: saleCommission, pickupCommissionAtReturn: newPickupCommission,
              grossProfitAtReturn: newGross, finalNetProfitAtReturn: newFinal, originalSoldVia }
          : entry);
      }
      if (Array.isArray(item.saleHistory)) {
        change.newSaleHistory = item.saleHistory.map(entry => (entry && entry.returnedVia === item.returnId && entry.status === 'returned')
          ? { ...entry, commission: saleCommission, grossProfit: newGross, finalNetProfit: newFinal }
          : entry);
      }
    }

    counts[recordStatus]++;
    counts.affected++;
    changes.push(change);
  });

  changes.sort((a, b) => String(a.pickupDate).localeCompare(String(b.pickupDate)) || String(a.orderId).localeCompare(String(b.orderId)));
  return { changes, counts };
}

// ================================================================
// INCENTIVE HELPERS — default + per-activity override
// ----------------------------------------------------------------
// Default incentive is stored on the agent: users/{username}/pickup_incentive
// and users/{username}/reject_incentive.
//
// For individual activities (orders), an admin can override the incentive
// ONLY for that order via:
//     pickups/{orderId}/pickup_incentive_override
//     pickups/{orderId}/reject_incentive_override
//
// If the override is set, it wins for that order. Otherwise the agent's
// default is used. This never modifies the agent's default.
// ================================================================
let knownOutsidePickupIds = new Set();

function isOutsidePickupItem(item) {
  if (!item || typeof item !== 'object') return false;
  const recordId = String(item.id || item.orderId || item.pickupId || '');
  if (recordId && knownOutsidePickupIds.has(recordId)) return true;
  const trueValue = value => value === true || String(value).toLowerCase() === 'true';
  if (trueValue(item.outsidePickup) || trueValue(item.isOutsidePickup) || trueValue(item.outside_pickup)) return true;
  if (item.approvedFromOutsidePickupAt !== undefined && item.approvedFromOutsidePickupAt !== null) return true;
  const source = String(item.source || item.pickupSource || item.pickupType || item.orderType || '').toLowerCase();
  return ['outside', 'outside_pickup', 'outside_pickups'].includes(source);
}

function hasOverride(order, type) {
  if (!order) return false;
  const f = type === 'pickup' ? 'pickup_incentive_override' : 'reject_incentive_override';
  const v = order[f];
  return v !== undefined && v !== null && v !== '';
}

function getActivityIncentive(order, agentUser, type) {
  // Outside pickups always pay ₹0 salesman / lifetime commission
  if (isOutsidePickupItem(order)) {
    return 0;
  }

  const agentField = type === 'pickup' ? 'pickup_incentive' : 'reject_incentive';
  const agentDefault = agentUser ? (Number(agentUser[agentField]) || 0) : 0;

  if (hasOverride(order, type)) {
    const n = Number(order[type === 'pickup' ? 'pickup_incentive_override' : 'reject_incentive_override']);
    if (!isNaN(n)) return n;
  }
  return agentDefault;
}

// ================================================================
// DOC / IMAGE HELPERS
// ================================================================
const ADMIN_MAX_DOC_IMAGES = 3;
const ADMIN_RAM_OPTIONS = ['1GB','2GB','3GB','4GB','6GB','8GB','12GB','16GB','18GB','24GB'];
const ADMIN_STORAGE_OPTIONS = ['8GB','16GB','32GB','64GB','128GB','256GB','512GB','1TB','2TB'];
const ADMIN_NETWORK_OPTIONS = ['2G','3G','4G','5G'];

function getRam(item) {
  if (!item) return '';
  if (item.ram) return item.ram;
  const rs = item.ramStorage || '';
  return rs.includes('/') ? rs.split('/')[0].trim() : '';
}

function getStorage(item) {
  if (!item) return '';
  if (item.storage) return item.storage;
  const rs = item.ramStorage || '';
  return rs.includes('/') ? rs.split('/')[1].trim() : '';
}

function getRamStorageText(item) {
  const r = getRam(item);
  const st = getStorage(item);
  if (r && st) return r + ' / ' + st;
  return r || st || (item && item.ramStorage) || '';
}

function buildOptionList(options, current) {
  return ['<option value="">— Empty —</option>']
    .concat(options.map(o => `<option value="${o}" ${current === o ? 'selected' : ''}>${o}</option>`))
    .concat(current && !options.includes(current) ? [`<option value="${current}" selected>${current}</option>`] : [])
    .join('');
}

function getDocImages(item, which) {
  if (!item) return [];

  const arrField = which === 'bill' ? 'billImages' : 'aadhaarImages';
  const legacy = which === 'bill' ? 'billImage' : 'aadhaarImage';

  const arr = Array.isArray(item[arrField]) ? item[arrField].slice() : [];
  if (!arr.length && item[legacy]) arr.push(item[legacy]);

  return arr.filter(Boolean);
}

function _compressImageFileAdmin(file, maxDimension = 800, quality = 0.55) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = function (e) {
      const img = new Image();

      img.onload = function () {
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > maxDimension) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          }
        } else {
          if (height > maxDimension) {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        resolve(canvas.toDataURL('image/jpeg', quality));
      };

      img.onerror = reject;
      img.src = e.target.result;
    };

    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function _uploadImageToStorageAdmin(file, orderId, docType, index) {
  if (!file) throw new Error('No file');
  if (!orderId) throw new Error('Order ID required');

  const fileExt = file.name.split('.').pop() || 'jpg';
  const fileName = `${orderId}_${docType}_${index}.${fileExt}`;
  const storageRef = storage.ref(`pickup_docs/${orderId}/${docType}/${fileName}`);

  const compressedDataUrl = await _compressImageFileAdmin(file, 800, 0.55);
  const blob = await (await fetch(compressedDataUrl)).blob();
  const snapshot = await storageRef.put(blob, { contentType: 'image/jpeg' });

  return snapshot.ref.getDownloadURL();
}

async function _deleteImageFromStorageAdmin(url) {
  if (!url) return;

  try {
    const ref = storage.refFromURL(url);
    await ref.delete();
  } catch (e) {
    console.warn('Could not delete image:', e);
  }
}

function _pickImageSource(useCamera) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    if (useCamera) input.capture = 'environment';

    input.onchange = () => resolve(input.files ? Array.from(input.files) : []);
    input.click();
  });
}

function openImageViewer(src, title) {
  try {
    const modal = $('imgViewerModal');
    if (!modal) return;

    let img = $('imgViewerImg');
    let caption = $('imgViewerCaption');

    if (!img) {
      modal.innerHTML = `
        <div style="position:relative; max-width:90vw; max-height:90vh; background:#000; border-radius:12px; padding:10px;">
          <button onclick="closeImageViewer()" style="position:absolute; top:10px; right:10px; z-index:20; background:#dc2626; color:white; border:none; border-radius:8px; padding:8px 12px;">Close</button>
          <img id="imgViewerImg" src="${src}" style="max-width:100%; max-height:85vh; display:block; margin:0 auto;" alt="Document">
          <div id="imgViewerCaption" style="color:white; text-align:center; margin-top:8px;">${title || ''}</div>
        </div>
      `;
    } else {
      img.src = src;
      if (caption) caption.textContent = title || '';
    }

    modal.style.display = 'flex';
    document.body.style.overflow = 'hidden';
  } catch (e) {
    console.error(e);
  }
}

function closeImageViewer() {
  try {
    const modal = $('imgViewerModal');
    if (modal) modal.style.display = 'none';
    document.body.style.overflow = '';
  } catch (e) {}
}

async function adminUploadDocImage(which) {
  if (!detailOrderId) {
    showToast('No order selected', 'error');
    return;
  }

  const current = getDocImages(editData || {}, which);

  if (current.length >= ADMIN_MAX_DOC_IMAGES) {
    showToast(`Max ${ADMIN_MAX_DOC_IMAGES} images allowed`, 'error');
    return;
  }

  const label = which === 'bill' ? 'Bill' : 'Aadhaar';

  const choice = await Swal.fire({
    title: `Add ${label} Image`,
    text: `${current.length}/${ADMIN_MAX_DOC_IMAGES} used`,
    showDenyButton: true,
    showCancelButton: true,
    confirmButtonText: '📷 Camera',
    denyButtonText: '🖼️ Gallery',
    cancelButtonText: 'Cancel',
    confirmButtonColor: '#4f46e5',
    denyButtonColor: '#0ea5e9'
  });

  if (choice.isDismissed) return;

  const files = await _pickImageSource(choice.isConfirmed);
  if (!files.length) return;

  Swal.fire({ title: 'Uploading…', allowOutsideClick: false, didOpen: () => Swal.showLoading() });

  try {
    const room = ADMIN_MAX_DOC_IMAGES - current.length;
    const toDo = files.slice(0, room);
    const uploadPromises = [];

    for (let i = 0; i < toDo.length; i++) {
      const idx = current.length + i;
      uploadPromises.push(_uploadImageToStorageAdmin(toDo[i], detailOrderId, which, idx));
    }

    const urls = await Promise.all(uploadPromises);

    if (!urls.length) {
      Swal.close();
      showToast('Upload failed', 'error');
      return;
    }

    const newArr = current.concat(urls);
    const arrField = which === 'bill' ? 'billImages' : 'aadhaarImages';
    const legacyField = which === 'bill' ? 'billImage' : 'aadhaarImage';

    await db.ref('pickups/' + detailOrderId).update({
      [arrField]: newArr,
      [legacyField]: newArr[0] || null
    });

    invalidate('pickups');
    Swal.close();
    showToast(`✅ ${urls.length} image${urls.length > 1 ? 's' : ''} uploaded`, 'success');

    const snap = await db.ref('pickups/' + detailOrderId).once('value');
    const it = snap.val();

    if (it) {
      editData = { ...it, id: detailOrderId };
      renderDetailView(it);
    }

    loadOrders(true);
  } catch (e) {
    Swal.close();
    showToast('Upload failed', 'error');
    console.error(e);
  }
}

async function adminDeleteDocImage(which, idx) {
  if (!detailOrderId) return;

  const arrField = which === 'bill' ? 'billImages' : 'aadhaarImages';
  const legacyField = which === 'bill' ? 'billImage' : 'aadhaarImage';
  const label = which === 'bill' ? 'Bill' : 'Aadhaar';
  const current = getDocImages(editData || {}, which);

  if (!current.length) return;

  const isAll = idx === undefined || idx === null;

  const confirm = await Swal.fire({
    title: isAll ? `Delete ALL ${label} Images?` : `Delete this ${label} image?`,
    text: 'This will permanently remove the image(s) from Storage and this order.',
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Yes, Delete',
    cancelButtonText: 'Cancel'
  });

  if (!confirm.isConfirmed) return;

  try {
    let newArr;
    let urlsToDelete = [];

    if (isAll) {
      urlsToDelete = current.slice();
      newArr = [];
    } else {
      urlsToDelete = [current[idx]];
      newArr = current.slice();
      newArr.splice(idx, 1);
    }

    for (const url of urlsToDelete) {
      await _deleteImageFromStorageAdmin(url);
    }

    await db.ref('pickups/' + detailOrderId).update({
      [arrField]: newArr.length ? newArr : null,
      [legacyField]: newArr[0] || null
    });

    invalidate('pickups');
    showToast(`🗑️ Deleted ${urlsToDelete.length} image(s)`, 'success');

    const snap = await db.ref('pickups/' + detailOrderId).once('value');
    const it = snap.val();

    if (it) {
      editData = { ...it, id: detailOrderId };
      renderDetailView(it);
    }

    loadOrders(true);
  } catch (e) {
    showToast('Delete failed', 'error');
    console.error(e);
  }
}

async function adminSaveDocNumber(which) {
  if (!detailOrderId) return;

  const field = which === 'bill' ? 'billNumber' : 'aadhaarNumber';
  const label = which === 'bill' ? 'Bill Number' : 'Aadhaar Number';
  const cur = (editData && editData[field]) || '';

  const { value: v, isConfirmed } = await Swal.fire({
    title: 'Edit ' + label,
    input: 'text',
    inputValue: cur,
    inputPlaceholder: label,
    showCancelButton: true,
    confirmButtonColor: '#4f46e5',
    confirmButtonText: 'Save'
  });

  if (!isConfirmed) return;

  const newValue = (v || '').trim();
  if (newValue === String(cur || '').trim()) return;

  try {
    const ref = db.ref('pickups/' + detailOrderId);
    const now = new Date();
    const result = await ref.transaction(current => {
      if (!current) return;
      const oldValue = current[field] === undefined || current[field] === null ? '' : String(current[field]);
      const prior = Array.isArray(current.editHistory) ? current.editHistory : [];
      const shifted = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      let hours = shifted.getUTCHours();
      const ampm = hours >= 12 ? 'PM' : 'AM';
      hours = hours % 12 || 12;
      const editedAtIST = `${String(shifted.getUTCDate()).padStart(2, '0')}-${months[shifted.getUTCMonth()]}-${shifted.getUTCFullYear()}, ${String(hours).padStart(2, '0')}:${String(shifted.getUTCMinutes()).padStart(2, '0')}:${String(shifted.getUTCSeconds()).padStart(2, '0')} ${ampm} IST`;
      return {
        ...current,
        [field]: newValue,
        editHistory: prior.concat([{
          editId: 'edit_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
          editedAt: now.toISOString(),
          editedAtIST,
          editedBy: 'Admin',
          changes: [{ field, label, oldValue: oldValue.trim() || '—', newValue: newValue || '—' }]
        }])
      };
    });
    if (!result.committed) throw new Error('Order changed or was deleted before save completed');

    invalidate('pickups', 'pending', 'deposits', 'returns', 'sales');
    showToast('✅ Updated & History Saved', 'success');

    const it = result.snapshot.val();
    if (it) {
      editData = { ...it, id: detailOrderId };
      renderDetailView(it);
    }

    await refreshOrderRelated();
  } catch (e) {
    showToast('Update failed', 'error');
    console.error(e);
  }
}

// ================================================================
// STATE
// ================================================================
let allOrders = [];
let filteredOrders = [];
let ordersById = new Map();

let currentPage = 1;
const pageSize = 15;
let currentOrderFilter = 'all';
let currentPageView = 'dashboard';

let detailOrderId = null;
let isRefreshing = false;
let isEditMode = false;
let editData = {};

let inventoryList = [];
let salesList = [];
let filteredInventory = [];
let filteredSales = [];
let inventoryTypeFilter = 'all';
let salesTypeFilter = 'all';
let sellOrderData = null;

let agentsList = [];
let passwordVisible = {};

let allDeposits = [];
let filteredDeposits = [];
let depositCurrentPage = 1;
const depositPageSize = 15;

let currentSalaryMode = 'today';
let currentSalaryPeriod = null;

let overheadPerPhone = 0;
let overheadCache = { version: -1, value: 0 };

// Date Activities modal state
let currentActivitiesDate = null;

// ================================================================
// TOAST
// ================================================================
const toastEl = $('toast');

function showToast(msg, type = 'info', duration = 3000) {
  if (!toastEl) return;

  toastEl.textContent = msg;
  toastEl.className = 'toast-fixed ' + type;
  void toastEl.offsetWidth;
  toastEl.classList.add('show');

  clearTimeout(toastEl._timer);
  toastEl._timer = setTimeout(() => toastEl.classList.remove('show'), duration);
}

// ================================================================
// SIDEBAR / NAV
// ================================================================
function toggleSidebar() {
  $('sidebar')?.classList.toggle('open');
  $('sidebarOverlay')?.classList.toggle('open');
}

function closeSidebar() {
  $('sidebar')?.classList.remove('open');
  $('sidebarOverlay')?.classList.remove('open');
}

function navigate(page) {
  currentPageView = page;

  document.querySelectorAll('.sidebar-link').forEach(el => {
    el.classList.toggle('active', el.dataset.page === page);
  });

  document.querySelectorAll('.page-content').forEach(el => {
    el.style.display = 'none';
  });

  const target = $('page-' + page);

  if (target) {
    target.style.display = 'block';
    target.classList.remove('fade-in');
    void target.offsetWidth;
    target.classList.add('fade-in');
  }

  closeSidebar();
  refreshCurrentPage(false);
}

function refreshCurrentPage(force = false) {
  if (currentPageView === 'dashboard') loadDashboard(force);
  else if (currentPageView === 'orders') { loadOrders(force); loadAgentsForFilter(force); }
  else if (currentPageView === 'pending') loadPendingAdmin(force);
  else if (currentPageView === 'rejected') loadRejectedAdmin(force);
  else if (currentPageView === 'inventory') loadInventory(force);
  else if (currentPageView === 'sales') loadSales(force);
  else if (currentPageView === 'returns') loadReturns(force);
  else if (currentPageView === 'deposits') loadDeposits(force);
  else if (currentPageView === 'attendance') loadAttendance(force);
  else if (currentPageView === 'salary') loadSalaryData(force);
  else if (currentPageView === 'agents') loadAgents(force);
  else if (currentPageView === 'outside-pickups') loadOutsidePickups(force);
  else if (currentPageView === 'commission') loadCommissionPage(force);
}

// ================================================================
// DASHBOARD
// ================================================================
let outsidePickupZeroingPromise = null;

async function ensureOutsidePickupCommissionsZero(pickups) {
  if (outsidePickupZeroingPromise) return outsidePickupZeroingPromise;
  outsidePickupZeroingPromise = (async () => {
    try {
      const [outsideData, returnsData] = await Promise.all([
        getData('outside_pickups', false),
        getData('returns', false)
      ]);
      const outsideIds = new Set(Object.keys(outsideData || {}));
      knownOutsidePickupIds = outsideIds;
      const updates = {};
      Object.entries(pickups || {}).forEach(([id, item]) => {
        if (!item || typeof item !== 'object') return;
        const isOutside = isOutsidePickupItem(item) || outsideIds.has(id) || outsideIds.has(String(item.orderId || ''));
        if (!isOutside) return;
        const patch = {};
        if (item.outsidePickup !== true) patch.outsidePickup = true;
        if (Number(item.commission) !== 0) patch.commission = 0;
        if (item.sold === true) {
          const purchase = Number(item.value) || 0;
          const sale = Number(item.salePrice) || 0;
          const isExchangeEvent = item.soldVia === 'exchange' || !!item.exchangeForReturnId || Number(item.salePrice) === 0;
          const gross = isExchangeEvent ? 0 : (sale - purchase);
          const oldGross = Number(item.grossProfit);
          const oldFinal = Number(item.finalNetProfit);
          const overhead = Number.isFinite(oldGross) && Number.isFinite(oldFinal)
            ? oldGross - oldFinal
            : (Number(overheadPerPhone) || 0);
          patch.grossProfit = gross;
          patch.profit = gross;
          // Exchange hand-outs are zero-value inventory movements, not cash
          // sales. Keep every sale-profit surface at zero for that event.
          patch.finalNetProfit = isExchangeEvent ? 0 : (gross - overhead);
          if (Array.isArray(item.saleHistory)) {
            patch.saleHistory = item.saleHistory.map(entry => {
              const entrySale = Number(entry && entry.salePrice) || 0;
              const entryIsExchange = entry && (entry.soldVia === 'exchange' || Number(entry.salePrice) === 0);
              const entryGross = entryIsExchange ? 0 : (entrySale - purchase);
              const prevGross = Number(entry && entry.grossProfit);
              const prevFinal = Number(entry && entry.finalNetProfit);
              const entryOverhead = Number.isFinite(prevGross) && Number.isFinite(prevFinal) ? prevGross - prevFinal : null;
              return { ...entry, commission: 0, grossProfit: entryGross,
                ...(entryIsExchange ? { finalNetProfit: 0 } : (entryOverhead !== null ? { finalNetProfit: entryGross - entryOverhead } : {})) };
            });
          }
        }
        Object.entries(patch).forEach(([field, value]) => { updates[`pickups/${id}/${field}`] = value; });
      });
      const outsideRecords = new Map(Object.entries(pickups || {}).filter(([id, item]) =>
        item && (isOutsidePickupItem(item) || outsideIds.has(id) || outsideIds.has(String(item.orderId || '')))
      ));
      Object.entries(returnsData || {}).forEach(([returnId, ret]) => {
        if (!ret || !ret.originalPickupId) return;
        const pickup = outsideRecords.get(String(ret.originalPickupId));
        if (!pickup) return;
        const purchase = Number(pickup.value) || 0;
        const sale = Number(ret.originalSalePrice) || 0;
        const oldGross = Number(ret.originalGrossProfit);
        const oldFinal = Number(ret.originalFinalNetProfit);
        const oldOverhead = Number.isFinite(oldGross) && Number.isFinite(oldFinal) ? oldGross - oldFinal : null;
        const returnedViaExchange = ret.originalSoldVia === 'exchange';
        const returnGross = returnedViaExchange ? 0 : (sale - purchase);
        updates[`returns/${returnId}/originalCommission`] = 0;
        updates[`returns/${returnId}/originalPickupCommission`] = 0;
        updates[`returns/${returnId}/originalGrossProfit`] = returnGross;
        updates[`returns/${returnId}/originalFinalNetProfit`] = returnedViaExchange ? 0 : (oldOverhead !== null ? returnGross - oldOverhead : returnGross - (Number(overheadPerPhone) || 0));
      });
      if (Object.keys(updates).length) await db.ref().update(updates);
    } catch (error) {
      // The UI still resolves outside-pickup commission as zero; log a failed
      // migration so rules/network issues are visible without blocking the app.
      console.error('Outside pickup commission normalization failed:', error);
      outsidePickupZeroingPromise = null;
    }
  })();
  return outsidePickupZeroingPromise;
}

async function loadDashboard(force = false) {
  try {
    const [pickups, pending, users, deposits, attendance, returns] = await Promise.all([
      getData('pickups', force),
      getData('pending', force),
      getData('users', force),
      getData('deposits', force),
      getData('attendance', force),
      getData('returns', force)
    ]);
    await ensureOutsidePickupCommissionsZero(pickups);

    let total = 0;
    let pickupCount = 0;
    let rejectedCount = 0;
    let rescheduleCount = 0;
    let soldCount = 0;
    let unsoldCount = 0;
    let revenue = 0;
    let profit = 0;
    let totalCommission = 0;
    let totalStockValue = 0;

    Object.values(pickups).forEach(item => {
      total++;
      if (item.status === 'on_hold') return;

      const ledgerPickup = commissionApplies(item);
      const commission = getItemCommission(item);

      if (ledgerPickup) {
        // Sale-neutral total (exchange-sold phones keep their pickup commission)
        totalCommission += getPickupCommission(item);
        pickupCount++;

        if (item.sold) {
          soldCount++;
          if (!isExchangeSaleArtifact(item)) {
            const netRevenue = (item.salePrice || 0) - commission;
            revenue += netRevenue;
            // Same gross-profit rule as the Sales page.
            profit += netRevenue - (item.value || 0);
          }
        } else {
          unsoldCount++;
          totalStockValue += item.value || 0;
        }
      } else if (item.status === 'rejected') {
        rejectedCount++;
      } else if (item.status === 'reschedule') {
        rescheduleCount++;
      }
    });

    const pendingCount = Object.keys(pending).length;
    const today = getLocalYMD();

    let totalAgents = 0;
    let presentToday = 0;

    for (const [uname, uData] of Object.entries(users)) {
      const role = uData.role || 'agent';
      if (role === 'agent' && uData.is_active !== false) {
        totalAgents++;

        const att = attendance[uname] && attendance[uname][today];
        if (att && att.status === 'present') presentToday++;
      }
    }

    // Final Net Profit is summed per sold phone using the exact same rule as the
    // Sales page: stored snapshot when present, otherwise gross − live overhead.
    // Summing per item (instead of `profit − overhead × soldCount`) is what keeps
    // this number identical to `salesTotalFinalProfit` even for older sales that
    // were stored with a different overhead.
    const liveOverheadPerPhone = await computeLiveOverheadPerPhone(force, {
      data: pickups, users, allAttendance: attendance
    });

    let finalNetProfit = 0;
    Object.values(pickups).forEach(item => {
      if (!item || !commissionApplies(item) || !item.sold) return;
      finalNetProfit += getSoldValuation(item, liveOverheadPerPhone).finalNetProfit;
    });

    setText('statTotal', total);
    setText('statPickup', pickupCount);
    setText('statRejected', rejectedCount);
    setText('statPending', pendingCount);
    setText('statInventory', unsoldCount);
    setText('statSold', soldCount);
    setText('statRevenue', formatINR(revenue));
    setText('statProfit', formatINR(profit));
    setText('statFinalProfit', formatINR(finalNetProfit));
    setText('statStockValue', formatINR(totalStockValue));
    setText('statAgents', totalAgents);
    setText('statPresentToday', presentToday);
    setText('statCommission', formatINR(totalCommission));

    setText('orderCountBadge', total);
    setText('pendingBadge', pendingCount);
    setText('rejectedBadge', rejectedCount);
    setText('inventoryBadge', unsoldCount);
    setText('salesBadge', soldCount);
    setText('returnsBadge', Object.keys(returns || {}).length);
    setText('agentsBadge', totalAgents);
    setText('attendanceBadge', presentToday + '/' + totalAgents);
    setText('depositsBadge', Object.keys(deposits).length);

    try {
      const outsidePickupsSnap = await db.ref('outside_pickups').once('value');
      const outsidePickups = outsidePickupsSnap.val() || {};
      const outsidePendingCount = Object.values(outsidePickups).filter(
        item => item && (item.status || 'pending') === 'pending'
      ).length;
      setText('outsidePickupsBadge', outsidePendingCount);
    } catch (e) {
      console.warn('Outside pickup badge load error:', e);
    }

    const recent = Object.entries(pickups)
      .sort((a, b) => (b[1].timestamp || 0) - (a[1].timestamp || 0))
      .slice(0, 10);

    if (!recent.length) {
      setHTML('recentList', `<div class="empty-state"><i data-lucide="inbox"></i><p class="text-sm font-medium">No activity yet</p></div>`);
    } else {
      let html = '';

      recent.forEach(([id, item]) => {
        html += `
          <div class="flex items-center justify-between py-2.5 px-3 rounded-xl hover:bg-gray-50 transition cursor-pointer" onclick="viewOrder('${id}')">
            <div class="flex items-center gap-3 min-w-0">
              <span class="badge-status ${getStatusClass(item)}">${getStatusDisplay(item)}</span>
              <span class="font-mono font-bold text-gray-700 text-sm truncate">${id}</span>
              <span class="text-xs text-gray-400 hidden sm:inline">${item.phoneModel || '—'}</span>
              <span class="text-xs text-gray-400 hidden md:inline">(${item.agent || '—'})</span>
            </div>
            <span class="text-[10px] text-gray-400 flex-shrink-0">${item.timestampIST || item.timestamp || ''}</span>
          </div>
        `;
      });

      setHTML('recentList', html);
    }

    refreshIcons();
  } catch (e) {
    console.error('Dashboard error:', e);
    showToast('Error loading dashboard', 'error');
  }
}

// ================================================================
// ORDERS
// ================================================================
async function loadOrders(force = false) {
  try {
    const data = await getData('pickups', force);

    allOrders = Object.entries(data).map(([id, item]) => ({
      id,
      ...item,
      billImages: undefined,
      billImage: undefined,
      aadhaarImages: undefined,
      aadhaarImage: undefined
    }));

    allOrders.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    ordersById = new Map(allOrders.map(o => [o.id, o]));

    applyOrderFilter(currentOrderFilter);
    setupLiveSearch('orderSearch', 'orderSearchDropdown', allOrders, ['orderId', 'phoneModel', 'imei', 'customerName', 'agent', 'color']);
  } catch (e) {
    console.error('Orders error:', e);
    showToast('Error loading orders', 'error');
  }
}

function applyOrderFilter(filter) {
  currentOrderFilter = filter;

  document.querySelectorAll('.filter-chip').forEach(el => {
    el.classList.toggle('active', el.dataset.filter === filter);
  });

  let filtered = [...allOrders];

  if (filter !== 'all') {
    filtered = filtered.filter(item => item.status === filter);
  }

  const query = getVal('orderSearch').trim();

  if (query && window.Fuse) {
    const fuse = new Fuse(filtered, {
      keys: ['orderId', 'phoneModel', 'imei', 'customerName', 'agent', 'color'],
      threshold: 0.3,
      includeScore: true,
      ignoreLocation: true
    });
    filtered = fuse.search(query).map(r => r.item);
  }

  const dateFrom = getVal('orderDateFrom');
  const dateTo = getVal('orderDateTo');

  if (dateFrom) {
    filtered = filtered.filter(item => {
      if (!item.timestamp) return false;
      return getLocalYMD(new Date(item.timestamp)) >= dateFrom;
    });
  }

  if (dateTo) {
    filtered = filtered.filter(item => {
      if (!item.timestamp) return false;
      return getLocalYMD(new Date(item.timestamp)) <= dateTo;
    });
  }

  const agentFilter = getVal('orderAgentFilter');
  if (agentFilter !== 'all') {
    filtered = filtered.filter(item => (item.agent || '') === agentFilter);
  }

  filteredOrders = filtered;
  currentPage = 1;
  renderOrdersTable();
}

function applyOrderAgentFilter() {
  applyOrderFilter(currentOrderFilter);
}

function clearOrderAgentFilter() {
  setVal('orderAgentFilter', 'all');
  applyOrderFilter(currentOrderFilter);
}

async function loadAgentsForFilter(force = false) {
  try {
    const data = await getData('users', force);
    const select = $('orderAgentFilter');
    if (!select) return;

    const currentVal = select.value;
    select.innerHTML = '<option value="all">All Agents</option>';

    Object.keys(data).forEach(username => {
      const option = document.createElement('option');
      option.value = username;
      option.textContent = username;
      select.appendChild(option);
    });

    if (currentVal && select.querySelector(`option[value="${currentVal}"]`)) {
      select.value = currentVal;
    }
  } catch (e) {
    console.error(e);
  }
}

function applyOrderDateFilter() {
  applyOrderFilter(currentOrderFilter);
}

function clearOrderDateFilter() {
  setVal('orderDateFrom', '');
  setVal('orderDateTo', '');
  applyOrderFilter(currentOrderFilter);
  showToast('Date filters cleared', 'info');
}

function setOrderFilter(filter) {
  applyOrderFilter(filter);
}

function applyOrderSearch() {
  applyOrderFilter(currentOrderFilter);
}

function clearOrderSearch() {
  setVal('orderSearch', '');
  applyOrderFilter(currentOrderFilter);
}

function formatOrderDateDisplay(item) {
  if (!item || typeof item !== 'object') return '—';

  let ymd = getPickupDateYMD(item);
  if (!ymd && item.date && /^\d{4}-\d{2}-\d{2}$/.test(String(item.date).trim())) {
    ymd = String(item.date).trim();
  }

  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  if (ymd && /^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    const parts = ymd.split('-');
    const year = parts[0];
    const monthIdx = parseInt(parts[1], 10) - 1;
    const day = parseInt(parts[2], 10);
    if (monthIdx >= 0 && monthIdx < 12 && !isNaN(day)) {
      return `${day} ${months[monthIdx]} ${year}`;
    }
  }

  let ts = item.timestamp;
  if (typeof ts === 'string' && /^\d{10,}$/.test(ts.trim())) ts = Number(ts);
  if (ts) {
    const d = new Date(ts);
    if (!isNaN(d.getTime()) && d.getFullYear() >= 2000) {
      return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
    }
  }

  return item.timestampIST ? String(item.timestampIST).split(',')[0] : '—';
}

function updateOrdersSummary() {
  const countEl = $('ordersSummaryTotalCount');
  if (!countEl) return;

  const total = filteredOrders.length;
  let purchaseTotal = 0;
  let commissionTotal = 0;
  let soldCount = 0;
  let inStockCount = 0;

  filteredOrders.forEach(item => {
    const val = Number(item.value) || 0;
    purchaseTotal += val;
    if (commissionApplies(item)) {
      commissionTotal += getPickupCommission(item, val);
    }
    if (item.sold) soldCount++;
    else if (item.status === 'pickup') inStockCount++;
  });

  const avgPurchase = total > 0 ? Math.round(purchaseTotal / total) : 0;
  const appliedPct = total > 0 ? Math.round((soldCount / total) * 100) : 0;
  const remainingPct = Math.max(0, 100 - appliedPct);

  setText('ordersSummaryTotalCount', total);
  setText('ordersSummarySubtext', `${(currentOrderFilter || 'all').toUpperCase()} filter`);
  setText('ordersSummaryPurchaseTotal', formatINR(purchaseTotal));
  setText('ordersSummaryAvgPurchase', `Avg: ${formatINR(avgPurchase)}`);
  setText('ordersSummaryCommissionTotal', formatINR(commissionTotal));
  setText('ordersSummaryAppliedPercent', `${appliedPct}%`);
  setText('ordersSummaryRemainingPercent', `${remainingPct}%`);
  setText('ordersSummaryStockStatus', `${soldCount} sold · ${inStockCount} in stock`);

  const bar = $('ordersSummaryProgressBar');
  if (bar) bar.style.width = `${appliedPct}%`;
}

function renderOrdersTable() {
  const tbody = $('ordersTableBody');
  if (!tbody) return;

  updateOrdersSummary();

  const total = filteredOrders.length;
  const totalPages = Math.ceil(total / pageSize) || 1;
  if (currentPage > totalPages) currentPage = totalPages;

  const start = (currentPage - 1) * pageSize;
  const end = Math.min(start + pageSize, total);
  const pageItems = filteredOrders.slice(start, end);

  setText('orderCountDisplay', total + ' orders');
  setText('orderPageInfo', `${currentPage} / ${totalPages}`);

  const prevBtn = $('prevOrderPageBtn');
  const nextBtn = $('nextOrderPageBtn');

  if (prevBtn) prevBtn.disabled = currentPage <= 1;
  if (nextBtn) nextBtn.disabled = currentPage >= totalPages;

  if (!pageItems.length) {
    tbody.innerHTML = `<tr><td colspan="10"><div class="empty-state"><i data-lucide="inbox"></i><p class="text-sm font-medium">No orders match</p></div></td></tr>`;
    refreshIcons();
    return;
  }

  let html = '';

  pageItems.forEach((item, idx) => {
    const num = start + idx + 1;
    const orderDate = formatOrderDateDisplay(item);
    const purchase = Number(item.value) || 0;
    const commission = commissionApplies(item) ? getPickupCommission(item, purchase) : null;
    const commHtml = commission !== null ? commissionDisplayHtml(item, commission) : '—';

    html += `
      <tr class="order-row border-b border-gray-50 hover:bg-slate-50/70 transition-colors">
        <td class="py-3 px-4 text-gray-400 font-mono text-xs">${num}</td>
        <td class="py-3 px-4">
          <div class="font-mono font-bold text-gray-800 text-sm tracking-tight">${esc(item.orderId || item.id)}</div>
          <div class="text-[11px] font-medium text-gray-500 mt-0.5 flex items-center gap-1">
            <i data-lucide="calendar" class="w-3 h-3 text-indigo-400"></i>
            <span>${orderDate}</span>
          </div>
          <div class="sm:hidden text-xs text-gray-600 mt-1 flex flex-wrap gap-2 items-center">
            <span class="font-medium text-gray-700">${esc(item.phoneModel || '—')}</span>
            <span class="text-gray-300">•</span>
            <span class="font-bold text-gray-800">${item.value !== undefined && item.value !== null ? formatINR(item.value) : '—'}</span>
            ${commission !== null ? `<span class="text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.2 rounded text-[10px] font-semibold">Comm: ${formatINR(commission)}</span>` : ''}
          </div>
        </td>
        <td class="py-3 px-4"><span class="badge-status ${getStatusClass(item)}">${getStatusDisplay(item)}</span></td>
        <td class="py-3 px-4 hidden sm:table-cell text-gray-700 font-medium text-sm">${esc(item.phoneModel || '—')}</td>
        <td class="py-3 px-4 hidden md:table-cell font-mono text-xs text-gray-500">${esc(item.imei || '—')}</td>
        <td class="py-3 px-4 hidden lg:table-cell font-bold text-gray-800">${item.value !== undefined && item.value !== null ? formatINR(item.value) : '—'}</td>
        <td class="py-3 px-4 hidden md:table-cell font-semibold text-amber-700 text-sm">
          <span class="commission-badge bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-lg inline-block text-xs">${commHtml}</span>
        </td>
        <td class="py-3 px-4 hidden xl:table-cell text-gray-600 text-sm">${esc(item.customerName || '—')}</td>
        <td class="py-3 px-4 hidden sm:table-cell text-gray-500 text-sm">${esc(item.agent || '—')}</td>
        <td class="py-3 px-4">
          <div class="flex items-center gap-1.5">
            <button onclick="viewOrder('${esc(item.id)}')" class="btn-action view" title="View details"><i data-lucide="eye"></i></button>
            ${!item.sold && item.status === 'pickup' ? `<button onclick="openSellModalFromOrders('${esc(item.id)}')" class="btn-action sell" title="Sell item"><i data-lucide="badge-dollar-sign"></i></button>` : ''}
            <button onclick="deleteOrder('${esc(item.id)}')" class="btn-action delete" title="Delete order"><i data-lucide="trash-2"></i></button>
          </div>
        </td>
      </tr>
    `;
  });

  tbody.innerHTML = html;
  refreshIcons();
}

async function openSellModalFromOrders(orderId) {
  sellReturnPageView = 'orders';
  let order = ordersById.get(orderId);

  if (!order) {
    try {
      const snap = await db.ref('pickups/' + orderId).once('value');
      const val = snap.val();
      if (val) order = { id: orderId, ...val };
    } catch (e) {
      console.error(e);
    }
  }

  if (!order) {
    showToast('Order not found', 'error');
    return;
  }

  if (order.sold) {
    showToast('Already sold', 'error');
    return;
  }

  if (order.status !== 'pickup') {
    showToast('Only pickup orders can be sold', 'error');
    return;
  }

  openSellModalWithOrder({ ...order, id: orderId });
}

function prevOrderPage() {
  if (currentPage > 1) {
    currentPage--;
    renderOrdersTable();
  }
}

function nextOrderPage() {
  const totalPages = Math.ceil(filteredOrders.length / pageSize);
  if (currentPage < totalPages) {
    currentPage++;
    renderOrdersTable();
  }
}

function refreshOrders() {
  loadOrders(true);
  loadAgentsForFilter(true);
  showToast('🔄 Orders refreshed', 'info');
}

// ================================================================
// PENDING ADMIN
// ================================================================
async function loadPendingAdmin(force = false) {
  try {
    const data = await getData('pending', force);

    const items = Object.entries(data).map(([id, item]) => ({ id, ...item }));
    items.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

    const container = $('pendingListAdmin');

    if (!items.length) {
      setHTML('pendingListAdmin', `<div class="empty-state"><i data-lucide="inbox"></i><p class="text-sm font-medium">No pending orders</p></div>`);
    } else {
      let html = '';

      items.forEach(item => {
        const isOnWay = item.reason && item.reason.toLowerCase().includes('on the way');

        html += `
          <div class="pending-item glass rounded-xl p-4 shadow-sm border border-gray-100">
            <div class="flex items-start justify-between">
              <div class="flex-1 min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="font-mono font-bold text-gray-800 text-sm">${item.orderId || item.id}</span>
                  ${isOnWay ? '<span class="badge-onway">🚗 On the way</span>' : '<span class="badge-pending">⏳ Pending</span>'}
                  <span class="text-xs text-gray-400">(Agent: ${item.agent || '—'})</span>
                </div>
                <p class="text-xs text-gray-500 mt-1"><i data-lucide="message-circle" class="w-3 h-3 inline"></i> ${item.reason || '—'}</p>
                <p class="text-xs text-gray-400 mt-0.5"><i data-lucide="clock" class="w-3 h-3 inline"></i> ${item.timestampIST || item.timestamp || ''}</p>
              </div>
              <div class="flex items-center gap-1.5 flex-shrink-0 ml-3">
                <button onclick="deletePending('${item.id}')" class="btn-action delete"><i data-lucide="trash-2"></i></button>
              </div>
            </div>
          </div>
        `;
      });

      setHTML('pendingListAdmin', html);
    }

    refreshIcons();
    setText('pendingBadge', items.length);
  } catch (e) {
    console.error(e);
    showToast('Error loading pending', 'error');
  }
}

function refreshPending() {
  loadPendingAdmin(true);
  showToast('🔄 Pending refreshed', 'info');
}

async function deletePending(orderId) {
  const result = await Swal.fire({
    title: 'Remove from Pending?',
    text: 'Remove from pending list?',
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Remove',
    cancelButtonText: 'Cancel'
  });

  if (!result.isConfirmed) return;

  try {
    await db.ref('pending/' + orderId).remove();

    invalidate('pending');
    showToast('🗑️ Removed from pending', 'success');

    loadPendingAdmin(true);
    loadDashboard(true);
  } catch (e) {
    showToast('Error removing pending', 'error');
    console.error(e);
  }
}

// ================================================================
// REJECTED ADMIN
// ================================================================
async function loadRejectedAdmin(force = false) {
  try {
    const data = await getData('pickups', force);

    const items = Object.entries(data)
      .filter(([_, item]) => item.status === 'rejected')
      .map(([id, item]) => ({ id, ...item }));

    items.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

    const tbody = $('rejectedTableBody');

    if (!items.length) {
      setHTML('rejectedTableBody', `<tr><td colspan="7"><div class="empty-state"><i data-lucide="inbox"></i><p class="text-sm font-medium">No rejected orders</p></div></td></tr>`);
    } else {
      let html = '';

      items.forEach((item, idx) => {
        const approved = Boolean(item.incentive_approved);
        const statusLabel = approved ? 'Approved' : 'Pending';
        const statusClass = approved ? 'approved' : 'reschedule';

        html += `
          <tr class="order-row border-b border-gray-50">
            <td class="py-3 px-4 text-gray-400 font-mono text-xs">${idx + 1}</td>
            <td class="py-3 px-4 font-mono font-bold text-gray-800 text-sm">${item.orderId || item.id}</td>
            <td class="py-3 px-4 text-gray-600 text-sm">${item.reason || '—'}</td>
            <td class="py-3 px-4 hidden sm:table-cell text-gray-500 text-sm">${item.agent || '—'}</td>
            <td class="py-3 px-4 hidden sm:table-cell text-xs text-gray-400">${item.timestampIST || item.timestamp || ''}</td>
            <td class="py-3 px-4"><span class="badge-status ${statusClass}">${statusLabel}</span></td>
            <td class="py-3 px-4">
              <div class="flex items-center gap-1.5">
                ${!approved
                  ? `<button onclick="toggleRejectApproval('${item.id}', true)" class="btn-action approve"><i data-lucide="check-circle"></i> Approve</button>`
                  : `<button onclick="toggleRejectApproval('${item.id}', false)" class="btn-action delete"><i data-lucide="x-circle"></i> Reject</button>`
                }
                <button onclick="viewOrder('${item.id}')" class="btn-action view"><i data-lucide="eye"></i></button>
              </div>
            </td>
          </tr>
        `;
      });

      setHTML('rejectedTableBody', html);
    }

    refreshIcons();
    setText('rejectedBadge', items.length);
  } catch (e) {
    console.error(e);
    showToast('Error loading rejected', 'error');
  }
}

function refreshRejected() {
  loadRejectedAdmin(true);
  showToast('🔄 Rejected refreshed', 'info');
}

async function toggleRejectApproval(orderId, approve) {
  const action = approve ? 'Approve' : 'Reject';

  const confirm = await Swal.fire({
    title: `${action} Rejection?`,
    text: approve
      ? 'This will count the reject incentive for the agent.'
      : 'This will remove the reject incentive from the agent earnings.',
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: approve ? '#059669' : '#dc2626',
    cancelButtonColor: '#64748b',
    confirmButtonText: `Yes, ${action}`,
    cancelButtonText: 'Cancel'
  });

  if (!confirm.isConfirmed) return;

  try {
    const snap = await db.ref('pickups/' + orderId).once('value');
    const item = snap.val();

    if (!item) {
      showToast('Order not found', 'error');
      return;
    }

    const updates = {
      incentive_approved: approve,
      incentive_paid: false
    };

    if (approve) {
      updates.incentive_approved_at = Date.now();
    }

    await db.ref('pickups/' + orderId).update(updates);

    if (!approve) {
      await db.ref('pickups/' + orderId + '/incentive_approved_at').remove();
    }

    invalidate('pickups');
    showToast(`✅ Reject ${action}d!`, 'success');

    loadRejectedAdmin(true);
    loadDashboard(true);

    if (currentPageView === 'salary') loadSalaryData(true);
  } catch (e) {
    showToast(`Error ${action}ing reject`, 'error');
    console.error(e);
  }
}

// ================================================================
// INVENTORY
// ================================================================
// Inventory extras: "Only Returned" filter + sort modes (matching Cashify ecosystem)
let inventoryReturnedOnly = false;
let inventorySortMode = 'default';

function toMs(v) {
  if (typeof v === 'number') return v;
  const n = Date.parse(v);
  return isNaN(n) ? 0 : n;
}

function toggleInventoryReturnedOnly() {
  inventoryReturnedOnly = !inventoryReturnedOnly;
  const btn = $('invFilterReturnedBtn');
  if (btn) btn.classList.toggle('active', inventoryReturnedOnly);
  applyInventorySearch();
}

function setInventorySort(mode) {
  inventorySortMode = mode || 'default';
  applyInventorySearch();
}

function getDaysInStock(item) {
  const t = toMs(item && item.timestamp);
  return t ? Math.max(0, Math.floor((Date.now() - t) / 86400000)) : 0;
}

async function loadInventory(force = false) {
  try {
    const data = await getData('pickups', force);

    inventoryList = Object.entries(data)
      .filter(([_, item]) => item.status === 'pickup' && !item.sold)
      .map(([id, item]) => ({
        id,
        ...item,
        billImages: undefined,
        billImage: undefined,
        aadhaarImages: undefined,
        aadhaarImage: undefined
      }));

    inventoryList.sort((a, b) => {
      // Returned phones sink to the very bottom — they're already sold once and
      // need re-pricing before listing, so they stay out of the way of fresh stock
      const aRet = a.returned === true ? 1 : 0;
      const bRet = b.returned === true ? 1 : 0;
      if (aRet !== bRet) return aRet - bRet;   // ← non-returned first, returned last
      // Existing pickup-order logic untouched: newest pickup at top
      return (b.timestamp || 0) - (a.timestamp || 0);
    });

    applyInventorySearch();
    setupLiveSearch('inventorySearch', 'inventorySearchDropdown', inventoryList, ['orderId', 'phoneModel', 'imei', 'customerName', 'color']);
  } catch (e) {
    console.error('Inventory error:', e);
    showToast('Error loading inventory', 'error');
  }
}

function applyInventorySearch() {
  const query = getVal('inventorySearch').trim();
  let filtered = inventoryList.filter(item => {
    const isOutsidePickup = item.outsidePickup === true;
    if (inventoryTypeFilter === 'regular') return !isOutsidePickup;
    if (inventoryTypeFilter === 'outside') return isOutsidePickup;
    return true;
  });

  if (inventoryReturnedOnly) {
    filtered = filtered.filter(item => item.returned === true);
  }

  if (query && window.Fuse) {
    const fuse = new Fuse(filtered, {
      keys: ['orderId', 'phoneModel', 'imei', 'customerName', 'color'],
      threshold: 0.3,
      includeScore: true,
      ignoreLocation: true
    });
    filtered = fuse.search(query).map(r => r.item);
  }

  // Sorting (matching Cashify options)
  const BIG = Number.MAX_SAFE_INTEGER;
  const sorters = {
    price_desc: (a, b) => (Number(b.value) || 0) - (Number(a.value) || 0),
    price_asc:  (a, b) => (Number(a.value) || 0) - (Number(a.value) || 0),
    comm_desc:  (a, b) => getPickupCommission(b) - getPickupCommission(a),
    oldest:     (a, b) => (toMs(a.timestamp) || BIG) - (toMs(b.timestamp) || BIG),
    newest:     (a, b) => (toMs(b.timestamp) || 0) - (toMs(a.timestamp) || 0)
  };
  if (sorters[inventorySortMode]) filtered = filtered.slice().sort(sorters[inventorySortMode]);

  filteredInventory = filtered;
  renderInventoryTable();
  setText('inventoryCount', filteredInventory.length + ' units');
}

function setInventoryTypeFilter(filter) {
  if (!['all', 'regular', 'outside'].includes(filter)) return;
  inventoryTypeFilter = filter;
  document.querySelectorAll('[data-inventory-type-filter]').forEach(button => {
    button.classList.toggle('active', button.dataset.inventoryTypeFilter === inventoryTypeFilter);
  });
  applyInventorySearch();
}

function clearInventorySearch() {
  setVal('inventorySearch', '');
  inventoryReturnedOnly = false;
  inventorySortMode = 'default';
  const retBtn = $('invFilterReturnedBtn');
  if (retBtn) retBtn.classList.remove('active');
  const sortSel = $('inventorySortSelect');
  if (sortSel) sortSel.value = 'default';
  applyInventorySearch();
}

function renderInventoryTable() {
  const tbody = $('inventoryTableBody');
  if (!tbody) return;

  if (!filteredInventory.length) {
    tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state"><i data-lucide="inbox"></i><p class="text-sm font-medium">No inventory available</p></div></td></tr>`;
    refreshIcons();
    return;
  }

  let html = '';

  filteredInventory.forEach((item, idx) => {
    const commission = getPickupCommission(item);

    html += `
      <tr class="order-row border-b border-gray-50">
        <td class="py-3 px-4 text-gray-400 font-mono text-xs">${idx + 1}</td>
        <td class="py-3 px-4 font-mono font-bold text-gray-800 text-sm">${item.orderId || item.id}</td>
        <td class="py-3 px-4 text-gray-600 text-sm">
          ${item.phoneModel || '—'}
          ${item.returned === true
            ? '<span class="badge-status returned" style="font-size:9px;margin-left:4px;">↩️ Returned</span>'
            : ''}
          <div class="text-[10px] text-gray-400 font-normal mt-0.5">${getDaysInStock(item)}d in stock${item.returned === true && item.lastSalePrice ? ' · last sold ' + formatINR(Number(item.lastSalePrice) || 0) : ''}</div>
        </td>
        <td class="py-3 px-4 hidden md:table-cell font-mono text-xs text-gray-500">${item.imei || '—'}</td>
        <td class="py-3 px-4 font-bold text-gray-700">${formatINR(item.value || 0)}</td>
        <td class="py-3 px-4"><span class="commission-col">${commissionDisplayHtml(item, commission)}</span></td>
        <td class="py-3 px-4 hidden lg:table-cell text-gray-600 text-sm">${item.customerName || '—'}</td>
        <td class="py-3 px-4">
          <button onclick="openSellModal('${item.id}')" class="btn-action sell"><i data-lucide="badge-dollar-sign"></i> Sell</button>
          <button onclick="viewOrder('${item.id}')" class="btn-action view"><i data-lucide="eye"></i></button>
        </td>
      </tr>
    `;
  });

  tbody.innerHTML = html;
  refreshIcons();
}

function refreshInventory() {
  loadInventory(true);
  showToast('🔄 Inventory refreshed', 'info');
}
// ================================================================
// SALES
// ================================================================
async function loadSales(force = false) {
  try {
    const [data, users, allAttendance] = await Promise.all([
      getData('pickups', force),
      getData('users', force),
      getData('attendance', force)
    ]);

    await ensureOutsidePickupCommissionsZero(data);
    overheadPerPhone = await computeLiveOverheadPerPhone(force, { data, users, allAttendance });

    salesList = Object.entries(data)
      .filter(([_, item]) => item.sold === true)
      .map(([id, item]) => ({
        id,
        ...item,
        ...getSoldValuation(item, overheadPerPhone)
      }));

    salesList.sort((a, b) => (b.saleTimestamp || b.timestamp || 0) - (a.saleTimestamp || a.timestamp || 0));

    applySalesFilters();
    setText('salesBadge', salesList.length);

    setupLiveSearch('salesSearch', 'salesSearchDropdown', salesList, ['orderId', 'phoneModel', 'buyerName', 'agent', 'color']);
  } catch (e) {
    console.error('Sales error:', e);
    showToast('Error loading sales', 'error');
  }
}

function setSalesTypeFilter(filter) {
  if (!['all', 'inventory', 'outside'].includes(filter)) return;
  salesTypeFilter = filter;
  document.querySelectorAll('[data-sales-type-filter]').forEach(button => {
    button.classList.toggle('active', button.dataset.salesTypeFilter === salesTypeFilter);
  });
  applySalesFilters();
}

function applySalesFilters() {
  const query = getVal('salesSearch').trim();
  const dateFrom = getVal('salesDateFrom');
  const dateTo = getVal('salesDateTo');

  // 1) Source filter: Outside Sold vs Inventory Sold Out
  let filtered = salesList.filter(item => {
    const isOutside = isOutsidePickupItem(item);
    if (salesTypeFilter === 'outside') return isOutside;
    if (salesTypeFilter === 'inventory') return !isOutside;
    return true; // 'all'
  });

  // 2) Fuse Search
  if (query && window.Fuse) {
    const fuse = new Fuse(filtered, {
      keys: ['orderId', 'phoneModel', 'buyerName', 'agent', 'color'],
      threshold: 0.3,
      includeScore: true,
      ignoreLocation: true
    });
    filtered = fuse.search(query).map(r => r.item);
  }

  // 3) Date filtering
  if (dateFrom) filtered = filtered.filter(item => (item.saleDate || '') >= dateFrom);
  if (dateTo) filtered = filtered.filter(item => (item.saleDate || '') <= dateTo);

  filteredSales = filtered;
  salesCurrentPage = 1;
  renderSalesTable();
  updateSalesSummary();
}

function clearSalesFilters() {
  setVal('salesSearch', '');
  setVal('salesDateFrom', '');
  setVal('salesDateTo', '');
  salesTypeFilter = 'all';
  salesCurrentPage = 1;
  document.querySelectorAll('[data-sales-type-filter]').forEach(button => {
    button.classList.toggle('active', button.dataset.salesTypeFilter === 'all');
  });
  applySalesFilters();
}

function updateSalesSummary() {
  const total = filteredSales.length;
  let revenue = 0;
  let grossProfitTotal = 0;
  let finalProfitTotal = 0;

  filteredSales.forEach(item => {
    const purchase = item.value || 0;
    const c = item.commission !== undefined ? getItemCommission(item, purchase) : getItemCommission(item, purchase);

    revenue += isExchangeSaleArtifact(item) ? 0 : ((item.salePrice || 0) - c);

    const gp = isExchangeSaleArtifact(item) ? 0 : (item.grossProfit !== undefined ? item.grossProfit : (item.salePrice - c - purchase));
    grossProfitTotal += gp || 0;

    const fp = isExchangeSaleArtifact(item) ? 0 : (item.finalNetProfit !== undefined ? item.finalNetProfit : (gp - overheadPerPhone));
    finalProfitTotal += fp || 0;
  });

  setText('salesTotalCount', total);
  setText('salesTotalRevenue', formatINR(revenue));
  setText('salesTotalGrossProfit', formatINR(grossProfitTotal));
  setText('salesTotalFinalProfit', formatINR(finalProfitTotal));
  setText('salesAvgProfit', total > 0 ? formatINR(grossProfitTotal / total) : '₹0');
  setText('salesOverheadPerPhone', formatINR(overheadPerPhone));
}

let salesCurrentPage = 1;
const salesPageSize = 25;

function prevSalesPage() {
  if (salesCurrentPage > 1) {
    salesCurrentPage--;
    renderSalesTable();
  }
}

function nextSalesPage() {
  const total = filteredSales.length;
  const totalPages = Math.ceil(total / salesPageSize) || 1;
  if (salesCurrentPage < totalPages) {
    salesCurrentPage++;
    renderSalesTable();
  }
}
function renderSalesTable() {
  const tbody = $('salesTableBody');
  if (!tbody) return;

  const total = filteredSales.length;
  const totalPages = Math.ceil(total / salesPageSize) || 1;
  if (salesCurrentPage > totalPages) salesCurrentPage = totalPages;

  const start = (salesCurrentPage - 1) * salesPageSize;
  const end = Math.min(start + salesPageSize, total);
  const pageItems = filteredSales.slice(start, end);

  setText('salesCountDisplay', total + ' sales');
  setText('salesPageInfo', `${salesCurrentPage} / ${totalPages}`);

  const prevBtn = $('prevSalesPageBtn');
  const nextBtn = $('nextSalesPageBtn');

  if (prevBtn) prevBtn.disabled = salesCurrentPage <= 1;
  if (nextBtn) nextBtn.disabled = salesCurrentPage >= totalPages;

  if (!pageItems.length) {
    tbody.innerHTML = `<tr><td colspan="13"><div class="empty-state"><i data-lucide="inbox"></i><p class="text-sm font-medium">No sales found</p></div></td></tr>`;
    refreshIcons();
    return;
  }

  let html = '';

  pageItems.forEach((item, idx) => {
    const purchase = item.value || 0;
    const saleEventCommission = getItemCommission(item, purchase);
    const pickupCommission = getPickupCommission(item, purchase);
    const grossProfit = isExchangeSaleArtifact(item) ? 0 : (item.grossProfit !== undefined ? item.grossProfit : (item.salePrice - saleEventCommission - purchase));
    const hasStoredFinal = item.finalNetProfit !== undefined && item.finalNetProfit !== null;
    const finalProfit = isExchangeSaleArtifact(item) ? 0 : (hasStoredFinal ? Number(item.finalNetProfit) : (grossProfit - overheadPerPhone));
    const rowOverhead = hasStoredFinal ? (grossProfit - finalProfit) : overheadPerPhone;
    const profitClass = finalProfit >= 0 ? 'profit-green' : 'profit-red';

    html += `
      <tr class="order-row border-b border-gray-50 hover:bg-slate-50/70 transition-colors">
        <td class="py-3 px-4 text-gray-400 font-mono text-xs">${start + idx + 1}</td>
        <td class="py-3 px-4 font-mono font-bold text-gray-800 text-sm">${esc(item.orderId || item.id)}</td>
        <td class="py-3 px-4 text-gray-600 text-sm">${esc(item.phoneModel || '—')}</td>
        <td class="py-3 px-4 hidden md:table-cell font-mono text-xs text-gray-500">${esc(item.imei || '—')}</td>
        <td class="py-3 px-4 text-gray-600">${formatINR(purchase)}</td>
        <td class="py-3 px-4 font-bold text-gray-800">${formatINR(item.salePrice || 0)}</td>
        <td class="py-3 px-4"><span class="commission-badge">${commissionDisplayHtml(item, pickupCommission)}</span></td>
        <td class="py-3 px-4 font-bold text-indigo-600">${formatINR(grossProfit)}</td>
        <td class="py-3 px-4 text-amber-600 font-semibold">${formatINR(rowOverhead)}</td>
        <td class="py-3 px-4 font-bold ${profitClass}">${formatINR(finalProfit)}</td>
        <td class="py-3 px-4 hidden lg:table-cell text-gray-600 text-sm">${esc(item.buyerName || '—')}</td>
        <td class="py-3 px-4 text-xs text-gray-500">${esc(item.saleDate || item.timestampIST || '—')} (${esc(item.agent || '—')})</td>
        <td class="py-3 px-4"><button onclick="viewOrder('${esc(item.id)}')" class="btn-action view" title="View details"><i data-lucide="eye"></i></button></td>
      </tr>
    `;
  });

  tbody.innerHTML = html;
  refreshIcons();
}

function refreshSales() {
  loadSales(true);
  showToast('🔄 Sales refreshed', 'info');
}

function exportSalesCSV() {
  if (!filteredSales.length) {
    showToast('No data', 'error');
    return;
  }

  const headers = ['Order ID', 'Model', 'IMEI', 'Purchase Price', 'Sale Price', 'Pickup Commission', 'Gross Profit', 'Overhead/Phone', 'Final Net Profit', 'Buyer', 'Buyer Contact', 'Sale Date', 'Agent'];

  const rows = filteredSales.map(item => {
    const purchase = item.value || 0;
    const c = getPickupCommission(item, purchase);
    const saleEventCommission = getItemCommission(item, purchase);
    const gp = isExchangeSaleArtifact(item) ? 0 : (item.grossProfit !== undefined ? item.grossProfit : (item.salePrice - saleEventCommission - purchase));
    const fp = item.finalNetProfit !== undefined ? item.finalNetProfit : (gp - overheadPerPhone);

    return [
      item.orderId || item.id || '',
      item.phoneModel || '',
      item.imei || '',
      purchase,
      item.salePrice || 0,
      c,
      gp,
      overheadPerPhone,
      fp,
      item.buyerName || '',
      item.buyerContact || '',
      item.saleDate || '',
      item.agent || ''
    ];
  });

  let csv = '\uFEFF' + headers.join(',') + '\n';

  rows.forEach(row => {
    csv += row.map(val => `"${String(val).replace(/"/g, '""')}"`).join(',') + '\n';
  });

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `sales_report_${getLocalYMD()}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(link.href);

  showToast('📥 Sales CSV exported', 'success');
}

// ================================================================
// SELL MODAL
// ================================================================
let sellReturnPageView = null;
let saleConfirmationInProgress = false;

function openSellModal(orderId) {
  sellReturnPageView = currentPageView || 'inventory';
  const order = inventoryList.find(item => item.id === orderId) || ordersById.get(orderId);

  if (!order) {
    showToast('Order not found', 'error');
    return;
  }

  openSellModalWithOrder(order);
}

function openSellModalWithOrder(order) {
  sellOrderData = order;

  setVal('sellOrderId', order.orderId || order.id);
  setVal('sellModel', order.phoneModel || '—');
  setVal('sellPurchasePrice', formatINR(order.value || 0));
  setVal('sellSalePrice', '');
  setVal('sellBuyerName', '');
  setVal('sellBuyerContact', '');
  setVal('sellSaleDate', getLocalYMD());

  const preview = $('sellProfitPreview');
  if (preview) {
    preview.className = 'profit-preview neutral';
    preview.textContent = 'Enter sale price to see profit (commission based on purchase price)';
  }

  const modal = $('sellModal');
  if (modal) modal.style.display = 'flex';

  const confirmBtn = ($('sellConfirmBtn') || document.querySelector('#sellModal button[onclick="confirmSell()"]'));
  if (confirmBtn) {
    confirmBtn.disabled = false;
    confirmBtn.innerHTML = '✅ Confirm Sale';
  }

  refreshIcons();

  const salePriceInput = $('sellSalePrice');
  if (salePriceInput) salePriceInput.oninput = updateSellProfitPreview;

  updateSellProfitPreview();

  setTimeout(() => {
    if (salePriceInput) salePriceInput.focus();
  }, 300);
}

function updateSellProfitPreview() {
  const purchase = sellOrderData ? (sellOrderData.value || 0) : 0;
  const sale = parseFloat(getVal('sellSalePrice')) || 0;
  const commission = getItemCommission(sellOrderData, purchase);
  const grossProfit = sale - purchase - commission;
  const finalProfit = grossProfit - overheadPerPhone;

  const preview = $('sellProfitPreview');
  const breakdown = $('sellProfitBreakdown');

  if (sale > 0) {
    setText('sellGrossProfit', formatINR(grossProfit));
    setText('sellOverhead', formatINR(overheadPerPhone));
    setText('sellFinalProfit', formatINR(finalProfit));

    if (preview) {
      preview.textContent = `Commission: ${formatINR(commission)} | Gross: ${formatINR(grossProfit)} | Final: ${formatINR(finalProfit)}`;
      preview.className = finalProfit >= 0 ? 'profit-preview positive' : 'profit-preview negative';
    }

    if (breakdown) breakdown.style.display = 'block';
  } else {
    if (preview) {
      preview.textContent = 'Enter sale price to see profit breakdown';
      preview.className = 'profit-preview neutral';
    }

    if (breakdown) breakdown.style.display = 'none';
  }
}

function closeSellModal() {
  const modal = $('sellModal');
  if (modal) modal.style.display = 'none';
  sellOrderData = null;
  const confirmBtn = ($('sellConfirmBtn') || document.querySelector('#sellModal button[onclick="confirmSell()"]'));
  if (confirmBtn) {
    confirmBtn.disabled = false;
    confirmBtn.innerHTML = '✅ Confirm Sale';
  }
}

async function confirmSell() {
  if (!sellOrderData || saleConfirmationInProgress) return;
  saleConfirmationInProgress = true;

  const salePrice = parseFloat(getVal('sellSalePrice'));
  const buyerName = getVal('sellBuyerName').trim();
  const buyerContact = getVal('sellBuyerContact').trim();
  const saleDate = getVal('sellSaleDate');

  if (!salePrice || salePrice <= 0) {
    saleConfirmationInProgress = false;
    showToast('Valid sale price required', 'error');
    return;
  }

  if (!buyerName) {
    saleConfirmationInProgress = false;
    showToast('Buyer name required', 'error');
    return;
  }

  // Commission must resolve against loaded versions, or a sale could freeze a
  // default-rate commission and shift the balance.
  await ensureCommissionVersions(false);

  const purchasePrice = sellOrderData.value || 0;
  let commission = getItemCommission(sellOrderData, purchasePrice);
  let grossProfit = salePrice - purchasePrice - commission;
  let finalProfit = grossProfit - overheadPerPhone;

  const confirm = await Swal.fire({
    title: 'Confirm Sale',
    html: `
      <div class="text-left">
        <p><strong>Order:</strong> ${sellOrderData.orderId || sellOrderData.id}</p>
        <p><strong>Model:</strong> ${sellOrderData.phoneModel || '—'}</p>
        <p><strong>Purchase:</strong> ${formatINR(purchasePrice)}</p>
        <p><strong>Sale Price:</strong> ${formatINR(salePrice)}</p>
        <p><strong>Commission:</strong> ${formatINR(commission)}</p>
        <p><strong>Gross Profit:</strong> ${formatINR(grossProfit)}</p>
        <p><strong>Overhead/Phone:</strong> ${formatINR(overheadPerPhone)}</p>
        <p><strong>Final Net Profit:</strong> <span class="${finalProfit >= 0 ? 'text-green-600' : 'text-red-600'} font-bold">${formatINR(finalProfit)}</span></p>
        <p><strong>Buyer:</strong> ${buyerName}</p>
        <p><strong>Sale Date:</strong> ${saleDate}</p>
      </div>
    `,
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#059669',
    cancelButtonColor: '#64748b',
    confirmButtonText: '✅ Confirm Sale',
    cancelButtonText: 'Cancel'
  });

  if (!confirm.isConfirmed) {
    saleConfirmationInProgress = false;
    return;
  }

  const confirmBtn = ($('sellConfirmBtn') || document.querySelector('#sellModal button[onclick="confirmSell()"]'));
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Completing Sale...';
  }

  try {
    const saleTimestamp = new Date().toISOString();
    const saleId = 'sale_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);

    // Keep NEW's append-only saleHistory so revert/return/detail views keep working
    const prevHist = Array.isArray(sellOrderData.saleHistory) ? sellOrderData.saleHistory.slice() : [];
    const saleHistory = prevHist.concat([{
      saleId,
      salePrice,
      commission,
      grossProfit,
      finalNetProfit: finalProfit,
      overheadPerPhone,
      buyerName,
      buyerContact: buyerContact || '',
      saleDate,
      saleTimestamp,
      soldVia: 'admin',
      status: 'active',
      returnedVia: null,
      revertedAt: null,
      createdAt: Date.now()
    }]);

    const saleRef = db.ref('pickups/' + sellOrderData.id);
    let committedSaleFinancials = null;
    const saleTransaction = await saleRef.transaction(current => {
      // Firebase may first call this updater with null before the server value
      // is available. Returning it unchanged lets the SDK retry with live data.
      if (current === null) return current;
      if (!current || current.sold === true || current.status !== 'pickup') return;
      if ((Number(current.value) || 0) !== (Number(sellOrderData.value) || 0)) return;
      if (getPickupDateYMD(current) !== getPickupDateYMD(sellOrderData)) return;

      const currentCommission = getItemCommission(current, purchasePrice);
      const currentGrossProfit = salePrice - purchasePrice - currentCommission;
      const currentFinalProfit = currentGrossProfit - overheadPerPhone;
      committedSaleFinancials = {
        commission: currentCommission,
        grossProfit: currentGrossProfit,
        finalNetProfit: currentFinalProfit
      };
      const latestHistory = Array.isArray(current.saleHistory) ? current.saleHistory : [];
      const saleEvent = Object.assign({}, saleHistory[saleHistory.length - 1], {
        commission: currentCommission,
        grossProfit: currentGrossProfit,
        finalNetProfit: currentFinalProfit,
        overheadPerPhone
      });
      return {
        ...current,
        sold: true,
        salePrice,
        commission: currentCommission,
        grossProfit: currentGrossProfit,
        finalNetProfit: currentFinalProfit,
        profit: currentGrossProfit,
        overheadPerPhone,
        buyerName,
        buyerContact: buyerContact || '',
        saleDate,
        saleTimestamp,
        salesBy: 'admin',
        salesByName: 'Admin',
        returned: false,
        returnId: null,
        returnDate: null,
        soldVia: null,
        exchangeForReturnId: null,
        exchangeForOrderId: null,
        saleHistory: latestHistory.concat([saleEvent])
      };
    });
    if (!saleTransaction.committed || !saleTransaction.snapshot || !saleTransaction.snapshot.val()
        || saleTransaction.snapshot.val().sold !== true) {
      throw new Error('This phone changed or is no longer available to sell. Reopen the sale screen and try again.');
    }
    if (committedSaleFinancials) {
      commission = committedSaleFinancials.commission;
      // Sale confirmation uses the values calculated from the current Firebase
      // record, not a stale copy held by the open modal.
      grossProfit = committedSaleFinancials.grossProfit;
      finalProfit = committedSaleFinancials.finalNetProfit;
    }

    invalidate('pickups', 'pending', 'deposits', 'returns', 'sales');
    showToast(`✅ Sold! Final Net Profit: ${formatINR(committedSaleFinancials ? committedSaleFinancials.finalNetProfit : finalProfit)}`, 'success');

    // Only after the Firebase write succeeds, close the sale/detail overlays
    // and return to the screen from which the sale was opened.
    closeSellModal();
    closeDetail();
    const targetPage = sellReturnPageView || 'inventory';
    sellReturnPageView = null;
    saleConfirmationInProgress = false;
    navigate(targetPage);
  } catch (e) {
    saleConfirmationInProgress = false;
    console.error('Sale error:', e);
    showToast(e.message && e.message.startsWith('This phone changed') ? e.message : 'Error saving sale', 'error');
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.innerHTML = '✅ Confirm Sale';
    }
  }
}

// ================================================================
// VIEW ORDER
// ================================================================
async function viewOrder(orderId) {
  detailOrderId = orderId;
  isEditMode = false;

  setText('detailModalTitle', 'Order Details');

  const modal = $('detailModal');
  const content = $('detailContent');

  if (!modal || !content) return;

  modal.style.display = 'flex';
  content.innerHTML = `<div class="text-center py-8"><span class="spinner-sm"></span><p class="text-sm text-gray-400 mt-2">Loading...</p></div>`;

  const detailActions = $('detailActions');
  const detailSaveActions = $('detailSaveActions');
  const detailEditBtn = $('detailEditBtn');
  const detailHoldBtn = $('detailHoldBtn');
  const detailUnholdBtn = $('detailUnholdBtn');

  if (detailActions) detailActions.style.display = 'flex';
  if (detailSaveActions) detailSaveActions.style.display = 'none';

  if (detailEditBtn) {
    detailEditBtn.textContent = '✏️ Edit';
    detailEditBtn.onclick = toggleEditMode;
  }

  if (detailHoldBtn) {
    detailHoldBtn.style.display = 'inline-flex';
    detailHoldBtn.onclick = holdOrderFromDetail;
  }

  if (detailUnholdBtn) detailUnholdBtn.style.display = 'none';

  try {
    const snap = await db.ref('pickups/' + orderId).once('value');
    const item = snap.val();

    if (!item) {
      content.innerHTML = `<div class="empty-state"><i data-lucide="alert-circle"></i><p class="text-sm font-medium">Order not found</p></div>`;
      showToast('Order not found', 'error');
      return;
    }

    const purchase = item.value || 0;
    const commission = getItemCommission(item, purchase);
    if (item.sold && isOutsidePickupItem(item)) {
      const oldGross = Number(item.grossProfit);
      const oldFinal = Number(item.finalNetProfit);
      const preservedOverhead = Number.isFinite(oldGross) && Number.isFinite(oldFinal)
        ? oldGross - oldFinal : overheadPerPhone;
      item.grossProfit = (Number(item.salePrice) || 0) - purchase;
      item.profit = item.grossProfit;
      item.finalNetProfit = item.grossProfit - preservedOverhead;
    }

    if (item.sold && item.profit === undefined) {
      const netRevenue = (item.salePrice || 0) - commission;
      item.profit = netRevenue - purchase;
    }

    // Never stamp a guessed commission onto a record that has no pickup date
    if (!commissionNeedsReview(item)) item.commission = commission;
    editData = { ...item, id: orderId };

    renderDetailView(item);

    if (item.status === 'on_hold') {
      if (detailHoldBtn) detailHoldBtn.style.display = 'none';
      if (detailUnholdBtn) {
        detailUnholdBtn.style.display = 'inline-flex';
        detailUnholdBtn.onclick = unholdOrderFromDetail;
      }
    } else {
      if (detailHoldBtn) detailHoldBtn.style.display = 'inline-flex';
      if (detailUnholdBtn) detailUnholdBtn.style.display = 'none';
    }

    // "Revert Sale" is only meaningful for a phone that is currently sold
    const detailRevertBtn = $('detailRevertBtn');
    if (detailRevertBtn) {
      if (item.sold === true) {
        detailRevertBtn.style.display = 'inline-flex';
        // Wrapper, not `= revertSale`: a direct handler would receive the click
        // event as its `orderId` argument and write to pickups/[object Object]
        detailRevertBtn.onclick = () => revertSale();
      } else {
        detailRevertBtn.style.display = 'none';
        detailRevertBtn.onclick = null;
      }
    }
  } catch (err) {
    console.error(err);
    content.innerHTML = `<div class="empty-state"><i data-lucide="alert-circle"></i><p class="text-sm font-medium text-red-500">Error loading order</p></div>`;
    showToast('Error loading order', 'error');
  }
}

async function renderDetailView(item) {
  try {
    const content = $('detailContent');
    if (!content) return;

    let commissionDisplay = '—';
    let grossProfitDisplay = '—';
    let finalProfitDisplay = '—';
    let overheadDisplay = '—';
    let profitClass = '';
    let finalProfitClass = '';

    if (item.sold) {
      const valuation = getSoldValuation(item, overheadPerPhone);
      const { commission, grossProfit, finalNetProfit: finalProfit, effectiveOverhead } = valuation;

      commissionDisplay = formatINR(commission);
      grossProfitDisplay = formatINR(grossProfit);
      finalProfitDisplay = formatINR(finalProfit);
      overheadDisplay = formatINR(effectiveOverhead);

      profitClass = grossProfit >= 0 ? 'green' : 'red';
      finalProfitClass = finalProfit >= 0 ? 'green' : 'red';
    }

    const fin = getPhoneFinancials(item);
    const finCommissionHtml = fin.commission !== null ? formatINR(fin.commission) : (fin.needsReview ? NEEDS_REVIEW_BADGE_HTML : '—');
    const finTotalHtml = fin.total !== null ? formatINR(fin.total) : '—';

    let saleHtml = '';

    if (item.sold) {
      saleHtml = `
        <div class="detail-item"><div class="label">Sale Price</div><div class="value green">${formatINR(item.salePrice || 0)}</div></div>
        <div class="detail-item"><div class="label">Sale-event Commission</div><div class="value amber">${commissionDisplay}</div></div>
        <div class="detail-item"><div class="label">Gross Profit</div><div class="value ${profitClass}">${grossProfitDisplay}</div></div>
        <div class="detail-item"><div class="label">Overhead / Phone</div><div class="value">${overheadDisplay}</div></div>
        <div class="detail-item"><div class="label">Final Net Profit</div><div class="value ${finalProfitClass}">${finalProfitDisplay}</div></div>
        <div class="detail-item"><div class="label">Buyer</div><div class="value">${item.buyerName || '—'}</div></div>
        <div class="detail-item"><div class="label">Buyer Contact</div><div class="value">${item.buyerContact || '—'}</div></div>
        <div class="detail-item"><div class="label">Sale Date</div><div class="value">${item.saleDate || '—'}</div></div>
      `;
    }

    let holdHtml = '';

    if (item.status === 'on_hold') {
      holdHtml = `
        <div class="detail-item"><div class="label">Hold Reason</div><div class="value text-red-600">${item.hold_reason || '—'}</div></div>
        <div class="detail-item"><div class="label">Previous Status</div><div class="value">${item.previous_status || '—'}</div></div>
      `;
    }

        const purchaseVal = Number(item.value) || 0;
    const commVal = (fin.commission !== null && fin.commission !== undefined) ? Number(fin.commission) : 0;
    const totalVal = (fin.total !== null && fin.total !== undefined) ? Number(fin.total) : purchaseVal;

    let appliedPercent = 0;
    let rateLabel = '0%';
    if (purchaseVal > 0 && commVal > 0) {
      appliedPercent = Math.min(100, Math.round((commVal / purchaseVal) * 100));
      rateLabel = appliedPercent + '%';
    }
    const remainingPercent = Math.max(0, 100 - appliedPercent);

    let html = `
      <div class="flex items-center justify-between flex-wrap gap-2 mb-4 pb-3 border-b border-gray-100">
        <div class="flex items-center gap-3">
          <span class="badge-status ${getStatusClass(item)} text-sm px-4 py-1.5">${getStatusDisplay(item)}</span>
          <span class="font-mono font-bold text-gray-800 text-sm">${esc(item.orderId || item.id)}</span>
          ${item.agent ? `<span class="text-xs text-gray-400">(Agent: ${esc(item.agent)})</span>` : ''}
        </div>
        <div class="text-xs text-gray-500 font-medium">
          📅 ${formatOrderDateDisplay(item)}
        </div>
      </div>

      <!-- ===== Purchase Details Card (Top Breakdown) ===== -->
      <div class="p-4 rounded-2xl bg-gradient-to-br from-indigo-50/70 via-white to-amber-50/70 border border-indigo-100/80 shadow-sm mb-4">
        <div class="flex items-center justify-between pb-2.5 mb-3 border-b border-indigo-100/60">
          <span class="text-xs font-bold text-indigo-900 uppercase tracking-wider flex items-center gap-1.5">
            <i data-lucide="receipt" class="w-4 h-4 text-indigo-600"></i> Purchase & Financial Details
          </span>
          <span class="text-xs font-semibold px-2.5 py-0.5 rounded-full ${item.sold ? 'bg-emerald-100 text-emerald-800' : (item.status === 'pickup' ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-700')}">
            ${item.sold ? '✅ Sold Out' : (item.status === 'pickup' ? '📦 In Stock' : getStatusDisplay(item))}
          </span>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-3">
          <div class="bg-white/90 p-2.5 rounded-xl border border-gray-100 shadow-xs">
            <div class="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Purchase Price</div>
            <div class="text-base font-bold text-gray-800 mt-0.5">${purchaseVal > 0 ? formatINR(purchaseVal) : '—'}</div>
          </div>
          <div class="bg-white/90 p-2.5 rounded-xl border border-gray-100 shadow-xs">
            <div class="text-[10px] font-bold text-amber-600 uppercase tracking-wider">Commission (${rateLabel})</div>
            <div class="text-base font-bold text-amber-700 mt-0.5" data-testid="detail-commission-paid">${finCommissionHtml}</div>
          </div>
          <div class="bg-white/90 p-2.5 rounded-xl border border-gray-100 shadow-xs col-span-2 sm:col-span-1">
            <div class="text-[10px] font-bold text-indigo-600 uppercase tracking-wider">Total Investment</div>
            <div class="text-base font-bold text-indigo-700 mt-0.5" data-testid="detail-total-amount">${finTotalHtml}</div>
          </div>
        </div>

        ${purchaseVal > 0 ? `
        <div class="bg-white/80 p-2.5 rounded-xl border border-gray-100">
          <div class="flex items-center justify-between text-xs mb-1.5 font-medium">
            <span class="text-amber-800 flex items-center gap-1.5">
              <span class="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block"></span>
              Commission Applied: <strong class="font-bold">${appliedPercent}%</strong> (${formatINR(commVal)})
            </span>
            <span class="text-emerald-800 flex items-center gap-1.5">
              <span class="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block"></span>
              Net Retained: <strong class="font-bold">${remainingPercent}%</strong> (${formatINR(purchaseVal - commVal)})
            </span>
          </div>
          <div class="w-full bg-gray-200 rounded-full h-2 overflow-hidden flex">
            <div class="bg-amber-500 h-2 transition-all duration-300" style="width: ${appliedPercent}%" title="Applied Commission: ${appliedPercent}%"></div>
            <div class="bg-emerald-500 h-2 transition-all duration-300" style="width: ${remainingPercent}%" title="Net Retained: ${remainingPercent}%"></div>
          </div>
        </div>` : ''}
      </div>

      <div class="detail-grid">
        <div class="detail-item"><div class="label">Phone Model</div><div class="value">${esc(item.phoneModel || '—')}</div></div>
        <div class="detail-item"><div class="label">IMEI</div><div class="value font-mono text-xs">${esc(item.imei || '—')}</div></div>
        ${item.imei2 ? `<div class="detail-item"><div class="label">IMEI 2</div><div class="value font-mono text-xs">${esc(item.imei2)}</div></div>` : ''}
        <div class="detail-item"><div class="label">Purchase Price</div><div class="value font-bold">${item.value !== undefined && item.value !== null ? formatINR(item.value) : '—'}</div></div>
        <div class="detail-item"><div class="label">Commission Paid</div><div class="value amber">${finCommissionHtml}</div></div>
        <div class="detail-item"><div class="label">Total Amount</div><div class="value font-bold">${finTotalHtml}</div></div>
        <div class="detail-item"><div class="label">Customer Name</div><div class="value">${esc(item.customerName || '—')}</div></div>
        <div class="detail-item"><div class="label">RAM / Storage</div><div class="value">${esc(getRamStorageText(item) || '—')}</div></div>
        <div class="detail-item"><div class="label">Network</div><div class="value">${esc(item.networkType || '—')}</div></div>
        <div class="detail-item"><div class="label">Reason</div><div class="value">${esc(item.reason || '—')}</div></div>
        <div class="detail-item"><div class="label">Status</div><div class="value">${getStatusDisplay(item)}</div></div>
        <div class="detail-item"><div class="label">Time (IST)</div><div class="value text-xs">${esc(item.timestampIST || item.timestamp || '—')}${pickupDateMissing(item) ? ' ' + NEEDS_REVIEW_BADGE_HTML : ''}</div></div>
        ${holdHtml}
        ${saleHtml}
      </div>
    `;

    const billImgs = getDocImages(item, 'bill');
    const aadImgs = getDocImages(item, 'aadhaar');

    const docCard = (which, label, num, imgs, colorClass) => {
      let gallery;

      if (!imgs.length) {
        gallery = `<div class="w-full h-32 rounded-lg border-2 border-dashed border-gray-200 flex items-center justify-center text-gray-400 text-xs">No image</div>`;
      } else {
        gallery = `<div class="grid grid-cols-3 gap-2">` + imgs.map((img, i) => {
          const kb = Math.round((img.length * 3 / 4) / 1024);

          return `
            <div class="relative group">
              <img loading="lazy" src="${img}" onclick="openImageViewer('${esc(img)}','${label} ${i + 1}')" class="w-full h-24 object-cover rounded-lg border border-gray-200 cursor-zoom-in hover:opacity-90 transition" alt="${label} ${i + 1}">
              <button onclick="adminDeleteDocImage('${which}',${i})" class="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-red-600 text-white text-xs font-bold shadow-md hover:bg-red-700" title="Delete">✕</button>
              <div class="absolute bottom-0 left-0 right-0 bg-black/50 text-white text-[9px] text-center rounded-b-lg">${kb}KB</div>
            </div>
          `;
        }).join('') + `</div>`;
      }

      return `
        <div class="rounded-xl border border-gray-200 p-3 ${colorClass.card}">
          <div class="flex items-center justify-between mb-2">
            <p class="text-xs font-bold ${colorClass.text} uppercase tracking-wide">${label} <span class="text-[10px] text-gray-500 font-normal">(${imgs.length}/${ADMIN_MAX_DOC_IMAGES})</span></p>
            <button onclick="adminSaveDocNumber('${which}')" class="text-[11px] text-indigo-600 font-semibold hover:underline">✏️ Edit No.</button>
          </div>
          <div class="text-sm font-mono font-semibold text-gray-800 mb-2 break-all">${num || '<span class="text-gray-400 font-sans font-normal">— no number —</span>'}</div>
          ${gallery}
        </div>
      `;
    };

    html += `
      <div class="mt-5 pt-4 border-t border-gray-100">
        <p class="text-xs font-bold text-gray-500 uppercase tracking-wide mb-3">📄 Documents</p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          ${docCard('bill', 'Bill', item.billNumber || '', billImgs, { card: 'bg-blue-50', text: 'text-blue-700' })}
          ${docCard('aadhaar', 'Aadhaar', item.aadhaarNumber || '', aadImgs, { card: 'bg-indigo-50', text: 'text-indigo-700' })}
        </div>
      </div>
    `;

    // ── Sale & Return cycle history (append-only) ──────────────
    try {
      const allReturnsData = await getData('returns', false);
      const saleHist = buildDisplaySaleHistory(item);
      const returnHist = buildDisplayReturnHistory(item, allReturnsData);

      if (saleHist.length > 0 || returnHist.length > 0) {
        // Merge and sort chronologically (newest first)
        const events = [
          ...saleHist.map(s => ({
            kind: 'sale',
            ts: (s.saleTimestamp ? new Date(s.saleTimestamp).getTime() : 0) || (s.createdAt || 0),
            data: s
          })),
          ...returnHist.map(r => ({ kind: 'return', ts: r.createdAt || 0, data: r }))
        ].sort((a, b) => b.ts - a.ts);

        let histRows = '';

        events.forEach(ev => {
          const d = ev.data;

          if (ev.kind === 'sale') {
            const badge = d.status === 'active'
              ? '<span class="badge-status pickup" style="font-size:9px;">✅ Active Sale</span>'
              : d.status === 'returned'
                ? '<span class="badge-status returned" style="font-size:9px;">↩️ Returned</span>'
                : '<span class="badge-status reschedule" style="font-size:9px;">↺ Reverted</span>';

            histRows += `
              <div class="p-2 rounded-lg border border-emerald-200 bg-emerald-50/50 mb-1.5">
                <div class="flex justify-between items-center gap-2 mb-1">
                  <span class="text-[10px] font-bold uppercase text-emerald-800">💰 Sale — ${esc(d.saleDate || '—')}</span>
                  ${badge}
                </div>
                <div class="grid grid-cols-2 gap-1 text-[11px]">
                  <span>Price: <strong>${formatINR(d.salePrice || 0)}</strong></span>
                  <span>Sale-event Commission: <strong class="text-amber-700">${formatINR(d.commission || 0)}</strong></span>
                  <span class="col-span-2">Buyer: <strong>${esc(d.buyerName || '—')}</strong></span>
                </div>
              </div>`;
          } else {
            const isExchange = d.returnType === 'exchange';

            histRows += `
              <div class="p-2 rounded-lg border border-rose-200 bg-rose-50/50 mb-1.5">
                <div class="flex justify-between items-center gap-2 mb-1">
                  <span class="text-[10px] font-bold uppercase text-rose-800">↩️ Return — ${esc(d.returnDate || '—')}</span>
                  ${d.status === 'active'
                    ? (isExchange
                        ? '<span class="badge-status exchange" style="font-size:9px;">📱 Exchange</span>'
                        : '<span class="badge-status money" style="font-size:9px;">💵 Money</span>')
                    : '<span class="badge-status reschedule" style="font-size:9px;">↺ Reverted</span>'}
                </div>
                <div class="grid grid-cols-2 gap-1 text-[11px]">
                  ${isExchange
                    ? `<span class="col-span-2">Exchange: <strong>${esc(d.exchangeModel || '—')}</strong> (${esc(d.exchangeImei || '')})</span>`
                    : `<span class="col-span-2">Amount Returned: <strong class="text-rose-600">${formatINR(d.returnAmount || 0)}</strong></span>`}
                  ${d.originalBuyerName ? `<span class="col-span-2 text-gray-500">From buyer: ${esc(d.originalBuyerName)}</span>` : ''}
                </div>
              </div>`;
          }
        });

        html += `
          <div class="mt-5 pt-4 border-t border-gray-100">
            <p class="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">📜 Sale & Return Cycle History (${events.length} events)</p>
            <div class="max-h-[280px] overflow-y-auto">${histRows}</div>
          </div>`;
      }
    } catch (histErr) {
      console.warn('History section skipped:', histErr);
    }

    const editHistory = Array.isArray(item.editHistory) ? item.editHistory.slice().reverse() : [];
    const editHistoryHtml = editHistory.length
      ? editHistory.map(entry => `<div class="p-2 rounded-lg border border-indigo-100 bg-indigo-50/40 mb-1.5"><div class="text-[10px] font-semibold text-indigo-800 mb-1">${esc(entry.editedAtIST || entry.editedAt || '—')} · ${esc(entry.editedBy || 'Admin')}</div>${(Array.isArray(entry.changes) ? entry.changes : []).map(change => `<div class="grid grid-cols-[1fr_auto] gap-2 text-[11px] py-0.5"><span>${esc(change.label || change.field)}</span><span class="text-right"><span class="text-rose-600">${esc(change.oldValue || '—')}</span> → <span class="text-emerald-700 font-semibold">${esc(change.newValue || '—')}</span></span></div>`).join('')}</div>`).join('')
      : '<p class="text-xs text-gray-400 italic">No edits recorded yet.</p>';
    html += `<div class="mt-5 pt-4 border-t border-gray-100"><p class="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">🕘 Phone Edit History (${editHistory.length})</p><div class="max-h-[260px] overflow-y-auto">${editHistoryHtml}</div></div>`;

    content.innerHTML = html;
    refreshIcons();
    editData = { ...item };
  } catch (e) {
    console.error('renderDetailView error:', e);
    setHTML('detailContent', `<div class="empty-state"><i data-lucide="alert-circle"></i><p class="text-sm font-medium text-red-500">Render error</p></div>`);
    showToast('Error rendering details', 'error');
  }
}

// ================================================================
// HOLD / UNHOLD / REVERT SALE
// ================================================================
async function holdOrderFromDetail() {
  if (!detailOrderId) return;

  const { value: reason, isConfirmed } = await Swal.fire({
    title: 'Hold Order',
    text: 'Enter reason for holding this order:',
    input: 'text',
    inputPlaceholder: 'Reason...',
    showCancelButton: true,
    confirmButtonColor: '#3730a3',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Hold',
    cancelButtonText: 'Cancel'
  });

  if (!isConfirmed || !reason) return;

  try {
    const snap = await db.ref('pickups/' + detailOrderId).once('value');
    const order = snap.val();

    if (!order) {
      showToast('Order not found', 'error');
      return;
    }

    await db.ref('pickups/' + detailOrderId).update({
      status: 'on_hold',
      hold_reason: reason,
      previous_status: order.status || 'pickup'
    });

    invalidate('pickups');
    showToast('⏸️ Order put on hold', 'success');

    closeDetail();
    refreshOrderRelated();
  } catch (e) {
    showToast('Error holding order', 'error');
    console.error(e);
  }
}

async function unholdOrderFromDetail() {
  if (!detailOrderId) return;

  const confirm = await Swal.fire({
    title: 'Unhold Order?',
    text: 'This will set the order status back to its previous state.',
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#059669',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Yes, Unhold',
    cancelButtonText: 'Cancel'
  });

  if (!confirm.isConfirmed) return;

  try {
    const snap = await db.ref('pickups/' + detailOrderId).once('value');
    const order = snap.val();

    if (!order) {
      showToast('Order not found', 'error');
      return;
    }

    const previousStatus = order.previous_status || 'pickup';

    await db.ref('pickups/' + detailOrderId).update({
      status: previousStatus,
      hold_reason: null,
      previous_status: null
    });

    invalidate('pickups');
    showToast(`▶️ Order unheld. Reverted to ${previousStatus}`, 'success');

    closeDetail();
    refreshOrderRelated();
  } catch (e) {
    showToast('Error unholding order', 'error');
    console.error(e);
  }
}

async function revertSale(orderId) {
  // Guard against an event object being passed straight from an onclick handler
  const targetId = (typeof orderId === 'string' && orderId) ? orderId : detailOrderId;
  if (!targetId) return;

  const confirm = await Swal.fire({
    title: 'Revert Sale?',
    text: 'This will remove sale details and put the phone back in inventory.',
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Yes, Revert',
    cancelButtonText: 'Cancel'
  });

  if (!confirm.isConfirmed) return;

  try {
    const currentPickupSnap = await db.ref('pickups/' + targetId).once('value');
    const currentPickup = currentPickupSnap.val();
    if (!currentPickup || currentPickup.sold !== true || currentPickup.returnProcessingId) {
      showToast('This phone is no longer sold or is currently processing a return', 'error');
      return;
    }
    if (currentPickup.soldVia === 'exchange' && currentPickup.exchangeForReturnId) {
      showToast('This is an exchange hand-out. Undo it from the linked Return record so both phones stay synchronized.', 'error', 5500);
      return;
    }
    const commissionToPreserve = getPickupCommission(currentPickup, Number(currentPickup.value) || 0);
    const histSnap = await db.ref('pickups/' + targetId + '/saleHistory').once('value');
    const prevHist = histSnap.val();
    const saleHistory = Array.isArray(prevHist) ? prevHist.slice() : [];

    // Legacy sale (no history yet): capture it as a reverted entry, otherwise
    // it disappears when the live sale fields are nulled below
    if (saleHistory.length === 0) {
      const curSnap = await db.ref('pickups/' + targetId).once('value');
      const cur = curSnap.val();

      if (cur && cur.sold === true) {
        const purchase = Number(cur.value) || 0;
        const comm = getItemCommission(cur, purchase);
        const legacySalePrice = Number(cur.salePrice) || 0;

        saleHistory.push({
          saleId: 'legacy_sale_' + (cur.saleTimestamp || cur.timestamp || Date.now()),
          salePrice: legacySalePrice,
          commission: comm,
          grossProfit: cur.grossProfit !== undefined
            ? (Number(cur.grossProfit) || 0)
            : (legacySalePrice - purchase - comm),
          finalNetProfit: cur.finalNetProfit !== undefined && cur.finalNetProfit !== null
            ? Number(cur.finalNetProfit)
            : null,
          buyerName: cur.buyerName || '',
          buyerContact: cur.buyerContact || '',
          saleDate: cur.saleDate || '',
          saleTimestamp: cur.saleTimestamp || '',
          soldVia: cur.soldVia || 'admin',
          status: 'active',
          returnedVia: null,
          revertedAt: null,
          createdAt: cur.saleTimestamp ? new Date(cur.saleTimestamp).getTime() : (cur.timestamp || Date.now())
        });
      }
    }

    // Mark the last active sale as reverted — history is never deleted
    for (let i = saleHistory.length - 1; i >= 0; i--) {
      if (saleHistory[i].status === 'active') {
        saleHistory[i].status = 'reverted';
        saleHistory[i].revertedAt = Date.now();
        break;
      }
    }

    await db.ref('pickups/' + targetId).update({
      sold: false,
      salePrice: null,
      buyerName: null,
      buyerContact: null,
      saleDate: null,
      saleTimestamp: null,
      grossProfit: null,
      finalNetProfit: null,
      profit: null,
      commission: commissionToPreserve,
      // Clear any return/exchange state so a reverted phone can be sold and
      // returned normally again instead of being stuck as a phantom return
      returned: false,
      returnId: null,
      returnDate: null,
      soldVia: null,
      exchangeForReturnId: null,
      exchangeForOrderId: null,
      saleHistory: saleHistory.length ? saleHistory : null
    });

    invalidate('pickups');
    showToast('↩️ Sale reverted', 'success');

    closeDetail();
    refreshOrderRelated();
  } catch (e) {
    showToast('Error reverting sale', 'error');
    console.error(e);
  }
}

async function refreshOrderRelated() {
  invalidate('pickups', 'pending', 'deposits', 'returns', 'sales', 'outside_pickups');
  await Promise.resolve(refreshCurrentPage(true));
}

// ================================================================
// EDIT MODE
// ================================================================
function toggleEditMode() {
  if (isEditMode) return;

  isEditMode = true;

  setText('detailModalTitle', 'Edit Order');

  const actBar = $('detailActions');
  const saveBar = $('detailSaveActions');

  if (actBar) actBar.style.display = 'none';

  if (saveBar) {
    saveBar.style.setProperty('display', 'flex', 'important');
    saveBar.style.zIndex = '20';
  }

  const content = $('detailContent');
  const item = editData;

  let datetimeVal = '';

  if (item.timestamp) {
    const d = new Date(item.timestamp);
    if (!isNaN(d)) {
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const hours = String(d.getHours()).padStart(2, '0');
      const mins = String(d.getMinutes()).padStart(2, '0');
      datetimeVal = `${year}-${month}-${day}T${hours}:${mins}`;
    }
  }

  const imeiVal = item.imei || '';
  const imei2Val = item.imei2 || '';
  const imeiOver = imeiVal.length > 15;
  const imei2Over = imei2Val.length > 15;

  let html = `
    <div class="space-y-4">
      <div><label class="edit-label">Order ID (display only; Firebase record key stays fixed)</label><input type="text" id="edit-orderId" value="${esc(item.orderId || item.id || '')}" class="edit-field" maxlength="120" autocomplete="off"></div>

      <div><label class="edit-label">Status</label>
        <select id="edit-status" class="status-select">
          <option value="pickup" ${item.status === 'pickup' ? 'selected' : ''}>Pickup</option>
          <option value="rejected" ${item.status === 'rejected' ? 'selected' : ''}>Rejected</option>
          <option value="reschedule" ${item.status === 'reschedule' ? 'selected' : ''}>Pending</option>
          <option value="on_hold" ${item.status === 'on_hold' ? 'selected' : ''}>Hold</option>
        </select>
      </div>

      <div><label class="edit-label">Phone Model</label><input type="text" id="edit-model" value="${item.phoneModel || ''}" class="edit-field" placeholder="Optional"></div>

      <div><label class="edit-label">IMEI</label>
        <div class="imei-wrap">
          <input type="text" id="edit-imei" value="${item.imei || ''}" class="edit-field font-mono" maxlength="15" placeholder="15 digits max">
          <button id="imeiAllowBtn" class="imei-allow-btn ${imeiOver ? 'allowed' : ''}" onclick="toggleImeiLimit('edit-imei', 'imeiAllowBtn')">${imeiOver ? '✅ Unlimited' : 'Add more'}</button>
        </div>
      </div>

      <div><label class="edit-label">IMEI 2</label>
        <div class="imei-wrap">
          <input type="text" id="edit-imei2" value="${item.imei2 || ''}" class="edit-field font-mono" maxlength="15" placeholder="15 digits max">
          <button id="imei2AllowBtn" class="imei-allow-btn ${imei2Over ? 'allowed' : ''}" onclick="toggleImeiLimit('edit-imei2', 'imei2AllowBtn')">${imei2Over ? '✅ Unlimited' : 'Add more'}</button>
        </div>
      </div>

      <div><label class="edit-label">Purchase Price (₹)</label><input type="number" id="edit-value" value="${item.value !== undefined && item.value !== null ? item.value : ''}" class="edit-field" placeholder="Optional"></div>

      <div><label class="edit-label">Customer Name</label><input type="text" id="edit-customer" value="${item.customerName || ''}" class="edit-field" placeholder="Optional"></div>

      <div class="grid grid-cols-2 gap-2">
        <div><label class="edit-label">RAM</label><select id="edit-ram" class="edit-field">${buildOptionList(ADMIN_RAM_OPTIONS, getRam(item))}</select></div>
        <div><label class="edit-label">Storage</label><select id="edit-storage" class="edit-field">${buildOptionList(ADMIN_STORAGE_OPTIONS, getStorage(item))}</select></div>
      </div>

      <div><label class="edit-label">Network</label><select id="edit-network" class="edit-field">${buildOptionList(ADMIN_NETWORK_OPTIONS, item.networkType || '')}</select></div>

      <div><label class="edit-label">Reason</label><input type="text" id="edit-reason" value="${item.reason || ''}" class="edit-field" placeholder="Optional"></div>

      <div><label class="edit-label">Date & Time (IST)</label><input type="datetime-local" id="edit-datetime" value="${datetimeVal}" class="edit-field"></div>

      <div class="pt-3 border-t border-gray-100">
        <p class="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">📄 Documents</p>

        <div><label class="edit-label">Bill Number</label><input type="text" id="edit-billNumber" value="${item.billNumber || ''}" class="edit-field" placeholder="Optional"></div>

        <div class="mt-2">
          <label class="edit-label">Bill Images (${getDocImages(item, 'bill').length}/${ADMIN_MAX_DOC_IMAGES})</label>
          <button type="button" onclick="adminUploadDocImage('bill')" class="w-full py-2.5 rounded-lg border-2 border-dashed border-blue-300 bg-blue-50 text-blue-700 font-semibold text-sm">
            ${getDocImages(item, 'bill').length >= ADMIN_MAX_DOC_IMAGES ? '✅ Max reached' : '➕ Add Bill Image'}
          </button>
          ${getDocImages(item, 'bill').length ? `<div class="mt-2 grid grid-cols-3 gap-2">${getDocImages(item, 'bill').map((im, i) => `<div class="relative"><img loading="lazy" src="${im}" onclick="openImageViewer('${esc(im)}','Bill ${i + 1}')" class="w-full h-20 object-cover rounded-lg border cursor-zoom-in"><button type="button" onclick="adminDeleteDocImage('bill',${i})" class="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-red-600 text-white text-xs font-bold shadow-md">✕</button></div>`).join('')}</div>` : ''}
        </div>

        <div class="mt-3"><label class="edit-label">Aadhaar Number</label><input type="text" id="edit-aadhaarNumber" value="${item.aadhaarNumber || ''}" class="edit-field font-mono" placeholder="Optional" maxlength="14"></div>

        <div class="mt-2">
          <label class="edit-label">Aadhaar Images (${getDocImages(item, 'aadhaar').length}/${ADMIN_MAX_DOC_IMAGES})</label>
          <button type="button" onclick="adminUploadDocImage('aadhaar')" class="w-full py-2.5 rounded-lg border-2 border-dashed border-indigo-300 bg-indigo-50 text-indigo-700 font-semibold text-sm">
            ${getDocImages(item, 'aadhaar').length >= ADMIN_MAX_DOC_IMAGES ? '✅ Max reached' : '➕ Add Aadhaar Image'}
          </button>
          ${getDocImages(item, 'aadhaar').length ? `<div class="mt-2 grid grid-cols-3 gap-2">${getDocImages(item, 'aadhaar').map((im, i) => `<div class="relative"><img loading="lazy" src="${im}" onclick="openImageViewer('${esc(im)}','Aadhaar ${i + 1}')" class="w-full h-20 object-cover rounded-lg border cursor-zoom-in"><button type="button" onclick="adminDeleteDocImage('aadhaar',${i})" class="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-red-600 text-white text-xs font-bold shadow-md">✕</button></div>`).join('')}</div>` : ''}
        </div>
      </div>
    </div>
  `;

  if (item.sold && !isExchangeSaleArtifact(item)) {
    html += `
      <div class="border-t pt-3">
        <p class="font-bold">Sale Details</p>
        <div><label class="edit-label">Sale Price</label><input type="number" id="edit-salePrice" value="${item.salePrice || ''}" class="edit-field" placeholder="Optional"></div>
        <div><label class="edit-label">Buyer</label><input type="text" id="edit-buyer" value="${item.buyerName || ''}" class="edit-field" placeholder="Optional"></div>
        <div><label class="edit-label">Buyer Contact</label><input type="text" id="edit-buyerContact" value="${item.buyerContact || ''}" class="edit-field" placeholder="Optional"></div>
        <div><label class="edit-label">Sale Date</label><input type="date" id="edit-saleDate" value="${item.saleDate || ''}" class="edit-field"></div>
      </div>
    `;
  }

  content.innerHTML = html;
  refreshIcons();

  setTimeout(() => {
    setupImeiValidation('edit-imei', 'imeiAllowBtn');
    setupImeiValidation('edit-imei2', 'imei2AllowBtn');

    const saveBar = $('detailSaveActions');
    if (saveBar) {
      saveBar.style.setProperty('display', 'flex', 'important');
      try {
        saveBar.scrollIntoView({ behavior: 'smooth', block: 'end' });
      } catch (_) {}
    }
  }, 100);
}

function toggleImeiLimit(inputId, btnId) {
  const input = $(inputId);
  const btn = $(btnId);

  if (!input || !btn) return;

  const currentMax = input.maxLength;

  if (currentMax === -1 || currentMax === 999) {
    Swal.fire({
      title: 'Limit IMEI to 15 digits?',
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#4f46e5',
      cancelButtonColor: '#64748b',
      confirmButtonText: 'Yes, limit',
      cancelButtonText: 'Cancel'
    }).then((result) => {
      if (result.isConfirmed) {
        input.maxLength = 15;
        btn.textContent = 'Add more';
        btn.classList.remove('allowed');
        if (input.value.length > 15) input.value = input.value.slice(0, 15);
        showToast('IMEI limited to 15 digits', 'info');
      }
    });
  } else {
    Swal.fire({
      title: 'Allow more than 15 digits?',
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#059669',
      cancelButtonColor: '#64748b',
      confirmButtonText: 'Yes, allow more',
      cancelButtonText: 'Cancel'
    }).then((result) => {
      if (result.isConfirmed) {
        input.maxLength = 999;
        btn.textContent = '✅ Unlimited';
        btn.classList.add('allowed');
        showToast('IMEI limit removed', 'success');
      }
    });
  }
}

function setupImeiValidation(inputId, btnId) {
  const input = $(inputId);
  const btn = $(btnId);

  if (!input) return;

  input.addEventListener('input', function () {
    if (input.maxLength === 15 && this.value.length > 15) {
      Swal.fire({
        title: 'More than 15 digits?',
        text: 'Allow unlimited digits?',
        icon: 'question',
        showCancelButton: true,
        confirmButtonColor: '#059669',
        cancelButtonColor: '#64748b',
        confirmButtonText: 'Yes, allow more',
        cancelButtonText: 'No, keep 15'
      }).then((result) => {
        if (result.isConfirmed) {
          input.maxLength = 999;
          if (btn) {
            btn.textContent = '✅ Unlimited';
            btn.classList.add('allowed');
          }
          showToast('IMEI limit removed', 'success');
        } else {
          this.value = this.value.slice(0, 15);
          showToast('Kept at 15 digits', 'info');
        }
      });
    }
  });

  input.addEventListener('paste', function () {
    setTimeout(() => {
      if (input.maxLength === 15 && this.value.length > 15) {
        input.dispatchEvent(new Event('input'));
      }
    }, 50);
  });
}

function cancelEdit() {
  isEditMode = false;

  if (detailOrderId) {
    db.ref('pickups/' + detailOrderId).once('value').then(snap => {
      const item = snap.val();

      if (item) {
        renderDetailView(item);

        const detailActions = $('detailActions');
        const detailSaveActions = $('detailSaveActions');
        const detailEditBtn = $('detailEditBtn');

        if (detailActions) detailActions.style.display = 'flex';
        if (detailSaveActions) detailSaveActions.style.display = 'none';

        setText('detailModalTitle', 'Order Details');

        if (detailEditBtn) {
          detailEditBtn.textContent = '✏️ Edit';
          detailEditBtn.onclick = toggleEditMode;
        }

        editData = { ...item, id: detailOrderId };
      }
    });
  }
}

// ================================================================
// SAVE EDIT
// ================================================================
async function saveEdit() {
  if (!detailOrderId || !editData) { showToast('No order selected', 'error'); return; }
  const firebaseKey = String(detailOrderId);
  const orderId = getVal('edit-orderId').trim();
  const status = getVal('edit-status');
  const model = getVal('edit-model').trim();
  const imei = getVal('edit-imei').trim();
  const imei2 = getVal('edit-imei2').trim();
  const value = Number(getVal('edit-value')) || 0;
  const customer = getVal('edit-customer').trim();
  const reason = getVal('edit-reason').trim();
  const ramVal = getVal('edit-ram') || '';
  const storageVal = getVal('edit-storage') || '';
  const networkVal = getVal('edit-network') || '';
  const datetimeVal = getVal('edit-datetime');
  const salePrice = Number(getVal('edit-salePrice')) || 0;
  const buyer = getVal('edit-buyer').trim();
  const buyerContact = getVal('edit-buyerContact').trim();
  const saleDate = getVal('edit-saleDate') || '';

  if (!orderId) { showToast('Order ID required', 'error'); return; }
  if (!['pickup', 'rejected', 'reschedule', 'on_hold'].includes(status)) { showToast('Invalid status', 'error'); return; }
  if (normalizeImei(imei) && normalizeImei(imei) === normalizeImei(imei2)) {
    showToast('IMEI 1 and IMEI 2 cannot be identical', 'error'); return;
  }
  const isAlreadyOwnedPickup = editData.status === 'pickup'
    || (editData.status === 'on_hold' && editData.previous_status === 'pickup');
  if (isAlreadyOwnedPickup && !['pickup', 'on_hold'].includes(status)) {
    showToast('A completed pickup is already your inventory. Keep it as Pickup/Hold; do not change it to Rejected or Pending.', 'error', 5000);
    return;
  }
  if (editData.sold === true || editData.returned === true) {
    const validUnderlyingStatus = status === 'pickup' || (status === 'on_hold' && (editData.previous_status === 'pickup' || editData.status === 'pickup'));
    if (!validUnderlyingStatus) {
      showToast('Sold/returned pickup records must remain Pickup or Hold. Use Sale Revert/Return actions for lifecycle changes.', 'error');
      return;
    }
  }

  let chosenDate = null;
  if (datetimeVal) {
    chosenDate = new Date(datetimeVal);
    if (isNaN(chosenDate.getTime()) || chosenDate.getFullYear() < 2000) {
      showToast('Enter a valid pickup date & time', 'error'); return;
    }
  } else if (!getPickupDateYMD(editData)) {
    showToast('This record has no valid pickup date — set Date & Time before saving', 'error'); return;
  }

  const billNumberVal = getVal('edit-billNumber').trim();
  const aadhaarNumberVal = getVal('edit-aadhaarNumber').trim();
  const previousStatus = status === 'on_hold'
    ? (editData.status === 'on_hold' ? (editData.previous_status || 'pickup') : editData.status)
    : null;
  const commissionRecord = { ...editData, status, previous_status: previousStatus };
  const effectivePickupYMD = chosenDate
    ? getPickupDateYMD({ timestamp: chosenDate.toISOString() })
    : getPickupDateYMD(editData);
  if (!effectivePickupYMD) { showToast('Pickup date could not be resolved. Nothing saved.', 'error'); return; }

  try {
    // Always resolve the latest saved policy before a financial edit.
    await ensureCommissionVersions(true);
    const pickupApplies = commissionApplies(commissionRecord);
    const outside = isOutsidePickupItem(editData);
    const pickupCommission = outside ? 0 : (pickupApplies
      ? calculateCommission(value, getConfigForDate(commissionVersionsCache, effectivePickupYMD))
      : 0);
    const exchangeSale = isExchangeSaleArtifact(editData) || (editData.sold === true && editData.soldVia === 'exchange');
    const saleEventCommission = outside || exchangeSale ? 0 : pickupCommission;

    const updated = {
      orderId, status,
      phoneModel: model, imei, imei2,
      value,
      customerName: customer,
      reason,
      ram: ramVal, storage: storageVal,
      ramStorage: (ramVal && storageVal) ? `${ramVal}/${storageVal}` : (ramVal || storageVal || ''),
      networkType: networkVal,
      billNumber: billNumberVal,
      aadhaarNumber: aadhaarNumberVal,
      timestamp: chosenDate ? chosenDate.toISOString() : editData.timestamp,
      pickupDate: effectivePickupYMD,
      timestampIST: editData.timestampIST || '',
      previous_status: previousStatus,
      commission: outside ? 0 : (pickupApplies ? pickupCommission : null)
    };

    if (chosenDate) {
      const istTime = new Date(chosenDate.getTime() + 5.5 * 60 * 60 * 1000);
      const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
      let hours = istTime.getUTCHours();
      const ampm = hours >= 12 ? 'PM' : 'AM';
      hours = hours % 12 || 12;
      updated.timestampIST = `${String(istTime.getUTCDate()).padStart(2,'0')}-${months[istTime.getUTCMonth()]}-${istTime.getUTCFullYear()}, ${String(hours).padStart(2,'0')}:${String(istTime.getUTCMinutes()).padStart(2,'0')}:${String(istTime.getUTCSeconds()).padStart(2,'0')} ${ampm} IST`;
    }
    if (status === 'on_hold') updated.hold_reason = reason || editData.hold_reason || 'Manually held';
    else updated.hold_reason = null;

    let phoneOverhead = Number(editData.overheadPerPhone) || 0;
    if (editData.sold === true) {
      const effectiveSalePrice = exchangeSale ? (Number(editData.salePrice) || 0) : salePrice;
      const effectiveBuyer = exchangeSale ? (editData.buyerName || '') : buyer;
      const effectiveBuyerContact = exchangeSale ? (editData.buyerContact || '') : buyerContact;
      const effectiveSaleDate = exchangeSale ? (editData.saleDate || '') : saleDate;
      const oldGross = Number(editData.grossProfit);
      const oldFinal = Number(editData.finalNetProfit);
      const hasSnapshot = editData.grossProfit !== undefined && editData.grossProfit !== null
        && editData.finalNetProfit !== undefined && editData.finalNetProfit !== null
        && Number.isFinite(oldGross) && Number.isFinite(oldFinal);
      const hasExplicitOverhead = editData.overheadPerPhone !== undefined && editData.overheadPerPhone !== null
        && Number.isFinite(Number(editData.overheadPerPhone));
      if (!hasExplicitOverhead && hasSnapshot) phoneOverhead = oldGross - oldFinal;
      const gross = exchangeSale ? 0 : effectiveSalePrice - value - saleEventCommission;
      const finalProfit = exchangeSale ? 0 : gross - phoneOverhead;
      Object.assign(updated, {
        sold: true,
        salePrice: effectiveSalePrice,
        buyerName: effectiveBuyer,
        buyerContact: effectiveBuyerContact,
        saleDate: effectiveSaleDate,
        commission: outside ? 0 : pickupCommission,
        overheadPerPhone: phoneOverhead,
        grossProfit: gross,
        profit: gross,
        finalNetProfit: finalProfit
      });

      const history = Array.isArray(editData.saleHistory) ? editData.saleHistory.slice() : [];
      let activeIndex = -1;
      for (let i = history.length - 1; i >= 0; i--) {
        if (history[i] && history[i].status === 'active') { activeIndex = i; break; }
      }
      if (!exchangeSale) {
        const saleEntry = {
          saleId: activeIndex >= 0 ? (history[activeIndex].saleId || `sale_edit_${Date.now()}`) : `sale_edit_${Date.now()}`,
          salePrice: effectiveSalePrice, commission: saleEventCommission, grossProfit: gross, finalNetProfit: finalProfit,
          overheadPerPhone: phoneOverhead, buyerName: effectiveBuyer, buyerContact: effectiveBuyerContact, saleDate: effectiveSaleDate,
          saleTimestamp: editData.saleTimestamp || new Date().toISOString(), soldVia: editData.soldVia || 'admin',
          status: 'active', returnedVia: null, revertedAt: null,
          createdAt: activeIndex >= 0 ? (history[activeIndex].createdAt || Date.now()) : Date.now()
        };
        if (activeIndex >= 0) history[activeIndex] = { ...history[activeIndex], ...saleEntry };
        else history.push(saleEntry);
        updated.saleHistory = history;
      }
    }

    if (editData.returned === true && editData.returnId) {
      // A returned phone is back in stock, but its original sale remains in audit history.
      const returnsSnap = await db.ref('returns/' + editData.returnId).once('value');
      const ret = returnsSnap.val();
      if (ret) {
        const originalSoldVia = ret.originalSoldVia || editData.soldVia || 'admin';
        const returnIsExchange = originalSoldVia === 'exchange';
        const returnSaleCommission = outside || returnIsExchange ? 0 : pickupCommission;
        const oldReturnGross = Number(ret.originalGrossProfit);
        const oldReturnFinal = Number(ret.originalFinalNetProfit);
        const hasReturnSnapshot = ret.originalGrossProfit !== undefined && ret.originalGrossProfit !== null
          && ret.originalFinalNetProfit !== undefined && ret.originalFinalNetProfit !== null
          && Number.isFinite(oldReturnGross) && Number.isFinite(oldReturnFinal);
        const returnOverhead = hasReturnSnapshot ? oldReturnGross - oldReturnFinal : phoneOverhead;
        const returnSalePrice = Number(ret.originalSalePrice) || Number(editData.lastSalePrice) || 0;
        const returnGross = returnIsExchange ? 0 : returnSalePrice - value - returnSaleCommission;
        const returnFinal = returnIsExchange ? 0 : returnGross - returnOverhead;
        const returnPatch = {
          originalOrderId: orderId,
          originalModel: model,
          originalImei: imei,
          originalPurchaseValue: value,
          originalPickupCommission: pickupCommission,
          originalCommission: returnSaleCommission,
          originalGrossProfit: returnGross,
          originalFinalNetProfit: returnFinal
        };
        updated.returnHistory = (Array.isArray(editData.returnHistory) ? editData.returnHistory : []).map(entry =>
          entry && entry.returnId === editData.returnId && entry.status === 'active'
            ? { ...entry, commissionAtReturn: returnSaleCommission, pickupCommissionAtReturn: pickupCommission,
                grossProfitAtReturn: returnGross, finalNetProfitAtReturn: returnFinal, originalSoldVia }
            : entry);
        if (Array.isArray(editData.saleHistory)) {
          updated.saleHistory = editData.saleHistory.map(entry => entry && entry.returnedVia === editData.returnId && entry.status === 'returned'
            ? { ...entry, commission: returnSaleCommission, grossProfit: returnGross, finalNetProfit: returnFinal }
            : entry);
        }
        updated._linkedReturnPatch = returnPatch;
      }
    }

    const changes = [];
    const addChange = (field, label, before, after, currency = false) => {
      const oldValue = before === undefined || before === null ? '' : String(before).trim();
      const newValue = after === undefined || after === null ? '' : String(after).trim();
      if (oldValue === newValue) return;
      changes.push({ field, label,
        oldValue: currency ? formatINR(Number(before) || 0) : (oldValue || '—'),
        newValue: currency ? formatINR(Number(after) || 0) : (newValue || '—') });
    };
    addChange('orderId','Order ID',editData.orderId || firebaseKey,orderId);
    addChange('status','Status',editData.status,status);
    addChange('phoneModel','Phone Model',editData.phoneModel,model);
    addChange('imei','IMEI',editData.imei,imei);
    addChange('imei2','IMEI 2',editData.imei2,imei2);
    addChange('value','Purchase Price',editData.value,value,true);
    addChange('customerName','Customer Name',editData.customerName,customer);
    addChange('reason','Reason',editData.reason,reason);
    addChange('ram','RAM',getRam(editData),ramVal);
    addChange('storage','Storage',getStorage(editData),storageVal);
    addChange('networkType','Network',editData.networkType,networkVal);
    addChange('billNumber','Bill Number',editData.billNumber,billNumberVal);
    addChange('aadhaarNumber','Aadhaar Number',editData.aadhaarNumber,aadhaarNumberVal);
    if (chosenDate) addChange('timestamp','Pickup Date & Time',editData.timestampIST || editData.timestamp,updated.timestampIST || updated.timestamp);
    addChange('commission','Pickup Commission',editData.commission,pickupCommission,true);
    if (editData.sold && !exchangeSale) {
      addChange('salePrice','Sale Price',editData.salePrice,salePrice,true);
      addChange('buyerName','Buyer Name',editData.buyerName,buyer);
      addChange('buyerContact','Buyer Contact',editData.buyerContact,buyerContact);
      addChange('saleDate','Sale Date',editData.saleDate,saleDate);
      addChange('grossProfit','Gross Profit',editData.grossProfit,updated.grossProfit,true);
      addChange('finalNetProfit','Final Net Profit',editData.finalNetProfit,updated.finalNetProfit,true);
    }

    const confirm = await Swal.fire({
      title: 'Save Changes?',
      html: `<div class="text-left text-sm"><p>Firebase record key <b>${esc(firebaseKey)}</b> will remain unchanged.</p><p>Only the display Order ID and the edited fields will change.</p></div>`,
      icon: 'question', showCancelButton: true,
      confirmButtonColor: '#4f46e5', cancelButtonColor: '#64748b',
      confirmButtonText: 'Yes, Save', cancelButtonText: 'Cancel'
    });
    if (!confirm.isConfirmed) return;

    if (normalizeImei(imei) && normalizeImei(imei) === normalizeImei(imei2)) {
      showToast('IMEI 1 and IMEI 2 cannot be identical', 'error'); return;
    }
    const outsideKey = editData.outsidePickupKey || (outside ? firebaseKey : null);
    const duplicateImei = await findDuplicateImei([imei, imei2], firebaseKey, outsideKey);
    if (duplicateImei) {
      showToast('IMEI already exists in ' + (duplicateImei.source === 'pickups' ? 'inventory' : 'outside pickups'), 'error'); return;
    }
    const duplicateOrderId = await findDuplicateOrderId(orderId, firebaseKey, outsideKey);
    if (duplicateOrderId) {
      showToast('This Order ID already exists in ' + duplicateOrderId.source, 'error'); return;
    }

    const linkedReturnData = await db.ref('returns').once('value');
    const allReturnRecords = linkedReturnData.val() || {};
    const linkedUpdates = {};
    for (const [rid, r] of Object.entries(allReturnRecords)) {
      if (!r) continue;
      if (String(r.originalPickupId || '') === firebaseKey) {
        linkedUpdates[`returns/${rid}/originalOrderId`] = orderId;
        linkedUpdates[`returns/${rid}/originalModel`] = model || '—';
        linkedUpdates[`returns/${rid}/originalImei`] = imei || '—';
        if (updated._linkedReturnPatch && rid === editData.returnId) {
          Object.entries(updated._linkedReturnPatch).forEach(([k,v]) => { linkedUpdates[`returns/${rid}/${k}`] = v; });
        }
        if (r.exchangePickupId) {
          linkedUpdates[`pickups/${r.exchangePickupId}/exchangeForOrderId`] = orderId;
          linkedUpdates[`pickups/${r.exchangePickupId}/buyerName`] = 'Exchange for ' + orderId;
          const exItem = (await db.ref('pickups/' + r.exchangePickupId).once('value')).val();
          if (exItem && Array.isArray(exItem.saleHistory)) {
            linkedUpdates[`pickups/${r.exchangePickupId}/saleHistory`] = exItem.saleHistory.map(entry =>
              entry && entry.status === 'active' && entry.soldVia === 'exchange' && entry.returnedVia == null
                ? { ...entry, buyerName: 'Exchange for ' + orderId } : entry);
          }
        }
      }
      if (String(r.exchangePickupId || '') === firebaseKey) {
        linkedUpdates[`returns/${rid}/exchangeOrderId`] = orderId;
        linkedUpdates[`returns/${rid}/exchangeModel`] = model || '—';
        linkedUpdates[`returns/${rid}/exchangeImei`] = imei || '—';
        const originalPhone = await db.ref('pickups/' + r.originalPickupId).once('value');
        const originalItem = originalPhone.val();
        if (originalItem && Array.isArray(originalItem.returnHistory)) {
          linkedUpdates[`pickups/${r.originalPickupId}/returnHistory`] = originalItem.returnHistory.map(entry =>
            entry && entry.returnId === rid
              ? { ...entry, exchangeOrderId: orderId, exchangeModel: model || '—', exchangeImei: imei || '—' }
              : entry);
        }
      }
    }
    delete updated._linkedReturnPatch;

    const pickupRef = db.ref('pickups/' + firebaseKey);
    const transactionResult = await pickupRef.transaction(current => {
      if (current === null) return current;
      if (!current) return;
      if (current.returnProcessingId || current.sold !== editData.sold || current.returned !== editData.returned
          || Number(current.value || 0) !== Number(editData.value || 0)
          || String(current.timestamp || '') !== String(editData.timestamp || '')
          || String(current.imei || '') !== String(editData.imei || '')) return;
      const next = { ...current, ...updated };
      if (changes.length > 0) {
        const prior = Array.isArray(current.editHistory) ? current.editHistory : [];
        const now = new Date();
        const shifted = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
        const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        let hours = shifted.getUTCHours();
        const ampm = hours >= 12 ? 'PM' : 'AM';
        hours = hours % 12 || 12;
        const stamp = `${String(shifted.getUTCDate()).padStart(2,'0')}-${months[shifted.getUTCMonth()]}-${shifted.getUTCFullYear()}, ${String(hours).padStart(2,'0')}:${String(shifted.getUTCMinutes()).padStart(2,'0')}:${String(shifted.getUTCSeconds()).padStart(2,'0')} ${ampm} IST`;
        next.editHistory = prior.concat([{ editId: 'edit_' + Date.now() + '_' + Math.random().toString(36).slice(2,6), editedAt: now.toISOString(), editedAtIST: stamp, editedBy: 'Admin', changes }]);
      }
      return next;
    });
    if (!transactionResult.committed) throw new Error('Order changed or was deleted before save completed');

    const mirrorUpdates = {};
    if (outside && outsideKey) {
      ['orderId','status','phoneModel','imei','imei2','value','customerName','reason','ram','storage','ramStorage','networkType','billNumber','aadhaarNumber','timestamp','pickupDate','timestampIST','commission'].forEach(key => {
        if (updated[key] !== undefined) mirrorUpdates[`outside_pickups/${outsideKey}/${key}`] = updated[key];
      });
    }
    Object.assign(mirrorUpdates, linkedUpdates);
    if (Object.keys(mirrorUpdates).length) await db.ref().update(mirrorUpdates);

    invalidate('pickups','pending','deposits','returns','sales','outside_pickups');
    showToast('✅ Updated — linked records and financials synchronized', 'success');
    isEditMode = false;
    const snap = await db.ref('pickups/' + firebaseKey).once('value');
    const item = snap.val();
    if (item) {
      renderDetailView(item);
      const detailActions = $('detailActions');
      const detailSaveActions = $('detailSaveActions');
      const detailEditBtn = $('detailEditBtn');
      if (detailActions) detailActions.style.display = 'flex';
      if (detailSaveActions) detailSaveActions.style.display = 'none';
      setText('detailModalTitle','Order Details');
      if (detailEditBtn) { detailEditBtn.textContent = '✏️ Edit'; detailEditBtn.onclick = toggleEditMode; }
      editData = { ...item, id: firebaseKey };
    }
    await refreshOrderRelated();
  } catch (e) {
    console.error('Save edit error:', e);
    showToast(e.message && e.message.includes('changed or was deleted') ? e.message : 'Error updating. If the main record saved, refresh and verify linked records.', 'error', 5000);
  }
}

// ================================================================
// DELETE ORDER
// ================================================================
async function deleteOrder(orderId) {
  const result = await Swal.fire({
    title: 'Delete Order?',
    text: 'The pickup and its linked return record will be deleted. If it has an exchange, the outgoing phone is restored only when it has not been sold again.',
    icon: 'warning', showCancelButton: true,
    confirmButtonColor: '#dc2626', cancelButtonColor: '#64748b',
    confirmButtonText: 'Yes, delete', cancelButtonText: 'Cancel'
  });
  if (!result.isConfirmed) return;

  try {
    const [snap, returnsSnap] = await Promise.all([
      db.ref('pickups/' + orderId).once('value'),
      db.ref('returns').once('value')
    ]);
    const item = snap.val();
    const allReturnRecords = returnsSnap.val() || {};
    const priorReturnIds = Object.entries(allReturnRecords)
      .filter(([rid, ret]) => ret && String(ret.originalPickupId || '') === String(orderId)
        && String(rid) !== String(item && item.returnId || ''))
      .map(([rid]) => rid);
    if (priorReturnIds.length) {
      showToast('This pickup has earlier return-cycle records. Keep the phone record so its return history is not orphaned.', 'error', 6000);
      return;
    }

    // A phone currently handed out as somebody else's exchange is not safe to delete.
    const dependentReturn = Object.entries(allReturnRecords).find(([rid, ret]) =>
      ret && String(ret.exchangePickupId || '') === String(orderId)
      && String(ret.originalPickupId || '') !== String(orderId)
      && ret.returnType === 'exchange'
      && item && item.sold === true
      && item.soldVia === 'exchange'
      && item.exchangeForReturnId === rid
    );
    if (dependentReturn) {
      showToast('This phone is currently linked to Return ' + dependentReturn[0] + '. Revert/delete that return first.', 'error', 5500);
      return;
    }

    let linkedReturn = null;
    let exchangeRestore = null;
    if (item && item.returnId) {
      linkedReturn = allReturnRecords[item.returnId] || null;
      if (linkedReturn && linkedReturn.returnType === 'exchange' && linkedReturn.exchangePickupId) {
        const exSnap = await db.ref('pickups/' + linkedReturn.exchangePickupId).once('value');
        const exData = exSnap.val();
        if (!exData) {
          showToast('Linked exchange phone is missing. Order cannot be safely deleted.', 'error', 5500);
          return;
        }
        const stillLinkedToThisReturn = exData.soldVia === 'exchange'
          && exData.exchangeForReturnId === item.returnId
          && Number(exData.salePrice) === 0;
        if (exData.sold === true && !stillLinkedToThisReturn) {
          showToast('The exchange phone has been sold again or changed. Revert its later sale before deleting this order.', 'error', 6000);
          return;
        }
        if (stillLinkedToThisReturn) {
          exchangeRestore = {
            ...exData,
            ...buildExchangeRestorePatch(linkedReturn, exData, getPickupCommission(exData))
          };
        }
      }
    }

    const updates = {
      [`pickups/${orderId}`]: null,
      [`pending/${orderId}`]: null
    };
    if (item && item.returnId) updates[`returns/${item.returnId}`] = null;
    if (exchangeRestore && linkedReturn.exchangePickupId) {
      updates[`pickups/${linkedReturn.exchangePickupId}`] = exchangeRestore;
    }
    const outsideKey = item && (item.outsidePickupKey || item.orderId || orderId);
    if (item && isOutsidePickupItem(item) && outsideKey) updates[`outside_pickups/${outsideKey}`] = null;

    // One atomic multi-path write; do not delete documents before the database commit.
    await db.ref().update(updates);

    // Best-effort storage cleanup after the data commit; image cleanup failure
    // must not make the phone record partially deleted.
    if (item) {
      const allImages = [...getDocImages(item, 'bill'), ...getDocImages(item, 'aadhaar')];
      for (const url of allImages) {
        try { await _deleteImageFromStorageAdmin(url); }
        catch (imageErr) { console.warn('Deleted order image cleanup failed:', imageErr); }
      }
    }

    invalidate('pickups', 'pending', 'returns', 'outside_pickups');
    showToast('🗑️ Deleted', 'success');
    closeDetail();
    await refreshOrderRelated();
  } catch (e) {
    showToast('Error deleting. Refresh and verify the order before retrying.', 'error', 5000);
    console.error(e);
  }
}

function deleteOrderFromDetail() {
  if (detailOrderId) deleteOrder(detailOrderId);
}

function closeDetail() {
  const modal = $('detailModal');
  if (modal) modal.style.display = 'none';

  detailOrderId = null;
  isEditMode = false;

  const detailActions = $('detailActions');
  const detailSaveActions = $('detailSaveActions');

  if (detailActions) detailActions.style.display = 'flex';
  if (detailSaveActions) detailSaveActions.style.display = 'none';
}

// ================================================================
// EXPORT ORDERS CSV
// ================================================================
function exportCSV() {
  if (!allOrders.length) {
    showToast('No data', 'error');
    return;
  }

  const headers = ['Order ID', 'Status', 'Model', 'RAM/Storage', 'Network', 'IMEI', 'IMEI2', 'Value', 'Customer', 'Reason', 'Time (IST)', 'Agent'];

  const rows = allOrders.map(item => [
    item.orderId || item.id || '',
    item.status || '',
    item.phoneModel || '',
    getRamStorageText(item) || '',
    item.networkType || '',
    item.imei || '',
    item.imei2 || '',
    item.value !== undefined ? item.value : '',
    item.customerName || '',
    item.reason || '',
    item.timestampIST || item.timestamp || '',
    item.agent || ''
  ]);

  let csv = '\uFEFF' + headers.join(',') + '\n';

  rows.forEach(row => {
    csv += row.map(val => `"${String(val).replace(/"/g, '""')}"`).join(',') + '\n';
  });

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `flipkart_orders_${getLocalYMD()}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(link.href);

  showToast('📥 Exported', 'success');
}

// ================================================================
// DEPOSITS
// ================================================================

// ---------- Deposit helpers ----------
function getDepositAddedOn(item) {
  if (!item || !item.timestamp) return '';
  const d = new Date(item.timestamp);
  if (isNaN(d)) return '';
  return getLocalYMD(d);
}

// Default sort → Transaction Date (newest first), tie-break by Added-On (newest first)
function depositSortByTransactionDateDesc(a, b) {
  const da = a.date || '';
  const db = b.date || '';
  if (da !== db) return db.localeCompare(da); // ISO date compare → correct for day/month/year
  return (b.timestamp || 0) - (a.timestamp || 0);
}

// Added-On sort → chronological ascending (oldest added-on first), tie-break oldest first
function depositSortByAddedOnAsc(a, b) {
  const aa = getDepositAddedOn(a);
  const bb = getDepositAddedOn(b);
  if (aa !== bb) return aa.localeCompare(bb);
  return (a.timestamp || 0) - (b.timestamp || 0);
}

// Dynamically inject "Added On" filter inputs next to the existing Transaction Date filter,
// plus a small style block for the backdated indicator. This avoids touching HTML/CSS files.
function injectDepositFilterInputs() {
  if ($('depositAddedFrom')) return;
  const anchor = $('depositDateFrom');
  if (!anchor || !anchor.parentElement) return;

  const parent = anchor.parentElement;

  const wrap = document.createElement('div');
  wrap.id = 'depositAddedFilterWrap';
  wrap.style.cssText = 'display:inline-flex; align-items:center; gap:6px; margin-left:10px; flex-wrap:wrap;';

  wrap.innerHTML = `
    <label style="font-size:11px;font-weight:700;color:#64748b;">Added On:</label>
    <input type="date" id="depositAddedFrom" style="padding:6px 8px;border:1px solid #e2e8f0;border-radius:8px;font-size:12px;" />
    <span style="color:#94a3b8;font-size:11px;">→</span>
    <input type="date" id="depositAddedTo" style="padding:6px 8px;border:1px solid #e2e8f0;border-radius:8px;font-size:12px;" />
    <button type="button" onclick="applyDepositAddedFilter()" style="padding:6px 10px;border-radius:8px;background:#4f46e5;color:#fff;font-size:11px;font-weight:600;border:none;cursor:pointer;">Apply</button>
    <button type="button" onclick="clearDepositAddedFilter()" style="padding:6px 10px;border-radius:8px;background:#f1f5f9;color:#334155;font-size:11px;font-weight:600;border:none;cursor:pointer;">Clear</button>
  `;
  parent.appendChild(wrap);

  if (!$('depositBackdatedStyle')) {
    const style = document.createElement('style');
    style.id = 'depositBackdatedStyle';
    style.textContent = `
      .deposit-row-backdated {
        background: linear-gradient(90deg, #fef3c7 0%, #fffbeb 45%, transparent 100%);
      }
      .deposit-row-backdated:hover {
        background: linear-gradient(90deg, #fde68a 0%, #fef3c7 45%, #f8fafc 100%);
      }
      .deposit-backdated-badge {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        margin-left: 6px;
        padding: 1px 6px;
        border-radius: 6px;
        font-size: 9px;
        font-weight: 700;
        background: #fef3c7;
        color: #92400e;
        border: 1px solid #fde68a;
        vertical-align: middle;
        white-space: nowrap;
      }
    `;
    document.head.appendChild(style);
  }
}

// ---------- Load / filter / sort ----------
async function loadDeposits(force = false) {
  try {
    injectDepositFilterInputs();

    const data = await getData('deposits', force);

    allDeposits = Object.entries(data).map(([id, item]) => ({ id, ...item }));
    // Default chronological order: transaction date newest → oldest
    allDeposits.sort(depositSortByTransactionDateDesc);

    applyDepositFilters();
    updateDepositStats();
  } catch (e) {
    console.error('Load deposits error:', e);
    showToast('Error loading deposits', 'error');
  }
}

function applyDepositFilters() {
  let filtered = [...allDeposits];

  const dateFrom  = getVal('depositDateFrom');   // Transaction Date From
  const dateTo    = getVal('depositDateTo');     // Transaction Date To
  const addedFrom = getVal('depositAddedFrom');  // Added-On From
  const addedTo   = getVal('depositAddedTo');    // Added-On To

  // Filter by Transaction Date
  if (dateFrom) filtered = filtered.filter(item => item.date && item.date >= dateFrom);
  if (dateTo)   filtered = filtered.filter(item => item.date && item.date <= dateTo);

  // Filter by Added-On Date (derived from item.timestamp)
  if (addedFrom) filtered = filtered.filter(item => {
    const ao = getDepositAddedOn(item);
    return ao && ao >= addedFrom;
  });
  if (addedTo) filtered = filtered.filter(item => {
    const ao = getDepositAddedOn(item);
    return ao && ao <= addedTo;
  });

  // Sorting:
  //   • If Added-On filter is active → sort by Added-On ASC (chronological, oldest first)
  //   • Otherwise → sort by Transaction Date DESC (newest first, default)
  const filterByAddedOn = Boolean(addedFrom || addedTo);

  if (filterByAddedOn) {
    filtered.sort(depositSortByAddedOnAsc);
  } else {
    filtered.sort(depositSortByTransactionDateDesc);
  }

  filteredDeposits = filtered;
  depositCurrentPage = 1;
  renderDepositsTable();
}

function applyDepositDateFilter() {
  applyDepositFilters();
}

function applyDepositAddedFilter() {
  applyDepositFilters();
  showToast('Filtered by Added-On date', 'info');
}

function clearDepositDateFilter() {
  setVal('depositDateFrom', '');
  setVal('depositDateTo', '');
  applyDepositFilters();
  showToast('Transaction date filters cleared', 'info');
}

function clearDepositAddedFilter() {
  setVal('depositAddedFrom', '');
  setVal('depositAddedTo', '');
  applyDepositFilters();
  showToast('Added-On date filters cleared', 'info');
}

async function updateDepositStats() {
  let total = 0;

  allDeposits.forEach(d => {
    total += Number(d && d.amount) || 0;
  });

  setText('depositTotal', formatINR(total));
  setText('depositCount', allDeposits.length);
  setText('depositCountDisplay', allDeposits.length + ' entries');
  setText('depositsBadge', allDeposits.length);

  let stockValue = 0;
  let totalCommission = 0;

  const [pickups, outsidePickups] = await Promise.all([
    getData('pickups', false),
    getData('outside_pickups', false)
  ]);
  await ensureCommissionVersions(false);
  knownOutsidePickupIds = new Set(Object.keys(outsidePickups || {}));

  Object.entries(pickups || {}).forEach(([pickupId, item]) => {
    if (item && commissionApplies(item) && !isOutsidePickupItem({ ...item, id: pickupId })) {
      // Sold phones remain part of Deposit Stock Value until the phone leaves
      // the pickup inventory ledger; selling alone must not remove this cost.
      stockValue += Number(item.value) || 0;
      // Sale-neutral: sold / exchange-sold phones keep their pickup commission
      totalCommission += getPickupCommission(item);
    }
  });

  const balance = total - stockValue - totalCommission;

  setText('depositStockValue', formatINR(stockValue));
  setText('depositBalance', formatINR(balance));
  setText('depositCommission', formatINR(totalCommission));
}


function setDepositFilter(filter) {
  if (filter !== 'all') return;
  document.querySelectorAll('#page-deposits [data-filter]').forEach(button => {
    button.classList.toggle('active', button.dataset.filter === 'all');
  });
  ['depositDateFrom', 'depositDateTo', 'depositAddedFrom', 'depositAddedTo'].forEach(id => setVal(id, ''));
  applyDepositFilters();
}

function closeRejectModal() {
  const modal = $('rejectModal');
  if (modal) modal.style.display = 'none';
}

// ---------- Table rendering ----------
function renderDepositsTable() {
  const tbody = $('depositsTableBody');
  if (!tbody) return;

  const total = filteredDeposits.length;
  const totalPages = Math.ceil(total / depositPageSize) || 1;
  if (depositCurrentPage > totalPages) depositCurrentPage = totalPages;

  const start = (depositCurrentPage - 1) * depositPageSize;
  const end = Math.min(start + depositPageSize, total);
  const pageItems = filteredDeposits.slice(start, end);

  setText('depositCountDisplay', total + ' entries');
  setText('depositPageInfo', `${depositCurrentPage} / ${totalPages}`);

  const prevBtn = $('prevDepositPageBtn');
  const nextBtn = $('nextDepositPageBtn');

  if (prevBtn) prevBtn.disabled = depositCurrentPage <= 1;
  if (nextBtn) nextBtn.disabled = depositCurrentPage >= totalPages;

  if (!pageItems.length) {
    tbody.innerHTML = `<tr><td colspan="6"><div class="empty-state"><i data-lucide="inbox"></i><p class="text-sm font-medium">No deposits found</p></div></td></tr>`;
    refreshIcons();
    return;
  }

  let html = '';

  pageItems.forEach((item, idx) => {
    const num = start + idx + 1;
    const addedOn = getDepositAddedOn(item);
    const addedDisplay = item.timestamp ? new Date(item.timestamp).toLocaleString() : '—';

    // Backdated if the transaction date is earlier than the date it was added.
    // (i.e. user added the entry today/on a later day, but the transaction itself is older.)
    const isBackdated = Boolean(item.date && addedOn && addedOn > item.date);

    const rowClass = isBackdated
      ? 'order-row border-b border-gray-50 deposit-row-backdated'
      : 'order-row border-b border-gray-50';

    const backdatedBadge = isBackdated
      ? `<span class="deposit-backdated-badge" title="Transaction date: ${item.date} · Added on: ${addedOn}">🕓 Backdated</span>`
      : '';

    html += `
      <tr class="${rowClass}">
        <td class="py-2 sm:py-3 px-2 sm:px-4 text-gray-400 font-mono text-[10px] sm:text-xs">${num}</td>
        <td class="py-2 sm:py-3 px-2 sm:px-4 font-bold text-green-600 text-xs sm:text-sm">${formatINR(item.amount || 0)}</td>
        <td class="py-2 sm:py-3 px-2 sm:px-4 text-gray-600 text-[11px] sm:text-sm">
          <div class="line-clamp-2">${item.description || '—'} ${backdatedBadge}</div>
        </td>
        <td class="py-2 sm:py-3 px-2 sm:px-4 hidden sm:table-cell text-xs text-gray-500">
          <div class="font-semibold text-gray-700">${item.date || '—'}</div>
          ${addedOn ? `<div class="text-[10px] text-gray-400 mt-0.5">Added: ${addedOn}</div>` : ''}
        </td>
        <td class="py-2 sm:py-3 px-2 sm:px-4 hidden md:table-cell text-xs text-gray-400">${addedDisplay}</td>
        <td class="py-2 sm:py-3 px-2 sm:px-4">
          <button onclick="deleteDeposit('${item.id}')" class="btn-action delete" title="Delete"><i data-lucide="trash-2"></i></button>
        </td>
      </tr>
    `;
  });

  tbody.innerHTML = html;
  refreshIcons();
}

function prevDepositPage() {
  if (depositCurrentPage > 1) {
    depositCurrentPage--;
    renderDepositsTable();
  }
}

function nextDepositPage() {
  const totalPages = Math.ceil(filteredDeposits.length / depositPageSize);

  if (depositCurrentPage < totalPages) {
    depositCurrentPage++;
    renderDepositsTable();
  }
}

// ---------- Add / delete / export ----------
function submitDeposit(e) {
  e.preventDefault();

  const amount = parseFloat(getVal('depositAmount'));
  const date = getVal('depositDate') || getLocalYMD();
  const description = getVal('depositDescription').trim();

  if (!amount || amount <= 0) {
    showToast('Please enter a valid amount', 'error');
    return;
  }

  Swal.fire({
    title: 'Add Deposit?',
    text: `Amount: ${formatINR(amount)} | Date: ${date}`,
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#059669',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Yes, Add',
    cancelButtonText: 'Cancel'
  }).then(async (result) => {
    if (!result.isConfirmed) return;

    try {
      const newRef = db.ref('deposits').push();

      await newRef.set({
        amount,
        date,
        description: description || '',
        timestamp: Date.now()   // Added-On timestamp
      });

      invalidate('deposits');
      showToast('✅ Deposit added successfully!', 'success');

      setVal('depositAmount', '');
      setVal('depositDescription', '');
      setVal('depositDate', getLocalYMD());

      loadDeposits(true);
      loadDashboard(true);
    } catch (e) {
      console.error('Add deposit error:', e);
      showToast('Error adding deposit', 'error');
    }
  });
}

async function deleteDeposit(depositId) {
  const confirm = await Swal.fire({
    title: 'Delete Deposit?',
    text: 'This action cannot be undone.',
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Delete',
    cancelButtonText: 'Cancel'
  });

  if (!confirm.isConfirmed) return;

  try {
    await db.ref('deposits/' + depositId).remove();

    invalidate('deposits');
    showToast('🗑️ Deposit deleted', 'success');

    loadDeposits(true);
    loadDashboard(true);
  } catch (e) {
    showToast('Error deleting deposit', 'error');
    console.error(e);
  }
}

function exportDepositsCSV() {
  if (!filteredDeposits.length) {
    showToast('No deposits to export', 'error');
    return;
  }

  const headers = ['Amount', 'Description', 'Transaction Date', 'Added On', 'Added Timestamp'];

  const rows = filteredDeposits.map(item => [
    item.amount || 0,
    item.description || '—',
    item.date || '—',
    getDepositAddedOn(item) || '—',
    item.timestamp ? new Date(item.timestamp).toLocaleString() : '—'
  ]);

  let csv = '\uFEFF' + headers.join(',') + '\n';

  rows.forEach(row => {
    csv += row.map(val => `"${String(val).replace(/"/g, '""')}"`).join(',') + '\n';
  });

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `deposits_${getLocalYMD()}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(link.href);

  showToast('📥 Deposits CSV exported', 'success');
}

function refreshDeposits() {
  loadDeposits(true);
  showToast('🔄 Deposits refreshed', 'info');
}
// ================================================================
// AGENTS
// ================================================================
async function loadAgents(force = false) {
  try {
    const data = await getData('users', force);

    agentsList = Object.entries(data).map(([username, item]) => {
      if (!item.role) item.role = 'agent';
      return { username, ...item };
    });

    agentsList.sort((a, b) => (a.name || '').localeCompare(b.name || ''));

    renderAgentsTable();
    setText('agentsBadge', agentsList.filter(u => u.role === 'agent' && u.is_active !== false).length);

    loadAgentsForFilter(force);
  } catch (e) {
    console.error(e);
    showToast('Error loading agents', 'error');
  }
}

function renderAgentsTable() {
  const tbody = $('agentsTableBody');
  if (!tbody) return;

  if (!agentsList.length) {
    tbody.innerHTML = `<tr><td colspan="11"><div class="empty-state"><i data-lucide="inbox"></i><p class="text-sm font-medium">No users</p></div></td></tr>`;
    refreshIcons();
    return;
  }

  let html = '';

  agentsList.forEach((item, idx) => {
    const pw = item.password || '****';
    const showPw = passwordVisible[item.username] || false;
    const pwDisplay = showPw ? pw : '••••••••';

    const salary = item.role === 'agent' ? (item.salary || 0) : '—';
    const pickupInc = item.role === 'agent' ? (item.pickup_incentive || 0) : '—';
    const rejectInc = item.role === 'agent' ? (item.reject_incentive || 0) : '—';

    const roleDisplay = item.role === 'admin' ? '<span class="admin-tag">Admin</span>' : 'Agent';
    const isAgent = item.role === 'agent';
    const isActive = item.is_active !== false;

    const statusBadge = isActive
      ? '<span class="badge-status pickup" style="font-size:10px;">✅ Active</span>'
      : '<span class="badge-status rejected" style="font-size:10px;">🚫 Left</span>';

    const leaveBtn = isActive
      ? `<button onclick="leaveAgent('${item.username}')" class="btn-action delete" title="Mark as Left"><i data-lucide="user-x"></i></button>`
      : `<button onclick="reactivateAgent('${item.username}')" class="btn-action approve" title="Reactivate"><i data-lucide="user-check"></i></button>`;

    const promoteBtn = isAgent
      ? `<button onclick="promoteToAdmin('${item.username}')" class="btn-action promote" title="Promote to Admin"><i data-lucide="user-cog"></i></button>`
      : '';

    const hasAccess = item.sales_access === true;
    const btnClass = hasAccess ? 'btn-action approve' : 'btn-action hold';
    const icon = hasAccess ? 'shield-check' : 'shield-off';
    const title = hasAccess ? 'Revoke Sales Manager access' : 'Grant Sales Manager access';
    const label = hasAccess ? 'Sales ✓' : 'Sales ✗';
    const salesAccessBtn = `<button onclick="toggleSalesAccess('${item.username}', ${hasAccess})" class="${btnClass}" title="${title}" style="font-size:11px;padding:6px 10px;"><i data-lucide="${icon}"></i> ${label}</button>`;

    html += `
      <tr class="user-row border-b border-gray-50">
        <td class="py-3 px-4 text-gray-400 font-mono text-xs">${idx + 1}</td>
        <td class="py-3 px-4 font-medium text-gray-800">${item.name || '—'}</td>
        <td class="py-3 px-4 font-mono text-sm text-gray-700">${item.username}</td>
        <td class="py-3 px-4 hidden sm:table-cell">${roleDisplay}</td>
        <td class="py-3 px-4 hidden sm:table-cell">${statusBadge}</td>
        <td class="py-3 px-4 hidden sm:table-cell font-bold">${typeof salary === 'number' ? formatINR(salary) : salary}</td>
        <td class="py-3 px-4 hidden md:table-cell">${typeof pickupInc === 'number' ? formatINR(pickupInc) : pickupInc}</td>
        <td class="py-3 px-4 hidden lg:table-cell">${typeof rejectInc === 'number' ? formatINR(rejectInc) : rejectInc}</td>
        <td class="py-3 px-4 hidden sm:table-cell text-gray-600">${item.mobile || '—'}</td>
        <td class="py-3 px-4 font-mono"><span class="pw-hidden">${pwDisplay}</span><button onclick="togglePassword('${item.username}')" class="btn-action show ml-1"><i data-lucide="${showPw ? 'eye-off' : 'eye'}"></i></button></td>
        <td class="py-3 px-4">
          <div class="promote-btn-wrap">
            ${leaveBtn}
            ${promoteBtn}
            ${salesAccessBtn}
            <button onclick="viewAgentActivity('${item.username}')" class="btn-action activity"><i data-lucide="activity"></i></button>
            <button onclick="showChangePasswordModal('${item.username}')" class="btn-action edit"><i data-lucide="key"></i></button>
            <button onclick="forceLogout('${item.username}')" class="btn-action logout"><i data-lucide="log-out"></i></button>
            <button onclick="deleteAgent('${item.username}')" class="btn-action delete"><i data-lucide="trash-2"></i></button>
          </div>
        </td>
      </tr>
    `;
  });

  tbody.innerHTML = html;
  setText('agentsCount', agentsList.length + ' users');
  refreshIcons();
}

async function toggleSalesAccess(username, currentAccess) {
  const isGranted = currentAccess === true;
  const action = isGranted ? 'Revoke' : 'Grant';

  const confirm = await Swal.fire({
    title: `${action} Sales Access?`,
    html: `
      <div class="text-left text-sm space-y-2">
        <p class="text-gray-600">Agent: <strong>${username}</strong></p>
        <p class="text-gray-600">
          ${isGranted
            ? 'Revoking will immediately block this agent from logging into the <strong>Sales Manager</strong> app. Their Rider Portal login will still work normally.'
            : 'Granting will allow this agent to log into the <strong>Sales Manager</strong> app using their existing Rider Portal username/password.'}
        </p>
        ${isGranted ? '<p class="text-xs text-rose-600 font-semibold mt-2">⚠️ The agent will be logged out of Sales Manager on next action.</p>' : ''}
      </div>
    `,
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: isGranted ? '#dc2626' : '#059669',
    cancelButtonColor: '#64748b',
    confirmButtonText: `Yes, ${action}`,
    cancelButtonText: 'Cancel'
  });

  if (!confirm.isConfirmed) return;

  try {
    await db.ref('users/' + username).update({
      sales_access: !isGranted
    });

    invalidate('users');
    showToast(`✅ Sales access ${isGranted ? 'revoked' : 'granted'} for ${username}`, 'success');

    loadAgents(true);
  } catch (e) {
    console.error('Sales access toggle error:', e);
    showToast('Failed to update sales access', 'error');
  }
}

async function leaveAgent(username) {
  const { value: reason, isConfirmed } = await Swal.fire({
    title: `Agent "${username}" ko leave karna?`,
    text: 'Is agent ne job chhod di hai. Account block ho jayega.',
    input: 'text',
    inputPlaceholder: 'Reason (optional)',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Yes, Leave',
    cancelButtonText: 'Cancel'
  });

  if (!isConfirmed) return;

  try {
    const today = getLocalYMD();

    await db.ref('users/' + username).update({
      is_active: false,
      left_date: today,
      left_reason: reason || 'Left the job'
    });

    invalidate('users');
    showToast(`✅ ${username} marked as left.`, 'success');

    loadAgents(true);
    loadDashboard(true);
    loadAttendance(true);
    loadSalaryData(true);

    await db.ref('users/' + username + '/forceLogout').set(true);

    setTimeout(() => {
      db.ref('users/' + username + '/forceLogout').remove().catch(() => {});
    }, 3000);
  } catch (e) {
    showToast('Error', 'error');
    console.error(e);
  }
}

async function reactivateAgent(username) {
  const confirm = await Swal.fire({
    title: `Reactivate "${username}"?`,
    text: 'Agent ka account dobara active ho jayega.',
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#059669',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Yes, Reactivate',
    cancelButtonText: 'Cancel'
  });

  if (!confirm.isConfirmed) return;

  try {
    await db.ref('users/' + username).update({
      is_active: true,
      left_date: null,
      left_reason: null
    });

    invalidate('users');
    showToast(`✅ ${username} reactivated.`, 'success');

    loadAgents(true);
    loadDashboard(true);
    loadAttendance(true);
    loadSalaryData(true);
  } catch (e) {
    showToast('Error', 'error');
    console.error(e);
  }
}

async function promoteToAdmin(username) {
  const confirm = await Swal.fire({
    title: `Promote "${username}" to Admin?`,
    text: 'This will remove salary/incentive fields.',
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#5b21b6',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Promote',
    cancelButtonText: 'Cancel'
  });

  if (!confirm.isConfirmed) return;

  try {
    await db.ref('users/' + username).update({
      role: 'admin',
      salary: null,
      pickup_incentive: null,
      reject_incentive: null,
      is_active: true
    });

    invalidate('users');
    showToast(`✅ ${username} is now an admin`, 'success');

    loadAgents(true);
    loadDashboard(true);
  } catch (e) {
    showToast('Error promoting user', 'error');
    console.error(e);
  }
}

async function forceLogout(username) {
  const result = await Swal.fire({
    title: `Force Logout "${username}"?`,
    text: 'Immediately log out the user.',
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Yes',
    cancelButtonText: 'Cancel'
  });

  if (!result.isConfirmed) return;

  try {
    await db.ref('users/' + username + '/forceLogout').set(true);
    showToast('✅ Force logout sent', 'success');
  } catch (e) {
    showToast('Error', 'error');
    console.error(e);
  }
}

function togglePassword(username) {
  passwordVisible[username] = !passwordVisible[username];
  renderAgentsTable();
}

async function deleteAgent(username) {
  const result = await Swal.fire({
    title: 'Delete User?',
    text: `Delete "${username}"?`,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Yes',
    cancelButtonText: 'Cancel'
  });

  if (!result.isConfirmed) return;

  try {
    await db.ref('users/' + username).remove();

    invalidate('users');
    showToast('✅ Deleted', 'success');

    loadAgents(true);
  } catch (e) {
    showToast('Error', 'error');
    console.error(e);
  }
}

function registerAgent(e) {
  e.preventDefault();

  const name = getVal('regName').trim();
  const username = getVal('regUsername').trim().toLowerCase();
  const password = getVal('regPassword').trim();
  const mobile = getVal('regMobile').trim();
  const aadhar = getVal('regAadhar').trim();
  const alternate = getVal('regAlternate').trim();

  const roleEl = document.querySelector('input[name="regRole"]:checked');
  const role = roleEl ? roleEl.value : 'agent';

  const salary = parseFloat(getVal('regSalary').trim()) || 0;
  const pickupIncentive = parseFloat(getVal('regPickupIncentive').trim()) || 0;
  const rejectIncentive = parseFloat(getVal('regRejectIncentive').trim()) || 0;

  const errorEl = $('agentError');
  const successEl = $('agentSuccess');

  if (errorEl) errorEl.style.display = 'none';
  if (successEl) successEl.style.display = 'none';

  if (!name || !username || !password || !mobile) {
    if (errorEl) {
      errorEl.textContent = 'Please fill Name, Username, Password, and Mobile.';
      errorEl.style.display = 'block';
    }
    return;
  }

  if (username.length < 3 || password.length < 4 || mobile.length < 10) {
    if (errorEl) {
      errorEl.textContent = 'Username (3+), Password (4+), Mobile (10 digits).';
      errorEl.style.display = 'block';
    }
    return;
  }

  if (role === 'agent' && (!salary || !pickupIncentive || !rejectIncentive)) {
    if (errorEl) {
      errorEl.textContent = 'For Agent, Salary, Pickup Incentive and Reject Incentive are required.';
      errorEl.style.display = 'block';
    }
    return;
  }

  const userData = {
    name,
    username,
    password,
    aadhar: aadhar || '',
    mobile,
    alternate: alternate || '',
    role,
    createdAt: Date.now(),
    joinDate: getLocalYMD(),
    is_active: true
  };

  if (role === 'agent') {
    userData.salary = salary;
    userData.pickup_incentive = pickupIncentive;
    userData.reject_incentive = rejectIncentive;
  }

  db.ref('users/' + username).once('value').then(snap => {
    if (snap.exists()) {
      if (errorEl) {
        errorEl.textContent = 'Username taken.';
        errorEl.style.display = 'block';
      }
      return;
    }

    return db.ref('users/' + username).set(userData);
  }).then(() => {
    if (successEl) {
      successEl.textContent = '✅ User registered!';
      successEl.style.display = 'block';
    }

    setVal('regName', '');
    setVal('regUsername', '');
    setVal('regPassword', '');
    setVal('regMobile', '');
    setVal('regAadhar', '');
    setVal('regAlternate', '');
    setVal('regSalary', '');
    setVal('regPickupIncentive', '');
    setVal('regRejectIncentive', '');

    invalidate('users');
    loadAgents(true);

    setTimeout(() => {
      if (successEl) successEl.style.display = 'none';
    }, 5000);
  }).catch(err => {
    console.error(err);
    if (errorEl) {
      errorEl.textContent = 'Something went wrong.';
      errorEl.style.display = 'block';
    }
  });
}

function toggleAdminFields() {
  const roleEl = document.querySelector('input[name="regRole"]:checked');
  const role = roleEl ? roleEl.value : 'agent';
  const agentFields = $('agentFields');

  if (role === 'admin') {
    if (agentFields) agentFields.style.display = 'none';

    $('regSalary')?.removeAttribute('required');
    $('regPickupIncentive')?.removeAttribute('required');
    $('regRejectIncentive')?.removeAttribute('required');
  } else {
    if (agentFields) agentFields.style.display = 'grid';

    $('regSalary')?.setAttribute('required', '');
    $('regPickupIncentive')?.setAttribute('required', '');
    $('regRejectIncentive')?.setAttribute('required', '');
  }
}

function showChangePasswordModal(username) {
  Swal.fire({
    title: `Change Password for "${username}"`,
    html: `<input type="password" id="newPassword" class="swal2-input" placeholder="New password" minlength="4"><input type="password" id="confirmPassword" class="swal2-input" placeholder="Confirm" minlength="4">`,
    showCancelButton: true,
    confirmButtonText: 'Update',
    cancelButtonText: 'Cancel',
    confirmButtonColor: '#4f46e5',
    preConfirm: () => {
      const newPw = $('newPassword')?.value;
      const confirmPw = $('confirmPassword')?.value;

      if (!newPw || newPw.length < 4) {
        Swal.showValidationMessage('Min 4 chars');
        return false;
      }

      if (newPw !== confirmPw) {
        Swal.showValidationMessage('No match');
        return false;
      }

      return newPw;
    }
  }).then(async (result) => {
    if (result.isConfirmed) {
      try {
        await db.ref('users/' + username + '/password').set(result.value);

        invalidate('users');
        showToast('✅ Password updated', 'success');

        loadAgents(true);
      } catch (e) {
        showToast('Error', 'error');
        console.error(e);
      }
    }
  });
}

// ================================================================
// DATE ACTIVITIES — per-activity incentive override
// ----------------------------------------------------------------
// Admin can open this from the Salary page. It lists all pickup /
// approved-reject activities for a selected date, and lets the admin
// override the incentive amount for any individual activity.
//
// Override is stored as:
//     pickups/{orderId}/pickup_incentive_override
//     pickups/{orderId}/reject_incentive_override
//
// Agent's default pickup_incentive / reject_incentive are never touched.
// ================================================================

async function promptDateActivities() {
  const defaultDate = getVal('salaryDate') || getLocalYMD();

  const { value: dateVal, isConfirmed } = await Swal.fire({
    title: '📅 View Activities For Date',
    html: `
      <div class="text-left text-sm space-y-2">
        <p class="text-gray-600 text-xs">Select a date to view all pickup &amp; approved-reject activities:</p>
        <input type="date" id="dateActivitiesPicker" class="swal2-input" value="${defaultDate}" />
        <p class="text-[11px] text-gray-500 mt-1">You can adjust the incentive for individual activities on this date. Only that activity changes — the agent's default stays the same.</p>
      </div>
    `,
    showCancelButton: true,
    confirmButtonText: '📅 View Activities',
    confirmButtonColor: '#4f46e5',
    cancelButtonColor: '#64748b',
    preConfirm: () => {
      const v = document.getElementById('dateActivitiesPicker').value;
      if (!v) { Swal.showValidationMessage('Select a date'); return false; }
      return v;
    }
  });

  if (!isConfirmed || !dateVal) return;
  openDateActivitiesModal(dateVal);
}

async function openDateActivitiesModal(dateVal) {
  if (!dateVal) dateVal = currentActivitiesDate || getVal('salaryDate') || getLocalYMD();
  currentActivitiesDate = dateVal;

  try {
    const [pickups, users] = await Promise.all([
      getData('pickups', true),
      getData('users', true)
    ]);

    const activities = [];

    Object.entries(pickups).forEach(([id, ord]) => {
      if (!ord || !ord.timestamp) return;
      if (getLocalYMD(new Date(ord.timestamp)) !== dateVal) return;

      const isPickup = ord.status === 'pickup';
      const isApprovedReject = ord.status === 'rejected' && Boolean(ord.incentive_approved);

      if (!isPickup && !isApprovedReject) return;

      const type = isPickup ? 'pickup' : 'reject';
      const agentUser = users[ord.agent] || {};
      const defaultField = type === 'pickup' ? 'pickup_incentive' : 'reject_incentive';
      const overrideField = type === 'pickup' ? 'pickup_incentive_override' : 'reject_incentive_override';

      const defaultInc = Number(agentUser[defaultField]) || 0;
      const hasOv = ord[overrideField] !== undefined && ord[overrideField] !== null && ord[overrideField] !== '';
      const currentInc = hasOv ? (Number(ord[overrideField]) || 0) : defaultInc;

      activities.push({
        id,
        orderId: ord.orderId || id,
        agent: ord.agent || '',
        agentName: agentUser.name || ord.agent || '',
        phoneModel: ord.phoneModel || '',
        type,
        defaultInc,
        currentInc,
        hasOverride: hasOv,
        timestamp: ord.timestamp || 0,
        timestampIST: ord.timestampIST || ''
      });
    });

    activities.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

    let rows = '';

    if (!activities.length) {
      rows = `
        <tr>
          <td colspan="6" class="text-center py-10 text-gray-400">
            <div class="text-sm font-semibold text-gray-500">No pickup or approved-reject activities</div>
            <div class="text-xs text-gray-400 mt-1">on ${dateVal}</div>
          </td>
        </tr>
      `;
    } else {
      activities.forEach((a, i) => {
        const typeBadge = a.type === 'pickup'
          ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-green-100 text-green-800">📦 PICKUP</span>'
          : '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">❌ REJECT</span>';

        const customIndicator = a.hasOverride
          ? '<span class="ml-1 text-[9px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 font-bold">CUSTOM</span>'
          : '';

        const resetBtn = a.hasOverride
          ? `<button onclick="resetActivityIncentive('${a.id}', '${a.type}')" class="px-2 py-1 rounded text-[10px] font-bold bg-gray-100 text-gray-700 border border-gray-200 hover:bg-gray-200" title="Reset to agent default">↩️</button>`
          : '';

        rows += `
          <tr class="border-b border-gray-100 hover:bg-gray-50 text-xs">
            <td class="py-2 px-2 text-gray-400 font-mono">${i + 1}</td>
            <td class="py-2 px-2">
              <div class="font-mono font-bold text-gray-800 text-[11px]">${esc(a.orderId)}</div>
              <div class="text-[10px] text-gray-400">${esc(a.phoneModel || '—')}</div>
            </td>
            <td class="py-2 px-2">
              <div class="font-semibold text-gray-700 text-[11px]">${esc(a.agentName)}</div>
              <div class="text-[10px] text-gray-400 font-mono">${esc(a.agent)}</div>
              ${a.timestampIST ? `<div class="text-[9px] text-gray-400">${esc(a.timestampIST)}</div>` : ''}
            </td>
            <td class="py-2 px-2">${typeBadge}</td>
            <td class="py-2 px-2 text-right font-bold text-gray-600">${formatINR(a.defaultInc)}</td>
            <td class="py-2 px-2">
              <div class="flex items-center gap-1 flex-nowrap">
                <input type="number" id="incInput_${a.id}" value="${a.currentInc}" min="0" step="1"
                  class="w-20 px-2 py-1 border-2 border-gray-200 rounded text-xs font-bold text-indigo-700 outline-none focus:border-indigo-500" />
                ${customIndicator}
                <button onclick="saveActivityIncentive('${a.id}', '${a.type}')" class="px-2 py-1 rounded text-[10px] font-bold bg-emerald-500 text-white hover:bg-emerald-600" title="Save">💾</button>
                ${resetBtn}
              </div>
            </td>
          </tr>
        `;
      });
    }

    const totalDefaults = activities.reduce((s, a) => s + a.defaultInc, 0);
    const totalCurrent = activities.reduce((s, a) => s + a.currentInc, 0);
    const changedCount = activities.filter(a => a.hasOverride).length;

    await Swal.fire({
      title: `📅 Activities for ${dateVal}`,
      width: '1050px',
      html: `
        <div class="text-left font-sans">
          <div class="bg-blue-50 border border-blue-200 rounded-xl p-3 mb-4 text-xs">
            <p class="font-bold text-blue-900 mb-1">💡 How it works</p>
            <p class="text-gray-700">Each activity uses the agent's default incentive. Override a specific activity by entering a new amount and clicking <strong>💾 Save</strong>. Only that activity changes — the agent's default and other activities stay the same. Use <strong>↩️ Reset</strong> to revert to the default.</p>
          </div>

          <div class="flex items-center justify-between mb-3 flex-wrap gap-2 text-xs">
            <span class="text-gray-500">Total activities: <strong>${activities.length}</strong>
              ${changedCount ? ` · Changed: <strong class="text-indigo-600">${changedCount}</strong>` : ''}
            </span>
            <span class="text-gray-500">
              Default: <strong>${formatINR(totalDefaults)}</strong>
              ${totalCurrent !== totalDefaults ? ` · Applied: <strong class="text-indigo-600">${formatINR(totalCurrent)}</strong>` : ''}
            </span>
          </div>

          <div class="max-h-[520px] overflow-y-auto border border-gray-200 rounded-xl">
            <table class="w-full text-left">
              <thead class="bg-gray-50 border-b border-gray-200 text-gray-600 text-[10px] uppercase font-bold sticky top-0">
                <tr>
                  <th class="py-2 px-2">#</th>
                  <th class="py-2 px-2">Order</th>
                  <th class="py-2 px-2">Agent / Time</th>
                  <th class="py-2 px-2">Type</th>
                  <th class="py-2 px-2 text-right">Default</th>
                  <th class="py-2 px-2">Applied Incentive</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </div>
      `,
      showConfirmButton: false,
      showCloseButton: true
    });
  } catch (e) {
    console.error(e);
    showToast('Failed to load activities', 'error');
  }
}

async function saveActivityIncentive(orderId, type) {
  const inputEl = document.getElementById('incInput_' + orderId);
  if (!inputEl) return;

  const val = parseFloat(inputEl.value);
  if (isNaN(val) || val < 0) {
    showToast('Enter a valid amount (≥ 0)', 'error');
    return;
  }

  const overrideField = type === 'pickup' ? 'pickup_incentive_override' : 'reject_incentive_override';
  const defaultField = type === 'pickup' ? 'pickup_incentive' : 'reject_incentive';

  try {
    const snap = await db.ref('pickups/' + orderId).once('value');
    const ord = snap.val();
    if (!ord) { showToast('Order not found', 'error'); return; }

    const users = await getData('users', false);
    const agentUser = users[ord.agent] || {};
    const defaultVal = Number(agentUser[defaultField]) || 0;

    if (val === defaultVal) {
      // Same as default → remove override so it stays clean
      await db.ref('pickups/' + orderId + '/' + overrideField).remove();
      showToast(`↩️ Reset to default ${formatINR(defaultVal)}`, 'info');
    } else {
      await db.ref('pickups/' + orderId).update({ [overrideField]: val });
      showToast(`✅ Applied ${formatINR(val)} to this activity`, 'success');
    }

    invalidate('pickups');

    // Refresh the modal with updated values + recalc salary if on salary page
    setTimeout(() => openDateActivitiesModal(currentActivitiesDate), 300);
    if (currentPageView === 'salary') loadSalaryData(true);
  } catch (e) {
    console.error(e);
    showToast('Failed to save', 'error');
  }
}

async function resetActivityIncentive(orderId, type) {
  const overrideField = type === 'pickup' ? 'pickup_incentive_override' : 'reject_incentive_override';

  try {
    await db.ref('pickups/' + orderId + '/' + overrideField).remove();
    invalidate('pickups');
    showToast('↩️ Reset to agent default', 'info');
    setTimeout(() => openDateActivitiesModal(currentActivitiesDate), 300);
    if (currentPageView === 'salary') loadSalaryData(true);
  } catch (e) {
    console.error(e);
    showToast('Failed to reset', 'error');
  }
}

// ================================================================
// AGENT ACTIVITY
// ================================================================
function viewAgentActivity(username) {
  const today = getLocalYMD();
  viewAgentActivityWithPeriod(username, { mode: 'today', date: today });
}

async function viewAgentActivityWithPeriod(username, period) {
  const modal = $('activityModal');
  const content = $('activityContent');
  const title = $('activityModalTitle');

  if (!modal || !content) return;

  if (title) title.textContent = `Activity: ${username}`;

  modal.style.display = 'flex';
  content.innerHTML = `<div class="text-center py-8"><span class="spinner-sm"></span> Loading...</div>`;

  let filterFn;
  let periodLabel = '';

  if (period.mode === 'today') {
    const today = getLocalYMD();
    filterFn = (ts) => ts && getLocalYMD(new Date(ts)) === today;
    periodLabel = 'Today';
  } else if (period.mode === 'monthly') {
    const year = period.year;
    const month = period.month;

    filterFn = (ts) => {
      if (!ts) return false;
      const d = new Date(ts);
      return d.getFullYear() === year && (d.getMonth() + 1) === month;
    };

    periodLabel = `${String(month).padStart(2, '0')}-${year}`;
  } else if (period.mode === 'date') {
    const date = period.date;
    filterFn = (ts) => ts && getLocalYMD(new Date(ts)) === date;
    periodLabel = date;
  } else if (period.mode === 'current_cycle') {
    const startD = period.cycleStart || '2020-01-01';
    const endD = period.cycleEnd || getLocalYMD();
    filterFn = (ts) => {
      if (!ts) return false;
      const ds = getLocalYMD(new Date(ts));
      return ds >= startD && ds <= endD;
    };
    periodLabel = `${startD} → ${endD}`;
  } else {
    filterFn = () => true;
    periodLabel = 'All Time';
  }

  try {
    const data = await getData('pickups', false);

    const orders = Object.entries(data)
      .filter(([_, item]) => item.agent === username && filterFn(item.timestamp))
      .map(([id, item]) => ({ id, ...item }));

    orders.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

    let pickupCount = 0;
    let rejectCount = 0;
    let rescheduleCount = 0;
    const totalOrders = orders.length;

    orders.forEach(item => {
      if (item.status === 'pickup') pickupCount++;
      else if (item.status === 'rejected') rejectCount++;
      else if (item.status === 'reschedule') rescheduleCount++;
    });

    let allPickup = 0;
    let allReject = 0;
    let allReschedule = 0;
    let allTotal = 0;

    Object.values(data).forEach(item => {
      if (filterFn(item.timestamp)) {
        allTotal++;

        if (item.status === 'pickup') allPickup++;
        else if (item.status === 'rejected') allReject++;
        else if (item.status === 'reschedule') allReschedule++;
      }
    });

    let html = `
      <div class="mb-4">
        <p class="text-sm text-gray-500">Period: <strong>${periodLabel}</strong></p>

        <div class="activity-stats" style="display:flex;gap:12px;flex-wrap:wrap;margin-top:8px;">
          <div class="stat-box" style="background:#f8fafc;padding:8px 14px;border-radius:8px;border:1px solid #e2e8f0;"><div class="num text-green-600" style="font-size:18px;font-weight:700;">${pickupCount}</div><div class="label" style="font-size:10px;color:#94a3b8;">${username} Pickups</div></div>
          <div class="stat-box" style="background:#f8fafc;padding:8px 14px;border-radius:8px;border:1px solid #e2e8f0;"><div class="num text-red-600" style="font-size:18px;font-weight:700;">${rejectCount}</div><div class="label" style="font-size:10px;color:#94a3b8;">${username} Rejects</div></div>
          <div class="stat-box" style="background:#f8fafc;padding:8px 14px;border-radius:8px;border:1px solid #e2e8f0;"><div class="num text-amber-600" style="font-size:18px;font-weight:700;">${rescheduleCount}</div><div class="label" style="font-size:10px;color:#94a3b8;">${username} Pending</div></div>
          <div class="stat-box" style="background:#f8fafc;padding:8px 14px;border-radius:8px;border:1px solid #e2e8f0;"><div class="num text-blue-600" style="font-size:18px;font-weight:700;">${totalOrders}</div><div class="label" style="font-size:10px;color:#94a3b8;">${username} Total</div></div>
        </div>

        <div class="activity-stats" style="display:flex;gap:12px;flex-wrap:wrap;margin-top:8px;">
          <div class="stat-box" style="background:#f8fafc;padding:8px 14px;border-radius:8px;border:1px solid #e2e8f0;"><div class="num text-green-600" style="font-size:18px;font-weight:700;">${allPickup}</div><div class="label" style="font-size:10px;color:#94a3b8;">All Agents Pickups</div></div>
          <div class="stat-box" style="background:#f8fafc;padding:8px 14px;border-radius:8px;border:1px solid #e2e8f0;"><div class="num text-red-600" style="font-size:18px;font-weight:700;">${allReject}</div><div class="label" style="font-size:10px;color:#94a3b8;">All Agents Rejects</div></div>
          <div class="stat-box" style="background:#f8fafc;padding:8px 14px;border-radius:8px;border:1px solid #e2e8f0;"><div class="num text-amber-600" style="font-size:18px;font-weight:700;">${allReschedule}</div><div class="label" style="font-size:10px;color:#94a3b8;">All Agents Pending</div></div>
          <div class="stat-box" style="background:#f8fafc;padding:8px 14px;border-radius:8px;border:1px solid #e2e8f0;"><div class="num text-blue-600" style="font-size:18px;font-weight:700;">${allTotal}</div><div class="label" style="font-size:10px;color:#94a3b8;">All Agents Total</div></div>
        </div>
      </div>
    `;

    if (!orders.length) {
      html += `<div class="empty-state"><i data-lucide="inbox"></i><p class="text-sm font-medium">No activity for this period</p></div>`;
      content.innerHTML = html;
      refreshIcons();
      return;
    }

    html += `<div class="space-y-2">`;

    orders.forEach(item => {
      let rejectActions = '';

      if (item.status === 'rejected') {
        const approved = Boolean(item.incentive_approved);
        const statusText = approved ? '✅ Approved' : '⏳ Pending';
        const approvalTime = item.incentive_approved_at ? new Date(item.incentive_approved_at).toLocaleString() : '—';

        rejectActions = `
          <span class="text-xs font-bold ${approved ? 'text-green-600' : 'text-amber-600'}">${statusText}</span>
          ${!approved
            ? `<button onclick="toggleRejectApproval('${item.id}', true)" class="btn-action approve text-xs py-0.5 px-2"><i data-lucide="check-circle"></i></button>`
            : `<button onclick="toggleRejectApproval('${item.id}', false)" class="btn-action delete text-xs py-0.5 px-2"><i data-lucide="x-circle"></i></button>`
          }
          ${approved ? `<span class="text-[10px] text-gray-400" title="Approved at ${approvalTime}">⏱️ ${approvalTime}</span>` : ''}
        `;
      }

      html += `
        <div class="activity-item flex items-center justify-between py-2 px-3 rounded-xl hover:bg-gray-50 cursor-pointer" onclick="viewOrder('${item.id}')">
          <div class="flex items-center gap-3">
            <span class="badge-status ${getStatusClass(item)}">${getStatusDisplay(item)}</span>
            <span class="font-mono font-bold text-gray-700 text-sm">${item.orderId || item.id}</span>
            <span class="text-xs text-gray-400 hidden sm:inline">${item.phoneModel || '—'}</span>
            <span class="text-xs text-gray-400 hidden md:inline">${item.value !== undefined ? formatINR(item.value) : '—'}</span>
          </div>
          <div class="flex items-center gap-2">
            ${rejectActions}
            <span class="text-[10px] text-gray-400">${item.timestampIST || item.timestamp || ''}</span>
          </div>
        </div>
      `;
    });

    html += `</div>`;

    content.innerHTML = html;
    refreshIcons();
  } catch (e) {
    content.innerHTML = `<div class="empty-state"><i data-lucide="alert-circle"></i><p class="text-sm font-medium text-red-500">Error</p></div>`;
    showToast('Error', 'error');
  }
}

function closeActivityModal() {
  const modal = $('activityModal');
  if (modal) modal.style.display = 'none';
}

// ================================================================
// ATTENDANCE & OTP MANAGEMENT SYSTEM
// ================================================================
function getActiveAgents(users) {
  return Object.fromEntries(
    Object.entries(users || {}).filter(([_, u]) => {
      const role = (u.role || 'agent').toLowerCase();
      const isActive = u.is_active !== false && u.status !== 'inactive' && u.active !== false;
      return role === 'agent' && isActive;
    })
  );
}

async function generateOTPs() {
  const users = await getData('users', true);
  const dateInput = $('attendanceDate');
  const targetDate = (dateInput && dateInput.value) ? dateInput.value : getLocalYMD();

  const activeAgents = getActiveAgents(users);
  const agentKeys = Object.keys(activeAgents);

  if (!agentKeys.length) {
    showToast('No active agents found to generate OTP.', 'warning');
    return;
  }

  const confirm = await Swal.fire({
    title: 'Generate Daily OTPs?',
    text: `Generate 6-digit attendance OTP for ${agentKeys.length} active agents for ${targetDate}?`,
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#059669',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Yes, Generate',
    cancelButtonText: 'Cancel'
  });

  if (!confirm.isConfirmed) return;

  try {
    const updates = {};
    const expiresAt = new Date().setHours(23, 59, 59, 999);

    for (const uname of agentKeys) {
      const otp = String(Math.floor(100000 + Math.random() * 900000));
      updates[`daily_otp/${targetDate}/${uname}`] = {
        otp,
        generated_at: Date.now(),
        expires_at: expiresAt,
        used: false,
        valid_date: targetDate
      };
      updates[`otp/${uname}`] = {
        otp,
        date: targetDate,
        expiresAt,
        used: false,
        createdBy: 'admin'
      };
    }

    await db.ref().update(updates);
    showToast(`✅ Generated OTPs for ${agentKeys.length} active agents`, 'success');
    loadAttendance(true);
  } catch (e) {
    showToast('Error generating OTPs', 'error');
    console.error(e);
  }
}

async function openOtpGeneratorModal(username) {
  const dateInput = $('attendanceDate');
  const targetDate = (dateInput && dateInput.value) ? dateInput.value : getLocalYMD();

  const snap = await db.ref(`daily_otp/${targetDate}/${username}`).once('value');
  const otpData = snap.val();
  const currentOtp = otpData ? otpData.otp : 'Not Generated';

  const { value: action } = await Swal.fire({
    title: `OTP: ${username}`,
    html: `
      <div class="text-left text-sm space-y-2 py-2">
        <p class="text-gray-600">Date: <strong>${targetDate}</strong></p>
        <div class="p-3 bg-gray-50 border border-gray-200 rounded-xl text-center">
          <span class="text-xs text-gray-500 uppercase font-semibold">Today's OTP</span>
          <div class="text-2xl font-mono font-bold text-indigo-600 mt-1">${currentOtp}</div>
        </div>
      </div>
    `,
    showDenyButton: true,
    showCancelButton: true,
    confirmButtonText: '📋 Copy OTP',
    denyButtonText: '🔄 Regenerate OTP',
    cancelButtonText: 'Close',
    confirmButtonColor: '#4f46e5',
    denyButtonColor: '#059669'
  });

  if (action) {
    if (currentOtp && currentOtp !== 'Not Generated') {
      navigator.clipboard.writeText(currentOtp);
      showToast('OTP copied to clipboard!', 'success');
    } else {
      showToast('Generate OTP first', 'info');
    }
  } else if (action === false) {
    await generateSingleAgentOtp(username, targetDate);
  }
}

async function generateSingleAgentOtp(username, targetDate) {
  const newOtp = String(Math.floor(100000 + Math.random() * 900000));
  const expiresAt = new Date().setHours(23, 59, 59, 999);

  try {
    const updates = {};
    updates[`daily_otp/${targetDate}/${username}`] = {
      otp: newOtp,
      generated_at: Date.now(),
      expires_at: expiresAt,
      used: false,
      valid_date: targetDate
    };
    updates[`otp/${username}`] = {
      otp: newOtp,
      date: targetDate,
      expiresAt,
      used: false,
      createdBy: 'admin'
    };
    await db.ref().update(updates);
    showToast(`✅ New OTP: ${newOtp}`, 'success');
    loadAttendance(true);
  } catch (e) {
    console.error(e);
    showToast('Failed to regenerate OTP', 'error');
  }
}

async function loadAttendance(force = false) {
  const dateInput = $('attendanceDate');
  if (dateInput && !dateInput.value) {
    dateInput.value = getLocalYMD();
  }
  const date = dateInput ? dateInput.value : getLocalYMD();
  const container = $('attendanceList');
  if (!container) return;

  container.innerHTML = `<div class="text-center py-6"><span class="spinner-sm"></span> Loading attendance...</div>`;

  try {
    const [users, allAttendance, otpSnap] = await Promise.all([
      getData('users', force),
      getData('attendance', force),
      db.ref('daily_otp/' + date).once('value')
    ]);

    const otps = otpSnap.val() || {};
    const agents = getActiveAgents(users);
    const activeCount = Object.keys(agents).length;

    if (!activeCount) {
      container.innerHTML = `<div class="empty-state p-6 text-center text-gray-500 font-medium">No active agents found.</div>`;
      return;
    }

    let presentCount = 0;
    let absentCount = 0;
    let halfDayCount = 0;
    let unmarkedCount = 0;

    let itemsHtml = '';

    for (const [uname, uData] of Object.entries(agents)) {
      const att = (allAttendance[uname] && allAttendance[uname][date]) || {};
      const otpData = otps[uname] || {};
      const otp = otpData.otp || '—';

      const status = att.status || 'unmarked';
      const isBlocked = att.blocked === true || uData.is_blocked === true;
      const isHalf = att.half_day === true;
      const isMarked = status === 'present' || status === 'absent';

      let badge = '<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-gray-100 text-gray-600">Not Marked</span>';

      if (status === 'present') {
        if (isHalf) {
          halfDayCount++;
          badge = '<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">🌗 Half Day</span>';
        } else {
          presentCount++;
          badge = '<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">✅ Present</span>';
        }
      } else if (status === 'absent') {
        absentCount++;
        badge = isBlocked
          ? '<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-100 text-rose-800">🚫 Blocked</span>'
          : '<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-50 text-rose-700">❌ Absent</span>';
      } else {
        unmarkedCount++;
      }

      const unmarkBtn = isMarked
        ? `<button onclick="setAgentAttendanceStatus('${uname}', '${date}', 'unmarked', false)" title="Unmark attendance" class="px-2 py-1 text-xs rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-100 font-semibold">
             ⚪ Unmark
           </button>`
        : '';

      itemsHtml += `
        <div class="glass rounded-xl p-4 border border-gray-100 flex flex-wrap items-center justify-between gap-3 hover:shadow-sm transition">
          <div>
            <div class="flex items-center gap-2">
              <span class="font-bold text-gray-800 text-sm hover:text-indigo-600 cursor-pointer" onclick="viewAttendanceHistory('${uname}')">${uData.name || uname}</span>
              <span class="text-xs text-gray-400 font-mono">(${uname})</span>
            </div>
            <div class="flex items-center gap-3 mt-1 text-xs text-gray-500">
              <span>OTP: <strong class="text-indigo-600 font-mono cursor-pointer" onclick="openOtpGeneratorModal('${uname}')">${otp}</strong></span>
              ${att.timestamp ? `<span>• Marked: ${new Date(att.timestamp).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}</span>` : ''}
              ${att.reason ? `<span class="text-rose-600 font-medium">• ${att.reason}</span>` : ''}
            </div>
          </div>

          <div class="flex items-center gap-2 flex-wrap">
            <div>${badge}</div>

            <div class="flex items-center gap-1.5 ml-2 flex-wrap">
              <button onclick="setAgentAttendanceStatus('${uname}', '${date}', 'present', false)" title="Mark Present" class="px-2 py-1 text-xs rounded-lg border border-emerald-300 text-emerald-700 hover:bg-emerald-50 font-semibold">
                Present
              </button>
              <button onclick="setAgentAttendanceStatus('${uname}', '${date}', 'present', true)" title="Mark Half Day" class="px-2 py-1 text-xs rounded-lg border border-amber-300 text-amber-700 hover:bg-amber-50 font-semibold">
                Half Day
              </button>
              <button onclick="setAgentAttendanceStatus('${uname}', '${date}', 'absent', false)" title="Mark Absent" class="px-2 py-1 text-xs rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 font-semibold">
                Absent
              </button>
              ${unmarkBtn}
              <button onclick="openOtpGeneratorModal('${uname}')" title="Manage OTP" class="px-2 py-1 text-xs rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold">
                🔑 OTP
              </button>
            </div>
          </div>
        </div>
      `;
    }

    const summaryBanner = `
      <div class="grid grid-cols-5 gap-3 mb-4 text-center">
        <div class="p-3 bg-blue-50 border border-blue-100 rounded-xl">
          <div class="text-xs text-blue-600 font-semibold">Active Agents</div>
          <div class="text-xl font-bold text-blue-800">${activeCount}</div>
        </div>
        <div class="p-3 bg-emerald-50 border border-emerald-100 rounded-xl">
          <div class="text-xs text-emerald-600 font-semibold">Present</div>
          <div class="text-xl font-bold text-emerald-800">${presentCount}</div>
        </div>
        <div class="p-3 bg-amber-50 border border-amber-100 rounded-xl">
          <div class="text-xs text-amber-600 font-semibold">Half Day</div>
          <div class="text-xl font-bold text-amber-800">${halfDayCount}</div>
        </div>
        <div class="p-3 bg-rose-50 border border-rose-100 rounded-xl">
          <div class="text-xs text-rose-600 font-semibold">Absent</div>
          <div class="text-xl font-bold text-rose-800">${absentCount}</div>
        </div>
        <div class="p-3 bg-gray-50 border border-gray-200 rounded-xl">
          <div class="text-xs text-gray-600 font-semibold">Unmarked</div>
          <div class="text-xl font-bold text-gray-700">${unmarkedCount}</div>
        </div>
      </div>
    `;

    container.innerHTML = summaryBanner + `<div class="space-y-2.5">${itemsHtml}</div>`;
    refreshIcons();
  } catch (e) {
    console.error(e);
    container.innerHTML = `<div class="p-4 text-center text-rose-500 font-medium">Failed to load attendance records.</div>`;
  }
}

async function setAgentAttendanceStatus(username, date, status, isHalfDay = false) {
  try {
    if (status === 'unmarked') {
      await db.ref(`attendance/${username}/${date}`).remove();

      await db.ref(`users/${username}`).update({
        is_blocked: false,
        blocked_date: null
      });

      invalidate('attendance', 'users');
      showToast(`⚪ Unmarked ${username} for ${date}`, 'info');
      loadAttendance(true);
      loadDashboard(true);
      return;
    }

    const record = {
      status: status,
      timestamp: Date.now(),
      marked_by: 'admin',
      salary_counted: status === 'present',
      half_day: isHalfDay,
      blocked: status === 'absent'
    };

    await db.ref(`attendance/${username}/${date}`).update(record);

    if (status === 'absent') {
      await db.ref(`users/${username}`).update({
        is_blocked: true,
        blocked_date: date
      });
    } else {
      await db.ref(`users/${username}`).update({
        is_blocked: false,
        blocked_date: null
      });
    }

    invalidate('attendance', 'users');
    showToast(`Updated ${username} to ${isHalfDay ? 'Half Day' : status}`, 'success');
    loadAttendance(true);
    loadDashboard(true);
  } catch (e) {
    console.error(e);
    showToast('Failed to update status', 'error');
  }
}

async function markAllPresent() {
  const dateInput = $('attendanceDate');
  const targetDate = (dateInput && dateInput.value) ? dateInput.value : getLocalYMD();

  const users = await getData('users', true);
  const activeAgents = getActiveAgents(users);
  const agentKeys = Object.keys(activeAgents);

  if (!agentKeys.length) {
    showToast('No active agents to mark.', 'warning');
    return;
  }

  const confirm = await Swal.fire({
    title: 'Mark All Present?',
    text: `Mark all ${agentKeys.length} active agents as Present for ${targetDate}?`,
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#059669',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Yes, Mark All Present',
    cancelButtonText: 'Cancel'
  });

  if (!confirm.isConfirmed) return;

  try {
    const updates = {};
    for (const uname of agentKeys) {
      updates[`attendance/${uname}/${targetDate}`] = {
        status: 'present',
        timestamp: Date.now(),
        marked_by: 'admin_bulk',
        salary_counted: true,
        half_day: false,
        blocked: false
      };
      updates[`users/${uname}/is_blocked`] = false;
      updates[`users/${uname}/blocked_date`] = null;
    }

    await db.ref().update(updates);
    invalidate('attendance');
    showToast(`✅ Marked ${agentKeys.length} agents Present`, 'success');
    loadAttendance(true);
  } catch (e) {
    console.error(e);
    showToast('Failed to mark all present', 'error');
  }
}

async function viewAttendanceHistory(username) {
  const monthInput = $('salaryMonth');
  let monthVal = monthInput ? monthInput.value : '';

  if (!monthVal) {
    const today = new Date();
    monthVal = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0');
  }

  const [year, month] = monthVal.split('-').map(Number);
  const monthStr = String(month).padStart(2, '0');
  const daysInMonth = new Date(year, month, 0).getDate();

  try {
    const userSnap = await db.ref('users/' + username).once('value');
    const userData = userSnap.val();

    if (!userData) {
      showToast('User not found', 'error');
      return;
    }

    const allAtt = await getData('attendance', false);
    const userAtt = allAtt[username] || {};

    let rows = '';
    let presentCount = 0;
    let absentCount = 0;

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${monthStr}-${String(d).padStart(2, '0')}`;
      const att = userAtt[dateStr] || {};
      const status = att.status || 'Not Marked';

      let statusDisplay = '—';
      let statusClass = 'text-gray-400';

      if (status === 'present') {
        presentCount++;

        if (att.half_day === true) {
          statusDisplay = '🌗 Present (Half Day)';
          statusClass = 'text-red-600';
        } else if (att.half_day === false && att.timestamp && isAfter12Local(att.timestamp)) {
          statusDisplay = '✅ Present (Late, Full Day)';
          statusClass = 'text-green-600';
        } else if (att.timestamp && isAfter12Local(att.timestamp)) {
          statusDisplay = '⚠️ Present (Late)';
          statusClass = 'text-amber-600';
        } else {
          statusDisplay = '✅ Present';
          statusClass = 'text-green-600';
        }
      } else if (status === 'absent') {
        statusDisplay = '❌ Absent';
        statusClass = 'text-red-600';
        absentCount++;
      }

      const markedBy = att.marked_by || '—';
      const markedDisplay = markedBy === 'admin' ? 'Admin' : (markedBy === 'otp' ? 'OTP' : '—');

      rows += `
        <tr class="border-b border-gray-100">
          <td class="py-2 px-3 text-sm">${dateStr}</td>
          <td class="py-2 px-3 text-sm ${statusClass}">${statusDisplay}</td>
          <td class="py-2 px-3 text-sm text-gray-500">${markedDisplay}</td>
        </tr>
      `;
    }

    const total = daysInMonth;
    const presentPercent = total > 0 ? Math.round((presentCount / total) * 100) : 0;

    const html = `
      <div class="text-left">
        <p class="font-bold text-lg">${userData.name} (${username})</p>
        <p class="text-sm text-gray-500 mb-2">Attendance for ${monthVal}</p>
        <div class="flex gap-4 mb-3 text-sm">
          <span>✅ Present: <strong>${presentCount}</strong></span>
          <span>❌ Absent: <strong>${absentCount}</strong></span>
          <span>📊 ${presentPercent}%</span>
        </div>
        <div class="max-h-[400px] overflow-y-auto border rounded-lg">
          <table class="w-full text-sm">
            <thead class="bg-gray-50 sticky top-0">
              <tr>
                <th class="py-2 px-3 text-left font-bold text-gray-500">Date</th>
                <th class="py-2 px-3 text-left font-bold text-gray-500">Status</th>
                <th class="py-2 px-3 text-left font-bold text-gray-500">Marked By</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;

    await Swal.fire({
      title: 'Attendance History',
      html,
      icon: 'info',
      confirmButtonColor: '#4f46e5',
      confirmButtonText: 'Close',
      width: 600
    });
  } catch (e) {
    console.error(e);
    showToast('Error loading history', 'error');
  }
}

async function markPresentManually(username, date) {
  const confirm = await Swal.fire({
    title: `Mark ${username} Present?`,
    text: `Mark attendance for ${username} on ${date}?`,
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#059669',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Yes',
    cancelButtonText: 'Cancel'
  });

  if (!confirm.isConfirmed) return;

  try {
    await db.ref('attendance/' + username + '/' + date).set({
      status: 'present',
      timestamp: Date.now(),
      blocked: false,
      salary_counted: true,
      marked_by: 'admin'
    });

    invalidate('attendance');
    showToast('✅ Marked present (by admin)', 'success');

    loadAttendance(true);
    loadDashboard(true);
  } catch (e) {
    showToast('Error', 'error');
    console.error(e);
  }
}

async function unblockAgent(username, date) {
  const result = await Swal.fire({
    title: `Unblock ${username}?`,
    text: 'Do you want to count salary for this day?',
    icon: 'question',
    showDenyButton: true,
    showCancelButton: true,
    confirmButtonText: 'Yes, Count Salary',
    denyButtonText: "No, Don't Count",
    cancelButtonText: 'Cancel',
    confirmButtonColor: '#059669',
    denyButtonColor: '#dc2626'
  });

  if (result.isDismissed) return;

  const countSalary = result.isConfirmed;

  try {
    await db.ref('users/' + username + '/is_blocked').set(false);

    await db.ref('attendance/' + username + '/' + date).update({
      blocked: false,
      salary_counted: countSalary,
      marked_by: 'admin'
    });

    invalidate('attendance', 'users');

    if (!countSalary) {
      showToast(`✅ Unblocked. Salary counted: No`, 'success');
    } else {
      showToast(`✅ Unblocked. Salary will be counted.`, 'success');
    }

    loadAttendance(true);
    loadDashboard(true);
  } catch (e) {
    showToast('Error unblocking', 'error');
    console.error(e);
  }
}

async function blockAgent(username, date) {
  const confirm = await Swal.fire({
    title: 'Block Agent?',
    text: `Block ${username} for ${date}?`,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Block',
    cancelButtonText: 'Cancel'
  });

  if (!confirm.isConfirmed) return;

  try {
    await db.ref('users/' + username + '/is_blocked').set(true);

    await db.ref('attendance/' + username + '/' + date).update({
      status: 'absent',
      blocked: true,
      reason: 'Manually blocked by admin',
      marked_by: 'admin'
    });

    invalidate('attendance', 'users');
    showToast('🔒 Agent blocked', 'success');

    loadAttendance(true);
    loadDashboard(true);
  } catch (e) {
    showToast('Error blocking', 'error');
    console.error(e);
  }
}

// ================================================================
// SALARY / EARNINGS — V3
// ================================================================
// FLOW:
//   Current Cycle Calculation
//      → Mark as Paid (snapshot saved to salary_payments)
//      → Cycle Closes → New Cycle Starts (auto, from next day)
//
//   Paid History → Open → Undo Paid
//      → Status flips to UNDONE → Data auto-restores (cycle reopens)
//
//   Paid History → Open → Delete Paid
//      → Permanent removal from Firebase (with confirmation)
//
//   Adjustment History → Revert (soft) / Delete (permanent)
//
// RULES:
//   • All paid cycles are stored as immutable snapshots (never auto-deleted).
//   • Undo = set status = 'UNDONE'. Cycle range recalculates from last
//     ACTIVE payment automatically.
//   • Adjustments: include "settledInCycle" only for record; date-range
//     filtering is the primary mechanism for cycle separation.
//   • Activity incentive uses per-order override if set, else agent default.
// ================================================================

// ---------- Cycle helpers ----------
function getActivePaymentsForAgent(allPayments, agentUsername) {
  const agentPays = allPayments[agentUsername] || {};
  return Object.values(agentPays)
    .filter(p => p.status !== 'UNDONE')
    .sort((a, b) => {
      const da = a.paymentDate || '';
      const dbb = b.paymentDate || '';
      if (da !== dbb) return dbb.localeCompare(da);
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
}

function getLastActivePayment(allPayments, agentUsername) {
  const list = getActivePaymentsForAgent(allPayments, agentUsername);
  return list[0] || null;
}

function getPaymentHistoryForAgent(allPayments, agentUsername) {
  const agentPays = allPayments[agentUsername] || {};
  return Object.values(agentPays).sort((a, b) => {
    const da = a.paymentDate || '';
    const dbb = b.paymentDate || '';
    if (da !== dbb) return dbb.localeCompare(da);
    return (b.createdAt || 0) - (a.createdAt || 0);
  });
}

function computeCycleRangeForAgent(mode, uData, lastActivePayment, selectedDate) {
  const today = getLocalYMD();
  const joinDateStr = uData.joinDate || null;

  if (mode === 'today') {
    return { start: today, end: today };
  }
  if (mode === 'date') {
    const d = selectedDate || today;
    return { start: d, end: d };
  }
  if (mode === 'since_join') {
    return { start: joinDateStr || '2020-01-01', end: today };
  }
  if (mode === 'current_cycle') {
    if (lastActivePayment && lastActivePayment.paymentDate) {
      const nextDay = addDays(lastActivePayment.paymentDate, 1);
      return { start: nextDay, end: today };
    }
    return { start: joinDateStr || '2020-01-01', end: today };
  }
  return { start: today, end: today };
}

function computeCycleTotals({ uname, uData, cycleStart, cycleEnd, allAttendance, pickupsByAgentDate, allAdjustments }) {
  const salary = uData.salary || 0;
  const perDaySalary = salary / 30;

  const joinDateObj = uData.joinDate ? new Date(uData.joinDate + 'T00:00:00') : null;

  let totalBaseSalary = 0;
  let totalPickupIncentive = 0;
  let totalRejectIncentive = 0;
  let totalBonus = 0;
  let totalDeduction = 0;

  let presentDays = 0;
  let halfDays = 0;
  let absentDays = 0;

  let agentPickupCount = 0;
  let agentRejectCount = 0;
  let agentPendingCount = 0;
  let agentHalfDayCount = 0;

  let detailsHtml = '';
  const pendingRejects = [];
  const usedAdjustmentIds = [];

  const userAttendance = allAttendance[uname] || {};

  const startD = new Date(cycleStart + 'T00:00:00');
  const endD = new Date(cycleEnd + 'T00:00:00');

  let currentDate = new Date(startD);

  while (currentDate <= endD) {
    const dateStr = getLocalYMD(currentDate);

    if (joinDateObj && currentDate < joinDateObj) {
      currentDate.setDate(currentDate.getDate() + 1);
      continue;
    }

    const att = userAttendance[dateStr] || {};
    const isPresent = att.status === 'present';
    const salaryCounted = att.salary_counted !== false;

    if (isPresent && salaryCounted) {
      if (att.half_day === true) {
        totalBaseSalary += perDaySalary * 0.5;
        halfDays++;
        agentHalfDayCount++;
      } else {
        totalBaseSalary += perDaySalary;
        presentDays++;
      }
    } else if (att.status === 'absent') {
      absentDays++;
    }

    const key = uname + '|' + dateStr;
    const dayPickups = pickupsByAgentDate[key] || [];

    for (const ord of dayPickups) {
      if (ord.status === 'pickup') {
        totalPickupIncentive += getActivityIncentive(ord, uData, 'pickup');
        agentPickupCount++;
      }
      if (ord.status === 'rejected' && Boolean(ord.incentive_approved)) {
        totalRejectIncentive += getActivityIncentive(ord, uData, 'reject');
        agentRejectCount++;
      }
      if (ord.status === 'rejected' && !Boolean(ord.incentive_approved)) {
        pendingRejects.push({ id: ord.orderId || ord.id, ...ord });
      }
      if (ord.status === 'reschedule') {
        agentPendingCount++;
      }
    }

    if (isPresent || att.status === 'absent') {
      let icon;
      if (isPresent) icon = att.half_day === true ? '🌗' : '✅';
      else icon = att.blocked ? '🔒' : '❌';
      detailsHtml += `<span class="text-xs mx-0.5" title="${dateStr}">${icon}</span>`;
    }

    currentDate.setDate(currentDate.getDate() + 1);
  }

  // ADJUSTMENTS — all pending (unsettled) + non-reverted count in every mode
  const agentAdjustments = Object.values(allAdjustments[uname] || {});
  for (const adj of agentAdjustments) {
    if (adj.status === 'REVERTED') continue;
    if (adj.settledInCycle) continue;

    const amt = Number(adj.amount) || 0;
    if (adj.effect === 'add') totalBonus += amt;
    else if (adj.effect === 'deduct') totalDeduction += amt;

    usedAdjustmentIds.push(adj.id);
  }

  // Grand Total = Base + Bonus − Deduction (incentives EXCLUDED)
  const grandTotal = Math.max(0, totalBaseSalary + totalBonus - totalDeduction);

  const uniquePending = [];
  const seen = new Set();
  for (const pr of pendingRejects) {
    if (!seen.has(pr.id)) { seen.add(pr.id); uniquePending.push(pr); }
  }

  return {
    totalBaseSalary,
    totalBonus,
    totalDeduction,
    grandTotal,
    totalPickupIncentive,
    totalRejectIncentive,
    agentPickupCount,
    agentRejectCount,
    agentPendingCount,
    agentHalfDayCount,
    presentDays,
    halfDays,
    absentDays,
    detailsHtml,
    uniquePending,
    usedAdjustmentIds
  };
}

// ---------- Premium salary card ----------
function buildSalaryCard({
  uname, uData,
  cycleStart, cycleEnd, lastPaidDate, mode,
  totals,
  cycleAlreadyPaid, pendingAmount,
  joinDateDisplay, periodAttr,
  paidCyclesCount
}) {
  const t = totals;

  const fullyPaid = pendingAmount <= 0 && t.grandTotal > 0;
  const partiallyPaid = cycleAlreadyPaid > 0 && pendingAmount > 0;

  let statusBadge = '<span class="px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[9px] sm:text-[10px] font-bold bg-rose-100 text-rose-800">🔴 UNPAID</span>';
  if (fullyPaid) statusBadge = '<span class="px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[9px] sm:text-[10px] font-bold bg-emerald-100 text-emerald-800">✅ FULLY PAID</span>';
  else if (partiallyPaid) statusBadge = '<span class="px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[9px] sm:text-[10px] font-bold bg-amber-100 text-amber-800">⏳ PARTIALLY PAID</span>';

  const cycleLabel = cycleStart === cycleEnd
    ? cycleStart
    : `${cycleStart} → ${cycleEnd}`;

  return `
    <div class="glass rounded-2xl p-3 sm:p-5 shadow-sm border border-gray-100 salary-summary-card">
      <div class="flex flex-wrap items-center justify-between gap-2 mb-2 sm:mb-3">
        <div class="min-w-0 flex-1">
          <span class="font-bold text-gray-800 text-sm sm:text-base cursor-pointer hover:text-indigo-600 hover:underline transition break-words"
                onclick="openRiderStatementFlow('${uname}')"
                title="Click to view Pickup/Reject Statement">${uData.name || uname}</span>
          <span class="text-[11px] sm:text-sm text-gray-500 ml-1">(${uname})</span>
          <span class="block sm:inline text-[10px] sm:text-xs text-gray-400 ml-0 sm:ml-2 mt-0.5 sm:mt-0">Joined: ${joinDateDisplay}</span>
        </div>
        <div class="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
          ${statusBadge}
          <span class="text-[9px] sm:text-[10px] text-gray-400">${paidCyclesCount} paid cycle${paidCyclesCount !== 1 ? 's' : ''}</span>
        </div>
      </div>

      <div class="mb-2 sm:mb-3 px-2 sm:px-3 py-1.5 sm:py-2 rounded-lg sm:rounded-xl bg-indigo-50 border border-indigo-100 flex flex-wrap items-center justify-between gap-1 sm:gap-2 text-[10px] sm:text-xs">
        <span class="text-indigo-700 font-semibold">📅 Cycle: <strong class="break-all">${cycleLabel}</strong></span>
        ${lastPaidDate ? `<span class="text-gray-500">Last paid: <strong>${lastPaidDate}</strong></span>` : '<span class="text-gray-500">No payment yet</span>'}
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-1.5 sm:gap-2 mb-2 sm:mb-3">
        <div class="bg-gray-50 border border-gray-200 p-2 sm:p-3 rounded-lg sm:rounded-xl">
          <div class="text-[9px] sm:text-[10px] text-gray-500 font-bold uppercase tracking-wide">Base Salary</div>
          <div class="text-sm sm:text-base font-bold text-gray-800 mt-0.5 sm:mt-1">${formatINR(t.totalBaseSalary)}</div>
          <div class="text-[9px] sm:text-[10px] text-gray-400 mt-0.5">${t.presentDays} full · ${t.halfDays} half</div>
        </div>
        <div class="bg-blue-50 border border-blue-200 p-2 sm:p-3 rounded-lg sm:rounded-xl">
          <div class="text-[9px] sm:text-[10px] text-blue-600 font-bold uppercase tracking-wide">+ Bonus</div>
          <div class="text-sm sm:text-base font-bold text-blue-700 mt-0.5 sm:mt-1">+${formatINR(t.totalBonus)}</div>
        </div>
        <div class="bg-rose-50 border border-rose-200 p-2 sm:p-3 rounded-lg sm:rounded-xl">
          <div class="text-[9px] sm:text-[10px] text-rose-600 font-bold uppercase tracking-wide">− Deduction</div>
          <div class="text-sm sm:text-base font-bold text-rose-700 mt-0.5 sm:mt-1">-${formatINR(t.totalDeduction)}</div>
        </div>
        <div class="bg-emerald-50 border-2 border-emerald-300 p-2 sm:p-3 rounded-lg sm:rounded-xl">
          <div class="text-[9px] sm:text-[10px] text-emerald-700 font-bold uppercase tracking-wide">Grand Total</div>
          <div class="text-base sm:text-lg font-black text-emerald-800 mt-0.5 sm:mt-1">${formatINR(t.grandTotal)}</div>
        </div>
      </div>

      <div class="mb-2 sm:mb-3 p-2 sm:p-3 rounded-lg sm:rounded-xl bg-amber-50 border border-dashed border-amber-300">
        <div class="flex items-center gap-1 sm:gap-2 mb-1.5 sm:mb-2 flex-wrap">
          <span class="text-[9px] sm:text-[10px] font-bold text-amber-700 uppercase tracking-wide">💡 Incentives</span>
          <span class="text-[8px] sm:text-[9px] px-1.5 sm:px-2 py-0.5 rounded-full bg-amber-200 text-amber-900 font-bold">Excluded from Grand Total</span>
        </div>
        <div class="grid grid-cols-2 gap-1.5 sm:gap-2">
          <div class="bg-white p-1.5 sm:p-2 rounded-lg border border-amber-200">
            <div class="text-[9px] sm:text-[10px] text-gray-500 font-semibold">📦 Pickup Incentive</div>
            <div class="text-xs sm:text-sm font-bold text-green-700">${formatINR(t.totalPickupIncentive)}</div>
            <div class="text-[9px] sm:text-[10px] text-gray-400">${t.agentPickupCount} pickups</div>
          </div>
          <div class="bg-white p-1.5 sm:p-2 rounded-lg border border-amber-200">
            <div class="text-[9px] sm:text-[10px] text-gray-500 font-semibold">❌ Reject Incentive</div>
            <div class="text-xs sm:text-sm font-bold text-amber-700">${formatINR(t.totalRejectIncentive)}</div>
            <div class="text-[9px] sm:text-[10px] text-gray-400">${t.agentRejectCount} rejects</div>
          </div>
        </div>
      </div>

      <div class="mb-2 sm:mb-3 grid grid-cols-2 gap-1.5 sm:gap-2">
        <div class="p-2 sm:p-3 rounded-lg sm:rounded-xl bg-gray-100 border border-gray-200">
          <div class="text-[9px] sm:text-[10px] text-gray-500 font-bold uppercase tracking-wide">Already Paid (this cycle)</div>
          <div class="text-sm sm:text-base font-bold text-gray-800 mt-0.5 sm:mt-1">${formatINR(cycleAlreadyPaid)}</div>
        </div>
        <div class="p-2 sm:p-3 rounded-lg sm:rounded-xl ${pendingAmount > 0 ? 'bg-rose-50 border border-rose-200' : 'bg-emerald-50 border border-emerald-200'}">
          <div class="text-[9px] sm:text-[10px] font-bold uppercase tracking-wide ${pendingAmount > 0 ? 'text-rose-600' : 'text-emerald-600'}">Pending / Current</div>
          <div class="text-sm sm:text-base font-black mt-0.5 sm:mt-1 ${pendingAmount > 0 ? 'text-rose-700' : 'text-emerald-700'}">${formatINR(pendingAmount)}</div>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-1.5 sm:gap-2">
        <button onclick="openRiderStatementFlow('${uname}')"
                class="px-2.5 sm:px-4 py-1.5 sm:py-2 bg-gradient-to-r from-indigo-500 to-purple-600 text-white rounded-lg sm:rounded-xl text-[10px] sm:text-xs font-bold shadow-md hover:shadow-lg transition flex items-center gap-1"
                title="Pickup/Reject Statement">
          📋 Statement
        </button>
        <button onclick="openPaidModal('${uname}')" class="px-2.5 sm:px-4 py-1.5 sm:py-2 bg-gradient-to-r from-emerald-500 to-green-600 text-white rounded-lg sm:rounded-xl text-[10px] sm:text-xs font-bold shadow-md hover:shadow-lg transition flex items-center gap-1">
          💰 Mark as Paid
        </button>
        <button onclick="openPaymentHistoryModal('${uname}')" class="px-2.5 sm:px-4 py-1.5 sm:py-2 bg-indigo-50 text-indigo-700 rounded-lg sm:rounded-xl text-[10px] sm:text-xs font-bold border border-indigo-200 hover:bg-indigo-100 transition flex items-center gap-1">
          📜 Paid History
        </button>
        <button onclick="openAddAdjustmentModal('${uname}')" class="px-2 sm:px-3 py-1.5 sm:py-2 bg-gray-50 text-gray-700 rounded-lg sm:rounded-xl text-[10px] sm:text-xs font-semibold border border-gray-200 hover:bg-gray-100 transition">
          ➕ Adjustment
        </button>
        <button onclick="openAdjustmentHistoryModal('${uname}')" class="px-2 sm:px-3 py-1.5 sm:py-2 bg-purple-50 text-purple-700 rounded-lg sm:rounded-xl text-[10px] sm:text-xs font-bold border border-purple-200 hover:bg-purple-100 transition">
          📋 Adj History
        </button>
        <button onclick='viewAgentActivityWithPeriod("${uname}", ${periodAttr})' class="px-2 sm:px-3 py-1.5 sm:py-2 bg-gray-50 text-gray-700 rounded-lg sm:rounded-xl text-[10px] sm:text-xs font-semibold border border-gray-200 hover:bg-gray-100 transition">
          📊 Activity
        </button>
      </div>

      <div class="mt-1.5 sm:mt-2 text-[9px] sm:text-xs text-gray-400 break-words">Attendance: ${t.detailsHtml}</div>

      ${t.uniquePending.length > 0 ? `
        <div class="mt-1.5 sm:mt-2 pt-1.5 sm:pt-2 border-t border-gray-200">
          <p class="text-[10px] sm:text-xs font-bold text-amber-600">⏳ Pending Reject Approvals (${t.uniquePending.length})</p>
          <div class="flex flex-wrap gap-1 mt-1">
            ${t.uniquePending.map(pr => `
              <span class="text-[10px] sm:text-xs bg-gray-100 px-1.5 sm:px-2 py-0.5 rounded flex items-center gap-1">
                ${pr.orderId || pr.id}
                <button onclick="toggleRejectApproval('${pr.id}', true)" class="text-green-600 font-bold">✅</button>
                <button onclick="toggleRejectApproval('${pr.id}', false)" class="text-red-600 font-bold">❌</button>
              </span>
            `).join('')}
          </div>
        </div>
      ` : ''}
    </div>
  `;
}

// ---------- Main salary loader ----------
async function loadSalaryData(force = false) {
  const mode = currentSalaryMode || 'today';
  const container = $('salaryContainer');

  if (!container) return;

  container.innerHTML = `<div class="text-center py-4"><span class="spinner-sm"></span> Calculating...</div>`;

  try {
    const [users, pickups, allAttendance, allAdjustmentsSnap, allPaymentsSnap] = await Promise.all([
      getData('users', force),
      getData('pickups', force),
      getData('attendance', force),
      db.ref('adjustments').once('value'),
      db.ref('salary_payments').once('value')
    ]);

    const allAdjustments = allAdjustmentsSnap.val() || {};
    const allPayments = allPaymentsSnap.val() || {};

    const agents = Object.fromEntries(
      Object.entries(users).filter(([_, u]) => (u.role || 'agent') === 'agent' && u.is_active !== false)
    );

    if (!Object.keys(agents).length) {
      container.innerHTML = `<div class="empty-state"><i data-lucide="inbox"></i><p class="text-sm font-medium">No active agents</p></div>`;
      setText('globalPickups', '0');
      setText('globalRejects', '0');
      setText('globalPending', '0');
      setText('globalEarnings', '₹0');
      return;
    }

    const pickupsByAgentDate = {};
    Object.values(pickups).forEach(ord => {
      if (!ord.timestamp) return;
      if (ord.status === 'on_hold') return;
      if (!ord.agent) return;
      const ds = getLocalYMD(new Date(ord.timestamp));
      const key = ord.agent + '|' + ds;
      if (!pickupsByAgentDate[key]) pickupsByAgentDate[key] = [];
      pickupsByAgentDate[key].push(ord);
    });

    let html = '';
    let grandTotalAll = 0;
    let globalPickup = 0, globalReject = 0, globalPending = 0;

    const selectedDate = mode === 'date' ? (getVal('salaryDate') || getLocalYMD()) : null;

    for (const [uname, uData] of Object.entries(agents)) {
      const lastActivePayment = getLastActivePayment(allPayments, uname);
      const lastPaidDate = lastActivePayment ? lastActivePayment.paymentDate : null;

      const { start: cycleStart, end: cycleEnd } = computeCycleRangeForAgent(mode, uData, lastActivePayment, selectedDate);

      const totals = computeCycleTotals({
        uname, uData,
        cycleStart, cycleEnd,
        allAttendance,
        pickupsByAgentDate,
        allAdjustments
      });

      const agentPaysActive = getActivePaymentsForAgent(allPayments, uname);
      const cycleAlreadyPaid = agentPaysActive
        .filter(p => p.paymentDate && p.paymentDate >= cycleStart && p.paymentDate <= cycleEnd)
        .reduce((s, p) => s + (Number(p.amount) || 0), 0);

      const pendingAmount = Math.max(0, totals.grandTotal - cycleAlreadyPaid);

      grandTotalAll += totals.grandTotal;
      globalPickup += totals.agentPickupCount;
      globalReject += totals.agentRejectCount;
      globalPending += totals.agentPendingCount;

      const joinDateDisplay = uData.joinDate || '—';
      const paidCyclesCount = getActivePaymentsForAgent(allPayments, uname).length;

      const periodAttr = JSON.stringify({
        mode: 'current_cycle',
        cycleStart,
        cycleEnd,
        lastPaidDate
      }).replace(/"/g, '&quot;');

      html += buildSalaryCard({
        uname, uData,
        cycleStart, cycleEnd, lastPaidDate, mode,
        totals,
        cycleAlreadyPaid,
        pendingAmount,
        joinDateDisplay,
        periodAttr,
        paidCyclesCount
      });
    }

    setText('globalPickups', globalPickup);
    setText('globalRejects', globalReject);
    setText('globalPending', globalPending);
    setText('globalEarnings', formatINR(grandTotalAll));

    html += `<div class="text-right font-bold text-xl mt-4">Grand Total (All Agents): ${formatINR(grandTotalAll)}</div>`;

    container.innerHTML = html;
    refreshIcons();
  } catch (e) {
    console.error(e);
    container.innerHTML = `<div class="empty-state"><i data-lucide="alert-circle"></i><p class="text-sm text-red-500">Error calculating salary</p></div>`;
    showToast('Error calculating salary', 'error');
  }
}

async function recalculateAllSalary() {
  showToast('🔄 Recalculating...', 'info');
  invalidate('salary_payments');
  await loadSalaryData(true);
}

function setSalaryMode(mode) {
  currentSalaryMode = mode;

  $('salaryModeToday')?.classList.toggle('active', mode === 'today');
  $('salaryModeSinceJoin')?.classList.toggle('active', mode === 'since_join');
  $('salaryModeDate')?.classList.toggle('active', mode === 'date');
  $('salaryModeCurrentCycle')?.classList.toggle('active', mode === 'current_cycle');

  const wrapper = $('salaryDateWrapper');
  if (wrapper) wrapper.style.display = mode === 'date' ? 'inline-block' : 'none';

  const label = $('salaryModeLabel');

  if (label) {
    if (mode === 'today') {
      label.textContent = "Today's Earnings";
    } else if (mode === 'since_join') {
      label.textContent = "Complete Record — Since Joining Date";
    } else if (mode === 'date') {
      const dateVal = getVal('salaryDate') || 'selected date';
      label.textContent = `Earnings for ${dateVal}`;
    } else if (mode === 'current_cycle') {
      label.textContent = "Current Cycle — Since Last Payment";
    }
  }

  loadSalaryData(true);
}

// ---------- Mark as Paid ----------
async function openPaidModal(agentUsername) {
  if (!agentUsername) return;

  const users = await getData('users', false);
  const uData = users[agentUsername];
  if (!uData) { showToast('Agent not found', 'error'); return; }

  const paymentsSnap = await db.ref('salary_payments/' + agentUsername).once('value');
  const agentPayments = paymentsSnap.val() || {};

  const activePayments = Object.values(agentPayments)
    .filter(p => p.status !== 'UNDONE')
    .sort((a, b) => {
      const da = a.paymentDate || '';
      const dbb = b.paymentDate || '';
      if (da !== dbb) return dbb.localeCompare(da);
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
  const lastActivePayment = activePayments[0] || null;
  const lastPaidDate = lastActivePayment ? lastActivePayment.paymentDate : null;

  const today = getLocalYMD();
  const joinDateStr = uData.joinDate || null;
  const cycleStart = lastPaidDate ? addDays(lastPaidDate, 1) : (joinDateStr || '2020-01-01');
  const cycleEnd = today;

  const [pickups, allAttendance, allAdjustmentsSnap] = await Promise.all([
    getData('pickups', false),
    getData('attendance', false),
    db.ref('adjustments').once('value')
  ]);
  const allAdjustments = allAdjustmentsSnap.val() || {};

  const pickupsByAgentDate = {};
  Object.values(pickups).forEach(ord => {
    if (!ord.timestamp || ord.status === 'on_hold' || !ord.agent) return;
    const ds = getLocalYMD(new Date(ord.timestamp));
    const key = ord.agent + '|' + ds;
    if (!pickupsByAgentDate[key]) pickupsByAgentDate[key] = [];
    pickupsByAgentDate[key].push(ord);
  });

  const totals = computeCycleTotals({
    uname: agentUsername, uData,
    cycleStart, cycleEnd,
    allAttendance,
    pickupsByAgentDate,
    allAdjustments
  });

  const alreadyPaid = activePayments
    .filter(p => p.paymentDate && p.paymentDate >= cycleStart && p.paymentDate <= cycleEnd)
    .reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const pending = Math.max(0, totals.grandTotal - alreadyPaid);

  const step1 = await Swal.fire({
    title: '💰 Mark Salary as Paid?',
    html: `
      <div class="text-left text-sm space-y-2">
        <p class="text-gray-600">Are you sure you want to record a payment for:</p>
        <p class="font-bold text-lg text-gray-800">${uData.name || agentUsername}</p>
        <div class="bg-gray-50 p-3 rounded-xl border border-gray-200">
          <div class="flex justify-between text-xs"><span>Cycle:</span><strong>${cycleStart} → ${cycleEnd}</strong></div>
          <div class="flex justify-between text-xs mt-1"><span>Base Salary:</span><strong>${formatINR(totals.totalBaseSalary)}</strong></div>
          <div class="flex justify-between text-xs mt-1"><span>Bonus:</span><strong class="text-blue-600">+${formatINR(totals.totalBonus)}</strong></div>
          <div class="flex justify-between text-xs mt-1"><span>Deduction:</span><strong class="text-rose-600">-${formatINR(totals.totalDeduction)}</strong></div>
          <div class="flex justify-between text-xs mt-1 pt-1 border-t border-gray-200"><span>Grand Total:</span><strong>${formatINR(totals.grandTotal)}</strong></div>
          ${alreadyPaid > 0 ? `<div class="flex justify-between text-xs mt-1 text-gray-600"><span>Already Paid:</span><strong>${formatINR(alreadyPaid)}</strong></div>` : ''}
          <div class="flex justify-between text-sm mt-2 pt-2 border-t border-gray-200"><span class="font-bold">Pending:</span><strong class="text-rose-600">${formatINR(pending)}</strong></div>
        </div>
        <p class="text-[11px] text-gray-500 font-semibold mt-2">✔️ Mark as Paid → cycle will close & a new fresh cycle starts automatically.</p>
        <p class="text-[11px] text-gray-400">Pickup/Reject incentives are excluded from Grand Total. Can be undone anytime.</p>
      </div>
    `,
    icon: 'question',
    showCancelButton: true,
    confirmButtonText: 'Yes, Continue',
    cancelButtonText: 'Cancel',
    confirmButtonColor: '#059669',
    cancelButtonColor: '#64748b'
  });

  if (!step1.isConfirmed) return;

  const step2 = await Swal.fire({
    title: '💵 Enter Paid Amount',
    html: `
      <div class="text-left text-sm space-y-3">
        <p class="text-gray-500 text-xs">Enter the amount you are paying now:</p>
        <div>
          <label class="block font-semibold text-gray-700 mb-1 text-xs">Amount (₹)</label>
          <input type="number" id="paid_amount" class="swal2-input" placeholder="Enter amount" min="1" value="${pending || totals.grandTotal}">
        </div>
        <div>
          <label class="block font-semibold text-gray-700 mb-1 text-xs">Payment Date</label>
          <input type="date" id="paid_date" class="swal2-input" value="${today}">
        </div>
        <div>
          <label class="block font-semibold text-gray-700 mb-1 text-xs">Note (optional)</label>
          <input type="text" id="paid_note" class="swal2-input" placeholder="e.g. UPI transfer">
        </div>
        <p class="text-[11px] text-gray-400">ℹ️ After payment, a new cycle will start the next day.</p>
      </div>
    `,
    showCancelButton: true,
    confirmButtonText: '✅ Confirm Payment',
    cancelButtonText: 'Cancel',
    confirmButtonColor: '#059669',
    cancelButtonColor: '#64748b',
    preConfirm: () => {
      const amt = parseFloat(document.getElementById('paid_amount').value);
      const dt = document.getElementById('paid_date').value;
      const note = document.getElementById('paid_note').value.trim();
      if (!amt || amt <= 0) { Swal.showValidationMessage('Enter a valid amount'); return false; }
      if (!dt) { Swal.showValidationMessage('Select payment date'); return false; }
      return { amt, dt, note };
    }
  });

  if (!step2.isConfirmed) return;
  const { amt, dt, note } = step2.value;

  try {
    const payId = 'pay_' + Date.now();
    const entry = {
      id: payId,
      agent: agentUsername,

      // Payment info
      amount: Number(amt),
      paymentDate: dt,
      note: note || '',

      // Cycle snapshot (immutable)
      cycleStartDate: cycleStart,
      cycleEndDate: cycleEnd,
      cycleBaseSalary: totals.totalBaseSalary,
      cycleBonus: totals.totalBonus,
      cycleDeduction: totals.totalDeduction,
      cycleGrandTotal: totals.grandTotal,
      cyclePickupIncentive: totals.totalPickupIncentive,
      cycleRejectIncentive: totals.totalRejectIncentive,
      cyclePickupCount: totals.agentPickupCount,
      cycleRejectCount: totals.agentRejectCount,
      cycleHalfDayCount: totals.agentHalfDayCount,
      cyclePresentDays: totals.presentDays,
      cycleHalfDays: totals.halfDays,
      cycleAbsentDays: totals.absentDays,
      cycleAdjustmentIds: totals.usedAdjustmentIds || [],

      // Meta
      status: 'PAID',
      createdAt: Date.now(),
      createdBy: 'admin'
    };

    await db.ref('salary_payments/' + agentUsername + '/' + payId).set(entry);

    // Mark adjustments as settled (linked to this cycle) for cleaner next-cycle filtering
    if (totals.usedAdjustmentIds && totals.usedAdjustmentIds.length) {
      const adjUpdates = {};
      for (const adjId of totals.usedAdjustmentIds) {
        adjUpdates[`adjustments/${agentUsername}/${adjId}/settledInCycle`] = payId;
        adjUpdates[`adjustments/${agentUsername}/${adjId}/settledAt`] = Date.now();
      }
      await db.ref().update(adjUpdates);
    }

    invalidate('salary_payments');
    showToast(`✅ Payment of ${formatINR(amt)} recorded`, 'success');
    showToast(`🔄 Cycle closed. New cycle starts from ${addDays(dt, 1)}`, 'info', 4500);

    loadSalaryData(true);
    loadDashboard(true);
  } catch (e) {
    console.error(e);
    showToast('Failed to save payment', 'error');
  }
}

// ---------- Undo Paid Cycle ----------
async function undoPaidCycle(agentUsername, payId) {
  if (!agentUsername || !payId) return;

  const snap = await db.ref(`salary_payments/${agentUsername}/${payId}`).once('value');
  const entry = snap.val();

  if (!entry) {
    showToast('Payment record not found', 'error');
    return;
  }

  if (entry.status === 'UNDONE') {
    showToast('Already undone', 'info');
    return;
  }

  const confirm = await Swal.fire({
    title: '↩️ Undo Paid Cycle?',
    html: `
      <div class="text-left text-sm space-y-2">
        <p class="text-gray-600">This will reopen the cycle:</p>
        <div class="bg-amber-50 p-3 rounded-xl border border-amber-200">
          <div class="flex justify-between text-xs"><span>Cycle:</span><strong>${entry.cycleStartDate || '—'} → ${entry.cycleEndDate || '—'}</strong></div>
          <div class="flex justify-between text-xs mt-1"><span>Paid amount:</span><strong class="text-emerald-700">${formatINR(entry.amount || 0)}</strong></div>
          <div class="flex justify-between text-xs mt-1"><span>Paid on:</span><strong>${entry.paymentDate || '—'}</strong></div>
        </div>
        <p class="text-xs text-gray-500 mt-2">The cycle's Base Salary, Pickup, Reject, Bonus, and Deduction will be <strong>restored</strong> into the current cycle so you can correct and re-pay.</p>
        <p class="text-xs text-rose-600 font-semibold">⚠️ No data will be deleted — this action is fully reversible.</p>
      </div>
    `,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonText: 'Yes, Undo',
    cancelButtonText: 'Cancel',
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#64748b'
  });

  if (!confirm.isConfirmed) return;

  try {
    const updates = {
      status: 'UNDONE',
      undoneAt: Date.now(),
      undoneBy: 'admin'
    };

    await db.ref(`salary_payments/${agentUsername}/${payId}`).update(updates);

    if (Array.isArray(entry.cycleAdjustmentIds) && entry.cycleAdjustmentIds.length) {
      const adjUpdates = {};
      for (const adjId of entry.cycleAdjustmentIds) {
        adjUpdates[`adjustments/${agentUsername}/${adjId}/settledInCycle`] = null;
        adjUpdates[`adjustments/${agentUsername}/${adjId}/settledAt`] = null;
      }
      await db.ref().update(adjUpdates);
    }

    invalidate('salary_payments');
    showToast('↩️ Paid cycle undone. Data restored.', 'success');

    loadSalaryData(true);
    loadDashboard(true);

    setTimeout(() => openPaymentHistoryModal(agentUsername), 300);
  } catch (e) {
    console.error(e);
    showToast('Failed to undo payment', 'error');
  }
}

async function redoPaidCycle(agentUsername, payId) {
  const snap = await db.ref(`salary_payments/${agentUsername}/${payId}`).once('value');
  const entry = snap.val();
  if (!entry) { showToast('Not found', 'error'); return; }

  if (entry.status !== 'UNDONE') { showToast('Already active', 'info'); return; }

  const confirm = await Swal.fire({
    title: 'Re-apply this Paid Cycle?',
    text: 'This will close the cycle again and start a fresh one.',
    icon: 'question',
    showCancelButton: true,
    confirmButtonText: 'Yes, Re-apply',
    cancelButtonText: 'Cancel',
    confirmButtonColor: '#059669',
    cancelButtonColor: '#64748b'
  });

  if (!confirm.isConfirmed) return;

  try {
    await db.ref(`salary_payments/${agentUsername}/${payId}`).update({
      status: 'PAID',
      redoneAt: Date.now()
    });

    if (Array.isArray(entry.cycleAdjustmentIds) && entry.cycleAdjustmentIds.length) {
      const adjUpdates = {};
      for (const adjId of entry.cycleAdjustmentIds) {
        adjUpdates[`adjustments/${agentUsername}/${adjId}/settledInCycle`] = payId;
        adjUpdates[`adjustments/${agentUsername}/${adjId}/settledAt`] = Date.now();
      }
      await db.ref().update(adjUpdates);
    }

    invalidate('salary_payments');
    showToast('✅ Cycle re-applied', 'success');

    loadSalaryData(true);
    loadDashboard(true);

    setTimeout(() => openPaymentHistoryModal(agentUsername), 300);
  } catch (e) {
    console.error(e);
    showToast('Failed to re-apply', 'error');
  }
}

// ---------- Delete Paid Cycle ----------
async function deletePaidCycle(agentUsername, payId) {
  if (!agentUsername || !payId) return;

  const snap = await db.ref(`salary_payments/${agentUsername}/${payId}`).once('value');
  const entry = snap.val();

  if (!entry) {
    showToast('Payment record not found', 'error');
    return;
  }

  const confirm = await Swal.fire({
    title: '🗑️ Delete Paid Cycle Permanently?',
    html: `
      <div class="text-left text-sm space-y-2">
        <p class="text-rose-600 font-semibold">⚠️ This will PERMANENTLY remove the payment record from Firebase.</p>
        <div class="bg-gray-50 p-3 rounded-xl border border-gray-200">
          <div class="flex justify-between text-xs"><span>Cycle:</span><strong>${entry.cycleStartDate || '—'} → ${entry.cycleEndDate || '—'}</strong></div>
          <div class="flex justify-between text-xs mt-1"><span>Paid amount:</span><strong>${formatINR(entry.amount || 0)}</strong></div>
          <div class="flex justify-between text-xs mt-1"><span>Paid on:</span><strong>${entry.paymentDate || '—'}</strong></div>
          <div class="flex justify-between text-xs mt-1"><span>Status:</span><strong>${entry.status || 'PAID'}</strong></div>
        </div>
        <p class="text-xs text-gray-600 mt-2">Agar sirf cycle ko reopen karna hai, to <strong>Undo</strong> use karein.<br>
        Delete sirf tab karein jab aap Firebase se record hataana chahte hain (irreversible).</p>
      </div>
    `,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Yes, Delete Permanently',
    cancelButtonText: 'Cancel'
  });

  if (!confirm.isConfirmed) return;

  try {
    if (Array.isArray(entry.cycleAdjustmentIds) && entry.cycleAdjustmentIds.length) {
      const adjUpdates = {};
      for (const adjId of entry.cycleAdjustmentIds) {
        adjUpdates[`adjustments/${agentUsername}/${adjId}/settledInCycle`] = null;
        adjUpdates[`adjustments/${agentUsername}/${adjId}/settledAt`] = null;
      }
      await db.ref().update(adjUpdates);
    }

    await db.ref(`salary_payments/${agentUsername}/${payId}`).remove();

    invalidate('salary_payments');
    showToast('🗑️ Paid cycle deleted from Firebase', 'success');

    loadSalaryData(true);
    loadDashboard(true);

    setTimeout(() => openPaymentHistoryModal(agentUsername), 300);
  } catch (e) {
    console.error(e);
    showToast('Failed to delete paid cycle', 'error');
  }
}

// ---------- Payment History modal ----------
async function openPaymentHistoryModal(agentUsername) {
  if (!agentUsername) return;

  try {
    const users = await getData('users', false);
    const uData = users[agentUsername] || { name: agentUsername };

    const snap = await db.ref('salary_payments/' + agentUsername).once('value');
    const payments = snap.val() || {};
    const list = Object.values(payments).sort((a, b) => {
      const da = a.paymentDate || '';
      const dbb = b.paymentDate || '';
      if (da !== dbb) return dbb.localeCompare(da);
      return (b.createdAt || 0) - (a.createdAt || 0);
    });

    let rows = '';

    if (!list.length) {
      rows = '<tr><td colspan="8" class="text-center py-6 text-gray-400 text-sm">No payments recorded yet.</td></tr>';
    } else {
      rows = list.map((p, i) => {
        const isUndone = p.status === 'UNDONE';
        const statusBadge = isUndone
          ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-gray-200 text-gray-700">↩️ UNDONE</span>'
          : '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">✅ PAID</span>';

        const cycle = p.cycleStartDate === p.cycleEndDate
          ? (p.cycleStartDate || '—')
          : `${p.cycleStartDate || '—'} → ${p.cycleEndDate || '—'}`;

        const undoBtn = !isUndone
          ? `<button onclick="undoPaidCycle('${agentUsername}','${p.id}')" class="px-2 py-1 rounded bg-rose-50 text-rose-700 text-[11px] font-bold border border-rose-200 hover:bg-rose-100" title="Undo (restore data)">↩️ Undo</button>`
          : `<button onclick="redoPaidCycle('${agentUsername}','${p.id}')" class="px-2 py-1 rounded bg-emerald-50 text-emerald-700 text-[11px] font-bold border border-emerald-200 hover:bg-emerald-100" title="Re-apply">✔️ Re-apply</button>`;

        const deleteBtn = `<button onclick="deletePaidCycle('${agentUsername}','${p.id}')" class="px-2 py-1 rounded bg-red-50 text-red-600 text-[11px] font-bold border border-red-200 hover:bg-red-100 ml-1" title="Delete permanently from Firebase">🗑️</button>`;

        const rowStyle = isUndone ? 'opacity-60 line-through decoration-gray-300' : '';

        return `
          <tr class="border-b border-gray-100 hover:bg-gray-50 text-xs ${rowStyle}">
            <td class="py-2.5 px-3 text-gray-500 font-mono">${i + 1}</td>
            <td class="py-2.5 px-3 font-semibold text-gray-800">${p.paymentDate || '—'}</td>
            <td class="py-2.5 px-3 text-gray-600">${cycle}</td>
            <td class="py-2.5 px-3 font-bold text-gray-800">${formatINR(p.cycleGrandTotal || 0)}</td>
            <td class="py-2.5 px-3 font-bold text-emerald-600">${formatINR(p.amount || 0)}</td>
            <td class="py-2.5 px-3">${statusBadge}</td>
            <td class="py-2.5 px-3 text-gray-500 max-w-[140px] truncate" title="${esc(p.note || '')}">${p.note || '—'}</td>
            <td class="py-2.5 px-3 text-right whitespace-nowrap">${undoBtn}${deleteBtn}</td>
          </tr>
        `;
      }).join('');
    }

    const activeList = list.filter(p => p.status !== 'UNDONE');
    const totalPaid = activeList.reduce((s, p) => s + (Number(p.amount) || 0), 0);

    await Swal.fire({
      title: `📜 Paid History — ${uData.name || agentUsername}`,
      width: '1050px',
      html: `
        <div class="text-left py-2 font-sans">
          <div class="flex items-center justify-between mb-3 flex-wrap gap-2">
            <span class="text-xs text-gray-500">Active cycles: <strong>${activeList.length}</strong> · Total cycles: <strong>${list.length}</strong></span>
            <span class="text-xs text-gray-500">Total paid: <strong class="text-emerald-600">${formatINR(totalPaid)}</strong></span>
          </div>
          <div class="max-h-[460px] overflow-y-auto border border-gray-200 rounded-xl">
            <table class="w-full text-left">
              <thead class="bg-gray-50 border-b border-gray-200 text-gray-600 text-[11px] uppercase font-bold sticky top-0">
                <tr>
                  <th class="py-2.5 px-3">#</th>
                  <th class="py-2.5 px-3">Payment Date</th>
                  <th class="py-2.5 px-3">Cycle Period</th>
                  <th class="py-2.5 px-3">Grand Total</th>
                  <th class="py-2.5 px-3">Paid Amount</th>
                  <th class="py-2.5 px-3">Status</th>
                  <th class="py-2.5 px-3">Note</th>
                  <th class="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
          <div class="mt-3 p-3 bg-blue-50 rounded-lg border border-blue-100 text-[11px] text-gray-700 leading-relaxed">
            <p><strong>💡 Options:</strong></p>
            <p>• <strong>↩️ Undo</strong> → Cycle reopen ho jaayegi, saara data wapas restore ho jaayega.</p>
            <p>• <strong>✔️ Re-apply</strong> → Undone cycle ko wapas PAID mark kar dega.</p>
            <p>• <strong>🗑️ Delete</strong> → Firebase se permanently hata dega (irreversible).</p>
          </div>
        </div>
      `,
      showConfirmButton: false,
      showCloseButton: true
    });
  } catch (e) {
    console.error(e);
    showToast('Failed to load payment history', 'error');
  }
}

async function openAllPaymentsHistoryModal() {
  try {
    const [users, snap] = await Promise.all([
      getData('users', false),
      db.ref('salary_payments').once('value')
    ]);
    const allPayments = snap.val() || {};

    let list = [];
    for (const [uname, uPays] of Object.entries(allPayments)) {
      for (const p of Object.values(uPays)) {
        list.push({ ...p, agent: uname });
      }
    }

    list.sort((a, b) => {
      const da = a.paymentDate || '';
      const dbb = b.paymentDate || '';
      if (da !== dbb) return dbb.localeCompare(da);
      return (b.createdAt || 0) - (a.createdAt || 0);
    });

    let rows = '';
    if (!list.length) {
      rows = '<tr><td colspan="8" class="text-center py-6 text-gray-400 text-sm">No payments recorded yet.</td></tr>';
    } else {
      rows = list.map((p, i) => {
        const isUndone = p.status === 'UNDONE';
        const statusBadge = isUndone
          ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-gray-200 text-gray-700">↩️ UNDONE</span>'
          : '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">✅ PAID</span>';

        const cycle = p.cycleStartDate === p.cycleEndDate
          ? (p.cycleStartDate || '—')
          : `${p.cycleStartDate || '—'} → ${p.cycleEndDate || '—'}`;

        const agentName = (users[p.agent] && users[p.agent].name) || p.agent;

        const undoBtn = !isUndone
          ? `<button onclick="undoPaidCycle('${p.agent}','${p.id}')" class="px-2 py-1 rounded bg-rose-50 text-rose-700 text-[11px] font-bold border border-rose-200 hover:bg-rose-100">↩️</button>`
          : `<button onclick="redoPaidCycle('${p.agent}','${p.id}')" class="px-2 py-1 rounded bg-emerald-50 text-emerald-700 text-[11px] font-bold border border-emerald-200 hover:bg-emerald-100">✔️</button>`;

        const deleteBtn = `<button onclick="deletePaidCycle('${p.agent}','${p.id}')" class="px-2 py-1 rounded bg-red-50 text-red-600 text-[11px] font-bold border border-red-200 hover:bg-red-100 ml-1">🗑️</button>`;

        const rowStyle = isUndone ? 'opacity-60' : '';

        return `
          <tr class="border-b border-gray-100 hover:bg-gray-50 text-xs ${rowStyle}">
            <td class="py-2.5 px-3 text-gray-500 font-mono">${i + 1}</td>
            <td class="py-2.5 px-3 font-semibold text-gray-800">${agentName} <span class="text-gray-400 font-mono">(${p.agent})</span></td>
            <td class="py-2.5 px-3 font-semibold text-gray-800">${p.paymentDate || '—'}</td>
            <td class="py-2.5 px-3 text-gray-600">${cycle}</td>
            <td class="py-2.5 px-3 font-bold text-gray-800">${formatINR(p.cycleGrandTotal || 0)}</td>
            <td class="py-2.5 px-3 font-bold text-emerald-600">${formatINR(p.amount || 0)}</td>
            <td class="py-2.5 px-3">${statusBadge}</td>
            <td class="py-2.5 px-3 text-right whitespace-nowrap">${undoBtn}${deleteBtn}</td>
          </tr>
        `;
      }).join('');
    }

    const activeList = list.filter(p => p.status !== 'UNDONE');
    const totalPaid = activeList.reduce((s, p) => s + (Number(p.amount) || 0), 0);

    await Swal.fire({
      title: `📜 All Paid Cycles (All Agents)`,
      width: '1100px',
      html: `
        <div class="text-left py-2 font-sans">
          <div class="flex items-center justify-between mb-3 flex-wrap gap-2">
            <span class="text-xs text-gray-500">Active cycles: <strong>${activeList.length}</strong> · Total cycles: <strong>${list.length}</strong></span>
            <span class="text-xs text-gray-500">Total paid: <strong class="text-emerald-600">${formatINR(totalPaid)}</strong></span>
          </div>
          <div class="max-h-[500px] overflow-y-auto border border-gray-200 rounded-xl">
            <table class="w-full text-left">
              <thead class="bg-gray-50 border-b border-gray-200 text-gray-600 text-[11px] uppercase font-bold sticky top-0">
                <tr>
                  <th class="py-2.5 px-3">#</th>
                  <th class="py-2.5 px-3">Agent</th>
                  <th class="py-2.5 px-3">Payment Date</th>
                  <th class="py-2.5 px-3">Cycle Period</th>
                  <th class="py-2.5 px-3">Grand Total</th>
                  <th class="py-2.5 px-3">Paid Amount</th>
                  <th class="py-2.5 px-3">Status</th>
                  <th class="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </div>
      `,
      showConfirmButton: false,
      showCloseButton: true
    });
  } catch (e) {
    console.error(e);
    showToast('Failed to load history', 'error');
  }
}

// ================================================================
// ADJUSTMENT SYSTEM (Bonus / Deduction / Advance etc.)
// ================================================================
let currentAdjustmentAgent = null;

async function openAddAdjustmentModal(defaultAgent = '') {
  const users = await getData('users', false);
  const activeAgents = getActiveAgents(users);

  const agentOptions = Object.entries(activeAgents).map(([uname, u]) =>
    `<option value="${uname}" ${uname === defaultAgent ? 'selected' : ''}>${u.name || uname} (${uname})</option>`
  ).join('');

  const now = new Date();
  const todayDate = getLocalYMD(now);
  const curTime = now.toTimeString().slice(0, 5);

  const { value: formValues } = await Swal.fire({
    title: '➕ Add Payment / Adjustment',
    width: '560px',
    html: `
      <div class="text-left text-xs space-y-3 font-sans pt-1">
        <div class="grid grid-cols-2 gap-2">
          <div>
            <label class="block font-semibold text-gray-700 mb-1">Select Agent</label>
            <select id="adj_agent" class="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white">
              ${agentOptions}
            </select>
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">Type</label>
            <select id="adj_type" class="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white">
              <option value="Bonus">🎁 Bonus (Add)</option>
              <option value="Incentive">⭐ Extra Incentive (Add)</option>
              <option value="Extra Salary">💵 Extra Salary (Add)</option>
              <option value="Advance">💸 Salary Advance (Deduct)</option>
              <option value="Penalty">⚠️ Penalty / Cut (Deduct)</option>
              <option value="Fuel/Travel Allowance">⛽ Fuel / Travel Allowance (Add)</option>
              <option value="Other Adjustment">📝 Other Adjustment</option>
            </select>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div>
            <label class="block font-semibold text-gray-700 mb-1">Amount (₹)</label>
            <input type="number" id="adj_amount" min="1" placeholder="e.g. 500" class="w-full p-2 border border-gray-300 rounded-lg text-sm" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">Date & Time</label>
            <div class="flex gap-1">
              <input type="date" id="adj_date" value="${todayDate}" class="w-2/3 p-2 border border-gray-300 rounded-lg text-xs" />
              <input type="time" id="adj_time" value="${curTime}" class="w-1/3 p-2 border border-gray-300 rounded-lg text-xs" />
            </div>
          </div>
        </div>

        <div class="p-3 bg-gray-50 border border-gray-200 rounded-xl space-y-2">
          <div class="font-semibold text-gray-800 text-[11px] uppercase tracking-wide">Adjustment Rules</div>

          <div class="flex items-center justify-between">
            <span class="text-gray-700 font-medium">Salary Effect:</span>
            <select id="adj_is_deduction" class="p-1 border border-gray-300 rounded text-xs bg-white">
              <option value="add">➕ Add to Salary (Earnings)</option>
              <option value="deduct">➖ Deduct from Salary</option>
              <option value="neutral">Neutral (Record only)</option>
            </select>
          </div>

          <div class="flex items-center justify-between">
            <span class="text-gray-700 font-medium">Deduct from Pickup/Reject Incentives?</span>
            <select id="adj_deduct_incentives" class="p-1 border border-gray-300 rounded text-xs bg-white">
              <option value="no">No (Base salary only)</option>
              <option value="yes">Yes (Can cut from incentives)</option>
            </select>
          </div>
        </div>

        <div>
          <label class="block font-semibold text-gray-700 mb-1">Reason / Notes</label>
          <input type="text" id="adj_reason" placeholder="e.g. Good performance on Sunday pickup rush" class="w-full p-2 border border-gray-300 rounded-lg text-xs" />
        </div>
      </div>
    `,
    showCancelButton: true,
    confirmButtonText: '💾 Save Adjustment',
    confirmButtonColor: '#4f46e5',
    cancelButtonColor: '#64748b',
    preConfirm: () => {
      const agent = document.getElementById('adj_agent').value;
      const amount = Number(document.getElementById('adj_amount').value);
      const type = document.getElementById('adj_type').value;
      const date = document.getElementById('adj_date').value;
      const time = document.getElementById('adj_time').value;
      const effect = document.getElementById('adj_is_deduction').value;
      const deductIncentives = document.getElementById('adj_deduct_incentives').value;
      const reason = document.getElementById('adj_reason').value.trim();

      if (!agent) { Swal.showValidationMessage('Select an agent'); return false; }
      if (!amount || amount <= 0) { Swal.showValidationMessage('Enter a valid amount'); return false; }
      if (!date) { Swal.showValidationMessage('Select a date'); return false; }

      return { agent, amount, type, date, time, effect, deductIncentives, reason };
    }
  });

  if (!formValues) return;

  try {
    const adjId = 'adj_' + Date.now();
    const entry = {
      id: adjId,
      agent: formValues.agent,
      amount: formValues.amount,
      type: formValues.type,
      date: formValues.date,
      time: formValues.time || '12:00',
      timestamp: new Date(`${formValues.date}T${formValues.time || '12:00'}`).getTime() || Date.now(),
      effect: formValues.effect,
      deductIncentives: formValues.deductIncentives === 'yes',
      reason: formValues.reason || 'None',

      // History meta
      createdAt: Date.now(),
      createdBy: 'admin',
      createdByName: 'Admin',
      status: 'ACTIVE', // ACTIVE | REVERTED
      settledInCycle: null,
      settledAt: null
    };

    await db.ref(`adjustments/${formValues.agent}/${adjId}`).set(entry);
    showToast(`✅ ${formValues.type} of ₹${formValues.amount} saved!`, 'success');

    loadSalaryData(true);
  } catch (e) {
    console.error('Error saving adjustment:', e);
    showToast('Failed to save adjustment', 'error');
  }
}

async function openAdjustmentHistoryModal(agentUsername = null) {
  try {
    const [snap, paymentsSnap] = await Promise.all([
      db.ref('adjustments').once('value'),
      db.ref('salary_payments').once('value')
    ]);
    const allAdjustments = snap.val() || {};
    const allPayments = paymentsSnap.val() || {};

    const paymentIndex = {};
    for (const [uname, uPays] of Object.entries(allPayments)) {
      for (const p of Object.values(uPays)) {
        paymentIndex[p.id] = {
          agent: uname,
          paymentDate: p.paymentDate,
          cycleStartDate: p.cycleStartDate,
          cycleEndDate: p.cycleEndDate,
          status: p.status || 'PAID'
        };
      }
    }

    let list = [];
    if (agentUsername) {
      const agentList = allAdjustments[agentUsername] || {};
      list = Object.values(agentList).map(a => ({ ...a, agent: agentUsername }));
    } else {
      for (const [uname, uAdj] of Object.entries(allAdjustments)) {
        for (const item of Object.values(uAdj)) {
          list.push({ ...item, agent: uname });
        }
      }
    }

    list.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

    let rowsHtml = '';
    if (!list.length) {
      rowsHtml = '<tr><td colspan="8" class="text-center py-6 text-gray-400">No adjustment entries found.</td></tr>';
    } else {
      rowsHtml = list.map(item => {
        const isAdd = item.effect === 'add';
        const isDeduct = item.effect === 'deduct';
        const colorClass = isAdd ? 'text-emerald-700 bg-emerald-50' : (isDeduct ? 'text-rose-700 bg-rose-50' : 'text-gray-700 bg-gray-50');
        const sign = isAdd ? '+₹' : (isDeduct ? '-₹' : '₹');

        const isReverted = item.status === 'REVERTED';

        let cycleLabel = '—';
        if (item.settledInCycle && paymentIndex[item.settledInCycle]) {
          const p = paymentIndex[item.settledInCycle];
          cycleLabel = `${p.cycleStartDate || '—'} → ${p.cycleEndDate || '—'}`;
          if (p.status === 'UNDONE') {
            cycleLabel += ' (undone)';
          }
        } else {
          cycleLabel = 'Current / Open';
        }

        let statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800">🟢 ACTIVE</span>';
        if (isReverted) {
          statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-gray-200 text-gray-700">↩️ REVERTED</span>';
        } else if (item.settledInCycle) {
          statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">✅ SETTLED</span>';
        }

        const createdInfo = item.createdAt
          ? new Date(item.createdAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })
          : '—';

        const revertBtn = isReverted
          ? `<span class="text-[10px] text-gray-400">Reverted</span>`
          : `<button onclick="revertAdjustment('${item.agent}','${item.id}')" class="text-amber-600 hover:text-amber-800 font-semibold p-1" title="Revert">↩️</button>
             <button onclick="deleteAdjustment('${item.agent}','${item.id}')" class="text-rose-500 hover:text-rose-700 font-semibold p-1" title="Delete permanently">🗑</button>`;

        return `
          <tr class="border-b border-gray-100 hover:bg-gray-50 text-xs ${isReverted ? 'opacity-60' : ''}">
            <td class="py-2.5 px-3 font-medium text-gray-800 whitespace-nowrap">${item.date || '—'} <span class="text-gray-400 font-mono">${item.time || ''}</span></td>
            <td class="py-2.5 px-3 font-semibold text-gray-700">${item.agent}</td>
            <td class="py-2.5 px-3"><span class="px-2 py-0.5 rounded font-semibold ${colorClass}">${item.type || '—'}</span></td>
            <td class="py-2.5 px-3 font-bold ${isAdd ? 'text-emerald-600' : (isDeduct ? 'text-rose-600' : 'text-gray-800')}">${sign}${item.amount || 0}</td>
            <td class="py-2.5 px-3 text-gray-600 max-w-[160px] truncate" title="${esc(item.reason || '')}">${esc(item.reason || '—')}</td>
            <td class="py-2.5 px-3 text-gray-600 whitespace-nowrap">${cycleLabel}</td>
            <td class="py-2.5 px-3">${statusBadge}<div class="text-[9px] text-gray-400 mt-0.5">by ${item.createdByName || item.createdBy || 'admin'} · ${createdInfo}</div></td>
            <td class="py-2.5 px-3 text-right whitespace-nowrap">${revertBtn}</td>
          </tr>
        `;
      }).join('');
    }

    await Swal.fire({
      title: agentUsername ? `Adjustment History: ${agentUsername}` : '📋 All Payments & Adjustments',
      width: '1150px',
      html: `
        <div class="text-left py-2 font-sans">
          <div class="flex items-center justify-between mb-3 flex-wrap gap-2">
            <span class="text-xs text-gray-500 font-medium">Total entries: <strong>${list.length}</strong></span>
            <button onclick="Swal.close(); openAddAdjustmentModal('${agentUsername || ''}')" class="px-3 py-1 bg-indigo-600 text-white rounded-lg text-xs font-semibold hover:bg-indigo-700">
              ➕ Add New
            </button>
          </div>
          <div class="max-h-[460px] overflow-y-auto border border-gray-200 rounded-xl">
            <table class="w-full text-left">
              <thead class="bg-gray-50 border-b border-gray-200 text-gray-600 text-[11px] uppercase font-bold sticky top-0">
                <tr>
                  <th class="py-2.5 px-3">Date/Time</th>
                  <th class="py-2.5 px-3">Agent</th>
                  <th class="py-2.5 px-3">Type</th>
                  <th class="py-2.5 px-3">Amount</th>
                  <th class="py-2.5 px-3">Reason / Notes</th>
                  <th class="py-2.5 px-3">Cycle</th>
                  <th class="py-2.5 px-3">Status</th>
                  <th class="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
          <p class="text-[11px] text-gray-400 mt-3">💡 Revert: settled adjustment ko wapas active kar dega (data safe). Delete: Firebase se permanently hata dega (irreversible).</p>
        </div>
      `,
      showConfirmButton: false,
      showCloseButton: true
    });
  } catch (e) {
    console.error(e);
    showToast('Failed to load history', 'error');
  }
}

async function revertAdjustment(agent, id) {
  const confirm = await Swal.fire({
    title: 'Revert this Adjustment?',
    html: `
      <div class="text-left text-xs space-y-2">
        <p class="text-gray-600">Is adjustment ko revert karne par:</p>
        <ul class="list-disc list-inside text-gray-700 space-y-1 ml-1">
          <li>Status <strong>REVERTED</strong> ho jaayega</li>
          <li>Salary calculation se effect hat jaayega</li>
          <li>Data delete nahi hoga — history mein dikhega</li>
        </ul>
      </div>
    `,
    icon: 'question',
    showCancelButton: true,
    confirmButtonText: '↩️ Yes, Revert',
    cancelButtonText: 'Cancel',
    confirmButtonColor: '#d97706',
    cancelButtonColor: '#64748b'
  });

  if (!confirm.isConfirmed) return;

  try {
    await db.ref(`adjustments/${agent}/${id}`).update({
      status: 'REVERTED',
      revertedAt: Date.now(),
      revertedBy: 'admin',
      settledInCycle: null,
      settledAt: null
    });

    showToast('↩️ Adjustment reverted', 'success');
    loadSalaryData(true);
    setTimeout(() => openAdjustmentHistoryModal(agent), 300);
  } catch (e) {
    console.error(e);
    showToast('Failed to revert', 'error');
  }
}

async function deleteAdjustment(agent, id) {
  const confirm = await Swal.fire({
    title: 'Delete Adjustment?',
    html: `
      <div class="text-left text-xs">
        <p class="text-rose-600 font-semibold mb-2">⚠️ This will PERMANENTLY delete this adjustment from Firebase.</p>
        <p class="text-gray-600">Agar sirf effect hatana hai to <strong>Revert</strong> use karein.</p>
      </div>
    `,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#64748b',
    confirmButtonText: 'Yes, Delete Permanently'
  });

  if (!confirm.isConfirmed) return;

  try {
    await db.ref(`adjustments/${agent}/${id}`).remove();
    showToast('Adjustment deleted', 'info');
    loadSalaryData(true);
    setTimeout(() => openAdjustmentHistoryModal(agent), 300);
  } catch (e) {
    showToast('Failed to delete', 'error');
  }
}

// ================================================================
// GLOBAL SEARCH
// ================================================================
async function openGlobalSearch() {
  const modal = $('globalSearchModal');
  const input = $('globalSearchModalInput');
  const results = $('globalSearchModalResults');

  if (!modal || !input || !results) return;

  modal.classList.add('open');
  input.value = '';
  results.innerHTML = `<div class="empty-state"><i data-lucide="inbox"></i><p class="text-sm font-medium">Type to start searching</p></div>`;

  setTimeout(() => input.focus(), 300);

  if (!allOrders.length) await loadOrders(false);

  if (!inventoryList.length) {
    inventoryList = allOrders.filter(item => item.status === 'pickup' && !item.sold);
  }

  if (!salesList.length) {
    salesList = allOrders.filter(item => item.sold === true && item.status !== 'on_hold');
  }

  if (!agentsList.length) await loadAgents(false);

  const allData = [];

  allOrders.forEach(item => {
    allData.push({ ...item, _category: 'Orders', _type: 'order' });
  });

  inventoryList.forEach(item => {
    allData.push({ ...item, _category: 'Inventory', _type: 'inventory' });
  });

  salesList.forEach(item => {
    allData.push({ ...item, _category: 'Sales', _type: 'sale' });
  });

  agentsList.forEach(item => {
    allData.push({
      name: item.name,
      username: item.username,
      mobile: item.mobile,
      _category: 'Agents',
      _type: 'agent',
      id: item.username
    });
  });

  modal._searchData = allData;

  if (window.Fuse) {
    modal._searchFuse = new Fuse(allData, {
      keys: ['orderId', 'phoneModel', 'imei', 'customerName', 'buyerName', 'agent', 'name', 'username', 'mobile', 'color', 'value'],
      threshold: 0.3,
      includeScore: true,
      ignoreLocation: true,
      shouldSort: true,
      minMatchCharLength: 2
    });
  } else {
    modal._searchFuse = null;
  }

  input.oninput = function () {
    const query = this.value.trim();

    if (!query) {
      results.innerHTML = `<div class="empty-state"><i data-lucide="inbox"></i><p class="text-sm font-medium">Type to start searching</p></div>`;
      return;
    }

    let resultItems = [];

    if (modal._searchFuse) {
      resultItems = modal._searchFuse.search(query);
    } else {
      const lower = query.toLowerCase();

      resultItems = allData.filter(item => {
        const text = [
          item.orderId,
          item.phoneModel,
          item.imei,
          item.customerName,
          item.buyerName,
          item.agent,
          item.name,
          item.username,
          item.mobile
        ].filter(Boolean).join(' ').toLowerCase();

        return text.includes(lower);
      }).map(item => ({ item }));
    }

    if (!resultItems.length) {
      results.innerHTML = `<div class="empty-state"><i data-lucide="search"></i><p class="text-sm font-medium">No results found</p></div>`;
      return;
    }

    const groups = {};

    resultItems.forEach(r => {
      const cat = r.item._category || 'Other';
      if (!groups[cat]) groups[cat] = [];
      groups[cat].push(r);
    });

    let html = '';

    for (const [cat, items] of Object.entries(groups)) {
      const catId = `cat-${cat.replace(/\s+/g, '-')}`;

      html += `<div class="category-group"><div class="category-title">${cat} <span class="count-badge">${items.length}</span></div>`;

      items.slice(0, 10).forEach(r => {
        const item = r.item;

        let label = '';
        let desc = '';
        let badge = '';
        let onClick = '';

        if (item._type === 'order' || item._type === 'inventory' || item._type === 'sale') {
          label = item.orderId || item.id;
          desc = item.phoneModel || '';
          badge = `<span class="badge-status ${getStatusClass(item)}">${getStatusDisplay(item)}</span>`;
          onClick = `onclick="viewOrder('${item.id || item.orderId}')"`;
        } else if (item._type === 'agent') {
          label = item.name || item.username;
          desc = item.username + (item.mobile ? ' | ' + item.mobile : '');
          badge = `<span class="badge-status admin">Agent</span>`;
          onClick = `onclick="viewAgentActivity('${item.username}')"`;
        }

        html += `
          <div class="result-item" ${onClick}>
            <div>
              <span class="text-mono">${label}</span>
              <span class="text-desc">${desc}</span>
            </div>
            <div class="action-buttons">${badge}</div>
          </div>
        `;
      });

      if (items.length > 10) {
        html += `<div id="${catId}-hidden" style="display:none;">`;

        items.slice(10).forEach(r => {
          const item = r.item;

          let label = '';
          let desc = '';
          let badge = '';
          let onClick = '';

          if (item._type === 'order' || item._type === 'inventory' || item._type === 'sale') {
            label = item.orderId || item.id;
            desc = item.phoneModel || '';
            badge = `<span class="badge-status ${getStatusClass(item)}">${getStatusDisplay(item)}</span>`;
            onClick = `onclick="viewOrder('${item.id || item.orderId}')"`;
          } else if (item._type === 'agent') {
            label = item.name || item.username;
            desc = item.username + (item.mobile ? ' | ' + item.mobile : '');
            badge = `<span class="badge-status admin">Agent</span>`;
            onClick = `onclick="viewAgentActivity('${item.username}')"`;
          }

          html += `
            <div class="result-item" ${onClick}>
              <div>
                <span class="text-mono">${label}</span>
                <span class="text-desc">${desc}</span>
              </div>
              <div class="action-buttons">${badge}</div>
            </div>
          `;
        });

        html += `</div>`;
        html += `<button class="show-more-btn" onclick="toggleShowMore('${catId}', ${items.length}, this)">+${items.length - 10} more</button>`;
      }

      html += `</div>`;
    }

    results.innerHTML = html;
    refreshIcons();
  };
}

function closeGlobalSearch() {
  $('globalSearchModal')?.classList.remove('open');
  setVal('globalSearchModalInput', '');
}

function toggleShowMore(catId, totalItems, btn) {
  const hiddenDiv = $(catId + '-hidden');

  if (!hiddenDiv || !btn) return;

  if (hiddenDiv.style.display === 'none') {
    hiddenDiv.style.display = 'block';
    btn.textContent = `Show less (${totalItems - 10} hidden)`;
  } else {
    hiddenDiv.style.display = 'none';
    btn.textContent = `+${totalItems - 10} more`;
  }
}

// ================================================================
// LIVE SEARCH DROPDOWN
// ================================================================
function setupLiveSearch(inputId, dropdownId, dataSource, fields) {
  const input = $(inputId);
  const dropdown = $(dropdownId);

  if (!input || !dropdown) return;

  input._lsData = dataSource;
  input._lsFields = fields;

  if (input._lsInit) return;

  input._lsInit = true;

  const handleInput = debounce(function () {
    const query = this.value.trim();
    const data = this._lsData || [];
    const searchFields = this._lsFields || [];

    if (!query) {
      dropdown.classList.remove('open');
      dropdown.innerHTML = '';
      return;
    }

    let results = [];

    if (window.Fuse) {
      const fuse = new Fuse(data, {
        keys: searchFields,
        threshold: 0.3,
        includeScore: true,
        ignoreLocation: true,
        minMatchCharLength: 2
      });

      results = fuse.search(query);
    } else {
      const lower = query.toLowerCase();

      results = data.filter(item => {
        const text = searchFields.map(f => item[f]).filter(Boolean).join(' ').toLowerCase();
        return text.includes(lower);
      }).map(item => ({ item }));
    }

    if (!results.length) {
      dropdown.innerHTML = `<div class="empty-dropdown">No matches found</div>`;
      dropdown.classList.add('open');
      return;
    }

    let html = '';
    const maxResults = 10;

    results.slice(0, maxResults).forEach((r) => {
      const item = r.item;

      let primary = '';
      let extra = [];
      let clickAction = '';
      const id = item.id || '';

      if (item.orderId) {
        primary = item.orderId;

        if (item.phoneModel) extra.push(item.phoneModel);
        if (item.imei) extra.push('IMEI: ' + item.imei);
        if (item.customerName) extra.push('Cust: ' + item.customerName);
        if (item.agent) extra.push('Agent: ' + item.agent);

        if (id) clickAction = `onclick="viewOrder('${id}')"`;
      } else if (item.name) {
        primary = item.name;
        if (item.mobile) extra.push('📱 ' + item.mobile);
        if (item.username) clickAction = `onclick="viewAgentActivity('${item.username}')"`;
      } else {
        primary = item.id || 'Item';
        if (id) clickAction = `onclick="viewOrder('${id}')"`;
      }

      html += `
        <div class="dropdown-item" data-id="${id}" ${clickAction}>
          <div>
            <div class="item-primary">${primary}</div>
            <div class="item-secondary">${extra.join(' · ')}</div>
          </div>
          ${item.value !== undefined ? `<span class="item-badge">${formatINR(item.value)}</span>` : ''}
        </div>
      `;
    });

    if (results.length > maxResults) {
      html += `<div class="dropdown-item" style="color:#94a3b8; font-size:0.8rem; text-align:center;">+${results.length - maxResults} more</div>`;
    }

    dropdown.innerHTML = html;
    dropdown.classList.add('open');
  }, 250);

  input.addEventListener('input', handleInput);

  input.addEventListener('focus', function () {
    if (this.value.trim()) handleInput.call(this);
  });

  document.addEventListener('click', function (e) {
    if (!dropdown.contains(e.target) && e.target !== input) {
      dropdown.classList.remove('open');
    }
  });
}

// ================================================================
// REFRESH ALL
// ================================================================
async function refreshAll() {
  if (isRefreshing) return;

  isRefreshing = true;
  showToast('🔄 Refreshing...', 'info');

  invalidate('pickups', 'pending', 'users', 'deposits', 'attendance', 'salary_payments', 'returns', 'commission_config', 'commission_history');

  await Promise.allSettled([
    loadDashboard(true),
    loadOrders(true),
    loadPendingAdmin(true),
    loadRejectedAdmin(true),
    loadInventory(true),
    loadSales(true),
    loadReturns(true),
    loadDeposits(true),
    loadAgents(true),
    loadOutsidePickups(true),
    loadCommissionPage(true)
  ]);

  isRefreshing = false;
  showToast('✅ Refreshed', 'success');
}

// ================================================================
// LIVE CLOCK
// ================================================================
function updateClock() {
  const el = $('liveTime');
  if (!el) return;

  const now = new Date();
  el.textContent = now.toTimeString().slice(0, 8);
}

setInterval(updateClock, 1000);
updateClock();

// ================================================================
// INJECT SALARY HEADER BUTTONS
// ================================================================
function injectSalaryHeaderButtons() {
  const recalcBtn = document.querySelector('button[onclick="recalculateAllSalary()"]');
  if (!recalcBtn || !recalcBtn.parentElement) return;

  const parent = recalcBtn.parentElement;

  if (!$('globalAdjustBtn')) {
    const adjBtn = document.createElement('button');
    adjBtn.id = 'globalAdjustBtn';
    adjBtn.className = 'btn-action edit';
    adjBtn.innerHTML = '<i data-lucide="list"></i> Adjustments';
    adjBtn.onclick = () => openAdjustmentHistoryModal(null);
    parent.appendChild(adjBtn);
  }

  if (!$('globalPayHistBtn')) {
    const payHistBtn = document.createElement('button');
    payHistBtn.id = 'globalPayHistBtn';
    payHistBtn.className = 'btn-action view';
    payHistBtn.innerHTML = '<i data-lucide="receipt"></i> Paid History';
    payHistBtn.onclick = () => openAllPaymentsHistoryModal();
    parent.appendChild(payHistBtn);
  }

  if (!$('dateActivitiesBtn')) {
    const dateBtn = document.createElement('button');
    dateBtn.id = 'dateActivitiesBtn';
    dateBtn.className = 'btn-action save';
    dateBtn.innerHTML = '<i data-lucide="calendar-clock"></i> Date Activities';
    dateBtn.title = 'View / adjust incentive for a specific date';
    dateBtn.onclick = () => promptDateActivities();
    parent.appendChild(dateBtn);
  }

  refreshIcons();
}

// ================================================================
// INIT
// ================================================================
document.addEventListener('DOMContentLoaded', () => {
  refreshIcons();
  loadDashboard(true);

  const attendanceDate = $('attendanceDate');
  if (attendanceDate) attendanceDate.value = getLocalYMD();

  const today = new Date();

  const salaryMonth = $('salaryMonth');
  if (salaryMonth) salaryMonth.value = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0');

  const salaryDate = $('salaryDate');
  if (salaryDate) salaryDate.value = getLocalYMD();

  const depositDate = $('depositDate');
  if (depositDate) depositDate.value = getLocalYMD();

  // Inject "Current Cycle" button dynamically (no HTML change)
  const salaryToggleBar = $('salaryModeDate')?.parentElement;
  if (salaryToggleBar && !$('salaryModeCurrentCycle')) {
    const btn = document.createElement('button');
    btn.id = 'salaryModeCurrentCycle';
    btn.className = 'salary-toggle-btn';
    btn.textContent = 'Current Cycle';
    btn.onclick = () => setSalaryMode('current_cycle');
    salaryToggleBar.appendChild(btn);
  }

  // Inject global salary header buttons
  injectSalaryHeaderButtons();

  const agentRole = document.querySelector('input[name="regRole"][value="agent"]');
  if (agentRole) agentRole.checked = true;

  toggleAdminFields();
  setSalaryMode('today');

  // Auto refresh only when tab visible
  setInterval(() => {
    if (document.hidden) return;
    refreshCurrentPage(true);
  }, 300000);

  showToast('👋 Welcome', 'info', 2000);
});

// ================================================================
// MODALS / KEYBOARD
// ================================================================
const detailModal = $('detailModal');

if (detailModal) {
  detailModal.addEventListener('click', function (e) {
    if (e.target === this) closeDetail();
  });
}

const sellModal = $('sellModal');

if (sellModal) {
  sellModal.addEventListener('click', function (e) {
    if (e.target === this) closeSellModal();
  });
}

const activityModal = $('activityModal');

if (activityModal) {
  activityModal.addEventListener('click', function (e) {
    if (e.target === this) closeActivityModal();
  });
}

const imgViewerModal = $('imgViewerModal');

if (imgViewerModal) {
  imgViewerModal.addEventListener('click', function (e) {
    if (e.target === this) closeImageViewer();
  });
}

const globalSearchModal = $('globalSearchModal');

if (globalSearchModal) {
  globalSearchModal.addEventListener('click', function (e) {
    if (e.target === this) closeGlobalSearch();
  });
}

// ================================================================
// OUTSIDE PICKUPS — ADMIN APPROVAL WORKFLOW
// ================================================================
let allOutsidePickups = [];
let outsidePickupFilter = 'pending';

async function loadOutsidePickups(force = false) {
  try {
    const snap = await db.ref('outside_pickups').once('value');
    const data = snap.val() || {};

    allOutsidePickups = Object.entries(data)
      .filter(([, item]) => item && typeof item === 'object')
      .map(([pickupId, item]) => ({ ...item, pickupId }))
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));

    const pendingCount = allOutsidePickups.filter(p => (p.status || 'pending') === 'pending').length;
    setText('outsidePickupsBadge', pendingCount);
    renderOutsidePickupsTable();
  } catch (e) {
    console.error('Outside pickups load error:', e);
    showToast('Error loading outside pickups', 'error');
    setHTML('outsidePickupsTableBody', `<tr><td colspan="9"><div class="empty-state"><i data-lucide="alert-circle"></i><p class="text-sm font-medium text-red-500">Failed to load</p></div></td></tr>`);
    refreshIcons();
  }
}

function setOutsidePickupFilter(filter) {
  outsidePickupFilter = filter || 'all';
  document.querySelectorAll('[data-op-filter]').forEach(button => {
    button.classList.toggle('active', button.dataset.opFilter === outsidePickupFilter);
  });
  renderOutsidePickupsTable();
}

function renderOutsidePickupsTable() {
  const tbody = $('outsidePickupsTableBody');
  if (!tbody) return;

  let list = [...allOutsidePickups];
  if (outsidePickupFilter !== 'all') {
    list = list.filter(p => (p.status || 'pending') === outsidePickupFilter);
  }

  const query = (getVal('outsidePickupSearch') || '').trim().toLowerCase();
  if (query) {
    list = list.filter(p => [
      p.pickupId, p.imei, p.phoneModel, p.rider, p.agentName, p.agent, p.customerName
    ].filter(Boolean).join(' ').toLowerCase().includes(query));
  }

  setText('outsidePickupCountDisplay', `${list.length} pickup${list.length === 1 ? '' : 's'}`);
  if (!list.length) {
    const filterLabel = outsidePickupFilter === 'all' ? '' : outsidePickupFilter;
    tbody.innerHTML = `<tr><td colspan="9"><div class="empty-state"><i data-lucide="inbox"></i><p class="text-sm font-medium">No ${esc(filterLabel)} pickups</p></div></td></tr>`;
    refreshIcons();
    return;
  }

  tbody.innerHTML = list.map((p, index) => {
    const status = p.status || 'pending';
    const statusClass = status === 'approved' ? 'approved' : status === 'rejected' ? 'rejected' : 'reschedule';
    const statusLabel = status === 'approved' ? 'Approved' : status === 'rejected' ? 'Rejected' : 'Pending';
    const createdAt = Number(p.createdAt);
    const dateStr = createdAt
      ? new Date(createdAt).toLocaleDateString('en-IN') + ' ' + new Date(createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
      : (p.timestampIST || '—');

    return `
      <tr class="order-row border-b border-gray-50">
        <td class="py-3 px-4 text-gray-400 font-mono text-xs">${index + 1}</td>
        <td class="py-3 px-4 font-mono font-bold text-gray-800 text-sm">${esc(p.pickupId)}</td>
        <td class="py-3 px-4 text-gray-600 text-sm">${esc(p.phoneModel || '—')}</td>
        <td class="py-3 px-4 hidden md:table-cell font-mono text-xs text-gray-500">${esc(p.imei || '—')}</td>
        <td class="py-3 px-4 font-bold text-gray-700">${formatINR(Number(p.value) || 0)}</td>
        <td class="py-3 px-4 hidden sm:table-cell text-gray-500 text-sm">${esc(p.rider || p.agentName || p.agent || '—')}</td>
        <td class="py-3 px-4 hidden lg:table-cell text-xs text-gray-400">${esc(dateStr)}</td>
        <td class="py-3 px-4"><span class="badge-status ${statusClass}">${statusLabel}</span></td>
        <td class="py-3 px-4">
          <div class="flex items-center gap-1.5">
            <button data-op-action="view" data-op-id="${esc(p.pickupId)}" class="btn-action view" title="View details"><i data-lucide="eye"></i></button>
            ${status === 'pending' ? `
              <button data-op-action="approve" data-op-id="${esc(p.pickupId)}" class="btn-action approve" title="Approve"><i data-lucide="check-circle"></i></button>
              <button data-op-action="reject" data-op-id="${esc(p.pickupId)}" class="btn-action delete" title="Reject"><i data-lucide="x-circle"></i></button>
            ` : ''}
            ${status === 'approved' ? `
              <button data-op-action="copy-whatsapp" data-op-id="${esc(p.pickupId)}" class="btn-action show" title="Copy approval WhatsApp message" aria-label="Copy approval WhatsApp message"><i data-lucide="copy"></i></button>
            ` : ''}
            <button data-op-action="edit" data-op-id="${esc(p.pickupId)}" class="btn-action edit" title="Edit pickup" aria-label="Edit pickup"><i data-lucide="pencil"></i></button>
            <button data-op-action="delete" data-op-id="${esc(p.pickupId)}" class="btn-action delete" title="Permanently delete pickup" aria-label="Permanently delete pickup"><i data-lucide="trash-2"></i></button>
          </div>
        </td>
      </tr>`;
  }).join('');

  refreshIcons();
}

const outsidePickupsTableBody = $('outsidePickupsTableBody');
if (outsidePickupsTableBody) {
  outsidePickupsTableBody.addEventListener('click', event => {
    const button = event.target.closest('button[data-op-action]');
    if (!button) return;
    const pickupId = button.dataset.opId;
    const actions = {
      view: viewOutsidePickup,
      approve: approveOutsidePickup,
      reject: rejectOutsidePickup,
      'copy-whatsapp': copyOutsidePickupWhatsApp,
      edit: editOutsidePickup,
      delete: deleteOutsidePickup
    };
    const action = actions[button.dataset.opAction];
    if (action) action(pickupId);
  });
}

async function editOutsidePickup(pickupId) {
  if (!pickupId) return;

  try {
    const pickupRef = db.ref('outside_pickups/' + pickupId);
    const snap = await pickupRef.once('value');
    const pickup = snap.val();
    if (!pickup) {
      showToast('Pickup not found', 'error');
      return;
    }

    const result = await Swal.fire({
      title: 'Edit Outside Pickup',
      html: `
        <div class="text-left space-y-3">
          <label class="block text-xs font-semibold text-gray-600">Phone Model
            <input id="op-edit-model" class="swal2-input" value="${esc(pickup.phoneModel || '')}" placeholder="Phone model">
          </label>
          <label class="block text-xs font-semibold text-gray-600">IMEI
            <input id="op-edit-imei" class="swal2-input" value="${esc(pickup.imei || '')}" placeholder="IMEI">
          </label>
          <label class="block text-xs font-semibold text-gray-600">Value (₹)
            <input id="op-edit-value" type="number" min="0" step="1" class="swal2-input" value="${Number(pickup.value) || 0}" placeholder="Value">
          </label>
          <div class="grid grid-cols-2 gap-2">
            <label class="block text-xs font-semibold text-gray-600">RAM
              <input id="op-edit-ram" class="swal2-input" value="${esc(pickup.ram || '')}" placeholder="RAM">
            </label>
            <label class="block text-xs font-semibold text-gray-600">Storage
              <input id="op-edit-storage" class="swal2-input" value="${esc(pickup.storage || '')}" placeholder="Storage">
            </label>
          </div>
          <label class="block text-xs font-semibold text-gray-600">Network
            <input id="op-edit-network" class="swal2-input" value="${esc(pickup.networkType || '')}" placeholder="Network">
          </label>
          <label class="block text-xs font-semibold text-gray-600">Customer Name
            <input id="op-edit-customer" class="swal2-input" value="${esc(pickup.customerName || '')}" placeholder="Customer name">
          </label>
          <label class="block text-xs font-semibold text-gray-600">Rider
            <input id="op-edit-rider" class="swal2-input" value="${esc(pickup.rider || pickup.agentName || pickup.agent || '')}" placeholder="Rider">
          </label>
          <label class="block text-xs font-semibold text-gray-600">Aadhaar Number
            <input id="op-edit-aadhaar" class="swal2-input" value="${esc(pickup.aadhaarNumber || '')}" placeholder="Optional">
          </label>
          <label class="block text-xs font-semibold text-gray-600">Bill Number
            <input id="op-edit-bill" class="swal2-input" value="${esc(pickup.billNumber || '')}" placeholder="Optional">
          </label>
        </div>`,
      focusConfirm: false,
      showCancelButton: true,
      confirmButtonText: 'Save Changes',
      cancelButtonText: 'Cancel',
      confirmButtonColor: '#4f46e5',
      preConfirm: () => {
        const valueInput = document.getElementById('op-edit-value');
        const value = Number(valueInput.value);
        if (!Number.isFinite(value) || value < 0) {
          Swal.showValidationMessage('Please enter a valid non-negative value.');
          return false;
        }

        return {
          phoneModel: document.getElementById('op-edit-model').value.trim(),
          imei: document.getElementById('op-edit-imei').value.trim(),
          value,
          ram: document.getElementById('op-edit-ram').value.trim(),
          storage: document.getElementById('op-edit-storage').value.trim(),
          networkType: document.getElementById('op-edit-network').value.trim(),
          customerName: document.getElementById('op-edit-customer').value.trim(),
          rider: document.getElementById('op-edit-rider').value.trim(),
          aadhaarNumber: document.getElementById('op-edit-aadhaar').value.trim(),
          billNumber: document.getElementById('op-edit-bill').value.trim()
        };
      }
    });
    if (!result.isConfirmed) return;

    const duplicate = await findDuplicateImei(result.value.imei, pickupId);
    if (duplicate) {
      const source = duplicate.source === 'pickups' ? 'existing inventory' : 'another outside pickup';
      await Swal.fire({
        icon: 'error',
        title: 'IMEI Already in Use',
        text: `This IMEI is already present in ${source}. Please use a different IMEI.`,
        confirmButtonColor: '#dc2626'
      });
      return;
    }

    const updates = {};
    const editChanges = [];
    Object.entries(result.value).forEach(([field, value]) => {
      updates[`outside_pickups/${pickupId}/${field}`] = value;
      const before = pickup[field] === undefined || pickup[field] === null ? '' : String(pickup[field]).trim();
      const after = value === undefined || value === null ? '' : String(value).trim();
      if (before !== after) {
        const labels = { phoneModel: 'Phone Model', imei: 'IMEI', value: 'Purchase Price', ram: 'RAM', storage: 'Storage', networkType: 'Network', customerName: 'Customer Name', rider: 'Rider', aadhaarNumber: 'Aadhaar Number', billNumber: 'Bill Number' };
        editChanges.push({ field, label: labels[field] || field, oldValue: field === 'value' ? formatINR(Number(pickup[field]) || 0) : (before || '—'), newValue: field === 'value' ? formatINR(Number(value) || 0) : (after || '—') });
      }
    });
    updates[`outside_pickups/${pickupId}/ramStorage`] =
      [result.value.ram, result.value.storage].filter(Boolean).join('/');

    let editEntry = null;
    if (editChanges.length > 0) {
      const now = new Date();
      const priorOutsideHistory = Array.isArray(pickup.editHistory) ? pickup.editHistory : [];
      const shifted = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      let hrs = shifted.getUTCHours();
      const ampm = hrs >= 12 ? 'PM' : 'AM';
      hrs = hrs % 12 || 12;
      editEntry = {
        editId: 'edit_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        editedAt: now.toISOString(),
        editedAtIST: `${String(shifted.getUTCDate()).padStart(2, '0')}-${months[shifted.getUTCMonth()]}-${shifted.getUTCFullYear()}, ${String(hrs).padStart(2, '0')}:${String(shifted.getUTCMinutes()).padStart(2, '0')}:${String(shifted.getUTCSeconds()).padStart(2, '0')} ${ampm} IST`,
        editedBy: 'Admin',
        changes: editChanges
      };
      updates[`outside_pickups/${pickupId}/editHistory`] = priorOutsideHistory.concat([editEntry]);
    }

    if (pickup.inventoryCreated === true) {
      const inventorySnap = await db.ref('pickups/' + pickupId).once('value');
      const inventoryItem = inventorySnap.val();
      if (!inventoryItem || inventoryItem.outsidePickup !== true || inventoryItem.orderId !== pickupId) {
        showToast('Linked inventory item was not found; pickup was not updated', 'error');
        return;
      }

      const syncedFields = ['phoneModel', 'imei', 'value', 'ram', 'storage', 'networkType', 'customerName', 'rider', 'aadhaarNumber', 'billNumber'];
      syncedFields.forEach(field => {
        updates[`pickups/${pickupId}/${field}`] = result.value[field];
      });
      updates[`pickups/${pickupId}/ramStorage`] =
        [result.value.ram, result.value.storage].filter(Boolean).join('/');
      if (editChanges.length > 0 && editEntry) {
        const inventoryHistory = Array.isArray(inventoryItem.editHistory) ? inventoryItem.editHistory : [];
        updates[`pickups/${pickupId}/editHistory`] = inventoryHistory.concat([editEntry]);
      }
    }

    await db.ref().update(updates);
    invalidate('pickups');
    showToast('Outside pickup updated', 'success');
    await loadOutsidePickups(true);
    if (pickup.inventoryCreated === true && currentPageView === 'inventory') await loadInventory(true);
    if (currentPageView === 'dashboard') loadDashboard(true);
  } catch (e) {
    console.error('Outside pickup edit error:', e);
    showToast('Edit failed: ' + (e.message || 'Unable to update pickup'), 'error');
  }
}

async function deleteOutsidePickup(pickupId) {
  if (!pickupId) return;

  try {
    const pickupRef = db.ref('outside_pickups/' + pickupId);
    const snap = await pickupRef.once('value');
    const pickup = snap.val();
    if (!pickup) {
      showToast('Pickup not found', 'error');
      return;
    }

    const hasLinkedInventory = pickup.inventoryCreated === true || pickup.status === 'approved';
    const confirmation = await Swal.fire({
      icon: 'warning',
      title: 'Permanently Delete Pickup?',
      html: `<p>This permanently removes pickup <strong>${esc(pickupId)}</strong> and cannot be undone.${hasLinkedInventory ? ' Its linked Inventory item will also be deleted.' : ''}</p>`,
      showCancelButton: true,
      confirmButtonText: 'Delete Permanently',
      cancelButtonText: 'Cancel',
      confirmButtonColor: '#dc2626',
      cancelButtonColor: '#64748b'
    });
    if (!confirmation.isConfirmed) return;

    const updates = { [`outside_pickups/${pickupId}`]: null };
    if (hasLinkedInventory) {
      const inventorySnap = await db.ref('pickups/' + pickupId).once('value');
      const inventoryItem = inventorySnap.val();
      if (inventoryItem && (inventoryItem.outsidePickup !== true || inventoryItem.orderId !== pickupId)) {
        showToast('Linked inventory item could not be verified; nothing was deleted', 'error');
        return;
      }
      if (inventoryItem) updates[`pickups/${pickupId}`] = null;
    }

    await db.ref().update(updates);
    invalidate('pickups');
    showToast('Outside pickup permanently deleted', 'success');
    await loadOutsidePickups(true);
    if (hasLinkedInventory && currentPageView === 'inventory') await loadInventory(true);
    if (currentPageView === 'dashboard') loadDashboard(true);
  } catch (e) {
    console.error('Outside pickup delete error:', e);
    showToast('Delete failed: ' + (e.message || 'Unable to delete pickup'), 'error');
  }
}

async function viewOutsidePickup(pickupId) {
  try {
    const snap = await db.ref('outside_pickups/' + pickupId).once('value');
    const p = snap.val();
    if (!p) {
      showToast('Pickup not found', 'error');
      return;
    }

    const status = p.status || 'pending';
    const createdAt = Number(p.createdAt);
    const dateStr = createdAt ? new Date(createdAt).toLocaleString('en-IN') : (p.timestampIST || '—');
    const photos = Array.isArray(p.phoneImages) ? p.phoneImages : [];
    const photoHtml = photos.length
      ? `<div class="grid grid-cols-3 gap-2 mt-2">${photos.map((image, index) => {
          let photoUrl = '';
          try {
            const parsedUrl = new URL(image);
            if (parsedUrl.protocol === 'https:') photoUrl = parsedUrl.href;
          } catch (e) {
            console.warn('Ignoring invalid outside pickup photo URL:', e);
          }
          return photoUrl
            ? `<a href="${esc(photoUrl)}" target="_blank" rel="noopener noreferrer"><img src="${esc(photoUrl)}" class="w-full h-24 object-cover rounded-lg border border-gray-200" loading="lazy" alt="Phone photo ${index + 1}"></a>`
            : '';
        }).join('')}</div>`
      : '<div class="text-xs text-gray-400 italic">No photos</div>';

    const statusBadge = status === 'approved'
      ? '<span class="badge-status approved">Approved</span>'
      : status === 'rejected'
        ? '<span class="badge-status rejected">Rejected</span>'
        : '<span class="badge-status reschedule">Pending Approval</span>';
    const detailHtml = `
      <div class="text-left text-sm space-y-3">
        <div class="flex items-center justify-between flex-wrap gap-2">
          <div>
            <div class="text-[10px] font-bold text-gray-400 uppercase tracking-wide">Pickup ID</div>
            <div class="font-mono font-bold text-lg text-gray-800">${esc(pickupId)}</div>
          </div>
          ${statusBadge}
        </div>
        <div class="bg-gray-50 border border-gray-200 rounded-xl p-3 grid grid-cols-2 gap-2 text-xs">
          <div><span class="text-gray-400 uppercase font-bold text-[10px]">Rider</span><br><strong>${esc(p.rider || p.agentName || p.agent || '—')}</strong></div>
          <div><span class="text-gray-400 uppercase font-bold text-[10px]">Date &amp; Time</span><br><strong>${esc(dateStr)}</strong></div>
        </div>
        <div class="border border-gray-100 rounded-xl p-3 space-y-1.5 text-xs">
          <div class="flex justify-between"><span class="text-gray-500">Model:</span><strong>${esc(p.phoneModel || '—')}</strong></div>
          <div class="flex justify-between"><span class="text-gray-500">IMEI:</span><strong class="font-mono text-[11px]">${esc(p.imei || '—')}</strong></div>
          <div class="flex justify-between"><span class="text-gray-500">RAM / Storage:</span><strong>${esc(p.ram || '—')} / ${esc(p.storage || '—')}</strong></div>
          <div class="flex justify-between"><span class="text-gray-500">Network:</span><strong>${esc(p.networkType || '—')}</strong></div>
          <div class="flex justify-between"><span class="text-gray-500">Agreed Value:</span><strong class="text-green-700">${formatINR(Number(p.value) || 0)}</strong></div>
          <div class="flex justify-between"><span class="text-gray-500">Commission Paid:</span><strong class="text-amber-700">${formatINR(0)}</strong></div>
          <div class="flex justify-between"><span class="text-gray-500">Total Amount:</span><strong>${formatINR(Number(p.value) || 0)}</strong></div>
          ${p.customerName ? `<div class="flex justify-between"><span class="text-gray-500">Customer:</span><strong>${esc(p.customerName)}</strong></div>` : ''}
          ${p.aadhaarNumber ? `<div class="flex justify-between"><span class="text-gray-500">Aadhaar:</span><strong class="font-mono text-[11px]">${esc(p.aadhaarNumber)}</strong></div>` : ''}
          ${p.billNumber ? `<div class="flex justify-between"><span class="text-gray-500">Bill No:</span><strong>${esc(p.billNumber)}</strong></div>` : ''}
        </div>
        <div>
          <div class="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Phone Photos (${photos.length})</div>
          ${photoHtml}
        </div>
        ${status === 'approved' ? `<div class="bg-green-50 border border-green-200 rounded-xl p-3 text-xs text-green-800"><strong>Approved</strong> — Added to Inventory. Approved at: ${esc(p.approvedAt ? new Date(p.approvedAt).toLocaleString('en-IN') : '—')}</div>` : ''}
        ${status === 'rejected' ? `<div class="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-800"><strong>Rejected</strong>${p.rejectReason ? ` — Reason: ${esc(p.rejectReason)}` : ''}</div>` : ''}
        <div class="border-t border-gray-100 pt-3"><div class="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-2">Phone Edit History (${Array.isArray(p.editHistory) ? p.editHistory.length : 0})</div>${Array.isArray(p.editHistory) && p.editHistory.length ? p.editHistory.slice().reverse().map(entry => `<div class="p-2 rounded-lg border border-indigo-100 bg-indigo-50/40 mb-1.5"><div class="text-[10px] font-semibold text-indigo-800 mb-1">${esc(entry.editedAtIST || entry.editedAt || '—')} · ${esc(entry.editedBy || 'Admin')}</div>${(Array.isArray(entry.changes) ? entry.changes : []).map(change => `<div class="text-[11px] py-0.5">${esc(change.label || change.field)}: <span class="text-rose-600">${esc(change.oldValue || '—')}</span> → <span class="text-emerald-700 font-semibold">${esc(change.newValue || '—')}</span></div>`).join('')}</div>`).join('') : '<p class="text-xs text-gray-400 italic">No edits recorded yet.</p>'}</div>
      </div>`;
    const result = await Swal.fire({
      title: 'Outside Pickup Details',
      html: detailHtml,
      width: 'min(640px, 96vw)',
      showCancelButton: true,
      ...(status === 'pending' ? {
        showDenyButton: true,
        confirmButtonText: 'Approve',
        denyButtonText: 'Reject',
        cancelButtonText: 'Close',
        confirmButtonColor: '#059669',
        denyButtonColor: '#dc2626'
      } : {
        confirmButtonText: 'Close',
        confirmButtonColor: '#4f46e5'
      })
    });

    if (status === 'pending' && result.isConfirmed) await approveOutsidePickup(pickupId);
    else if (status === 'pending' && result.isDenied) await rejectOutsidePickup(pickupId);
  } catch (e) {
    console.error('Outside pickup detail error:', e);
    showToast('Error loading pickup details', 'error');
  }
}

function countLiveInventory(pickups) {
  return Object.values(pickups || {}).filter(item => item && item.status === 'pickup' && !item.sold).length;
}

// 🆕 Counts ONLY Outside Pickup inventory records (outsidePickup === true).
// Used by the approval WhatsApp message so the total shows Outside-Only count.
function countOutsideInventory(pickups) {
  return Object.values(pickups || {}).filter(item =>
    item && item.status === 'pickup' && !item.sold && item.outsidePickup === true
  ).length;
}

async function approveOutsidePickup(pickupId) {
  if (!pickupId) return;

  try {
    const snap = await db.ref('outside_pickups/' + pickupId).once('value');
    const p = snap.val();
    if (!p) {
      showToast('Pickup not found', 'error');
      return;
    }
    if ((p.status || 'pending') !== 'pending' || p.inventoryCreated === true) {
      Swal.fire({ icon: 'warning', title: 'Already processed', text: 'Only pending pickups can be approved.', confirmButtonColor: '#4f46e5' });
      return;
    }

    const confirm = await Swal.fire({
      title: 'Approve Outside Pickup?',
      html: `<div class="text-left text-sm space-y-1">
        <p><strong>Pickup ID:</strong> <span class="font-mono">${esc(pickupId)}</span></p>
        <p><strong>Model:</strong> ${esc(p.phoneModel || '—')}</p>
        <p><strong>IMEI:</strong> <span class="font-mono">${esc(p.imei || '—')}</span></p>
        <p><strong>Value:</strong> ${formatINR(Number(p.value) || 0)}</p>
        <p class="text-xs text-gray-600 mt-3 pt-2 border-t border-gray-200">This phone will be added to Flipkart Inventory.</p>
      </div>`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Yes, Approve',
      cancelButtonText: 'Cancel',
      confirmButtonColor: '#059669',
      cancelButtonColor: '#64748b'
    });
    if (!confirm.isConfirmed) return;

    const duplicate = await findDuplicateImei(p.imei, pickupId);
    if (duplicate) {
      const source = duplicate.source === 'pickups' ? 'existing inventory' : 'another outside pickup';
      await Swal.fire({
        icon: 'error',
        title: 'IMEI Already in Use',
        text: `This IMEI is already present in ${source}. Please choose a different IMEI or reject the duplicate record first.`,
        confirmButtonColor: '#dc2626'
      });
      return;
    }

    const nowTs = Date.now();
    const now = new Date(nowTs);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const istDate = new Date(nowTs + 5.5 * 60 * 60 * 1000);
    const istString = `${String(istDate.getUTCDate()).padStart(2, '0')}-${months[istDate.getUTCMonth()]}-${istDate.getUTCFullYear()}, ${String(istDate.getUTCHours() % 12 || 12).padStart(2, '0')}:${String(istDate.getUTCMinutes()).padStart(2, '0')} ${istDate.getUTCHours() >= 12 ? 'PM' : 'AM'} IST`;
    const inventoryRecord = {
      orderId: pickupId,
      status: 'pickup',
      sold: false,
      outsidePickup: true,
      outsidePickupKey: pickupId,
      commission: 0,
      pickup_incentive_override: 0,
      reject_incentive_override: 0,
      phoneModel: p.phoneModel || '',
      imei: p.imei || '',
      value: Number(p.value) || 0,
      ram: p.ram || '',
      storage: p.storage || '',
      ramStorage: p.ramStorage || ((p.ram && p.storage) ? p.ram + '/' + p.storage : ''),
      networkType: p.networkType || '',
      customerName: p.customerName || 'N/A',
      aadhaarNumber: p.aadhaarNumber || '',
      billNumber: p.billNumber || '',
      phoneImages: p.phoneImages || [],
      agent: p.agent || p.agentName || '',
      rider: p.rider || '',
      timestamp: now.toISOString(),
      timestampIST: istString,
      date: now.toLocaleDateString('en-IN'),
      time: now.toLocaleTimeString('en-IN'),
      approvedFromOutsidePickupAt: nowTs
    };

    let transactionIssue = '';
    const transaction = await db.ref('pickups').transaction(currentPickups => {
      const pickups = currentPickups || {};
      const existing = pickups[pickupId];
      if (existing) {
        if (existing.outsidePickup === true && existing.orderId === pickupId) return pickups;
        transactionIssue = 'Pickup ID already exists in inventory.';
        return;
      }

      const imei = String(p.imei || '').trim();
      if (imei && Object.values(pickups).some(item =>
        item && item.status === 'pickup' && String(item.imei || '').trim() === imei
      )) {
        transactionIssue = 'IMEI already exists in inventory.';
        return;
      }

      return { ...pickups, [pickupId]: inventoryRecord };
    }, undefined, false);

    if (!transaction.committed) {
      Swal.fire({
        icon: 'error',
        title: transactionIssue === 'IMEI already exists in inventory.' ? 'IMEI Already in Inventory' : 'Cannot Approve Pickup',
        text: transactionIssue || 'The inventory changed before approval. Refresh and try again.',
        confirmButtonColor: '#dc2626'
      });
      return;
    }

    const committedPickups = transaction.snapshot.val() || {};
    const inventoryCount = countOutsideInventory(committedPickups);
    const approvedPickup = { ...p, pickupId, status: 'approved', approvedAt: nowTs };
    const whatsappMessage = buildOutsidePickupMessage(approvedPickup, inventoryCount);
    await db.ref('outside_pickups/' + pickupId).update({
      status: 'approved',
      inventoryCreated: true,
      approvedAt: nowTs,
      approvedBy: 'admin',
      inventoryCountAtApproval: inventoryCount,
      approvalWhatsAppMessage: whatsappMessage
    });

    invalidate('pickups');
    showToast('Approved and added to inventory', 'success');
    await loadOutsidePickups(true);
    if (currentPageView === 'inventory') loadInventory(true);
    if (currentPageView === 'dashboard') loadDashboard(true);
    await showOutsidePickupApprovedModal(approvedPickup, inventoryCount, whatsappMessage);
  } catch (e) {
    console.error('Outside pickup approval error:', e);
    showToast('Approval failed: ' + (e.message || 'Unable to save pickup'), 'error');
    await loadOutsidePickups(true);
  }
}

async function rejectOutsidePickup(pickupId) {
  if (!pickupId) return;

  try {
    const snap = await db.ref('outside_pickups/' + pickupId).once('value');
    const p = snap.val();
    if (!p) {
      showToast('Pickup not found', 'error');
      return;
    }
    if ((p.status || 'pending') !== 'pending' || p.inventoryCreated === true) {
      Swal.fire({ icon: 'warning', title: 'Already processed', text: 'Only pending pickups can be rejected.', confirmButtonColor: '#4f46e5' });
      return;
    }

    const result = await Swal.fire({
      title: 'Reject Outside Pickup?',
      text: 'Rejecting will not add this phone to inventory.',
      input: 'text',
      inputPlaceholder: 'Reason for rejection (optional)',
      showCancelButton: true,
      confirmButtonText: 'Reject',
      cancelButtonText: 'Cancel',
      confirmButtonColor: '#dc2626',
      cancelButtonColor: '#64748b'
    });
    if (!result.isConfirmed) return;

    const rejectedAt = Date.now();
    let wasProcessed = false;
    const rejection = await db.ref('outside_pickups/' + pickupId).transaction(current => {
      if (!current || (current.status || 'pending') !== 'pending' || current.inventoryCreated === true) {
        wasProcessed = true;
        return;
      }
      return {
        ...current,
        status: 'rejected',
        rejectReason: (result.value || '').trim() || 'No reason provided',
        rejectedAt,
        rejectedBy: 'admin'
      };
    }, undefined, false);

    if (!rejection.committed) {
      showToast(wasProcessed ? 'Pickup was already processed' : 'Rejection was not saved; refresh and try again', 'error');
      return;
    }

    showToast('Pickup rejected', 'info');
    await loadOutsidePickups(true);
    if (currentPageView === 'dashboard') loadDashboard(true);
  } catch (e) {
    console.error('Outside pickup rejection error:', e);
    showToast('Rejection failed: ' + (e.message || 'Unable to save rejection'), 'error');
  }
}

function buildOutsidePickupMessage(p, inventoryCount) {
  const lines = [
    '📦 *OUTSIDE PICKUP — FLIPKART*',
    '',
    `Pickup ID: ${p.pickupId || '—'}`,
    `Rider: ${p.rider || p.agentName || '—'}`,
    `Model: ${p.phoneModel || '—'}`,
    `RAM / ROM: ${p.ram || '—'} / ${p.storage || '—'}`,
    `IMEI: ${p.imei || '—'}`,
    `Network: ${p.networkType || '—'}`,
    `Agreed Value: ₹${(Number(p.value) || 0).toLocaleString('en-IN')}`
  ];
  if (p.customerName && p.customerName !== 'N/A') lines.push(`Customer: ${p.customerName}`);
  if (p.aadhaarNumber) lines.push(`Aadhaar: ${p.aadhaarNumber}`);
  if (p.billNumber) lines.push(`Bill Number: ${p.billNumber}`);
  lines.push('Status: Approved', `Total Flipkart Outside Inventory: ${inventoryCount}`);
  return lines.join('\n');
}

async function copyOutsidePickupWhatsApp(pickupId) {
  try {
    const snap = await db.ref('outside_pickups/' + pickupId).once('value');
    const p = snap.val();
    if (!p || p.status !== 'approved') {
      showToast('Approved pickup not found', 'error');
      return;
    }
    const message = p.approvalWhatsAppMessage || buildOutsidePickupMessage(
      { ...p, pickupId },
      Number(p.inventoryCountAtApproval) || 0
    );
    await copyOutsidePickupMessage(message);
  } catch (e) {
    console.error('Outside pickup WhatsApp message error:', e);
    showToast('Could not copy WhatsApp message', 'error');
  }
}

async function copyOutsidePickupMessage(message) {
  try {
    await navigator.clipboard.writeText(message);
    showToast('Approval WhatsApp message copied', 'success');
  } catch (e) {
    console.warn('Clipboard API unavailable; trying fallback copy:', e);
    const textarea = document.createElement('textarea');
    textarea.value = message;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    try {
      textarea.select();
      const copied = document.execCommand('copy');
      if (!copied) throw new Error('Clipboard fallback copy was unsuccessful');
      showToast('Approval WhatsApp message copied', 'success');
    } catch (fallbackError) {
      console.error('Clipboard fallback failed:', fallbackError);
      showToast('Copy failed', 'error');
    } finally {
      textarea.remove();
    }
  }
}

async function showOutsidePickupApprovedModal(p, inventoryCount, savedMessage) {
  const message = savedMessage || p.approvalWhatsAppMessage || buildOutsidePickupMessage(p, inventoryCount);
  const result = await Swal.fire({
    title: 'Approved — WhatsApp Message',
    html: `<div class="text-left">
      <p class="text-xs text-gray-500 mb-2">Message ready to send to WhatsApp group:</p>
      <pre style="background:#f1f5f9;padding:12px;border-radius:10px;font-size:12px;line-height:1.5;white-space:pre-wrap;max-height:320px;overflow-y:auto;border:1px solid #e2e8f0;text-align:left;font-family:inherit;">${esc(message)}</pre>
    </div>`,
    showDenyButton: true,
    showCancelButton: true,
    confirmButtonText: 'Copy Message',
    denyButtonText: 'Open WhatsApp',
    cancelButtonText: 'Close',
    confirmButtonColor: '#059669',
    denyButtonColor: '#25D366',
    cancelButtonColor: '#64748b',
    width: 'min(560px, 96vw)'
  });

  if (result.isConfirmed) {
    await copyOutsidePickupMessage(message);
  } else if (result.isDenied) {
    window.open('https://wa.me/?text=' + encodeURIComponent(message), '_blank', 'noopener,noreferrer');
  }
}

document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape') {
    closeDetail();
    closeSellModal();
    closeActivityModal();
    closeSidebar();
    closeGlobalSearch();
    closeImageViewer();
  }
});

// ================================================================
// ATTENDANCE CALENDAR SYSTEM
// ================================================================
let currentCalendarYear = new Date().getFullYear();
let currentCalendarMonth = new Date().getMonth() + 1;
let currentCalendarAgent = null;

async function viewAttendanceCalendar(username = null) {
  const users = await getData('users', false);
  const activeAgents = getActiveAgents(users);

  if (!username) {
    const firstKey = Object.keys(activeAgents)[0];
    if (!firstKey) { showToast('No active agents', 'warning'); return; }
    username = firstKey;
  }
  currentCalendarAgent = username;

  renderAttendanceCalendarModal();
}

function changeCalendarMonth(delta) {
  currentCalendarMonth += delta;
  if (currentCalendarMonth > 12) {
    currentCalendarMonth = 1;
    currentCalendarYear++;
  } else if (currentCalendarMonth < 1) {
    currentCalendarMonth = 12;
    currentCalendarYear--;
  }
  renderAttendanceCalendarModal();
}

async function renderAttendanceCalendarModal() {
  const username = currentCalendarAgent;
  const year = currentCalendarYear;
  const month = currentCalendarMonth;
  const monthStr = String(month).padStart(2, '0');

  const users = await getData('users', false);
  const uData = users[username] || { name: username };
  const activeAgents = getActiveAgents(users);

  const monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const monthLabel = `${monthNames[month - 1]} ${year}`;

  const allAtt = await getData('attendance', true);
  const userAtt = (allAtt && allAtt[username]) || {};

  const daysInMonth = new Date(year, month, 0).getDate();
  const firstDayIndex = new Date(year, month - 1, 1).getDay();

  let presentCount = 0;
  let halfDayCount = 0;
  let absentCount = 0;
  let unmarkedCount = 0;

  let calendarCells = '';

  for (let i = 0; i < firstDayIndex; i++) {
    calendarCells += `<div class="p-1 sm:p-2 min-h-[38px] sm:min-h-[50px] bg-gray-50 rounded-lg border border-gray-100 opacity-30"></div>`;
  }

  const todayStr = getLocalYMD();

  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${monthStr}-${String(d).padStart(2, '0')}`;
    const att = userAtt[dateStr] || {};
    const status = att.status || (dateStr <= todayStr ? 'unmarked' : 'future');

    let bg = 'bg-white border-gray-200';
    let text = 'text-gray-400';
    let emoji = '';
    let label = '—';

    if (status === 'present') {
      if (att.half_day === true) {
        halfDayCount++;
        bg = 'bg-amber-50 border-amber-200';
        text = 'text-amber-800 font-bold';
        emoji = '🌗';
        label = 'Half';
      } else {
        presentCount++;
        bg = 'bg-emerald-50 border-emerald-200';
        text = 'text-emerald-800 font-bold';
        emoji = '✅';
        label = 'Present';
      }
    } else if (status === 'absent') {
      absentCount++;
      bg = 'bg-rose-50 border-rose-200';
      text = 'text-rose-800 font-bold';
      emoji = '❌';
      label = 'Absent';
    } else if (status === 'unmarked') {
      unmarkedCount++;
      bg = 'bg-gray-50 border-gray-200';
      text = 'text-gray-500 font-medium';
      emoji = '⚪';
      label = 'None';
    } else {
      bg = 'bg-gray-50 border-gray-100 opacity-60';
      text = 'text-gray-400';
      label = '';
    }

    const isToday = dateStr === todayStr;

    calendarCells += `
      <div class="p-1 sm:p-2 min-h-[40px] sm:min-h-[55px] rounded-lg sm:rounded-xl border ${bg} flex flex-col justify-between cursor-pointer hover:shadow-md transition"
           onclick="quickToggleDay('${username}', '${dateStr}', '${status}', ${att.half_day === true})">
        <div class="flex justify-between items-center text-[10px] sm:text-xs">
          <span class="font-bold ${isToday ? 'px-1 sm:px-1.5 py-0.5 bg-indigo-600 text-white rounded-full text-[9px] sm:text-[10px]' : 'text-gray-700'}">${d}</span>
          ${att.timestamp ? `<span class="hidden sm:inline text-[9px] text-gray-400">${new Date(att.timestamp).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}</span>` : ''}
        </div>
        <div class="text-[9px] sm:text-[11px] mt-0.5 sm:mt-1 ${text} leading-tight">
          ${emoji}<span class="hidden sm:inline"> ${label}</span>
        </div>
      </div>
    `;
  }

  const agentSelectOptions = Object.entries(activeAgents).map(([uname, u]) =>
    `<option value="${uname}" ${uname === username ? 'selected' : ''}>${u.name || uname}</option>`
  ).join('');

  const attendancePercent = daysInMonth > 0 ? Math.round(((presentCount + (halfDayCount * 0.5)) / daysInMonth) * 100) : 0;

  const html = `
    <div class="text-left font-sans">
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3 sm:mb-4 pb-2 sm:pb-3 border-b border-gray-100">
        <div class="flex items-center gap-2">
          <label class="text-[10px] sm:text-xs font-semibold text-gray-600">Agent:</label>
          <select id="cal_agent_select" onchange="currentCalendarAgent=this.value; renderAttendanceCalendarModal();" class="p-1 sm:p-1.5 border border-gray-300 rounded-lg text-[10px] sm:text-xs font-bold text-gray-800 bg-white max-w-[140px] sm:max-w-none">
            ${agentSelectOptions}
          </select>
        </div>

        <div class="flex items-center gap-1 sm:gap-2">
          <button onclick="changeCalendarMonth(-1)" class="px-1.5 sm:px-2.5 py-1 rounded-lg border border-gray-200 hover:bg-gray-100 font-bold text-gray-700 text-[10px] sm:text-xs">◀ <span class="hidden sm:inline">Prev</span></button>
          <span class="font-bold text-[11px] sm:text-sm text-gray-800 min-w-[90px] sm:min-w-[130px] text-center">${monthLabel}</span>
          <button onclick="changeCalendarMonth(1)" class="px-1.5 sm:px-2.5 py-1 rounded-lg border border-gray-200 hover:bg-gray-100 font-bold text-gray-700 text-[10px] sm:text-xs"><span class="hidden sm:inline">Next</span> ▶</button>
        </div>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-1.5 sm:gap-2 mb-3 sm:mb-4 text-center">
        <div class="p-1.5 sm:p-2 bg-emerald-50 border border-emerald-100 rounded-lg sm:rounded-xl">
          <div class="text-[9px] sm:text-[10px] text-emerald-600 font-semibold uppercase">Present</div>
          <div class="text-sm sm:text-lg font-bold text-emerald-800">${presentCount}</div>
        </div>
        <div class="p-1.5 sm:p-2 bg-amber-50 border border-amber-100 rounded-lg sm:rounded-xl">
          <div class="text-[9px] sm:text-[10px] text-amber-600 font-semibold uppercase">Half Day</div>
          <div class="text-sm sm:text-lg font-bold text-amber-800">${halfDayCount}</div>
        </div>
        <div class="p-1.5 sm:p-2 bg-rose-50 border border-rose-100 rounded-lg sm:rounded-xl">
          <div class="text-[9px] sm:text-[10px] text-rose-600 font-semibold uppercase">Absent</div>
          <div class="text-sm sm:text-lg font-bold text-rose-800">${absentCount}</div>
        </div>
        <div class="p-1.5 sm:p-2 bg-indigo-50 border border-indigo-100 rounded-lg sm:rounded-xl">
          <div class="text-[9px] sm:text-[10px] text-indigo-600 font-semibold uppercase">Attendance %</div>
          <div class="text-sm sm:text-lg font-bold text-indigo-800">${attendancePercent}%</div>
        </div>
      </div>

      <div class="grid grid-cols-7 gap-0.5 sm:gap-1 text-center font-bold text-[9px] sm:text-[11px] text-gray-500 mb-1">
        <span>Sun</span><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span>
      </div>

      <div class="grid grid-cols-7 gap-1 sm:gap-1.5 max-h-[320px] sm:max-h-[380px] overflow-y-auto no-scrollbar p-0.5 sm:p-1">
        ${calendarCells}
      </div>

      <div class="text-[9px] sm:text-[10px] text-gray-400 mt-2 sm:mt-3 text-center">
        💡 Click on any date box to instantly change or toggle status (Present / Half / Absent / Unmark).
      </div>
    </div>
  `;

  Swal.fire({
    title: '<span class="text-sm sm:text-base">📅 Monthly Attendance Calendar</span>',
    width: 'min(720px, 96vw)',
    html: html,
    showConfirmButton: false,
    showCloseButton: true
  });
}

async function quickToggleDay(username, dateStr, currentStatus, isHalfDay) {
  const { value: newStatus } = await Swal.fire({
    title: `<span class="text-sm sm:text-base">Date: ${dateStr}</span>`,
    text: `Update status for ${username}:`,
    width: 'min(360px, 96vw)',
    input: 'select',
    inputOptions: {
      'present_full': '✅ Present (Full)',
      'present_half': '🌗 Half Day (50%)',
      'absent': '❌ Absent',
      'unmarked': '⚪ Unmarked'
    },
    inputValue: isHalfDay ? 'present_half' : (currentStatus === 'present' ? 'present_full' : currentStatus),
    showCancelButton: true,
    confirmButtonText: 'Update',
    confirmButtonColor: '#4f46e5'
  });

  if (!newStatus) return;

  if (newStatus === 'present_full') {
    await setAgentAttendanceStatus(username, dateStr, 'present', false);
  } else if (newStatus === 'present_half') {
    await setAgentAttendanceStatus(username, dateStr, 'present', true);
  } else if (newStatus === 'absent') {
    await setAgentAttendanceStatus(username, dateStr, 'absent', false);
  } else if (newStatus === 'unmarked') {
    await db.ref(`attendance/${username}/${dateStr}`).remove();
    showToast('Marked as unmarked', 'info');
  }

  loadAttendance(true);
  renderAttendanceCalendarModal();
}

// ================================================================
// Expose functions for inline HTML handlers
// ================================================================
window.promptDateActivities = promptDateActivities;
window.openDateActivitiesModal = openDateActivitiesModal;
window.saveActivityIncentive = saveActivityIncentive;
window.resetActivityIncentive = resetActivityIncentive;

// ================================================================
// ================================================================
// RIDER STATEMENT SYSTEM v1.1
// - Click rider name → confirm → calendar range → Yes/No model details
// - Mobile number NOT shown (per request)
// - YES: detailed table with model per transaction
// - NO : daily summary counts only
// ================================================================
// ================================================================

function formatDateHuman(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr + 'T00:00:00');
  if (isNaN(d)) return dateStr;
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return `${String(d.getDate()).padStart(2,'0')} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

function getWeekdayShort(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  if (isNaN(d)) return '';
  return ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getDay()];
}

// ----------------------------------------------------------------
// STEP 1: Click rider name → confirm
// ----------------------------------------------------------------
async function openRiderStatementFlow(username) {
  if (!username) return;

  let uName = username;
  try {
    const users = await getData('users', false);
    if (users[username] && users[username].name) uName = users[username].name;
  } catch (_) {}

  const res = await Swal.fire({
    title: '📋 (FLIPKART) Rider Statement',
    html: `
      <div class="text-center font-sans">
        <p class="text-sm text-gray-600">View <strong>Pickup / Reject Statement</strong> for:</p>
        <p class="text-lg font-bold text-indigo-700 mt-2">${esc(uName)}</p>
        <p class="text-xs text-gray-400 font-mono mt-0.5">${esc(username)}</p>
        <div class="mt-3 p-3 bg-indigo-50 border border-indigo-100 rounded-xl text-left text-xs">
          <p class="font-bold text-indigo-900 mb-1">📌 What you'll see:</p>
          <p class="text-gray-700 leading-relaxed">
            ✅ Attendance calendar (green/red) · 📦 Pickup & reject counts · 💰 Incentive earnings · 📊 Date-wise breakdown · 📋 Copy-to-share
          </p>
        </div>
      </div>
    `,
    showCancelButton: true,
    confirmButtonText: '📅 Select Date Range',
    cancelButtonText: 'Cancel',
    confirmButtonColor: '#4f46e5',
    cancelButtonColor: '#64748b',
    width: 480
  });

  if (!res.isConfirmed) return;
  openStatementCalendarPicker(username);
}

// ----------------------------------------------------------------
// STEP 2: Calendar range picker (green/red attendance)
// ----------------------------------------------------------------
async function openStatementCalendarPicker(username) {
  let users, allAttendance;
  try {
    [users, allAttendance] = await Promise.all([
      getData('users', true),
      getData('attendance', true)
    ]);
  } catch (e) {
    showToast('Failed to load data', 'error');
    return;
  }

  const uData = users[username];
  if (!uData) {
    showToast('Rider not found', 'error');
    return;
  }

  const userAtt = allAttendance[username] || {};

  let currentYear  = new Date().getFullYear();
  let currentMonth = new Date().getMonth() + 1;
  let selectedStart = null;
  let selectedEnd   = null;

  const renderGrid = () => {
    const monthStr = String(currentMonth).padStart(2, '0');
    const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
    const firstDay = new Date(currentYear, currentMonth - 1, 1).getDay();
    const monthName = new Date(currentYear, currentMonth - 1, 1)
      .toLocaleString('en-US', { month: 'long', year: 'numeric' });

    let cells = '';
    for (let i = 0; i < firstDay; i++) cells += '<div></div>';

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${currentYear}-${monthStr}-${String(d).padStart(2,'0')}`;
      const att = userAtt[dateStr] || {};
      const status = att.status || 'unmarked';

      let cls = 'bg-gray-50 border-gray-200 text-gray-500';
      let icon = '';
      if (status === 'present') {
        if (att.half_day) { cls = 'bg-amber-100 border-amber-300 text-amber-800'; icon = '🌗'; }
        else { cls = 'bg-emerald-100 border-emerald-300 text-emerald-800'; icon = '✅'; }
      } else if (status === 'absent') {
        cls = 'bg-rose-100 border-rose-300 text-rose-800';
        icon = '❌';
      }

      let ring = '';
      if (selectedStart && selectedEnd) {
        if (dateStr >= selectedStart && dateStr <= selectedEnd) ring = 'ring-2 ring-indigo-500 ring-offset-1';
      } else if (selectedStart && dateStr === selectedStart) {
        ring = 'ring-2 ring-indigo-500 ring-offset-1';
      }

      cells += `
        <div class="stmt-day-tile p-0.5 sm:p-1 min-h-[32px] sm:min-h-[42px] rounded-md sm:rounded-lg border ${cls} ${ring} cursor-pointer hover:scale-105 transition flex flex-col items-center justify-center"
             data-date="${dateStr}">
          <div class="text-[9px] sm:text-[11px] font-bold">${d}</div>
          <div class="text-[8px] sm:text-[10px] leading-none mt-0.5">${icon}</div>
        </div>
      `;
    }

    return { cells, monthName };
  };

  const updateUI = () => {
    const { cells, monthName } = renderGrid();
    const grid = document.getElementById('stmt_cal_grid');
    const mlbl = document.getElementById('stmt_cal_month');
    if (grid) grid.innerHTML = cells;
    if (mlbl) mlbl.textContent = monthName;

    const sel = document.getElementById('stmt_cal_selection');
    if (sel) {
      if (selectedStart && selectedEnd) {
        sel.innerHTML = `<span class="text-emerald-700 font-bold text-[11px] sm:text-xs">✅ Selected: ${formatDateHuman(selectedStart)} → ${formatDateHuman(selectedEnd)}</span>`;
      } else if (selectedStart) {
        sel.innerHTML = `<span class="text-indigo-700 font-bold text-[11px] sm:text-xs">📍 Start: ${formatDateHuman(selectedStart)} — ab END date click karein</span>`;
      } else {
        sel.innerHTML = `<span class="text-gray-500 text-[11px] sm:text-xs">Click a date to START selection</span>`;
      }
    }

    document.querySelectorAll('#stmt_cal_grid .stmt-day-tile').forEach(tile => {
      tile.onclick = function () {
        const ds = this.dataset.date;
        if (!selectedStart || (selectedStart && selectedEnd)) {
          selectedStart = ds;
          selectedEnd = null;
        } else {
          if (ds < selectedStart) {
            selectedEnd = selectedStart;
            selectedStart = ds;
          } else {
            selectedEnd = ds;
          }
        }
        updateUI();
      };
    });
  };

  const result = await Swal.fire({
    title: `<span class="text-sm sm:text-base">📅 ${uData.name || username} — Attendance Calendar</span>`,
    width: 'min(760px, 96vw)',
    html: `
      <div class="text-left font-sans">
        <div class="flex items-center justify-between mb-2 sm:mb-3 gap-1 sm:gap-2">
          <button id="stmt_cal_prev" type="button" class="px-2 sm:px-3 py-1 sm:py-1.5 bg-gray-100 hover:bg-gray-200 rounded-lg text-[10px] sm:text-sm font-bold text-gray-700">◀ Prev</button>
          <span id="stmt_cal_month" class="font-bold text-xs sm:text-base text-gray-800"></span>
          <button id="stmt_cal_next" type="button" class="px-2 sm:px-3 py-1 sm:py-1.5 bg-gray-100 hover:bg-gray-200 rounded-lg text-[10px] sm:text-sm font-bold text-gray-700">Next ▶</button>
        </div>

        <div class="grid grid-cols-7 gap-0.5 sm:gap-1 text-center text-[9px] sm:text-[10px] font-bold text-gray-500 mb-1">
          <span>Sun</span><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span>
        </div>

        <div id="stmt_cal_grid" class="grid grid-cols-7 gap-0.5 sm:gap-1 mb-2 sm:mb-3"></div>

        <div class="flex flex-wrap gap-1.5 sm:gap-3 text-[9px] sm:text-[10px] text-gray-600 justify-center mb-2">
          <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 sm:w-3 sm:h-3 bg-emerald-100 border border-emerald-300 rounded"></span> Present</span>
          <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 sm:w-3 sm:h-3 bg-amber-100 border border-amber-300 rounded"></span> Half Day</span>
          <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 sm:w-3 sm:h-3 bg-rose-100 border border-rose-300 rounded"></span> Absent</span>
          <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 sm:w-3 sm:h-3 bg-gray-50 border border-gray-200 rounded"></span> Unmarked</span>
        </div>

        <div id="stmt_cal_selection" class="text-center text-[11px] sm:text-xs p-2 sm:p-2.5 bg-indigo-50 border border-indigo-100 rounded-lg sm:rounded-xl mb-2"></div>

        <p class="text-[9px] sm:text-[10px] text-gray-400 text-center">ℹ️ Click once to select START date · click again to select END date</p>
      </div>
    `,
    showCancelButton: true,
    showConfirmButton: true,
    confirmButtonText: '📊 Continue',
    cancelButtonText: 'Cancel',
    confirmButtonColor: '#4f46e5',
    cancelButtonColor: '#64748b',
    didOpen: () => {
      updateUI();

      const prevBtn = document.getElementById('stmt_cal_prev');
      const nextBtn = document.getElementById('stmt_cal_next');

      if (prevBtn) prevBtn.onclick = () => {
        currentMonth--;
        if (currentMonth < 1) { currentMonth = 12; currentYear--; }
        updateUI();
      };
      if (nextBtn) nextBtn.onclick = () => {
        currentMonth++;
        if (currentMonth > 12) { currentMonth = 1; currentYear++; }
        updateUI();
      };
    },
    preConfirm: () => {
      if (!selectedStart || !selectedEnd) {
        Swal.showValidationMessage('Please select both start and end dates');
        return false;
      }
      return { from: selectedStart, to: selectedEnd };
    }
  });

  if (!result.isConfirmed || !result.value) return;

  // ----------------------------------------------------------------
  // STEP 3: Ask model details Yes/No
  // ----------------------------------------------------------------
  const detailChoice = await Swal.fire({
    title: '<span class="text-sm sm:text-base">📱 Mobile Model Details?</span>',
    width: 'min(440px, 96vw)',
    html: `
      <div class="text-center font-sans">
        <p class="text-xs sm:text-sm text-gray-600 mb-3">Statement mein <strong>mobile model</strong> ki detail chahiye?</p>
        <div class="grid grid-cols-1 gap-2 text-left">
          <div class="p-2.5 sm:p-3 bg-emerald-50 border-2 border-emerald-300 rounded-lg sm:rounded-xl">
            <p class="font-bold text-emerald-800 text-xs sm:text-sm">✅ YES — Detailed</p>
            <p class="text-[10px] sm:text-xs text-gray-600 mt-1">Har pickup/reject ka <strong>model name, order ID, date</strong> dikhega</p>
          </div>
          <div class="p-2.5 sm:p-3 bg-gray-50 border-2 border-gray-300 rounded-lg sm:rounded-xl">
            <p class="font-bold text-gray-800 text-xs sm:text-sm">❌ NO — Summary</p>
            <p class="text-[10px] sm:text-xs text-gray-600 mt-1">Sirf <strong>kitne pickup, kitne reject</strong> — model details nahi</p>
          </div>
        </div>
      </div>
    `,
    showDenyButton: true,
    showCancelButton: false,
    confirmButtonText: '✅ YES — Model Details',
    denyButtonText: '❌ NO — Counts Only',
    confirmButtonColor: '#059669',
    denyButtonColor: '#64748b',
    width: 'min(440px, 96vw)'
  });

  if (detailChoice.isDismissed) return;

  const showModelDetails = detailChoice.isConfirmed;

  generateRiderStatement(
    username,
    result.value.from,
    result.value.to,
    showModelDetails
  );
}

// ----------------------------------------------------------------
// STEP 4: Build & show the full statement
// ----------------------------------------------------------------
async function generateRiderStatement(username, fromDate, toDate, showModelDetails) {
  Swal.fire({
    title: 'Generating statement...',
    allowOutsideClick: false,
    didOpen: () => Swal.showLoading()
  });

  try {
    const [users, pickups, allAttendance] = await Promise.all([
      getData('users', true),
      getData('pickups', true),
      getData('attendance', true)
    ]);

    const uData = users[username];
    if (!uData) { Swal.close(); showToast('Rider not found', 'error'); return; }

    const userAtt = allAttendance[username] || {};

    // Build date array
    const dates = [];
    const cur = new Date(fromDate + 'T00:00:00');
    const endD = new Date(toDate + 'T00:00:00');
    while (cur <= endD) {
      dates.push(getLocalYMD(cur));
      cur.setDate(cur.getDate() + 1);
    }

    // Group data
    const pickupsByDate = {};
    const allOrders = [];

    Object.values(pickups).forEach(ord => {
      if (ord.agent !== username) return;
      if (!ord.timestamp) return;
      if (ord.status === 'on_hold') return;
      const ds = getLocalYMD(new Date(ord.timestamp));
      if (ds < fromDate || ds > toDate) return;

      if (!pickupsByDate[ds]) pickupsByDate[ds] = { pickups: [], rejects: [], pending: [] };

      if (ord.status === 'pickup') {
        pickupsByDate[ds].pickups.push(ord);
        allOrders.push({ date: ds, type: 'pickup', ord, inc: getActivityIncentive(ord, uData, 'pickup') });
      } else if (ord.status === 'rejected') {
        if (ord.incentive_approved) {
          pickupsByDate[ds].rejects.push(ord);
          allOrders.push({ date: ds, type: 'reject', ord, inc: getActivityIncentive(ord, uData, 'reject') });
        } else {
          pickupsByDate[ds].pending.push(ord);
          allOrders.push({ date: ds, type: 'pending', ord, inc: 0 });
        }
      } else if (ord.status === 'reschedule') {
        pickupsByDate[ds].pending.push(ord);
        allOrders.push({ date: ds, type: 'pending', ord, inc: 0 });
      }
    });

    // Totals + calendar
    let totalPickups = 0, totalRejects = 0, totalPending = 0;
    let totalPickupInc = 0, totalRejectInc = 0;
    let presentCount = 0, absentCount = 0, halfDayCount = 0;

    let rowsHtml = '';
    let calendarCells = '';
    let prevMonthKey = '';
    let firstCellOffsetDone = false;

    dates.forEach(dateStr => {
      const att = userAtt[dateStr] || {};
      const status = att.status || 'unmarked';
      const dayData = pickupsByDate[dateStr] || { pickups: [], rejects: [], pending: [] };

      const dayPickupInc = dayData.pickups.reduce((s, o) => s + getActivityIncentive(o, uData, 'pickup'), 0);
      const dayRejectInc = dayData.rejects.reduce((s, o) => s + getActivityIncentive(o, uData, 'reject'), 0);

      totalPickups += dayData.pickups.length;
      totalRejects += dayData.rejects.length;
      totalPending += dayData.pending.length;
      totalPickupInc += dayPickupInc;
      totalRejectInc += dayRejectInc;

      let attIcon = '—';
      let attClass = 'text-gray-400';
      if (status === 'present') {
        if (att.half_day) { halfDayCount++; attIcon = '🌗 Half'; attClass = 'text-amber-700 font-bold'; }
        else { presentCount++; attIcon = '✅ Present'; attClass = 'text-emerald-700 font-bold'; }
      } else if (status === 'absent') {
        absentCount++; attIcon = '❌ Absent'; attClass = 'text-rose-700 font-bold';
      }

      // Calendar cell
      const monthKey = dateStr.substring(0, 7);
      if (!firstCellOffsetDone) {
        const firstDow = new Date(fromDate + 'T00:00:00').getDay();
        for (let i = 0; i < firstDow; i++) calendarCells += '<div></div>';
        firstCellOffsetDone = true;
      }
      if (monthKey !== prevMonthKey) {
        if (prevMonthKey !== '') calendarCells += '</div></div>';
        const [yy, mm] = monthKey.split('-').map(Number);
        const monthLabel = new Date(yy, mm - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
        calendarCells += `<div class="mb-3"><p class="text-xs font-bold text-indigo-700 mb-1 mt-2">${monthLabel}</p><div class="grid grid-cols-7 gap-1">`;
        prevMonthKey = monthKey;
      }

      let calCls = 'bg-gray-50 border-gray-200 text-gray-500';
      let calIcon = '';
      if (status === 'present') {
        if (att.half_day) { calCls = 'bg-amber-100 border-amber-300 text-amber-800'; calIcon = '🌗'; }
        else { calCls = 'bg-emerald-100 border-emerald-300 text-emerald-800'; calIcon = '✅'; }
      } else if (status === 'absent') {
        calCls = 'bg-rose-100 border-rose-300 text-rose-800'; calIcon = '❌';
      }
      const dayNum = parseInt(dateStr.substring(8), 10);
      calendarCells += `
        <div class="p-1 min-h-[38px] rounded-lg border ${calCls} flex flex-col items-center justify-center text-[10px] font-bold">
          <div>${dayNum}</div>
          <div class="text-[9px] leading-none mt-0.5">${calIcon}</div>
        </div>
      `;

      // Summary row (NO mode)
      if (!showModelDetails) {
        const dayTotalInc = dayPickupInc + dayRejectInc;
        const wd = getWeekdayShort(dateStr);
        rowsHtml += `
          <tr class="border-b border-gray-100 text-xs hover:bg-gray-50">
            <td class="py-2 px-2 font-mono whitespace-nowrap">${dateStr}<div class="text-[9px] text-gray-400">${wd}</div></td>
            <td class="py-2 px-2 ${attClass} whitespace-nowrap">${attIcon}</td>
            <td class="py-2 px-2 text-center font-bold text-emerald-700">${dayData.pickups.length || '—'}</td>
            <td class="py-2 px-2 text-right text-emerald-600 font-semibold whitespace-nowrap">${dayPickupInc ? formatINR(dayPickupInc) : '—'}</td>
            <td class="py-2 px-2 text-center font-bold text-amber-700">${dayData.rejects.length || '—'}</td>
            <td class="py-2 px-2 text-right text-amber-600 font-semibold whitespace-nowrap">${dayRejectInc ? formatINR(dayRejectInc) : '—'}</td>
            <td class="py-2 px-2 text-center text-gray-500">${dayData.pending.length || '—'}</td>
            <td class="py-2 px-2 text-right font-bold text-indigo-700 whitespace-nowrap">${dayTotalInc ? formatINR(dayTotalInc) : '—'}</td>
          </tr>
        `;
      }
    });
    if (prevMonthKey !== '') calendarCells += '</div></div>';

    // ---- Grouped sections for YES mode ----
    let tableSectionHtml = '';

    if (showModelDetails) {
      const pickupsArr  = allOrders.filter(x => x.type === 'pickup').sort((a,b) => a.date.localeCompare(b.date));
      const rejectsArr  = allOrders.filter(x => x.type === 'reject').sort((a,b) => a.date.localeCompare(b.date));
      const pendingsArr = allOrders.filter(x => x.type === 'pending').sort((a,b) => a.date.localeCompare(b.date));

      const pickupSubTotal = pickupsArr.reduce((s, x) => s + (x.inc || 0), 0);
      const rejectSubTotal = rejectsArr.reduce((s, x) => s + (x.inc || 0), 0);

      let sections = '';

      if (pickupsArr.length > 0) {
        sections += `
          <div class="border-2 border-emerald-300 rounded-xl overflow-hidden mb-2">
            <div class="bg-emerald-500 text-white p-2 flex justify-between items-center">
              <span class="font-black text-xs uppercase tracking-wide">✅ PICKUP TRANSACTIONS — ${pickupsArr.length}</span>
              <span class="font-black text-sm">${formatINR(pickupSubTotal)}</span>
            </div>
            <table class="w-full">
              <tbody>
                ${pickupsArr.map((item, i) => `
                  <tr class="border-b border-gray-100 hover:bg-emerald-50 text-xs">
                    <td class="py-2 px-3 text-gray-400 font-mono w-8">${i + 1}</td>
                    <td class="py-2 px-3 font-mono whitespace-nowrap font-bold text-gray-700">${item.date}</td>
                    <td class="py-2 px-3">
                      <div class="font-bold text-gray-800">${esc(item.ord.phoneModel || '—')}</div>
                      <div class="text-[10px] text-gray-400 font-mono">#${esc(item.ord.orderId || item.ord.id || '')}</div>
                    </td>
                    <td class="py-2 px-3 text-right font-black text-emerald-700 whitespace-nowrap">${formatINR(item.inc)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }

      if (rejectsArr.length > 0) {
        sections += `
          <div class="border-2 border-amber-300 rounded-xl overflow-hidden mb-2">
            <div class="bg-amber-500 text-white p-2 flex justify-between items-center">
              <span class="font-black text-xs uppercase tracking-wide">❌ REJECT TRANSACTIONS — ${rejectsArr.length}</span>
              <span class="font-black text-sm">${formatINR(rejectSubTotal)}</span>
            </div>
            <table class="w-full">
              <tbody>
                ${rejectsArr.map((item, i) => `
                  <tr class="border-b border-gray-100 hover:bg-amber-50 text-xs">
                    <td class="py-2 px-3 text-gray-400 font-mono w-8">${i + 1}</td>
                    <td class="py-2 px-3 font-mono whitespace-nowrap font-bold text-gray-700">${item.date}</td>
                    <td class="py-2 px-3">
                      <div class="font-bold text-gray-800">${esc(item.ord.phoneModel || '—')}</div>
                      <div class="text-[10px] text-gray-400 font-mono">#${esc(item.ord.orderId || item.ord.id || '')}</div>
                    </td>
                    <td class="py-2 px-3 text-right font-black text-amber-700 whitespace-nowrap">${formatINR(item.inc)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }

      if (pendingsArr.length > 0) {
        sections += `
          <div class="border-2 border-gray-300 rounded-xl overflow-hidden mb-2 opacity-80">
            <div class="bg-gray-400 text-white p-2 flex justify-between items-center">
              <span class="font-black text-xs uppercase tracking-wide">⏳ PENDING / RESCHEDULED — ${pendingsArr.length} · NOT COUNTED</span>
              <span class="font-black text-sm">—</span>
            </div>
            <table class="w-full">
              <tbody>
                ${pendingsArr.map((item, i) => `
                  <tr class="border-b border-gray-100 text-xs">
                    <td class="py-2 px-3 text-gray-400 font-mono w-8">${i + 1}</td>
                    <td class="py-2 px-3 font-mono whitespace-nowrap font-bold text-gray-700">${item.date}</td>
                    <td class="py-2 px-3">
                      <div class="font-bold text-gray-600">${esc(item.ord.phoneModel || '—')}</div>
                      <div class="text-[10px] text-gray-400 font-mono">#${esc(item.ord.orderId || item.ord.id || '')}</div>
                    </td>
                    <td class="py-2 px-3 text-right text-gray-400">—</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }

      if (!sections) {
        sections = '<p class="text-center py-6 text-gray-400 text-sm">No transactions in this period</p>';
      }

      tableSectionHtml = `
        <div class="mb-3">
          <p class="text-xs font-bold text-gray-600 uppercase mb-2">📱 Transaction Details — Grouped by Type</p>
          <div class="max-h-[400px] overflow-y-auto pr-1">
            ${sections}
          </div>
        </div>
      `;
    } else {
      tableSectionHtml = `
        <div class="mb-3">
          <p class="text-xs font-bold text-gray-600 uppercase mb-2">📊 Date-wise Summary</p>
          <div class="max-h-[320px] overflow-y-auto border border-gray-200 rounded-xl">
            <table class="w-full">
              <thead class="bg-gray-50 sticky top-0 text-[10px] uppercase text-gray-600 font-bold">
                <tr>
                  <th class="py-2 px-2 text-left">Date</th>
                  <th class="py-2 px-2 text-left">Attendance</th>
                  <th class="py-2 px-2 text-center">Pickups</th>
                  <th class="py-2 px-2 text-right">Pickup Inc.</th>
                  <th class="py-2 px-2 text-center">Rejects</th>
                  <th class="py-2 px-2 text-right">Reject Inc.</th>
                  <th class="py-2 px-2 text-center">Pending</th>
                  <th class="py-2 px-2 text-right">Day Total</th>
                </tr>
              </thead>
              <tbody>${rowsHtml || '<tr><td colspan="8" class="text-center py-6 text-gray-400 text-sm">No data in range</td></tr>'}</tbody>
            </table>
          </div>
        </div>
      `;
    }

    const grandTotal = totalPickupInc + totalRejectInc;

    const plainText = buildStatementPlainText({
      username, uData, fromDate, toDate,
      totalPickups, totalRejects, totalPending,
      totalPickupInc, totalRejectInc, grandTotal,
      showModelDetails, allOrders
    });

    Swal.close();

    const modalResult = await Swal.fire({
      title: '',
      width: 1050,
      html: `
        <div class="text-left font-sans">
          <!-- Header — NO mobile number -->
          <div class="bg-gradient-to-r from-indigo-600 to-purple-600 text-white p-4 rounded-xl mb-4">
            <div class="flex items-center justify-between flex-wrap gap-2">
              <div>
                <h2 class="text-lg font-bold flex items-center gap-2">📋 (FLIPKART) Rider Statement</h2>
                <p class="text-base font-bold mt-1">${esc(uData.name || username)}</p>
                <p class="text-[11px] opacity-90 font-mono">${esc(username)}</p>
              </div>
              <div class="text-right text-xs opacity-95">
                <p class="uppercase font-bold tracking-wide opacity-80">Period</p>
                <p class="font-bold mt-0.5">${formatDateHuman(fromDate)}</p>
                <p class="font-bold text-[11px]">→ ${formatDateHuman(toDate)}</p>
                <p class="text-[10px] mt-1 px-2 py-0.5 bg-white/20 rounded-full inline-block font-bold">
                  ${showModelDetails ? '📱 Detailed View' : '📊 Summary View'}
                </p>
              </div>
            </div>
          </div>

          <!-- Summary cards -->
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
            <div class="bg-emerald-50 border border-emerald-200 p-3 rounded-xl text-center">
              <div class="text-[10px] text-emerald-700 font-bold uppercase">Present</div>
              <div class="text-xl font-black text-emerald-800 mt-1">${presentCount + halfDayCount}</div>
              ${halfDayCount > 0 ? `<div class="text-[9px] text-gray-500 mt-0.5">incl. ${halfDayCount} half</div>` : ''}
            </div>
            <div class="bg-rose-50 border border-rose-200 p-3 rounded-xl text-center">
              <div class="text-[10px] text-rose-700 font-bold uppercase">Absent</div>
              <div class="text-xl font-black text-rose-800 mt-1">${absentCount}</div>
            </div>
            <div class="bg-blue-50 border border-blue-200 p-3 rounded-xl text-center">
              <div class="text-[10px] text-blue-700 font-bold uppercase">Pickups</div>
              <div class="text-xl font-black text-blue-800 mt-1">${totalPickups}</div>
              <div class="text-[10px] text-blue-600 font-bold mt-0.5">${formatINR(totalPickupInc)}</div>
            </div>
            <div class="bg-amber-50 border border-amber-200 p-3 rounded-xl text-center">
              <div class="text-[10px] text-amber-700 font-bold uppercase">Rejects</div>
              <div class="text-xl font-black text-amber-800 mt-1">${totalRejects}</div>
              <div class="text-[10px] text-amber-600 font-bold mt-0.5">${formatINR(totalRejectInc)}</div>
            </div>
          </div>

          <!-- Calendar -->
          <div class="mb-4">
            <p class="text-xs font-bold text-gray-600 uppercase mb-2">📅 Attendance Calendar</p>
            <div class="max-h-[240px] overflow-y-auto border border-gray-200 rounded-xl p-2 bg-white">
              ${calendarCells || '<p class="text-center text-gray-400 py-4 text-sm">No dates in range</p>'}
            </div>
            <div class="flex flex-wrap gap-3 text-[10px] mt-2 text-gray-600 justify-center">
              <span class="inline-flex items-center gap-1"><span class="w-3 h-3 bg-emerald-100 border border-emerald-300 rounded"></span> Present</span>
              <span class="inline-flex items-center gap-1"><span class="w-3 h-3 bg-amber-100 border border-amber-300 rounded"></span> Half Day</span>
              <span class="inline-flex items-center gap-1"><span class="w-3 h-3 bg-rose-100 border border-rose-300 rounded"></span> Absent</span>
              <span class="inline-flex items-center gap-1"><span class="w-3 h-3 bg-gray-50 border border-gray-200 rounded"></span> Unmarked</span>
            </div>
          </div>

          ${tableSectionHtml}

          <!-- Grand total -->
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div class="bg-indigo-50 border border-indigo-200 p-3 rounded-xl text-center">
              <div class="text-[10px] text-indigo-700 font-bold uppercase">Pickup Incentive</div>
              <div class="text-lg font-black text-indigo-800 mt-1">${formatINR(totalPickupInc)}</div>
            </div>
            <div class="bg-orange-50 border border-orange-200 p-3 rounded-xl text-center">
              <div class="text-[10px] text-orange-700 font-bold uppercase">Reject Incentive</div>
              <div class="text-lg font-black text-orange-800 mt-1">${formatINR(totalRejectInc)}</div>
            </div>
            <div class="bg-emerald-50 border-2 border-emerald-300 p-3 rounded-xl text-center">
              <div class="text-[10px] text-emerald-700 font-bold uppercase">Grand Total</div>
              <div class="text-lg font-black text-emerald-800 mt-1">${formatINR(grandTotal)}</div>
            </div>
          </div>
        </div>
      `,
      showCancelButton: true,
      showConfirmButton: true,
      confirmButtonText: '📋 Copy Statement',
      cancelButtonText: 'Close',
      confirmButtonColor: '#4f46e5',
      cancelButtonColor: '#64748b'
    });

    if (modalResult.isConfirmed) {
      try {
        await navigator.clipboard.writeText(plainText);
        showToast('✅ Statement copied to clipboard!', 'success');
      } catch (_) {
        const ta = document.createElement('textarea');
        ta.value = plainText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); showToast('✅ Statement copied!', 'success'); }
        catch (e) { showToast('Copy failed — please select manually', 'error'); }
        document.body.removeChild(ta);
      }
    }

  } catch (e) {
    Swal.close();
    console.error('Statement error:', e);
    showToast('Failed to generate statement', 'error');
  }
}

// ----------------------------------------------------------------
// Plain text builder — NO mobile, model details if YES
// ----------------------------------------------------------------
function buildStatementPlainText(p) {
  const thick = '════════════════════════════════════════';
  const thin  = '────────────────────────────────────────';
  const L = [];

  L.push(thick);
  L.push('📋 (FLIPKART) RIDER STATEMENT');
  L.push(thick);
  L.push('');
  L.push(`👤 Rider      : ${p.uData.name || p.username}`);
  L.push(`🆔 Username   : ${p.username}`);
  L.push(`📅 Period     : ${formatDateHuman(p.fromDate)} → ${formatDateHuman(p.toDate)}`);
  L.push('');
  L.push(thin);
  L.push('📦 WORK SUMMARY');
  L.push(thin);
  L.push(`✅ Total Pickups : ${p.totalPickups}`);
  L.push(`❌ Total Rejects : ${p.totalRejects}`);
  L.push(`⏳ Total Pending : ${p.totalPending}`);
  L.push('');

  if (p.showModelDetails && p.allOrders && p.allOrders.length) {
    const pickupsArr  = p.allOrders.filter(x => x.type === 'pickup').sort((a,b) => a.date.localeCompare(b.date));
    const rejectsArr  = p.allOrders.filter(x => x.type === 'reject').sort((a,b) => a.date.localeCompare(b.date));
    const pendingsArr = p.allOrders.filter(x => x.type === 'pending').sort((a,b) => a.date.localeCompare(b.date));

    if (pickupsArr.length > 0) {
      L.push(thin);
      L.push(`✅ PICKUP TRANSACTIONS (${pickupsArr.length})`);
      L.push(thin);
      pickupsArr.forEach((item, i) => {
        const model = item.ord.phoneModel || '(no model)';
        const ordId = item.ord.orderId || item.ord.id || '—';
        L.push(`${String(i + 1).padStart(2, '0')}. ${formatDateHuman(item.date)}`);
        L.push(`    📱 Model : ${model}`);
        L.push(`    🔖 Order : ${ordId}`);
        L.push(`    💰 Amount: ${formatINR(item.inc)}`);
      });
      const sub = pickupsArr.reduce((s, x) => s + (x.inc || 0), 0);
      L.push('');
      L.push(`   ➜ Pickup Subtotal: ${formatINR(sub)}`);
      L.push('');
    }

    if (rejectsArr.length > 0) {
      L.push(thin);
      L.push(`❌ REJECT TRANSACTIONS (${rejectsArr.length})`);
      L.push(thin);
      rejectsArr.forEach((item, i) => {
        const model = item.ord.phoneModel || '(no model)';
        const ordId = item.ord.orderId || item.ord.id || '—';
        L.push(`${String(i + 1).padStart(2, '0')}. ${formatDateHuman(item.date)}`);
        L.push(`    📱 Model : ${model}`);
        L.push(`    🔖 Order : ${ordId}`);
        L.push(`    💰 Amount: ${formatINR(item.inc)}`);
      });
      const sub = rejectsArr.reduce((s, x) => s + (x.inc || 0), 0);
      L.push('');
      L.push(`   ➜ Reject Subtotal: ${formatINR(sub)}`);
      L.push('');
    }

    if (pendingsArr.length > 0) {
      L.push(thin);
      L.push(`⏳ PENDING / RESCHEDULED (${pendingsArr.length}) — Not Counted`);
      L.push(thin);
      pendingsArr.forEach((item, i) => {
        const model = item.ord.phoneModel || '(no model)';
        const ordId = item.ord.orderId || item.ord.id || '—';
        L.push(`${String(i + 1).padStart(2, '0')}. ${formatDateHuman(item.date)}`);
        L.push(`    📱 Model : ${model}`);
        L.push(`    🔖 Order : ${ordId}`);
      });
      L.push('');
    }
  }

  L.push(thick);
  L.push('💰 EARNINGS SUMMARY');
  L.push(thick);
  L.push(`📦 Pickup Incentive : ${formatINR(p.totalPickupInc)}`);
  L.push(`❌ Reject Incentive : ${formatINR(p.totalRejectInc)}`);
  L.push(thin);
  L.push(`💵 GRAND TOTAL      : ${formatINR(p.grandTotal)}`);
  L.push(thick);
  L.push('');
  L.push(`🕒 Generated: ${new Date().toLocaleString('en-IN')}`);

  return L.join('\n');
}

window.toggleSalesAccess = toggleSalesAccess;

// ================================================================
// RETURNS — ADMIN PANEL MODULE
// ================================================================
let allReturns = [];
let filteredReturns = [];
let returnsCurrentPage = 1;
const returnsPageSize = 15;
let currentReturnTypeFilter = 'all';

async function loadReturns(force = false) {
  try {
    injectReturnsSummaryUI();

    const [data, pickups] = await Promise.all([
      getData('returns', force),
      getData('pickups', force)
    ]);

    allReturns = Object.entries(data || {})
      .map(([id, item]) => {
        const r = { id, ...item };

        // Legacy returns did not store the sale's financials. Derive them from
        // the pickup so the Returns table and modal never show a wrong number.
        const p = pickups[r.originalPickupId];
        if (p) {
          const purchase = Number(p.value) || 0;
          r.originalPurchaseValue = purchase;
          const returnedViaExchange = r.originalSoldVia === 'exchange' || (r.originalSoldVia === undefined && p.soldVia === 'exchange');
          r.originalPickupCommission = isOutsidePickupItem(p) ? 0
            : (getPickupDateYMD(p) ? getPickupCommission(p, purchase)
              : ((r.originalPickupCommission !== undefined && r.originalPickupCommission !== null)
                  ? (Number(r.originalPickupCommission) || 0) : getPickupCommission(p, purchase)));
          if (returnedViaExchange) {
            r.originalCommission = 0;
            r.originalGrossProfit = 0;
            r.originalFinalNetProfit = 0;
          } else if (isOutsidePickupItem(p)) {
            const saleGross = (Number(r.originalSalePrice) || 0) - purchase;
            const oldGross = Number(r.originalGrossProfit);
            const oldFinal = Number(r.originalFinalNetProfit);
            const hasSnapshot = r.originalGrossProfit !== undefined && r.originalGrossProfit !== null
              && r.originalFinalNetProfit !== undefined && r.originalFinalNetProfit !== null
              && Number.isFinite(oldGross) && Number.isFinite(oldFinal);
            const overhead = hasSnapshot ? oldGross - oldFinal : (Number(p.overheadPerPhone) || Number(overheadPerPhone) || 0);
            r.originalCommission = 0;
            r.originalGrossProfit = saleGross;
            r.originalFinalNetProfit = saleGross - overhead;
          } else {
            if (!commissionNeedsReview(p)) r.originalCommission = getPickupCommission(p, purchase);
            else if (r.originalCommission === undefined || r.originalCommission === null) r.originalCommission = null;
            if (r.originalCommission !== null && r.originalCommission !== undefined) {
              r.originalGrossProfit = (Number(r.originalSalePrice) || 0) - purchase - (Number(r.originalCommission) || 0);
            }
            if (r.originalGrossProfit !== undefined && r.originalGrossProfit !== null) {
              const savedGross = Number(r.originalGrossProfit);
              const savedFinal = Number(r.originalFinalNetProfit);
              const hasExplicit = p.overheadPerPhone !== undefined && p.overheadPerPhone !== null && Number.isFinite(Number(p.overheadPerPhone));
              const hasSnapshot = r.originalFinalNetProfit !== undefined && r.originalFinalNetProfit !== null && Number.isFinite(savedGross) && Number.isFinite(savedFinal);
              const savedOverhead = hasSnapshot ? savedGross - savedFinal : NaN;
              const returnOverhead = hasExplicit ? Number(p.overheadPerPhone)
                : (Number.isFinite(savedOverhead) ? savedOverhead : (Number(overheadPerPhone) || 0));
              r.originalFinalNetProfit = Number(r.originalGrossProfit) - returnOverhead;
            }
          }
        }

        return r;
      })
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    setText('returnsBadge', allReturns.length);
    applyReturnsFilters();
  } catch (e) {
    console.error('Returns load error:', e);
    showToast('Error loading returns', 'error');
  }
}

// ================================================================
// RETURNS SUMMARY — premium stat cards injected above the table
// ================================================================
function injectReturnsSummaryUI() {
  if ($('returnsSummaryGrid')) return;

  const page = $('page-returns');
  if (!page) return;

  // Insert right after the "Returns" header (the first flex row)
  const headerRow = page.querySelector('div.flex.flex-wrap');
  if (!headerRow) return;

  const summaryHTML = `
    <div id="returnsSummaryGrid" class="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
      <!-- Row 1 -->
      <div class="glass rounded-xl p-3 shadow-sm border border-gray-100">
        <div class="flex items-center gap-2 mb-1">
          <div class="w-8 h-8 bg-rose-100 rounded-lg flex items-center justify-center">
            <i data-lucide="rotate-ccw" class="w-4 h-4 text-rose-600"></i>
          </div>
          <p class="text-[10px] text-gray-500 font-bold uppercase tracking-wide">Total Returns</p>
        </div>
        <p class="text-xl font-bold text-gray-800" id="retStatTotal">0</p>
        <p class="text-[10px] text-gray-400" id="retStatActiveNote">All returns</p>
      </div>

      <div class="glass rounded-xl p-3 shadow-sm border border-rose-100" style="background:linear-gradient(135deg,#fef2f2,#fee2e2);">
        <div class="flex items-center gap-2 mb-1">
          <div class="w-8 h-8 bg-rose-200 rounded-lg flex items-center justify-center">
            <span class="text-sm">💵</span>
          </div>
          <p class="text-[10px] text-rose-700 font-bold uppercase tracking-wide">Money Returns</p>
        </div>
        <p class="text-xl font-bold text-rose-700" id="retStatMoneyCount">0</p>
        <p class="text-[10px] text-rose-600 font-semibold" id="retStatMoneyAmount">₹0 returned</p>
      </div>

      <div class="glass rounded-xl p-3 shadow-sm border border-purple-100" style="background:linear-gradient(135deg,#faf5ff,#f3e8ff);">
        <div class="flex items-center gap-2 mb-1">
          <div class="w-8 h-8 bg-purple-200 rounded-lg flex items-center justify-center">
            <span class="text-sm">📱</span>
          </div>
          <p class="text-[10px] text-purple-700 font-bold uppercase tracking-wide">Exchange Returns</p>
        </div>
        <p class="text-xl font-bold text-purple-700" id="retStatExchangeCount">0</p>
        <p class="text-[10px] text-purple-600 font-semibold" id="retStatExchangeValue">₹0 swapped</p>
      </div>

      <div class="glass rounded-xl p-3 shadow-sm border border-indigo-100" style="background:linear-gradient(135deg,#eef2ff,#e0e7ff);">
        <div class="flex items-center gap-2 mb-1">
          <div class="w-8 h-8 bg-indigo-200 rounded-lg flex items-center justify-center">
            <i data-lucide="percent" class="w-4 h-4 text-indigo-700"></i>
          </div>
          <p class="text-[10px] text-indigo-700 font-bold uppercase tracking-wide">Return Rate</p>
        </div>
        <p class="text-xl font-bold text-indigo-700" id="retStatReturnRate">0%</p>
        <p class="text-[10px] text-indigo-600 font-semibold" id="retStatReturnRateNote">of 0 pickups</p>
      </div>

      <!-- Row 2 -->
      <div class="glass rounded-xl p-3 shadow-sm border border-amber-100" style="background:linear-gradient(135deg,#fffbeb,#fef3c7);">
        <div class="flex items-center gap-2 mb-1">
          <div class="w-8 h-8 bg-amber-200 rounded-lg flex items-center justify-center">
            <i data-lucide="tag" class="w-4 h-4 text-amber-700"></i>
          </div>
          <p class="text-[10px] text-amber-700 font-bold uppercase tracking-wide">Sale Value Returned</p>
        </div>
        <p class="text-xl font-bold text-amber-800" id="retStatSaleValue">₹0</p>
        <p class="text-[10px] text-amber-600 font-semibold" id="retStatPurchaseValue">₹0 purchase cost</p>
      </div>

      <div class="glass rounded-xl p-3 shadow-sm border border-gray-100">
        <div class="flex items-center gap-2 mb-1">
          <div class="w-8 h-8 bg-amber-100 rounded-lg flex items-center justify-center">
            <i data-lucide="badge-percent" class="w-4 h-4 text-amber-600"></i>
          </div>
          <p class="text-[10px] text-gray-500 font-bold uppercase tracking-wide">Commission Impact</p>
        </div>
        <p class="text-xl font-bold text-gray-800" id="retStatCommission">₹0</p>
        <p class="text-[10px] text-gray-400">On returned phones</p>
      </div>

      <div class="glass rounded-xl p-3 shadow-sm border border-gray-100">
        <div class="flex items-center gap-2 mb-1">
          <div class="w-8 h-8 bg-green-100 rounded-lg flex items-center justify-center">
            <i data-lucide="trending-down" class="w-4 h-4 text-green-600"></i>
          </div>
          <p class="text-[10px] text-gray-500 font-bold uppercase tracking-wide">Gross Profit Impact</p>
        </div>
        <p class="text-xl font-bold text-gray-800" id="retStatGrossProfit">₹0</p>
        <p class="text-[10px] text-gray-400">Revenue lost on returns</p>
      </div>

      <div class="glass rounded-xl p-3 shadow-sm border border-teal-100" style="background:linear-gradient(135deg,#f0fdfa,#ccfbf1);">
        <div class="flex items-center gap-2 mb-1">
          <div class="w-8 h-8 bg-teal-200 rounded-lg flex items-center justify-center">
            <i data-lucide="wallet" class="w-4 h-4 text-teal-700"></i>
          </div>
          <p class="text-[10px] text-teal-700 font-bold uppercase tracking-wide">Final Net Impact</p>
        </div>
        <p class="text-xl font-bold text-teal-800" id="retStatFinalProfit">₹0</p>
        <p class="text-[10px] text-teal-600 font-semibold">After overhead</p>
      </div>
    </div>
  `;

  headerRow.insertAdjacentHTML('afterend', summaryHTML);
  refreshIcons();
}

// ================================================================
// RENDER RETURNS SUMMARY
// ================================================================
async function renderReturnsSummary() {
  const filtered = filteredReturns;
  const totalAll = allReturns.length;
  const shownCount = filtered.length;

  let moneyCount = 0, moneyTotal = 0;
  let exchangeCount = 0, exchangeValue = 0;
  let saleValueReturned = 0, purchaseValueReturned = 0;
  let commissionTotal = 0, grossProfitTotal = 0, finalProfitTotal = 0;

  filtered.forEach(r => {
    if (r.returnType === 'exchange') {
      exchangeCount++;
      exchangeValue += Number(r.originalSalePrice) || 0;
    } else {
      moneyCount++;
      moneyTotal += Number(r.returnAmount) || 0;
    }
    saleValueReturned += Number(r.originalSalePrice) || 0;
    purchaseValueReturned += Number(r.originalPurchaseValue) || 0;
    commissionTotal += Number(r.originalPickupCommission !== undefined && r.originalPickupCommission !== null ? r.originalPickupCommission : r.originalCommission) || 0;
    grossProfitTotal += Number(r.originalGrossProfit) || 0;
    finalProfitTotal += Number(r.originalFinalNetProfit) || 0;
  });

  // Return rate — ALL returns / ALL pickups (unaffected by filter)
  let totalPickups = 0;
  try {
    const pickups = cache.pickups || await getData('pickups', false);
    Object.values(pickups).forEach(p => {
      if (p && p.status === 'pickup') totalPickups++;
    });
  } catch (_) {}

  const returnRate = totalPickups > 0
    ? ((totalAll / totalPickups) * 100).toFixed(1)
    : '0.0';

  setText('retStatTotal', shownCount.toLocaleString('en-IN'));
  setText('retStatActiveNote', shownCount === totalAll ? 'All returns' : `of ${totalAll} total`);

  setText('retStatMoneyCount', moneyCount.toLocaleString('en-IN'));
  setText('retStatMoneyAmount', `${formatINR(moneyTotal)} returned`);

  setText('retStatExchangeCount', exchangeCount.toLocaleString('en-IN'));
  setText('retStatExchangeValue', `${formatINR(exchangeValue)} swapped`);

  setText('retStatSaleValue', formatINR(saleValueReturned));
  setText('retStatPurchaseValue', `${formatINR(purchaseValueReturned)} purchase cost`);

  setText('retStatCommission', formatINR(commissionTotal));
  setText('retStatGrossProfit', formatINR(grossProfitTotal));
  setText('retStatFinalProfit', formatINR(finalProfitTotal));

  setText('retStatReturnRate', `${returnRate}%`);
  setText('retStatReturnRateNote', `of ${totalPickups.toLocaleString('en-IN')} pickups`);

  refreshIcons();
}

function setReturnTypeFilter(filter) {
  currentReturnTypeFilter = filter;
  document.querySelectorAll('[data-return-type-filter]').forEach(b =>
    b.classList.toggle('active', b.dataset.returnTypeFilter === filter));
  applyReturnsFilters();
}

function applyReturnsFilters() {
  let filtered = [...allReturns];
  const dateFrom = getVal('returnDateFrom');
  const dateTo   = getVal('returnDateTo');
  const query    = (getVal('returnSearch') || '').trim().toLowerCase();

  if (currentReturnTypeFilter !== 'all')
    filtered = filtered.filter(r => r.returnType === currentReturnTypeFilter);
  if (dateFrom) filtered = filtered.filter(r => (r.returnDate || '') >= dateFrom);
  if (dateTo)   filtered = filtered.filter(r => (r.returnDate || '') <= dateTo);
  if (query) {
    filtered = filtered.filter(r => {
      const blob = [r.originalOrderId, r.originalModel, r.originalImei,
                    r.originalBuyerName, r.exchangeModel, r.exchangeImei]
                    .filter(Boolean).join(' ').toLowerCase();
      return blob.includes(query);
    });
  }
  filteredReturns = filtered;
  returnsCurrentPage = 1;
  renderReturnsTable();
  renderReturnsSummary();
}

function clearReturnFilters() {
  setVal('returnDateFrom', '');
  setVal('returnDateTo', '');
  setVal('returnSearch', '');
  currentReturnTypeFilter = 'all';
  document.querySelectorAll('[data-return-type-filter]').forEach(b =>
    b.classList.toggle('active', b.dataset.returnTypeFilter === 'all'));
  applyReturnsFilters();
}

function renderReturnsTable() {
  const tbody = $('returnsTableBody');
  if (!tbody) return;
  const total = filteredReturns.length;
  const totalPages = Math.ceil(total / returnsPageSize) || 1;
  if (returnsCurrentPage > totalPages) returnsCurrentPage = totalPages;
  const start = (returnsCurrentPage - 1) * returnsPageSize;
  const end = Math.min(start + returnsPageSize, total);
  const pageItems = filteredReturns.slice(start, end);

  setText('returnCountDisplay', total + ' returns');
  setText('returnPageInfo', returnsCurrentPage + ' / ' + totalPages);
  if ($('prevReturnPageBtn')) $('prevReturnPageBtn').disabled = returnsCurrentPage <= 1;
  if ($('nextReturnPageBtn')) $('nextReturnPageBtn').disabled = returnsCurrentPage >= totalPages;

  if (!pageItems.length) {
    tbody.innerHTML = `<tr><td colspan="10"><div class="empty-state"><i data-lucide="inbox"></i><p class="text-sm font-medium">No returns match</p></div></td></tr>`;
    refreshIcons(); return;
  }

  tbody.innerHTML = pageItems.map((r, i) => {
    const n = start + i + 1;
    const salePrice = Number(r.originalSalePrice) || 0;
    // Legacy returns get their commission derived in loadReturns(); if even that
    // is impossible, show "—" instead of inventing a number
    const pickupCommissionValue = r.originalPickupCommission !== undefined && r.originalPickupCommission !== null
      ? r.originalPickupCommission : r.originalCommission;
    const hasCommission = pickupCommissionValue !== undefined && pickupCommissionValue !== null;
    const commission = hasCommission ? (Number(pickupCommissionValue) || 0) : null;
    const returnAmt = Number(r.returnAmount) || 0;
    const isExchange = r.returnType === 'exchange';

    const typeBadge = isExchange
      ? `<span class="badge-status exchange">📱 Exchange</span>`
      : `<span class="badge-status money">💵 Money</span>`;

    const returnedCell = isExchange
      ? `<div class="text-xs text-purple-700 font-semibold">${esc(r.exchangeModel || '—')}</div>
         <div class="text-[10px] text-gray-400 font-mono">${esc(r.exchangeImei || '')}</div>`
      : `<span class="font-bold text-rose-600">${formatINR(returnAmt)}</span>`;

    return `
      <tr class="order-row border-b border-gray-50">
        <td class="py-3 px-4 text-gray-400 font-mono text-xs">${n}</td>
        <td class="py-3 px-4">
          <div class="font-mono font-bold text-gray-800 text-sm">${esc(r.originalOrderId || '—')}</div>
          <div class="text-[11px] text-gray-500">${esc(r.originalModel || '—')}</div>
        </td>
        <td class="py-3 px-4 hidden md:table-cell font-mono text-xs text-gray-500">${esc(r.originalImei || '—')}</td>
        <td class="py-3 px-4 text-gray-700 font-bold">${formatINR(salePrice)}</td>
        <td class="py-3 px-4 text-amber-700 font-semibold">${commission === null ? '—' : formatINR(commission)}</td>
        <td class="py-3 px-4">${typeBadge}</td>
        <td class="py-3 px-4">${returnedCell}</td>
        <td class="py-3 px-4 hidden sm:table-cell text-xs text-gray-500">${esc(r.returnDate || '—')}</td>
        <td class="py-3 px-4 hidden lg:table-cell text-xs text-gray-500">${esc(r.originalBuyerName || '—')}</td>
        <td class="py-3 px-4">
          <div class="flex items-center gap-1.5">
            <button onclick="viewReturnDetail('${r.id}')" class="btn-action view"><i data-lucide="eye"></i></button>
            <button onclick="deleteReturn('${r.id}')" class="btn-action delete"><i data-lucide="trash-2"></i></button>
          </div>
        </td>
      </tr>`;
  }).join('');
  refreshIcons();
}

function prevReturnsPage() { if (returnsCurrentPage > 1) { returnsCurrentPage--; renderReturnsTable(); } }
function nextReturnsPage() {
  const tp = Math.ceil(filteredReturns.length / returnsPageSize);
  if (returnsCurrentPage < tp) { returnsCurrentPage++; renderReturnsTable(); }
}

function exportReturnsCSV() {
  if (!filteredReturns.length) { showToast('No returns to export', 'error'); return; }
  const headers = ['Return ID','Original Order ID','Model','IMEI','Original Sale Price',
    'Original Sale Date','Original Buyer','Return Date','Type','Return Amount',
    'Exchange Model','Exchange IMEI','Exchange Source','Created By','Created At'];
  const rows = filteredReturns.map(r => [
    r.returnId || r.id, r.originalOrderId || '', r.originalModel || '',
    r.originalImei || '', r.originalSalePrice || 0, r.originalSaleDate || '',
    r.originalBuyerName || '', r.returnDate || '', r.returnType || '',
    r.returnAmount || 0, r.exchangeModel || '', r.exchangeImei || '',
    r.exchangePhoneSource || '',
    r.createdByName || r.createdBy || '',
    r.createdAt ? new Date(r.createdAt).toLocaleString('en-IN') : ''
  ]);
  let csv = '\uFEFF' + headers.join(',') + '\n';
  rows.forEach(row => {
    csv += row.map(v => `"${String(v).replace(/"/g,'""')}"`).join(',') + '\n';
  });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `returns_${getLocalYMD()}.csv`;
  document.body.appendChild(link); link.click();
  document.body.removeChild(link); URL.revokeObjectURL(link.href);
  showToast('📥 Returns CSV exported', 'success');
}

async function viewReturnDetail(returnId) {
  const r = allReturns.find(x => x.id === returnId);
  if (!r) { showToast('Return not found', 'error'); return; }

  const salePrice = Number(r.originalSalePrice) || 0;
  const isExchange = r.returnType === 'exchange';

  // Pull purchase value from the pickup — needed for the profit breakdown
  let purchaseValue = 0;
  let commission = (r.originalCommission !== undefined && r.originalCommission !== null)
    ? (Number(r.originalCommission) || 0)
    : null;
  let pickupCommission = (r.originalPickupCommission !== undefined && r.originalPickupCommission !== null)
    ? (Number(r.originalPickupCommission) || 0) : null;
  let grossProfit = (r.originalGrossProfit !== undefined && r.originalGrossProfit !== null)
    ? Number(r.originalGrossProfit)
    : null;
  let finalNetProfit = (r.originalFinalNetProfit !== undefined && r.originalFinalNetProfit !== null)
    ? Number(r.originalFinalNetProfit)
    : null;

  try {
    const pSnap = await db.ref('pickups/' + r.originalPickupId).once('value');
    const p = pSnap.val();

    if (p) {
      purchaseValue = Number(p.value) || 0;
      pickupCommission = isOutsidePickupItem(p) ? 0 : getPickupCommission(p, purchaseValue);
      if (isOutsidePickupItem(p) || r.originalSoldVia === 'exchange' || p.soldVia === 'exchange') commission = 0;
      else if (r.originalCommission !== undefined && r.originalCommission !== null) commission = Number(r.originalCommission) || 0;
      else if (!commissionNeedsReview(p)) commission = getPickupCommission(p, purchaseValue);
      if (commission !== null) grossProfit = (r.originalSoldVia === 'exchange' || p.soldVia === 'exchange') ? 0 : (salePrice - purchaseValue - commission);
      if (grossProfit !== null) {
        const oldGross = Number(r.originalGrossProfit);
        const oldFinal = Number(r.originalFinalNetProfit);
        const hasExplicit = p.overheadPerPhone !== undefined && p.overheadPerPhone !== null
          && Number.isFinite(Number(p.overheadPerPhone));
        const hasReturnProfitSnapshot = r.originalGrossProfit !== undefined && r.originalGrossProfit !== null
          && r.originalFinalNetProfit !== undefined && r.originalFinalNetProfit !== null
          && Number.isFinite(oldGross) && Number.isFinite(oldFinal);
        const snapshotOverhead = hasReturnProfitSnapshot ? oldGross - oldFinal : NaN;
        const returnOverhead = hasExplicit ? Number(p.overheadPerPhone)
          : (Number.isFinite(snapshotOverhead) ? snapshotOverhead : (Number(overheadPerPhone) || 0));
        finalNetProfit = (r.originalSoldVia === 'exchange' || p.soldVia === 'exchange') ? 0 : (grossProfit - returnOverhead);
      }
    }
  } catch (_) {}

  const commissionDisplay = commission === null ? '—' : formatINR(commission);
  const grossDisplay = grossProfit === null ? '—' : formatINR(grossProfit);
  const finalDisplay = finalNetProfit === null ? '—' : formatINR(finalNetProfit);

  // ── Build full cycle history for this phone ─────────────
  let cycleHistoryHtml = '';
  try {
    const pickupSnap = await db.ref('pickups/' + r.originalPickupId).once('value');
    const pickupItem = pickupSnap.val();

    if (pickupItem) {
      // The snapshot has no Firebase key; legacy history matching compares
      // return.originalPickupId against item.id, so restore it here.
      pickupItem.id = r.originalPickupId;

      const saleHist = buildDisplaySaleHistory(pickupItem);
      const returnHist = buildDisplayReturnHistory(pickupItem, allReturns.reduce((acc, x) => {
        acc[x.id] = x;
        return acc;
      }, {}));

      if (saleHist.length > 0 || returnHist.length > 0) {
        const events = [
          ...saleHist.map(s => ({
            kind: 'sale',
            ts: (s.saleTimestamp ? new Date(s.saleTimestamp).getTime() : 0) || (s.createdAt || 0),
            data: s
          })),
          ...returnHist.map(x => ({ kind: 'return', ts: x.createdAt || 0, data: x }))
        ].sort((a, b) => b.ts - a.ts);

        let histRows = '';
        events.forEach(ev => {
          const d = ev.data;
          if (ev.kind === 'sale') {
            const badge = d.status === 'active'
              ? '<span class="badge-status pickup" style="font-size:9px;">✅ Active Sale</span>'
              : d.status === 'returned'
                ? '<span class="badge-status returned" style="font-size:9px;">↩️ Returned</span>'
                : '<span class="badge-status reschedule" style="font-size:9px;">↺ Reverted</span>';

            histRows += `
              <div class="p-2 rounded-lg border border-emerald-200 bg-emerald-50/50 mb-1.5">
                <div class="flex justify-between items-center gap-2 mb-1">
                  <span class="text-[10px] font-bold uppercase text-emerald-800">💰 Sale — ${esc(d.saleDate || '—')}</span>
                  ${badge}
                </div>
                <div class="grid grid-cols-2 gap-1 text-[11px]">
                  <span>Price: <strong>${formatINR(d.salePrice || 0)}</strong></span>
                  <span>Commission: <strong class="text-amber-700">${formatINR(d.commission || 0)}</strong></span>
                  <span class="col-span-2">Buyer: <strong>${esc(d.buyerName || '—')}</strong></span>
                </div>
              </div>`;
          } else {
            const isExchange = d.returnType === 'exchange';
            histRows += `
              <div class="p-2 rounded-lg border border-rose-200 bg-rose-50/50 mb-1.5">
                <div class="flex justify-between items-center gap-2 mb-1">
                  <span class="text-[10px] font-bold uppercase text-rose-800">↩️ Return — ${esc(d.returnDate || '—')}</span>
                  ${d.status === 'active'
                    ? (isExchange
                        ? '<span class="badge-status exchange" style="font-size:9px;">📱 Exchange</span>'
                        : '<span class="badge-status money" style="font-size:9px;">💵 Money</span>')
                    : '<span class="badge-status reschedule" style="font-size:9px;">↺ Reverted</span>'}
                </div>
                <div class="grid grid-cols-2 gap-1 text-[11px]">
                  ${isExchange
                    ? `<span class="col-span-2">Exchange: <strong>${esc(d.exchangeModel || '—')}</strong> (${esc(d.exchangeImei || '')})</span>`
                    : `<span class="col-span-2">Amount Returned: <strong class="text-rose-600">${formatINR(d.returnAmount || 0)}</strong></span>`}
                  ${d.originalBuyerName ? `<span class="col-span-2 text-gray-500">From buyer: ${esc(d.originalBuyerName)}</span>` : ''}
                </div>
              </div>`;
          }
        });

        cycleHistoryHtml = `
          <div class="bg-white border border-gray-200 rounded-xl p-3">
            <div class="text-[10px] font-bold text-gray-500 uppercase mb-2">📜 Full Cycle History (${events.length} events)</div>
            <div class="max-h-[220px] overflow-y-auto">${histRows}</div>
          </div>`;
      }
    }
  } catch (histErr) {
    console.warn('Cycle history skipped in return detail:', histErr);
  }

  const html = `
    <div class="text-left text-sm space-y-3">
      <div class="bg-red-50 border border-red-200 rounded-xl p-3 flex items-center justify-between">
        <div>
          <div class="text-[10px] font-bold text-red-700 uppercase">Return ID</div>
          <div class="font-mono font-bold text-sm">${esc(r.returnId || r.id)}</div>
        </div>
        ${isExchange
          ? '<span class="badge-status exchange" style="font-size:11px;">📱 Exchange</span>'
          : '<span class="badge-status money" style="font-size:11px;">💵 Money</span>'}
      </div>

      <div class="grid grid-cols-2 gap-2">
        <div><span class="text-gray-500">Order:</span> <strong>${esc(r.originalOrderId || '—')}</strong></div>
        <div><span class="text-gray-500">Model:</span> <strong>${esc(r.originalModel || '—')}</strong></div>
        <div class="col-span-2"><span class="text-gray-500">IMEI:</span> <strong class="font-mono text-xs">${esc(r.originalImei || '—')}</strong></div>
      </div>

      <div class="bg-gray-50 border border-gray-200 rounded-xl p-3">
        <div class="text-[10px] font-bold text-gray-500 uppercase mb-1.5">💰 Original Sale</div>
        <div class="grid grid-cols-2 gap-2 text-xs">
          <div><span class="text-gray-500">Sale Price:</span> <strong>${formatINR(salePrice)}</strong></div>
          <div><span class="text-gray-500">Sale-event Commission:</span> <strong class="text-amber-700">${commissionDisplay}</strong></div>
          <div><span class="text-gray-500">Pickup Commission:</span> <strong class="text-amber-700">${pickupCommission === null ? '—' : formatINR(pickupCommission)}</strong></div>
          <div><span class="text-gray-500">Purchase Price:</span> <strong>${formatINR(purchaseValue)}</strong></div>
          <div><span class="text-gray-500">Pickup Cost + Commission:</span> <strong>${pickupCommission === null ? '—' : formatINR(purchaseValue + pickupCommission)}</strong></div>
          <div><span class="text-gray-500">Gross Profit:</span> <strong class="${(grossProfit || 0) >= 0 ? 'text-green-600' : 'text-red-600'}">${grossDisplay}</strong></div>
          <div><span class="text-gray-500">Final Net:</span> <strong class="${(finalNetProfit || 0) >= 0 ? 'text-blue-600' : 'text-red-600'}">${finalDisplay}</strong></div>
          <div><span class="text-gray-500">Buyer:</span> <strong>${esc(r.originalBuyerName || '—')}</strong></div>
          <div class="col-span-2"><span class="text-gray-500">Sale Date:</span> <strong>${esc(r.originalSaleDate || '—')}</strong></div>
        </div>
      </div>

      <div class="bg-rose-50 border border-rose-200 rounded-xl p-3">
        <div class="text-[10px] font-bold text-rose-700 uppercase mb-1.5">↩️ Return Info</div>
        <div class="grid grid-cols-2 gap-2 text-xs">
          <div><span class="text-gray-500">Return Date:</span> <strong>${esc(r.returnDate || '—')}</strong></div>
          <div><span class="text-gray-500">Type:</span> <strong>${isExchange ? '📱 Exchange' : '💵 Money'}</strong></div>
          ${isExchange
            ? `<div class="col-span-2"><span class="text-gray-500">Exchange Phone:</span> <strong>${esc(r.exchangeModel || '—')} (${esc(r.exchangeImei || '—')})</strong></div>
               <div class="col-span-2"><span class="text-gray-500">Exchange Order:</span> <strong class="font-mono text-xs">${esc(r.exchangeOrderId || '—')}</strong></div>`
            : `<div class="col-span-2"><span class="text-gray-500">Amount Returned:</span> <strong class="text-rose-600">${formatINR(Number(r.returnAmount) || 0)}</strong></div>`}
        </div>
      </div>

      ${cycleHistoryHtml}
      <div class="text-[11px] text-gray-400 border-t pt-2">By ${esc(r.createdByName || r.createdBy || '—')} · ${new Date(r.createdAt || 0).toLocaleString('en-IN')}</div>
    </div>`;

  const res = await Swal.fire({
    title: 'Return Details', html, width: 'min(600px, 96vw)',
    showCancelButton: true,
    confirmButtonText: 'Close', cancelButtonText: 'Delete Return',
    confirmButtonColor: '#4f46e5', cancelButtonColor: '#dc2626'
  });
  if (res.dismiss === Swal.DismissReason.cancel) deleteReturn(returnId);
}

async function deleteReturn(returnId) {
  const r = allReturns.find(x => x.id === returnId);
  if (!r) { showToast('Return not found', 'error'); return; }
  const confirm = await Swal.fire({
    title: 'Delete Return?',
    html: `<div class="text-left text-sm"><p><strong>Order:</strong> ${esc(r.originalOrderId)}</p>
      <p><strong>Model:</strong> ${esc(r.originalModel)}</p>
      <p class="text-red-600 mt-2">Deletes this return and restores the original phone to its previous Sold state${r.returnType === 'exchange' ? ' · the exchange phone is restored only if it has not been sold again' : ''}.</p></div>`,
    icon: 'warning', showCancelButton: true,
    confirmButtonColor: '#dc2626', cancelButtonColor: '#64748b',
    confirmButtonText: 'Yes, Delete', cancelButtonText: 'Cancel'
  });
  if (!confirm.isConfirmed) return;

  try {
    const pickupSnap = await db.ref('pickups/' + r.originalPickupId).once('value');
    const pickup = pickupSnap.val();
    if (!pickup) {
      showToast('Original pickup record is missing. Return cannot be safely deleted.', 'error', 5000);
      return;
    }
    if (pickup.sold === true) {
      showToast('This phone has already been sold again. Revert that later sale before deleting this return.', 'error', 5000);
      return;
    }
    if (pickup.returned !== true || String(pickup.returnId || '') !== String(returnId)) {
      showToast('This is an older return cycle, not the phone’s current active return. Delete/revert the latest cycle first.', 'error', 6000);
      return;
    }

    let exchangePhone = null;
    let exchangeRestore = null;
    if (r.returnType === 'exchange' && r.exchangePickupId) {
      const exSnap = await db.ref('pickups/' + r.exchangePickupId).once('value');
      exchangePhone = exSnap.val();
      if (!exchangePhone) {
        showToast('Exchange phone record is missing. Return cannot be safely deleted.', 'error', 5000);
        return;
      }
      const stillLinkedToThisReturn = exchangePhone.soldVia === 'exchange'
        && exchangePhone.exchangeForReturnId === returnId
        && Number(exchangePhone.salePrice) === 0;
      if (exchangePhone.sold === true && !stillLinkedToThisReturn) {
        showToast('The exchange phone has been sold again or changed. Revert its later sale first; nothing was deleted.', 'error', 6000);
        return;
      }
      if (stillLinkedToThisReturn) {
        const restored = buildExchangeRestorePatch(r, exchangePhone, getPickupCommission(exchangePhone));
        exchangeRestore = { ...exchangePhone, ...restored };
      }
    }

    // Rebuild the original sale state. The sale-event commission can be ₹0
    // for an exchange; pickup commission is always kept separately.
    const purchase = Number(pickup.value) || 0;
    const salePrice = Number(r.originalSalePrice || pickup.lastSalePrice || 0);
    // Older return records may not have originalSoldVia. The phone's retained
    // soldVia field is the fallback source for legacy exchange history.
    const originalSoldVia = r.originalSoldVia || ((pickup.soldVia === 'exchange' || pickup.exchangeForReturnId) ? 'exchange' : 'admin');
    const isExchangeSale = originalSoldVia === 'exchange';
    const saleCommission = isExchangeSale ? 0
      : ((r.originalCommission !== undefined && r.originalCommission !== null)
          ? Number(r.originalCommission) || 0
          : getPickupCommission(pickup, purchase));
    const pickupCommission = getPickupCommission(pickup, purchase);
    const grossProfit = isExchangeSale ? 0 : salePrice - purchase - saleCommission;
    const oldGross = Number(r.originalGrossProfit);
    const oldFinal = Number(r.originalFinalNetProfit);
    const hasSavedProfit = r.originalGrossProfit !== undefined && r.originalGrossProfit !== null
      && r.originalFinalNetProfit !== undefined && r.originalFinalNetProfit !== null
      && Number.isFinite(oldGross) && Number.isFinite(oldFinal);
    const overhead = hasSavedProfit ? oldGross - oldFinal
      : (Number(pickup.overheadPerPhone) || Number(overheadPerPhone) || 0);
    const finalProfit = isExchangeSale ? 0
      : ((r.originalFinalNetProfit !== undefined && r.originalFinalNetProfit !== null)
          ? Number(r.originalFinalNetProfit) : grossProfit - overhead);

    const returnHistory = Array.isArray(pickup.returnHistory) ? pickup.returnHistory.map(entry => {
      if (entry && entry.returnId === returnId && entry.status === 'active') {
        return { ...entry, status: 'reverted', revertedAt: Date.now() };
      }
      return entry;
    }) : [];
    const saleHistory = Array.isArray(pickup.saleHistory) ? pickup.saleHistory.map(entry => {
      if (entry && entry.returnedVia === returnId && entry.status === 'returned') {
        return { ...entry, status: 'active', returnedVia: null };
      }
      return entry;
    }) : [];

    const restoredOriginal = {
      ...pickup,
      sold: true,
      returned: false,
      returnDate: null,
      returnId: null,
      salePrice,
      buyerName: r.originalBuyerName || pickup.lastBuyerName || '',
      buyerContact: r.originalBuyerContact || pickup.lastBuyerContact || '',
      saleDate: r.originalSaleDate || pickup.lastSaleDate || '',
      saleTimestamp: r.originalSaleTimestamp || pickup.lastSaleTimestamp || new Date().toISOString(),
      commission: pickupCommission,
      grossProfit,
      profit: grossProfit,
      finalNetProfit: finalProfit,
      soldVia: originalSoldVia,
      saleHistory: saleHistory.length ? saleHistory : null,
      returnHistory: returnHistory.length ? returnHistory : null
    };

    // Atomic rollback: the original phone, exchange phone, and return record
    // either all change together or none do.
    const updates = {
      [`pickups/${r.originalPickupId}`]: restoredOriginal,
      [`returns/${returnId}`]: null
    };
    if (exchangeRestore) updates[`pickups/${r.exchangePickupId}`] = exchangeRestore;
    await db.ref().update(updates);

    invalidate('pickups', 'returns');
    showToast('🗑️ Return deleted · original sale restored', 'success', 4500);
    await loadReturns(true);
    await loadDashboard(true);
    if (currentPageView === 'inventory') await loadInventory(true);
    if (currentPageView === 'sales') await loadSales(true);
  } catch (e) {
    console.error('Delete return error:', e);
    showToast('Failed to delete return. Refresh and verify both phone records.', 'error', 5000);
  }
}

// ---------- ADD RETURN ----------
async function refreshAdminReturnExchangeOptions() {
  const pickupId = $('admin_return_pickup')?.value;
  const exSel = $('admin_return_exchange');
  if (!exSel) return;
  const data = await getData('pickups', false);
  const options = Object.entries(data || {})
    .filter(([id, item]) => item && item.status === 'pickup' && !item.sold && id !== pickupId)
    .map(([id, item]) => `<option value="${id}">${esc(item.orderId || id)} — ${esc(item.phoneModel || '—')} — ${esc(item.imei || '—')}</option>`)
    .join('');
  exSel.innerHTML = options || '<option value="">No available phones</option>';

  // Disable the Exchange type when there is no other unsold phone to give
  const exTypeOpt = document.querySelector('#admin_return_type option[value="exchange"]');
  if (exTypeOpt) exTypeOpt.disabled = !options;
  if (!options) {
    const typeSel = $('admin_return_type');
    if (typeSel && typeSel.value === 'exchange') {
      typeSel.value = 'money';
      toggleAdminReturnType();
    }
  }
}

function toggleAdminReturnType() {
  const t = $('admin_return_type')?.value;
  if ($('admin_return_money_wrap')) $('admin_return_money_wrap').style.display = t === 'money' ? 'block' : 'none';
  if ($('admin_return_exchange_wrap')) $('admin_return_exchange_wrap').style.display = t === 'exchange' ? 'block' : 'none';
}

async function openAddReturnModal() {
  const data = await getData('pickups', false);
  const soldPhones = Object.entries(data || {})
    .filter(([_, item]) => item && item.status === 'pickup' && item.sold === true && item.returned !== true)
    .map(([id, item]) => ({ id, ...item }))
    .sort((a, b) => new Date(b.saleTimestamp || 0) - new Date(a.saleTimestamp || 0));

  if (!soldPhones.length) {
    Swal.fire({ icon: 'info', title: 'No Sold Phones', text: 'No sold phones available to return.' });
    return;
  }

  const options = soldPhones.map(p =>
    `<option value="${p.id}">${esc(p.orderId || p.id)} — ${esc(p.phoneModel || '—')} — IMEI: ${esc(p.imei || '—')} — ${formatINR(Number(p.salePrice) || 0)}</option>`
  ).join('');

  const result = await Swal.fire({
    title: 'Add Return',
    width: 'min(560px, 96vw)',
    html: `
      <div class="text-left space-y-3 font-sans">
        <div>
          <label for="admin_return_pickup" class="block text-xs font-semibold text-gray-600 mb-1">Sold Phone</label>
          <select id="admin_return_pickup" onchange="refreshAdminReturnExchangeOptions()" style="display:block;width:100%;margin:0;padding:8px 10px;border:1px solid #d9d9d9;border-radius:6px;font-size:12px;background:#fff;color:#1f2937;">${options}</select>
        </div>
        <div>
          <label for="admin_return_date" class="block text-xs font-semibold text-gray-600 mb-1">Return Date</label>
          <input type="date" id="admin_return_date" class="swal2-input" style="width:100%;margin:0;" value="${getLocalYMD()}">
        </div>
        <div>
          <label for="admin_return_type" class="block text-xs font-semibold text-gray-600 mb-1">Return Type</label>
          <select id="admin_return_type" style="display:block;width:100%;margin:0;padding:8px 10px;border:1px solid #d9d9d9;border-radius:6px;font-size:13px;background:#fff;color:#1f2937;" onchange="toggleAdminReturnType()">
            <option value="money">💵 Money Given</option>
            <option value="exchange">📱 Phone Exchange</option>
          </select>
        </div>
        <div id="admin_return_money_wrap">
          <label for="admin_return_amount" class="block text-xs font-semibold text-gray-600 mb-1">Amount Returned (₹)</label>
          <input type="number" id="admin_return_amount" class="swal2-input" style="width:100%;margin:0;" min="0" step="1" placeholder="Amount">
        </div>
        <div id="admin_return_exchange_wrap" style="display:none;">
          <label for="admin_return_exchange" class="block text-xs font-semibold text-gray-600 mb-1">Exchange Phone (from inventory)</label>
          <select id="admin_return_exchange" style="display:block;width:100%;margin:0;padding:8px 10px;border:1px solid #d9d9d9;border-radius:6px;font-size:12px;background:#fff;color:#1f2937;"></select>
        </div>
      </div>`,
    showCancelButton: true,
    confirmButtonText: 'Process Return',
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#64748b',
    didOpen: () => { refreshAdminReturnExchangeOptions(); },
    preConfirm: () => {
      const pickupId = $('admin_return_pickup').value;
      const date = $('admin_return_date').value;
      const type = $('admin_return_type').value;
      const amount = parseFloat($('admin_return_amount')?.value || 0);
      const exchangeId = $('admin_return_exchange')?.value;
      if (!pickupId) { Swal.showValidationMessage('Select a phone'); return false; }
      if (!date) { Swal.showValidationMessage('Select return date'); return false; }
      if (type === 'money' && (!amount || amount <= 0)) { Swal.showValidationMessage('Enter amount'); return false; }
      if (type === 'exchange' && !exchangeId) { Swal.showValidationMessage('Select exchange phone'); return false; }
      if (type === 'exchange' && exchangeId === pickupId) { Swal.showValidationMessage('Exchange phone must be different'); return false; }
      return { pickupId, date, type, amount, exchangeId };
    }
  });

  if (!result.isConfirmed || !result.value) return;
  await processAdminReturn(result.value);
}

function captureExchangePreviousState(item) {
  const fields = [
    'sold','returned','salePrice','buyerName','buyerContact','saleDate','saleTimestamp','soldVia',
    'exchangeForReturnId','exchangeForOrderId','salesBy','salesByName','returnId','returnDate',
    'lastSalePrice','lastSaleDate','lastSaleTimestamp','lastBuyerName','lastBuyerContact',
    'grossProfit','finalNetProfit','profit','overheadPerPhone','saleHistory'
  ];
  const snapshot = {};
  fields.forEach(field => { snapshot[field] = item && item[field] !== undefined ? item[field] : null; });
  return snapshot;
}

function buildExchangeRestorePatch(returnRecord, currentExchangePhone, currentCommission) {
  const saved = returnRecord && returnRecord.exchangePreviousState;
  const commission = currentCommission !== undefined ? currentCommission : getPickupCommission(currentExchangePhone);
  if (saved && typeof saved === 'object') {
    return {
      sold: saved.sold === true,
      returned: saved.returned === true,
      salePrice: saved.salePrice ?? null,
      buyerName: saved.buyerName ?? null,
      buyerContact: saved.buyerContact ?? null,
      saleDate: saved.saleDate ?? null,
      saleTimestamp: saved.saleTimestamp ?? null,
      soldVia: saved.soldVia ?? null,
      exchangeForReturnId: saved.exchangeForReturnId ?? null,
      exchangeForOrderId: saved.exchangeForOrderId ?? null,
      salesBy: saved.salesBy ?? null,
      salesByName: saved.salesByName ?? null,
      returnId: saved.returnId ?? null,
      returnDate: saved.returnDate ?? null,
      lastSalePrice: saved.lastSalePrice ?? null,
      lastSaleDate: saved.lastSaleDate ?? null,
      lastSaleTimestamp: saved.lastSaleTimestamp ?? null,
      lastBuyerName: saved.lastBuyerName ?? null,
      lastBuyerContact: saved.lastBuyerContact ?? null,
      grossProfit: saved.grossProfit ?? null,
      finalNetProfit: saved.finalNetProfit ?? null,
      profit: saved.profit ?? null,
      overheadPerPhone: saved.overheadPerPhone ?? null,
      saleHistory: Array.isArray(saved.saleHistory) && saved.saleHistory.length ? saved.saleHistory : null,
      commission
    };
  }
  const history = Array.isArray(currentExchangePhone && currentExchangePhone.saleHistory)
    ? currentExchangePhone.saleHistory.map(entry => ({ ...entry })) : [];
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i] && history[i].status === 'active' && history[i].soldVia === 'exchange'
        && history[i].salePrice === 0) {
      history[i].status = 'reverted';
      history[i].revertedAt = Date.now();
      break;
    }
  }
  return {
    sold: false, returned: currentExchangePhone && currentExchangePhone.returned === true,
    salePrice: null, buyerName: null, buyerContact: null, saleDate: null, saleTimestamp: null,
    soldVia: null, exchangeForReturnId: null, exchangeForOrderId: null, salesBy: null, salesByName: null,
    returnId: currentExchangePhone && currentExchangePhone.returnId || null,
    returnDate: currentExchangePhone && currentExchangePhone.returnDate || null,
    lastSalePrice: currentExchangePhone && currentExchangePhone.lastSalePrice || null,
    lastSaleDate: currentExchangePhone && currentExchangePhone.lastSaleDate || null,
    lastSaleTimestamp: currentExchangePhone && currentExchangePhone.lastSaleTimestamp || null,
    lastBuyerName: currentExchangePhone && currentExchangePhone.lastBuyerName || null,
    lastBuyerContact: currentExchangePhone && currentExchangePhone.lastBuyerContact || null,
    grossProfit: null, finalNetProfit: null, profit: null, overheadPerPhone: null,
    saleHistory: history.length ? history : null, commission
  };
}

async function processAdminReturn({ pickupId, date, type, amount, exchangeId }) {
  // Make sure return calculations use the latest saved effective-date policy.
  await ensureCommissionVersions(false);
  // Tracked outside try{} so the catch block can roll back a half-finished return
  let returnId = null;
  let exchangePhone = null;
  let exchangeClaimed = false;
  let returnRecordWritten = false;
  let mainUpdateDone = false;
  let originalPickupClaimed = false;

  try {
    const pickSnap = await db.ref('pickups/' + pickupId).once('value');
    let pickup = pickSnap.val();
    if (!pickup || pickup.sold !== true || pickup.returned === true) {
      showToast('Phone is no longer eligible for return', 'error'); return;
    }

    if (type === 'exchange') {
      const exSnap = await db.ref('pickups/' + exchangeId).once('value');
      exchangePhone = exSnap.val();
      if (!exchangePhone || exchangePhone.sold === true) {
        showToast('Exchange phone not available', 'error'); return;
      }
    }

    returnId = 'ret_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);

    // Claim the sold pickup before doing any return/exchange writes. This prevents
    // two Admin sessions from creating two returns for the same original phone.
    const originalClaim = await db.ref('pickups/' + pickupId).transaction(current => {
      if (current === null) return current;
      if (!current || current.sold !== true || current.returned === true || current.returnProcessingId) return;
      return { ...current, returnProcessingId: returnId };
    });
    if (!originalClaim.committed || !originalClaim.snapshot || !originalClaim.snapshot.val()) {
      showToast('This phone is already being processed or is no longer eligible for return.', 'error', 5000);
      return;
    }
    originalPickupClaimed = true;
    pickup = originalClaim.snapshot.val();

    const originalSalePrice = Number(pickup.salePrice) || 0;
    const purchaseVal = Number(pickup.value) || 0;
    const originalCommission = getItemCommission(pickup, purchaseVal); // sale-event commission
    const originalPickupCommission = getPickupCommission(pickup, purchaseVal); // permanent pickup ledger
    const originalGrossProfit = isExchangeSaleArtifact(pickup)
      ? 0
      : (originalSalePrice - purchaseVal - originalCommission);
    const oldGrossSnapshot = Number(pickup.grossProfit);
    const oldFinalSnapshot = Number(pickup.finalNetProfit);
    const hasExplicitPhoneOverhead = pickup.overheadPerPhone !== undefined && pickup.overheadPerPhone !== null
      && Number.isFinite(Number(pickup.overheadPerPhone));
    const hasOldProfitSnapshot = pickup.grossProfit !== undefined && pickup.grossProfit !== null
      && pickup.finalNetProfit !== undefined && pickup.finalNetProfit !== null
      && Number.isFinite(oldGrossSnapshot) && Number.isFinite(oldFinalSnapshot);
    const oldSnapshotOverhead = hasOldProfitSnapshot ? oldGrossSnapshot - oldFinalSnapshot : NaN;
    const originalOverhead = hasExplicitPhoneOverhead ? Number(pickup.overheadPerPhone)
      : (Number.isFinite(oldSnapshotOverhead) ? oldSnapshotOverhead : (Number(overheadPerPhone) || 0));
    const originalFinalNetProfit = isExchangeSaleArtifact(pickup) ? 0 : (originalGrossProfit - originalOverhead);

    const record = {
      returnId, source: 'flipkart',
      originalPickupId: pickupId,
      originalOrderId: pickup.orderId || pickupId,
      originalModel: pickup.phoneModel || '—',
      originalImei: pickup.imei || '—',
      originalSalePrice,
      originalCommission,
      originalPickupCommission,
      originalSoldVia: pickup.soldVia || 'admin',
      originalGrossProfit,
      originalFinalNetProfit,
      originalSaleDate: pickup.saleDate || '',
      originalSaleTimestamp: pickup.saleTimestamp || '',
      originalBuyerName: pickup.buyerName || '',
      originalBuyerContact: pickup.buyerContact || '',
      returnDate: date,
      returnType: type,
      returnAmount: type === 'money' ? amount : 0,
      exchangePhoneSource: type === 'exchange' ? 'flipkart' : null,
      exchangePickupId: type === 'exchange' ? exchangeId : null,
      exchangePreviousState: type === 'exchange' ? captureExchangePreviousState(exchangePhone) : null,
      exchangeOrderId: type === 'exchange' ? (exchangePhone.orderId || exchangeId) : null,
      exchangeModel: type === 'exchange' ? (exchangePhone.phoneModel || '—') : null,
      exchangeImei: type === 'exchange' ? (exchangePhone.imei || '—') : null,
      createdAt: Date.now(),
      createdBy: 'admin', createdByName: 'Admin', createdByUsername: 'admin'
    };

    // ── Append-only history ─────────────────────────────────
    const saleHistory = Array.isArray(pickup.saleHistory) ? pickup.saleHistory.slice() : [];
    const returnHistory = Array.isArray(pickup.returnHistory) ? pickup.returnHistory.slice() : [];

    // A sale made before history tracking has no entry yet — capture it now,
    // because the sale fields on the pickup are wiped a few lines below
    if (saleHistory.length === 0 && pickup.sold === true) {
      saleHistory.push({
        saleId: 'legacy_sale_' + (pickup.saleTimestamp || pickup.timestamp || Date.now()),
        salePrice: originalSalePrice,
        commission: originalCommission,
        grossProfit: originalGrossProfit,
        finalNetProfit: originalFinalNetProfit,
        buyerName: pickup.buyerName || '',
        buyerContact: pickup.buyerContact || '',
        saleDate: pickup.saleDate || '',
        saleTimestamp: pickup.saleTimestamp || '',
        soldVia: pickup.soldVia || 'admin',
        status: 'active',
        returnedVia: null,
        revertedAt: null,
        createdAt: pickup.saleTimestamp ? new Date(pickup.saleTimestamp).getTime() : (pickup.timestamp || Date.now())
      });
    }

    // Mark the last active sale as returned
    for (let i = saleHistory.length - 1; i >= 0; i--) {
      if (saleHistory[i].status === 'active') {
        saleHistory[i].status = 'returned';
        saleHistory[i].returnedVia = returnId;
        break;
      }
    }

    returnHistory.push({
      returnId,
      returnType: type,
      returnAmount: type === 'money' ? amount : 0,
      returnDate: date,
      salePriceAtReturn: originalSalePrice,
      commissionAtReturn: originalCommission,
      pickupCommissionAtReturn: originalPickupCommission,
      originalSoldVia: pickup.soldVia || 'admin',
      grossProfitAtReturn: originalGrossProfit,
      finalNetProfitAtReturn: originalFinalNetProfit,
      originalBuyerName: pickup.buyerName || '',
      exchangeOrderId: record.exchangeOrderId,
      exchangeModel: record.exchangeModel,
      exchangeImei: record.exchangeImei,
      status: 'active',
      revertedAt: null,
      createdAt: Date.now()
    });

    // ── Claim the exchange phone FIRST, atomically ───────────
    // A transaction re-checks `sold` at write time, so two admins can never
    // both hand out the same exchange phone (no read-then-write race).
    if (type === 'exchange' && exchangeId) {
      const exchangeSaleEvent = {
        saleId: 'sale_' + Date.now() + '_ex' + Math.random().toString(36).slice(2, 5),
        salePrice: 0, commission: 0, grossProfit: 0, finalNetProfit: 0,
        buyerName: 'Exchange for ' + (pickup.orderId || pickupId), buyerContact: '',
        saleDate: date, saleTimestamp: new Date().toISOString(), soldVia: 'exchange',
        status: 'active', returnedVia: null, revertedAt: null, createdAt: Date.now()
      };

      let freshExchangePreviousState = null;
      const exTx = await db.ref('pickups/' + exchangeId).transaction(current => {
        // Firebase may first call this with null (value not cached yet); returning
        // it unchanged makes Firebase retry with the real server value.
        if (current === null) return current;
        if (current.sold === true || current.status !== 'pickup') return;   // abort
        // Save the exact state that the committed transaction is replacing.
        freshExchangePreviousState = captureExchangePreviousState(current);

        return Object.assign({}, current, {
          sold: true,
          salePrice: 0,
          buyerName: 'Exchange for ' + (pickup.orderId || pickupId),
          buyerContact: '',
          saleDate: date,
          saleTimestamp: new Date().toISOString(),
          soldVia: 'exchange',
          exchangeForReturnId: returnId,
          exchangeForOrderId: pickup.orderId || pickupId,
          salesBy: 'admin',
          salesByName: 'Admin',
          // Top-level commission is the pickup ledger amount. The sale event
          // itself remains ₹0 through getItemCommission()/saleHistory.
          commission: getPickupCommission(current, Number(current.value) || 0),
          grossProfit: 0,
          finalNetProfit: 0,
          profit: 0,
          // A returned phone can be handed out as an exchange too — clear the old
          // return flag or it becomes phantom-sold (sold:true + returned:true)
          returned: false,
          returnId: null,
          returnDate: null,
          saleHistory: (Array.isArray(current.saleHistory) ? current.saleHistory : []).concat([exchangeSaleEvent])
        });
      });

      const exAfter = exTx.snapshot ? exTx.snapshot.val() : null;
      if (!exTx.committed || !exAfter || exAfter.exchangeForReturnId !== returnId) {
        await db.ref('pickups/' + pickupId).transaction(current => {
          if (!current || current.returnProcessingId !== returnId) return current;
          const next = { ...current }; delete next.returnProcessingId; return next;
        });
        originalPickupClaimed = false;
        showToast('Exchange phone was just sold by another session. Please choose a different phone.', 'error');
        return;   // nothing else has been written
      }
      exchangeClaimed = true;
      record.exchangePreviousState = freshExchangePreviousState || record.exchangePreviousState;
    }

    await db.ref('returns/' + returnId).set(record);
    returnRecordWritten = true;

    // Single atomic multi-path write: original returned + exchange sold,
    // so a failure can never leave the pair half-updated.
    const updates = {
      [`pickups/${pickupId}/sold`]: false,
      [`pickups/${pickupId}/returned`]: true,
      [`pickups/${pickupId}/returnDate`]: date,
      [`pickups/${pickupId}/returnId`]: returnId,
      [`pickups/${pickupId}/returnProcessingId`]: null,
      [`pickups/${pickupId}/lastSalePrice`]: originalSalePrice,
      [`pickups/${pickupId}/lastSaleDate`]: pickup.saleDate || '',
      [`pickups/${pickupId}/lastSaleTimestamp`]: pickup.saleTimestamp || '',
      [`pickups/${pickupId}/lastBuyerName`]: pickup.buyerName || '',
      [`pickups/${pickupId}/lastBuyerContact`]: pickup.buyerContact || '',
      [`pickups/${pickupId}/salePrice`]: null,
      [`pickups/${pickupId}/buyerName`]: null,
      [`pickups/${pickupId}/buyerContact`]: null,
      [`pickups/${pickupId}/saleDate`]: null,
      [`pickups/${pickupId}/saleTimestamp`]: null,
      [`pickups/${pickupId}/grossProfit`]: null,
      [`pickups/${pickupId}/finalNetProfit`]: null,
      [`pickups/${pickupId}/profit`]: null,
      // Commission belongs to the pickup date and remains part of the phone's
      // inventory cost even after the sale is returned.
      [`pickups/${pickupId}/commission`]: originalPickupCommission,
      [`pickups/${pickupId}/saleHistory`]: saleHistory.length ? saleHistory : null,
      [`pickups/${pickupId}/returnHistory`]: returnHistory.length ? returnHistory : null
    };


    await db.ref().update(updates);
    mainUpdateDone = true;

    // Update live inventory count on the return record
    try {
      const allSnap = await db.ref('pickups').once('value');
      let count = 0;
      Object.values(allSnap.val() || {}).forEach(p => {
        if (p && p.status === 'pickup' && !p.sold) count++;
      });
      await db.ref('returns/' + returnId).update({ inventoryCountFlipkart: count });
    } catch (countErr) {
      console.warn('Return saved; inventory count snapshot could not be refreshed:', countErr);
    }

    invalidate('pickups', 'returns');
    showToast('✅ Return processed', 'success');
    await loadReturns(true);
    loadDashboard(true);
    if (currentPageView === 'inventory') loadInventory(true);
    if (currentPageView === 'sales') loadSales(true);
  } catch (e) {
    console.error('Process return error:', e);

    // Undo partial work so a failure never leaves a phantom exchange sale or an orphan return record
    if (!mainUpdateDone) {
      try {
        if (exchangeClaimed && exchangeId) {
          const prev = {
            sold: false, salePrice: null, buyerName: null, buyerContact: null,
            saleDate: null, saleTimestamp: null, soldVia: null,
            exchangeForReturnId: null, exchangeForOrderId: null,
            salesBy: null, salesByName: null,
            commission: exchangePhone.commission ?? null,
            grossProfit: exchangePhone.grossProfit ?? null,
            finalNetProfit: exchangePhone.finalNetProfit ?? null,
            profit: exchangePhone.profit ?? null,
            returned: exchangePhone.returned ?? null,
            returnId: exchangePhone.returnId ?? null,
            returnDate: exchangePhone.returnDate ?? null,
            saleHistory: exchangePhone.saleHistory ?? null
          };
          await db.ref('pickups/' + exchangeId).transaction(cur => {
            if (!cur || cur.exchangeForReturnId !== returnId) return cur;
            return Object.assign({}, cur, prev);
          });
        }
        if (returnRecordWritten && returnId) {
          await db.ref('returns/' + returnId).remove();
        }
        if (originalPickupClaimed && returnId) {
          await db.ref('pickups/' + pickupId).transaction(current => {
            if (!current || current.returnProcessingId !== returnId) return current;
            const next = { ...current }; delete next.returnProcessingId; return next;
          });
          originalPickupClaimed = false;
        }
      } catch (rbErr) {
        console.error('Return rollback failed:', rbErr);
      }
    }
    showToast('Failed to process return', 'error');
  }
}

window.loadReturns           = loadReturns;
window.setReturnTypeFilter   = setReturnTypeFilter;
window.applyReturnsFilters   = applyReturnsFilters;
window.clearReturnFilters    = clearReturnFilters;
window.prevReturnsPage       = prevReturnsPage;
window.nextReturnsPage       = nextReturnsPage;
window.exportReturnsCSV      = exportReturnsCSV;
window.viewReturnDetail      = viewReturnDetail;
window.deleteReturn          = deleteReturn;
window.openAddReturnModal    = openAddReturnModal;
window.toggleAdminReturnType = toggleAdminReturnType;
window.refreshAdminReturnExchangeOptions = refreshAdminReturnExchangeOptions;
window.renderReturnsSummary  = renderReturnsSummary;
window.toggleInventoryReturnedOnly = toggleInventoryReturnedOnly;
window.setInventorySort      = setInventorySort;
window.setSalesTypeFilter    = setSalesTypeFilter;

// ================================================================
// COMMISSION CONFIG PAGE — set commission % with an effective date
// ----------------------------------------------------------------
// The admin sets a commission structure (slab rates) with an effective
// date. The structure applies to phones by their ORIGINAL PICKUP DATE:
// phones picked up on or after the effective date get the new rates;
// phones picked up before it keep the rate applicable on their pickup
// date.
//
// Saving a version:
//   1. stores it at commission_config/versions/{id}
//   2. recalculates every affected record — unsold, sold and returned
//      (outside pickups always stay ₹0) — using each phone's pickup
//      date, rewriting only stored fields that would otherwise disagree
//      (commission, gross/final profit snapshots, active sale-history
//      entries, returns/{id} originals, return-history entries)
//   3. writes a per-record history entry at commission_history/{changeId}
//      with the previous/new percentage and amount, the phone's pickup
//      date and the effective date.
// ================================================================

let commissionHistoryCache = {};

function commissionBracketsForStorage(brackets) {
  return (brackets || []).map(b => ({
    min: Number(b.min) || 0,
    max: (b.max === Infinity || b.max === null || b.max === undefined) ? null : (Number(b.max) || 0),
    type: b.type === 'fixed' ? 'fixed' : 'percentage',
    value: Number(b.value) || 0
  }));
}

async function loadCommissionPage(force = false) {
  try {
    const [rawVersions, pickups, returns, outside, rawHistory] = await Promise.all([
      getData('commission_config', force),
      getData('pickups', force),
      getData('returns', force),
      getData('outside_pickups', force),
      getData('commission_history', force)
    ]);

    applyCommissionConfig(rawVersions);
    knownOutsidePickupIds = new Set(Object.keys(outside || {}));
    commissionHistoryCache = rawHistory || {};

    const current = getLatestCommissionForToday();
    renderCommissionCurrentCard(commissionVersionsCache, current);
    renderCommissionSlabEditor(current.brackets);
    if (!getVal('commissionEffectiveDate')) setVal('commissionEffectiveDate', getTodayIST());
    renderCommissionHistory();
  } catch (e) {
    console.error('Commission page load error:', e);
    // Render the built-in default structure so the page is never blank
    renderCommissionCurrentCard([], DEFAULT_COMMISSION_CONFIG);
    if (!document.querySelector('#commissionSlabRows tr')) {
      renderCommissionSlabEditor(DEFAULT_COMMISSION_CONFIG.brackets);
      if (!getVal('commissionEffectiveDate')) setVal('commissionEffectiveDate', getTodayIST());
    }
    showToast('Error loading commission data', 'error');
  }
  refreshIcons();
}

function getLatestCommissionForToday() {
  return getConfigForDate(commissionVersionsCache, getTodayIST());
}

function renderCommissionCurrentCard(versions, current) {
  const card = $('commissionCurrentCard');
  if (!card) return;

  const list = sortCommissionVersions(versions || []);
  const todayYMD = getTodayIST();
  const upcoming = list.filter(v => v.effectiveDate > todayYMD);

  const rowsHtml = (current.brackets || []).map(b => {
    const unlimited = (b.max === Infinity || b.max === null || b.max === undefined);
    const slab = formatINR(b.min) + (unlimited ? ' and above' : ' – ' + formatINR(b.max));
    const val = b.type === 'percentage' ? (b.value + '%') : formatINR(b.value) + ' flat';
    return `<tr class="border-b border-gray-50">
      <td class="py-2 px-3 text-gray-700 font-semibold">${slab}</td>
      <td class="py-2 px-3 text-gray-600">${unlimited ? '∞ (no limit)' : formatINR(b.max)}</td>
      <td class="py-2 px-3 text-gray-600">${b.type === 'percentage' ? '% of purchase price' : 'flat amount'}</td>
      <td class="py-2 px-3 font-bold text-indigo-600">${val}</td>
    </tr>`;
  }).join('');

  const upcomingHtml = upcoming.length
    ? `<div class="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-700" data-testid="commission-upcoming-banner">
         <strong>Scheduled structure${upcoming.length === 1 ? '' : 's'}:</strong>
         ${upcoming.map(v => `effective <strong>${esc(v.effectiveDate)}</strong>${v.note ? ' — ' + esc(v.note) : ''}`).join(' · ')}
       </div>`
    : '';

  card.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
      <h3 class="font-bold text-gray-800 flex items-center gap-2">
        <i data-lucide="badge-dollar-sign" class="w-5 h-5 text-indigo-600"></i>
        Current Commission Structure
      </h3>
      <div class="flex items-center gap-2">
        <span class="badge-status pickup" data-testid="commission-current-effective-badge">Effective ${esc(current.effectiveDate)}</span>
        ${list.length ? '' : '<span class="text-[10px] text-gray-400 font-semibold uppercase">built-in — nothing custom saved yet</span>'}
      </div>
    </div>
    ${current.note ? `<p class="text-xs text-gray-500 mb-3">${esc(current.note)}</p>` : ''}
    <div class="overflow-x-auto">
      <table class="w-full text-sm" data-testid="commission-current-table">
        <thead>
          <tr class="bg-gray-50 border-b border-gray-100">
            <th class="text-left py-2 px-3 text-xs font-bold text-gray-500 uppercase">Pickup Amount Slab</th>
            <th class="text-left py-2 px-3 text-xs font-bold text-gray-500 uppercase">Upper Bound</th>
            <th class="text-left py-2 px-3 text-xs font-bold text-gray-500 uppercase">Type</th>
            <th class="text-left py-2 px-3 text-xs font-bold text-gray-500 uppercase">Commission</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
    <p class="text-[11px] text-gray-400 mt-3">Applied by each phone's <strong>original pickup date</strong> — phones picked up on or after the effective date of a structure get its rates; phones picked up earlier keep the structure that applied on their pickup date. Outside pickups always carry ₹0 commission.</p>
    ${upcomingHtml}
  `;
}

function commissionSlabRowHtml(bracket, isLastRow) {
  const b = bracket || { min: 0, max: Infinity, type: 'percentage', value: '' };
  const unlimited = (b.max === Infinity || b.max === null || b.max === undefined);
  const inputCls = 'px-3 py-2 border border-gray-200 rounded-xl text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 w-28 bg-white';
  return `
    <tr class="border-b border-gray-50" data-testid="commission-slab-row">
      <td class="py-2 px-2"><input type="number" min="0" step="1" class="${inputCls}" data-field="min" data-testid="commission-slab-min-input" value="${b.min === undefined ? 0 : b.min}"></td>
      <td class="py-2 px-2"><input type="number" min="0" step="1" class="${inputCls}" data-field="max" data-testid="commission-slab-max-input" value="${unlimited ? '' : b.max}" placeholder="${isLastRow ? 'blank = no limit' : 'required'}"></td>
      <td class="py-2 px-2">
        <select class="${inputCls} w-32" data-field="type" data-testid="commission-slab-type-select">
          <option value="percentage" ${b.type !== 'fixed' ? 'selected' : ''}>% of price</option>
          <option value="fixed" ${b.type === 'fixed' ? 'selected' : ''}>₹ flat</option>
        </select>
      </td>
      <td class="py-2 px-2"><input type="number" min="0" step="1" class="${inputCls}" data-field="value" data-testid="commission-slab-value-input" value="${b.value === undefined ? '' : b.value}" placeholder="${b.type === 'fixed' ? 'e.g. 2500' : 'e.g. 10'}"></td>
      <td class="py-2 px-2 text-right">
        <button type="button" class="btn-action edit" data-testid="commission-remove-slab-button" onclick="removeCommissionSlabRow(this)"><i data-lucide="trash-2"></i></button>
      </td>
    </tr>`;
}

function renderCommissionSlabEditor(brackets) {
  const tbody = $('commissionSlabRows');
  if (!tbody) return;
  const list = (brackets || []).slice().sort((a, b) => (Number(a.min) || 0) - (Number(b.min) || 0));
  tbody.innerHTML = list.map((b, i) => commissionSlabRowHtml(b, i === list.length - 1)).join('');
  refreshIcons();
}

function addCommissionSlabRow() {
  const tbody = $('commissionSlabRows');
  if (!tbody) return;
  tbody.insertAdjacentHTML('beforeend', commissionSlabRowHtml(null, true));
  refreshIcons();
}

function removeCommissionSlabRow(btn) {
  const tr = btn && btn.closest ? btn.closest('tr') : null;
  if (!tr || !tr.parentElement) return;
  if (tr.parentElement.children.length <= 1) {
    showToast('At least one slab is required', 'error');
    return;
  }
  tr.remove();
}

function collectCommissionForm() {
  const effectiveDate = getVal('commissionEffectiveDate');
  if (!effectiveDate) return { ok: false, error: 'Pick an effective date' };

  const note = getVal('commissionNote').trim();

  const rows = [];
  document.querySelectorAll('#commissionSlabRows tr[data-testid="commission-slab-row"]').forEach(tr => {
    const get = (field) => tr.querySelector(`[data-field="${field}"]`);
    rows.push({
      min: get('min') ? get('min').value : '',
      max: get('max') ? get('max').value : '',
      type: get('type') ? get('type').value : 'percentage',
      value: get('value') ? get('value').value : ''
    });
  });

  if (!rows.length) return { ok: false, error: 'Add at least one slab' };

  let brackets;
  try {
    brackets = rows.map(r => {
      const min = Number(r.min);
      const value = Number(r.value);
      if (!Number.isFinite(min) || min < 0) throw new Error('Every slab needs a Min (₹) of 0 or more');
      if (r.max !== '' && Number(r.max) < min) throw new Error('Each slab Max must be greater than or equal to its Min');
      if (!Number.isFinite(value) || value <= 0) throw new Error('Every slab needs a Value greater than 0');
      if (r.type === 'percentage' && value > 100) throw new Error('A percentage slab cannot exceed 100%');
      return {
        min: Math.round(min),
        max: r.max === '' ? Infinity : Math.round(Number(r.max)),
        type: r.type === 'fixed' ? 'fixed' : 'percentage',
        value: Math.round(value)
      };
    }).sort((a, b) => a.min - b.min);

    for (let i = 0; i < brackets.length; i++) {
      if (i < brackets.length - 1 && brackets[i].max === Infinity) {
        throw new Error('Only the highest slab can be unlimited — give the other slabs a Max');
      }
      if (i > 0 && brackets[i].min <= brackets[i - 1].min) {
        throw new Error('Slab Min values must be unique and increasing');
      }
      if (i > 0 && brackets[i].min <= brackets[i - 1].max) {
        throw new Error('Slabs cannot overlap — ' + formatINR(brackets[i - 1].max) + ' is covered twice');
      }
    }
  } catch (err) {
    return { ok: false, error: err.message };
  }

  return { ok: true, candidate: { effectiveDate, note, brackets } };
}

function commissionGapRanges(brackets) {
  const gaps = [];
  const sorted = (brackets || []).slice().sort((a, b) => a.min - b.min);
  if (sorted.length && sorted[0].min > 0) gaps.push({ min: 0, max: sorted[0].min - 1 });
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].min > sorted[i - 1].max + 1) gaps.push({ min: sorted[i - 1].max + 1, max: sorted[i].min - 1 });
  }
  return gaps;
}

function commissionSampleRowsHtml(changes, limit) {
  return changes.slice(0, limit || changes.length).map(c => `
    <tr class="border-b border-gray-100">
      <td class="py-1.5 px-2 font-mono text-xs">${esc(c.orderId || c.pickupId)}</td>
      <td class="py-1.5 px-2 text-xs">${esc(c.model || '—')}</td>
      <td class="py-1.5 px-2 text-xs capitalize">${esc(c.recordStatus)}</td>
      <td class="py-1.5 px-2 text-xs">${esc(c.pickupDate)}</td>
      <td class="py-1.5 px-2 text-xs text-right">${c.previousRateLabel || formatINR(c.previousCommission)} → <strong>${c.newRateLabel || formatINR(c.newCommission)}</strong></td>
      <td class="py-1.5 px-2 text-xs text-right">${formatINR(c.previousCommission)} → <strong>${formatINR(c.newCommission)}</strong></td>
    </tr>`).join('');
}

async function previewCommissionImpact() {
  const collected = collectCommissionForm();
  if (!collected.ok) { showToast(collected.error, 'error'); return; }
  await openCommissionPreview(collected.candidate);
}

function saveCommissionConfig() {
  const collected = collectCommissionForm();
  if (!collected.ok) { showToast(collected.error, 'error'); return; }
  openCommissionPreview(collected.candidate);
}

async function openCommissionPreview(candidate) {
  try {
    Swal.fire({ title: 'Calculating impact…', allowOutsideClick: false, didOpen: () => Swal.showLoading() });

    const [pickups, returns, outside] = await Promise.all([
      getData('pickups', true),
      getData('returns', true),
      getData('outside_pickups', true)
    ]);
    knownOutsidePickupIds = new Set(Object.keys(outside || {}));

    const plan = planCommissionRecalc(commissionVersionsCache, candidate, pickups, returns || {});
    const gaps = commissionGapRanges(candidate.brackets);
    const delta = plan.changes.reduce((s, c) => s + (c.newCommission - c.previousCommission), 0);

    const previewHtml = `
      <div class="text-left">
        <p class="text-sm mb-2">New structure effective <strong>${esc(candidate.effectiveDate)}</strong>${candidate.note ? ' · ' + esc(candidate.note) : ''}</p>
        <p class="text-xs text-gray-500 mb-3">Rates apply by each phone's original pickup date — phones picked up on or after the effective date move to the new rates; phones picked up before it keep the rate applicable on their pickup date.</p>
        <div class="grid grid-cols-2 gap-2 text-sm mb-3" data-testid="commission-preview-counts">
          <div class="rounded-lg bg-gray-50 p-2">Unsold phones: <strong>${plan.counts.unsold}</strong></div>
          <div class="rounded-lg bg-gray-50 p-2">Sold phones: <strong>${plan.counts.sold}</strong></div>
          <div class="rounded-lg bg-gray-50 p-2">Returned phones: <strong>${plan.counts.returned}</strong></div>
          <div class="rounded-lg bg-gray-50 p-2">Outside pickups: <strong>${plan.counts.outside}</strong> <span class="text-[10px] text-gray-400">(stay ₹0)</span></div>
        </div>
        <p class="text-xs text-gray-500 mb-2" data-testid="commission-preview-untouched">Only pickups from <strong>${esc(candidate.effectiveDate)}</strong> up to today are in scope. Left untouched: <strong>${plan.counts.beforeEffective}</strong> pickup(s) before the effective date${plan.counts.superseded ? ` · ${plan.counts.superseded} governed by a later structure` : ''}${plan.counts.futureDated ? ` · ${plan.counts.futureDated} future-dated` : ''} · ${plan.counts.unchanged} in range with no commission change.</p>
        ${plan.counts.needsReview ? `<p class="text-xs text-red-600 mb-2" data-testid="commission-preview-needs-review">${plan.counts.needsReview} phone(s) have no valid pickup date — marked Needs Review and left unchanged.</p>` : ''}
        ${gaps.length ? `<p class="text-xs text-amber-600 mb-2">⚠ No slab covers ${gaps.map(g => formatINR(g.min) + '–' + formatINR(g.max)).join(', ')} — phones in that range will get ₹0 commission.</p>` : ''}
        ${plan.changes.length ? `
          <p class="text-xs text-gray-700 mb-1" data-testid="commission-preview-affected">Net commission change: <strong>${delta >= 0 ? '+' : ''}${formatINR(delta)}</strong> — <strong>all ${plan.changes.length} affected record(s)</strong> are listed below (scroll to review every one):</p>
          <div class="overflow-auto mb-2" style="max-height:50vh" data-testid="commission-preview-list">
            <table class="w-full text-sm">
              <thead style="position:sticky;top:0;z-index:1;background:#f9fafb">
                <tr class="bg-gray-50 border-b border-gray-100">
                  <th class="text-left py-1.5 px-2 text-[10px] font-bold text-gray-500 uppercase">Order</th>
                  <th class="text-left py-1.5 px-2 text-[10px] font-bold text-gray-500 uppercase">Model</th>
                  <th class="text-left py-1.5 px-2 text-[10px] font-bold text-gray-500 uppercase">Status</th>
                  <th class="text-left py-1.5 px-2 text-[10px] font-bold text-gray-500 uppercase">Pickup Date</th>
                  <th class="text-right py-1.5 px-2 text-[10px] font-bold text-gray-500 uppercase">Rate</th>
                  <th class="text-right py-1.5 px-2 text-[10px] font-bold text-gray-500 uppercase">Amount</th>
                </tr>
              </thead>
              <tbody>${commissionSampleRowsHtml(plan.changes)}</tbody>
            </table>
          </div>`
        : `<p class="text-sm text-green-600" data-testid="commission-preview-none">No existing records change — the new structure will simply apply to phones picked up on or after ${esc(candidate.effectiveDate)}.</p>`}
      </div>`;

    const res = await Swal.fire({
      title: 'Save Commission Structure?',
      html: previewHtml,
      width: 'min(1000px, 97vw)',
      showCancelButton: true,
      ...(plan.changes.length ? {
        input: 'checkbox',
        inputValue: 0,
        inputPlaceholder: `I have reviewed all ${plan.changes.length} affected record(s)`,
        inputValidator: (v) => (!v ? 'Tick the box to confirm you reviewed every affected record' : undefined)
      } : {}),
      confirmButtonText: '✅ Save & Recalculate',
      cancelButtonText: 'Cancel',
      confirmButtonColor: '#4f46e5',
      cancelButtonColor: '#64748b'
    });

    if (res.isConfirmed) await saveCommissionChange(candidate, plan);
  } catch (e) {
    console.error('Commission preview error:', e);
    Swal.close();
    showToast('Preview failed', 'error');
  }
}

let commissionSaveInFlight = false;

async function saveCommissionChange(candidate, plan) {
  if (commissionSaveInFlight) return;   // never write the same change/history twice
  commissionSaveInFlight = true;
  try {
    // Safety net: refuse to write anything that is not on/after the effective date
    const outOfScope = plan.changes.filter(c => !(c.pickupDate >= candidate.effectiveDate));
    if (outOfScope.length) {
      console.error('Aborted: records before the effective date in the plan', outOfScope);
      showToast('Aborted — the plan contained records before the effective date. Nothing was saved.', 'error', 6000);
      return;
    }

    const versionId = 'cfg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5);
    const changeId = 'chg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5);
    const storedBrackets = commissionBracketsForStorage(candidate.brackets);
    const now = Date.now();

    const version = {
      id: versionId,
      effectiveDate: candidate.effectiveDate,
      brackets: storedBrackets,
      note: candidate.note || '',
      createdAt: now,
      createdBy: 'admin',
      createdByName: 'Admin'
    };

    const historyChanges = plan.changes.map(c => {
      const row = {
        pickupId: c.pickupId,
        orderId: c.orderId || '',
        model: c.model || '',
        imei: c.imei || '',
        recordStatus: c.recordStatus,
        pickupDate: c.pickupDate || '',
        effectiveDate: c.effectiveDate || candidate.effectiveDate,
        previousPercent: (c.previousPercent === null || c.previousPercent === undefined) ? null : c.previousPercent,
        newPercent: (c.newPercent === null || c.newPercent === undefined) ? null : c.newPercent,
        previousRateLabel: c.previousRateLabel || '',
        newRateLabel: c.newRateLabel || '',
        previousCommission: c.previousCommission || 0,
        newCommission: c.newCommission || 0,
        previousGrossProfit: (c.previousGrossProfit === undefined) ? null : c.previousGrossProfit,
        newGrossProfit: (c.newGrossProfit === undefined) ? null : c.newGrossProfit,
        previousFinalNetProfit: (c.previousFinalNetProfit === undefined) ? null : c.previousFinalNetProfit,
        newFinalNetProfit: (c.newFinalNetProfit === undefined) ? null : c.newFinalNetProfit
      };
      if (c.returnId) row.returnId = c.returnId;
      if (c.storedOnRecord) row.storedOnRecord = true;
      if (c.exchangeSale) row.exchangeSale = true;
      if (c.previousReturnOriginalCommission !== undefined) row.previousReturnOriginalCommission = c.previousReturnOriginalCommission;
      if (c.newReturnOriginalCommission !== undefined) row.newReturnOriginalCommission = c.newReturnOriginalCommission;
      if (c.previousOriginalPickupCommission !== undefined) row.previousOriginalPickupCommission = c.previousOriginalPickupCommission;
      return row;
    });

    const historyRecord = {
      changeId,
      changedAt: now,
      changedBy: 'admin',
      changedByName: 'Admin',
      configId: versionId,
      effectiveDate: candidate.effectiveDate,
      note: candidate.note || '',
      brackets: storedBrackets,
      summary: {
        affected: plan.counts.affected,
        unsold: plan.counts.unsold,
        sold: plan.counts.sold,
        returned: plan.counts.returned,
        outside: plan.counts.outside,
        unchanged: plan.counts.unchanged,
        needsReview: plan.counts.needsReview || 0,
        commissionDelta: historyChanges.reduce((s, c) => s + (c.newCommission - c.previousCommission), 0)
      },
      changes: historyChanges
    };

    // One atomic multi-path write — the new version, every affected record
    // and the history entry — mirroring the app's existing update() pattern
    const updates = {
      [`commission_config/versions/${versionId}`]: version,
      [`commission_history/${changeId}`]: historyRecord
    };

    plan.changes.forEach(c => {
      if (c.recordStatus === 'sold') {
        // Top-level commission is the pickup ledger amount even for an
        // exchange hand-out. The sale helper keeps that event at ₹0.
        updates[`pickups/${c.pickupId}/commission`] = c.newCommission;
        if (!c.exchangeSale) {
          updates[`pickups/${c.pickupId}/grossProfit`] = c.newGrossProfit;
          updates[`pickups/${c.pickupId}/profit`] = c.newGrossProfit;
          updates[`pickups/${c.pickupId}/finalNetProfit`] = c.newFinalNetProfit;
          if (c.newSaleHistory) updates[`pickups/${c.pickupId}/saleHistory`] = c.newSaleHistory;
        }
      } else if (c.recordStatus === 'returned') {
        // The phone can re-enter unsold inventory after a return. Keep the
        // pickup-level commission in sync for the Sales Manager as well.
        updates[`pickups/${c.pickupId}/commission`] = c.newCommission;
        if (c.returnId) {
          updates[`returns/${c.returnId}/originalCommission`] = c.newReturnOriginalCommission;
          updates[`returns/${c.returnId}/originalPickupCommission`] = c.newCommission;
          updates[`returns/${c.returnId}/originalGrossProfit`] = c.newReturnOriginalGrossProfit;
          updates[`returns/${c.returnId}/originalFinalNetProfit`] = c.newReturnOriginalFinalNetProfit;
        }
        if (c.newReturnHistory) updates[`pickups/${c.pickupId}/returnHistory`] = c.newReturnHistory;
        if (c.newSaleHistory) updates[`pickups/${c.pickupId}/saleHistory`] = c.newSaleHistory;
      }
      else if (c.recordStatus === 'unsold' && c.storedOnRecord) {
        updates[`pickups/${c.pickupId}/commission`] = c.newCommission;
      }
      // Other unsold phones store no commission — it resolves live under the new version
    });

    await db.ref().update(updates);

    invalidate('pickups', 'returns', 'commission_config', 'commission_history');

    if (plan.counts.affected > 0) {
      showToast(`✅ Commission structure saved · ${plan.counts.affected} record(s) recalculated`, 'success', 5000);
    } else {
      showToast('✅ Commission structure saved — no existing records affected yet', 'success');
    }

    await loadCommissionPage(true);
    loadDashboard(true);
    if (currentPageView === 'inventory') loadInventory(true);
    if (currentPageView === 'sales') loadSales(true);
    if (currentPageView === 'returns') loadReturns(true);
  } catch (e) {
    console.error('Save commission structure error:', e);
    showToast('Failed to save commission structure', 'error');
  } finally {
    commissionSaveInFlight = false;
  }
}

// ----------------------------------------------------------------
// UNDO — pure planner, no writes. Rebuilds the exact "before" state of every
// record a history entry changed, using the previous values stored in that
// entry. A record is restored only if it still holds the value that change
// wrote (so nothing edited afterwards is overwritten); otherwise it is left
// alone and counted as skipped. Unsold phones store no commission, so they
// return to the previous structure once the version is removed.
// ----------------------------------------------------------------
function planCommissionUndo(h, pickups, returns) {
  const updates = {};
  let restored = 0, skipped = 0;
  const changes = Array.isArray(h && h.changes) ? h.changes : [];
  const nullable = v => (v === undefined ? null : v);

  changes.forEach(c => {
    const item = (pickups || {})[c.pickupId];
    if (!item || isOutsidePickupItem(item)) { skipped++; return; }

    if (c.recordStatus === 'unsold') {
      if (c.storedOnRecord) {
        if (!hasStoredCommission(item) || Number(item.commission) !== Number(c.newCommission)) { skipped++; return; }
        updates[`pickups/${c.pickupId}/commission`] = c.previousCommission;
      }
      restored++;
      return;
    }

    if (c.recordStatus === 'sold') {
      if (item.sold !== true || !hasStoredCommission(item) || Number(item.commission) !== Number(c.newCommission)) { skipped++; return; }
      updates[`pickups/${c.pickupId}/commission`] = c.previousCommission;
      if (!c.exchangeSale) {
        updates[`pickups/${c.pickupId}/grossProfit`] = nullable(c.previousGrossProfit);
        updates[`pickups/${c.pickupId}/profit`] = nullable(c.previousGrossProfit);
        updates[`pickups/${c.pickupId}/finalNetProfit`] = nullable(c.previousFinalNetProfit);
      }
      if (!c.exchangeSale && Array.isArray(item.saleHistory)) {
        updates[`pickups/${c.pickupId}/saleHistory`] = item.saleHistory.map(entry => (entry && entry.status === 'active')
          ? { ...entry, commission: c.previousCommission, grossProfit: nullable(c.previousGrossProfit), finalNetProfit: nullable(c.previousFinalNetProfit) }
          : entry);
      }
      restored++;
      return;
    }

    if (c.recordStatus === 'returned') {
      const ret = c.returnId ? (returns || {})[c.returnId] : null;
      if (!ret || !hasStoredCommission(item) || Number(item.commission) !== Number(c.newCommission)) { skipped++; return; }
      const expectedReturnCommission = c.newReturnOriginalCommission === undefined
        ? (c.exchangeSale ? 0 : c.newCommission) : c.newReturnOriginalCommission;
      if (Number(ret.originalCommission || 0) !== Number(expectedReturnCommission)) { skipped++; return; }

      updates[`pickups/${c.pickupId}/commission`] = c.previousCommission;
      updates[`returns/${c.returnId}/originalCommission`] = c.previousReturnOriginalCommission !== undefined
        ? c.previousReturnOriginalCommission : (c.exchangeSale ? 0 : c.previousCommission);
      updates[`returns/${c.returnId}/originalPickupCommission`] = c.previousOriginalPickupCommission !== undefined
        ? c.previousOriginalPickupCommission : c.previousCommission;
      updates[`returns/${c.returnId}/originalGrossProfit`] = nullable(c.previousGrossProfit);
      updates[`returns/${c.returnId}/originalFinalNetProfit`] = nullable(c.previousFinalNetProfit);
      if (Array.isArray(item.returnHistory)) {
        updates[`pickups/${c.pickupId}/returnHistory`] = item.returnHistory.map(entry => (entry && entry.returnId === c.returnId && entry.status === 'active')
          ? { ...entry,
              commissionAtReturn: c.previousReturnOriginalCommission !== undefined ? c.previousReturnOriginalCommission : (c.exchangeSale ? 0 : c.previousCommission),
              pickupCommissionAtReturn: c.previousOriginalPickupCommission !== undefined ? c.previousOriginalPickupCommission : c.previousCommission,
              grossProfitAtReturn: nullable(c.previousGrossProfit),
              finalNetProfitAtReturn: c.exchangeSale ? 0 : nullable(c.previousFinalNetProfit) }
          : entry);
      }
      if (Array.isArray(item.saleHistory)) {
        updates[`pickups/${c.pickupId}/saleHistory`] = item.saleHistory.map(entry => (entry && entry.returnedVia === c.returnId && entry.status === 'returned')
          ? { ...entry,
              commission: c.exchangeSale ? 0 : c.previousCommission,
              grossProfit: c.exchangeSale ? 0 : nullable(c.previousGrossProfit),
              finalNetProfit: c.exchangeSale ? 0 : nullable(c.previousFinalNetProfit) }
          : entry);
      }
      restored++;
      return;
    }
    skipped++;
  });
  return { updates, restored, skipped };
}

let commissionUndoInFlight = false;

async function undoCommissionChange(changeKey) {
  if (commissionUndoInFlight) return;
  const h = (commissionHistoryCache || {})[changeKey];
  if (!h) { showToast('History entry not found', 'error'); return; }
  if (h.reverted) { showToast('This change has already been reversed', 'info'); return; }

  const latest = Object.entries(commissionHistoryCache || {})
    .filter(([, x]) => x && !x.reverted)
    .sort((a, b) => (b[1].changedAt || 0) - (a[1].changedAt || 0))[0];
  if (!latest || latest[0] !== changeKey) {
    showToast('Only the most recent active change can be reversed — undo the newer one first', 'error');
    return;
  }

  commissionUndoInFlight = true;
  try {
    const s = h.summary || {};
    const first = await Swal.fire({
      title: 'Undo this commission change?',
      html: `<div class="text-left text-sm">
        <p class="mb-2">Structure effective <strong>${esc(h.effectiveDate || '—')}</strong> will be removed and <strong>${s.affected || 0}</strong> recalculated record(s) restored to their previous commission, profit and history values.</p>
        <p class="text-xs text-gray-500">This entry stays in the history, marked as reversed. Phones picked up on or after the effective date will go back to the structure that applied before it.</p>
      </div>`,
      showCancelButton: true,
      confirmButtonText: 'Yes, Undo',
      cancelButtonText: 'Cancel',
      confirmButtonColor: '#dc2626',
      cancelButtonColor: '#64748b'
    });
    if (!first.isConfirmed) return;

    Swal.fire({ title: 'Reversing…', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    const [pickups, returns, outside] = await Promise.all([
      getData('pickups', true),
      getData('returns', true),
      getData('outside_pickups', true)
    ]);
    knownOutsidePickupIds = new Set(Object.keys(outside || {}));

    const plan = planCommissionUndo(h, pickups, returns || {});

    if (plan.skipped > 0) {
      const go = await Swal.fire({
        title: 'Some records changed since',
        text: `${plan.skipped} record(s) were edited, sold, returned or removed after this structure was applied and will be left exactly as they are. Continue?`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Continue',
        cancelButtonText: 'Cancel',
        confirmButtonColor: '#dc2626',
        cancelButtonColor: '#64748b'
      });
      if (!go.isConfirmed) return;
    }

    const now = Date.now();
    const updates = plan.updates;
    if (h.configId) updates[`commission_config/versions/${h.configId}`] = null;
    updates[`commission_history/${changeKey}/reverted`] = true;
    updates[`commission_history/${changeKey}/revertedAt`] = now;
    updates[`commission_history/${changeKey}/revertedBy`] = 'admin';
    updates[`commission_history/${changeKey}/revertedByName`] = 'Admin';
    updates[`commission_history/${changeKey}/revertedSummary`] = { restored: plan.restored, skipped: plan.skipped };

    await db.ref().update(updates);

    invalidate('pickups', 'returns', 'commission_config', 'commission_history');
    Swal.close();
    showToast(`↩️ Commission change reversed · ${plan.restored} record(s) restored`, 'success', 5000);

    await loadCommissionPage(true);
    loadDashboard(true);
    if (currentPageView === 'inventory') loadInventory(true);
    if (currentPageView === 'sales') loadSales(true);
    if (currentPageView === 'returns') loadReturns(true);
  } catch (e) {
    console.error('Undo commission change error:', e);
    Swal.close();
    showToast('Failed to reverse commission change', 'error');
  } finally {
    commissionUndoInFlight = false;
  }
}

function renderCommissionHistory() {
  const listEl = $('commissionHistoryList');
  if (!listEl) return;

  const entries = Object.entries(commissionHistoryCache || {})
    .map(([key, h]) => [key, h || {}])
    .sort((a, b) => (b[1].changedAt || 0) - (a[1].changedAt || 0));

  setText('commissionHistoryCount', entries.length + ' change' + (entries.length === 1 ? '' : 's'));

  if (!entries.length) {
    listEl.innerHTML = `<div class="empty-state"><i data-lucide="inbox"></i><p class="text-sm font-medium">No commission changes recorded yet</p></div>`;
    refreshIcons();
    return;
  }

  // Only the most recent change that is still in force can be undone, so
  // reversals always unwind in order and never conflict with a newer change.
  const latestActiveKey = (entries.find(([, x]) => !x.reverted) || [])[0];

  listEl.innerHTML = entries.map(([key, h]) => {
    const s = h.summary || {};
    const changedAt = h.changedAt ? new Date(h.changedAt).toLocaleString('en-IN') : '—';
    const chips = [
      `Unsold ${s.unsold || 0}`,
      `Sold ${s.sold || 0}`,
      `Returned ${s.returned || 0}`,
      `Outside ₹0 × ${s.outside || 0}`,
      `No change ${s.unchanged || 0}`
    ].map(c => `<span class="text-[10px] font-semibold bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full">${c}</span>`).join(' ');

    return `
      <div class="rounded-xl border border-gray-100 p-3" data-testid="commission-history-entry">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p class="text-sm font-bold text-gray-800">Structure effective <strong>${esc(h.effectiveDate || '—')}</strong>${h.note ? ' · ' + esc(h.note) : ''}</p>
            <p class="text-[11px] text-gray-400 mt-0.5">Saved ${esc(changedAt)} by ${esc(h.changedByName || h.changedBy || 'admin')}</p>
          </div>
          <div class="flex items-center gap-2">
            ${h.reverted
              ? `<span class="badge-status rejected" data-testid="commission-history-reversed-badge">Reversed ${esc(h.revertedAt ? new Date(h.revertedAt).toLocaleString('en-IN') : '')}</span>`
              : `<span class="badge-status pickup" data-testid="commission-history-affected-count">${s.affected || 0} recalculated</span>`}
            <button class="btn-action view" data-testid="commission-history-view-button" onclick="viewCommissionChange('${key}')"><i data-lucide="eye"></i> Details</button>
            ${(!h.reverted && key === latestActiveKey) ? `<button class="btn-action edit" data-testid="commission-history-undo-button" onclick="undoCommissionChange('${key}')" title="Reverse this change and restore the previous commissions"><i data-lucide="undo-2"></i> Undo</button>` : ''}
          </div>
        </div>
        <div class="mt-2 flex flex-wrap gap-1.5">${chips}</div>
      </div>`;
  }).join('');

  refreshIcons();
}

async function viewCommissionChange(changeKey) {
  const h = (commissionHistoryCache || {})[changeKey];
  if (!h) { showToast('History entry not found', 'error'); return; }

  const changes = Array.isArray(h.changes) ? h.changes : [];
  const rows = changes.map((c, i) => `
    <tr class="border-b border-gray-100">
      <td class="py-1.5 px-2 text-xs text-gray-400">${i + 1}</td>
      <td class="py-1.5 px-2 font-mono text-xs">${esc(c.orderId || c.pickupId || '—')}</td>
      <td class="py-1.5 px-2 text-xs">${esc(c.model || '—')}</td>
      <td class="py-1.5 px-2 text-xs capitalize">${esc(c.recordStatus || '—')}</td>
      <td class="py-1.5 px-2 text-xs">${esc(c.pickupDate || '—')}</td>
      <td class="py-1.5 px-2 text-xs">${esc(c.effectiveDate || '—')}</td>
      <td class="py-1.5 px-2 text-xs text-right">${(c.previousPercent === null || c.previousPercent === undefined) ? esc(c.previousRateLabel || '—') : (c.previousPercent + '%')}</td>
      <td class="py-1.5 px-2 text-xs text-right">${(c.newPercent === null || c.newPercent === undefined) ? esc(c.newRateLabel || '—') : (c.newPercent + '%')}</td>
      <td class="py-1.5 px-2 text-xs text-right">${formatINR(c.previousCommission || 0)}</td>
      <td class="py-1.5 px-2 text-xs text-right font-bold">${formatINR(c.newCommission || 0)}</td>
    </tr>`).join('');

  const s = h.summary || {};
  await Swal.fire({
    title: 'Recalculation Details',
    width: 'min(980px, 97vw)',
    html: `
      <div class="text-left">
        ${h.reverted ? `<p class="text-xs text-red-600 font-semibold mb-1" data-testid="commission-detail-reversed">Reversed on ${esc(h.revertedAt ? new Date(h.revertedAt).toLocaleString('en-IN') : '—')} — ${(h.revertedSummary && h.revertedSummary.restored) || 0} record(s) restored to their previous commission${(h.revertedSummary && h.revertedSummary.skipped) ? `, ${h.revertedSummary.skipped} left as they were` : ''}.</p>` : ''}
        <p class="text-xs text-gray-500 mb-1">Structure effective <strong>${esc(h.effectiveDate || '—')}</strong> · saved ${h.changedAt ? new Date(h.changedAt).toLocaleString('en-IN') : '—'} by ${esc(h.changedByName || 'Admin')}</p>
        <p class="text-xs text-gray-500 mb-3" data-testid="commission-detail-summary">Recalculated <strong>${s.affected || 0}</strong> record(s): unsold ${s.unsold || 0} · sold ${s.sold || 0} · returned ${s.returned || 0} · outside ₹0 × ${s.outside || 0} · no change ${s.unchanged || 0} · net commission change <strong>${formatINR(s.commissionDelta || 0)}</strong></p>
        <div class="overflow-x-auto max-h-[60vh]">
          <table class="w-full text-sm" data-testid="commission-detail-table">
            <thead>
              <tr class="bg-gray-50 border-b border-gray-100">
                <th class="text-left py-2 px-2 text-[10px] font-bold text-gray-500 uppercase">#</th>
                <th class="text-left py-2 px-2 text-[10px] font-bold text-gray-500 uppercase">Order</th>
                <th class="text-left py-2 px-2 text-[10px] font-bold text-gray-500 uppercase">Model</th>
                <th class="text-left py-2 px-2 text-[10px] font-bold text-gray-500 uppercase">Status</th>
                <th class="text-left py-2 px-2 text-[10px] font-bold text-gray-500 uppercase">Pickup Date</th>
                <th class="text-left py-2 px-2 text-[10px] font-bold text-gray-500 uppercase">Effective Date</th>
                <th class="text-right py-2 px-2 text-[10px] font-bold text-gray-500 uppercase">Prev %</th>
                <th class="text-right py-2 px-2 text-[10px] font-bold text-gray-500 uppercase">New %</th>
                <th class="text-right py-2 px-2 text-[10px] font-bold text-gray-500 uppercase">Prev ₹</th>
                <th class="text-right py-2 px-2 text-[10px] font-bold text-gray-500 uppercase">New ₹</th>
              </tr>
            </thead>
            <tbody>${rows || '<tr><td colspan="10" class="py-4 text-center text-gray-400 text-sm">No records were affected</td></tr>'}</tbody>
          </table>
        </div>
      </div>`,
    confirmButtonText: 'Close',
    confirmButtonColor: '#4f46e5'
  });
}

window.undoCommissionChange  = undoCommissionChange;
window.loadCommissionPage    = loadCommissionPage;
window.previewCommissionImpact = previewCommissionImpact;
window.saveCommissionConfig  = saveCommissionConfig;
window.addCommissionSlabRow  = addCommissionSlabRow;
window.removeCommissionSlabRow = removeCommissionSlabRow;
window.viewCommissionChange  = viewCommissionChange;
