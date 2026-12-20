import { firebaseConfig } from "./firebase-config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, onSnapshot, writeBatch, arrayUnion, increment
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// ---------- Firebase ----------
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
// تطبيق تاني عشان المالك يعمل حسابات الصيدليات من غير ما يتسجل خروج
const secAuth = getAuth(initializeApp(firebaseConfig, "secondary"));

// ---------- أدوات ----------
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const daysLeft = e => e ? Math.round((new Date(e) - new Date(todayStr())) / 86400000) : null;
const isExpired = it => !!it.expiry && daysLeft(it.expiry) < 0;
const boxesOf = it => Number(it.boxes) || 0;
const compOf = id => (S?.companies || []).find(c => c.id === id);
const discOf = it => (it.disc === "" || it.disc == null) ? Number(compOf(it.companyId)?.disc || 0) : Number(it.disc) || 0;
const costOf = it => (Number(it.price) || 0) * (1 - discOf(it) / 100);
const gainOf = it => (Number(it.price) || 0) - costOf(it);
const GROUPS = { normal: "عادي", otc: "أوتوسي (OTC)", doctor: "أصناف دكتور" };
const emailOf = code => `${code.trim().toLowerCase()}@pharmacy.app`;
const unitPrice = (it, u) => u === "شريط" ? (Number(it.price) || 0) / (it.perBox || 1) : (Number(it.price) || 0);
const boxesNeeded = (it, u, q) => u === "شريط" ? q / (it.perBox || 1) : q;
const PAL = ["#0f766e", "#2563eb", "#d97706", "#15803d", "#7e22ce", "#be123c", "#475569", "#0891b2", "#ca8a04", "#db2777"];
const WD = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

// ---------- الحالة ----------
let me = null;         // { role, pid }
let S = null;          // بيانات الصيدلية الحالية
let unsubs = [];
let pharms = [];      // للمالك
let cart = [];

// خيارات الشركات مع بحث بالاسم أو الكود؛ الشركة المختارة بتفضل موجودة حتى لو مش في نتيجة البحث
function companyOptions(searchId, selected) {
  const q = ($(searchId)?.value || "").trim().toLowerCase();
  const list = S.companies.filter(c => !q || `${c.name} ${c.code}`.toLowerCase().includes(q) || c.id === selected);
  return list.map(c => `<option value="${c.id}" ${c.id === selected ? "selected" : ""}>${esc(c.code)} - ${esc(c.name)}</option>`).join("");
}
const coName = id => (S?.companies.find(c => c.id === id) || {}).name || "-";
const itemById = id => S?.items.find(i => i.id === id);

// ---------- تسجيل الدخول ----------
$("l_btn").onclick = async () => {
  const idIn = $("l_code").value.trim(), pass = $("l_pass").value;
  if (!idIn || !pass) { $("l_msg").textContent = "اكتب الإيميل (أو الكود) وكلمة السر"; return; }
  $("l_msg").textContent = "جاري الدخول...";
  // لو كتب إيميل يستخدمه كما هو، ولو كتب كود يحوّله لإيميل داخلي
  const email = idIn.includes("@") ? idIn : emailOf(idIn);
  try { await signInWithEmailAndPassword(auth, email, pass); }
  catch (e) {
    const code = e.code || "";
    if (code === "auth/too-many-requests") $("l_msg").textContent = "محاولات كتير، استنى شوية وجرب تاني";
    else if (code === "auth/network-request-failed") $("l_msg").textContent = "مفيش نت، راجع الاتصال";
    else if (code === "auth/invalid-email") $("l_msg").textContent = "الإيميل مش صحيح";
    else $("l_msg").textContent = "الإيميل أو كلمة السر غلط";
  }
};
$("l_pass").onkeydown = e => { if (e.key === "Enter") $("l_btn").click(); };
$("logout").onclick = () => signOut(auth).then(() => location.reload());

onAuthStateChanged(auth, async user => {
  unsubs.forEach(u => u()); unsubs = [];
  // تصفير الواجهة من أي جلسة سابقة (عشان حساب بعد حساب ميشوفش قوايم الحساب اللي قبله)
  pharms = []; S = null;
  $("tile_pharm").hidden = true; $("tile_branch").hidden = true; $("owner_bar").hidden = true;
  $("pharm_body").innerHTML = ""; $("br_body").innerHTML = "";
  if (!user) { me = null; showScreen("login"); return; }
  const us = await getDoc(doc(db, "users", user.uid));
  if (!us.exists()) {
    $("l_msg").textContent = `الحساب ده لسه مش مربوط بصيدلية. اعمل مستند في مجموعة users باسم الـUID ده: ${user.uid}`;
    await signOut(auth); return;
  }
  me = us.data();
  $("who").textContent = me.role === "owner" ? "المالك" : "";
  $("logout").hidden = false;
  showScreen("app");
  if (me.role === "owner") {
    $("owner_bar").hidden = false;
    $("tile_pharm").hidden = false;
    await loadPharms();
    selectPharm(me.pid || pharms[0]?.id);
  } else if (!me.parent) {
    // مدير صيدلية: صيدليته الجذر وتحتها فروعه
    $("owner_bar").hidden = false;
    $("tile_branch").hidden = false;
    await loadPharms();
    selectPharm(me.pid);
  } else {
    selectPharm(me.pid);
  }
});

function showScreen(which) {
  $("login").hidden = which !== "login";
  $("app").hidden = which !== "app";
}

// ---------- اختيار الصيدلية والاشتراك في بياناتها ----------
function selectPharm(pid) {
  unsubs.forEach(u => u()); unsubs = [];
  if (!pid) { S = null; renderAll(); return; }
  S = { pid, pharmacy: {}, companies: [], items: [], invoices: [], purchases: [], expenses: [] };
  if (me.role === "owner") $("pharm_sel").value = pid;
  getDoc(doc(db, "pharmacies", pid)).then(d => { if (S?.pid === pid) { S.pharmacy = d.data() || {}; renderAll(); } });
  ["companies", "items", "invoices", "purchases", "expenses"].forEach(name => {
    unsubs.push(onSnapshot(collection(db, "pharmacies", pid, name), snap => {
      if (S?.pid !== pid) return;
      S[name] = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      renderAll();
    }));
  });
}
$("pharm_sel").onchange = e => selectPharm(e.target.value);

async function loadPharms() {
  if (me.role === "owner") {
    const snap = await getDocs(collection(db, "pharmacies"));
    pharms = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  } else {
    // المدير: صيدليته + الفروع اللي في قايمة branches
    const root = await getDoc(doc(db, "pharmacies", me.pid));
    const ids = [me.pid, ...((root.data() || {}).branches || [])];
    pharms = [];
    for (const id of ids) {
      const d = await getDoc(doc(db, "pharmacies", id));
      if (d.exists()) pharms.push({ id: d.id, ...d.data() });
    }
  }
  $("pharm_sel").innerHTML = pharms.map(p => `<option value="${esc(p.id)}">${esc(p.name || p.id)}</option>`).join("");
  renderPharm();
  renderBranches();
}

// ---------- الواجهة والتنقل ----------
const ICN = {
  "t-home": ["#67e8f9", "#0e7490", '<path d="M12 24 L24 13 L36 24 V36 H12Z" fill="#fff"/><rect x="21" y="28" width="6" height="8" fill="#0e7490"/>'],
  "t-branch": ["#fdba74", "#c2410c", '<path d="M24 14 V34 M24 24 L14 18 M24 24 L34 18" stroke="#fff" stroke-width="3.5" stroke-linecap="round" fill="none"/><circle cx="24" cy="12" r="4" fill="#fff"/><circle cx="13" cy="20" r="3.5" fill="#fff"/><circle cx="35" cy="20" r="3.5" fill="#fff"/><circle cx="24" cy="36" r="4" fill="#fff"/>'],
  "t-pharm": ["#a5b4fc", "#4338ca", '<path d="M14 36 V16 L24 11 L34 16 V36Z" fill="#fff"/><rect x="20" y="26" width="8" height="10" fill="#4338ca"/><rect x="18" y="19" width="12" height="3" fill="#4338ca"/>'],
  "t-co": ["#2dd4bf", "#0f766e", '<rect x="13" y="11" width="22" height="27" rx="2" fill="#fff"/><rect x="17" y="15" width="4" height="4" fill="#0f766e"/><rect x="27" y="15" width="4" height="4" fill="#0f766e"/><rect x="17" y="22" width="4" height="4" fill="#0f766e"/><rect x="27" y="22" width="4" height="4" fill="#0f766e"/><rect x="21" y="30" width="6" height="8" fill="#0f766e"/>'],
  "t-it": ["#93c5fd", "#2563eb", '<g transform="rotate(-45 24 24)"><rect x="10" y="18" width="28" height="12" rx="6" fill="#fff"/><rect x="24" y="18" width="14" height="12" rx="6" fill="#bfdbfe"/></g>'],
  "t-st": ["#fde68a", "#d97706", '<path d="M24 11 L37 17.5 L24 24 L11 17.5Z" fill="#fff"/><path d="M11 17.5 L24 24 V38 L11 31.5Z" fill="#e2e8f0"/><path d="M37 17.5 L24 24 V38 L37 31.5Z" fill="#cbd5e1"/>'],
  "t-buy": ["#fde68a", "#b45309", '<path d="M12 14 H17 L21 31 H35 L38 19 H19" stroke="#fff" stroke-width="3" fill="none" stroke-linejoin="round"/><circle cx="22" cy="36" r="3" fill="#fff"/><circle cx="34" cy="36" r="3" fill="#fff"/><rect x="22" y="22" width="12" height="3" fill="#b45309"/>'],
  "t-inv": ["#86efac", "#15803d", '<path d="M15 11 H33 V38 L30 36 L27 38 L24 36 L21 38 L18 36 L15 38Z" fill="#fff"/><rect x="19" y="17" width="10" height="2.5" fill="#94a3b8"/><rect x="19" y="22" width="10" height="2.5" fill="#94a3b8"/><rect x="19" y="27" width="6" height="2.5" fill="#94a3b8"/>'],
  "t-hist": ["#d8b4fe", "#7e22ce", '<circle cx="16" cy="17" r="2.5" fill="#fff"/><rect x="21" y="15" width="13" height="4" rx="2" fill="#fff"/><circle cx="16" cy="25" r="2.5" fill="#fff"/><rect x="21" y="23" width="13" height="4" rx="2" fill="#fff"/><circle cx="16" cy="33" r="2.5" fill="#fff"/><rect x="21" y="31" width="13" height="4" rx="2" fill="#fff"/>'],
  "t-otc": ["#fcd34d", "#b45309", '<rect x="12" y="14" width="24" height="20" rx="4" fill="#fff"/><rect x="17" y="19" width="14" height="3" rx="1.5" fill="#b45309"/><rect x="17" y="25" width="9" height="3" rx="1.5" fill="#b45309"/>'],
  "t-fin": ["#bbf7d0", "#15803d", '<rect x="12" y="16" width="24" height="16" rx="3" fill="#fff"/><circle cx="24" cy="24" r="4" fill="#15803d"/>'],
  "t-exp": ["#fca5a5", "#991b1b", '<circle cx="24" cy="24" r="12" fill="#fff"/><path d="M18 18 L30 30 M30 18 L18 30" stroke="#991b1b" stroke-width="4" stroke-linecap="round"/>'],
  "t-lb": ["#cbd5e1", "#475569", '<rect x="12" y="13" width="2" height="22" fill="#fff"/><rect x="16" y="13" width="4" height="22" fill="#fff"/><rect x="23" y="13" width="2" height="22" fill="#fff"/><rect x="27" y="13" width="5" height="22" fill="#fff"/><rect x="34" y="13" width="2" height="22" fill="#fff"/>'],
  "t-set": ["#fda4af", "#be123c", '<circle cx="24" cy="24" r="10" fill="none" stroke="#fff" stroke-width="5" stroke-dasharray="4 3"/><circle cx="24" cy="24" r="5.5" fill="#fff"/>']
};
function svgFor(k) {
  const [c1, c2, g] = ICN[k];
  const id = "g" + k;
  return `<svg viewBox="0 0 48 48" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient><linearGradient id="${id}h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".6"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect x="2" y="2" width="44" height="44" rx="12" fill="url(#${id})"/><rect x="2" y="2" width="44" height="22" rx="12" fill="url(#${id}h)"/>${g}</svg>`;
}
const TILES = [
  ["t-pharm", "صيدلياتي"], ["t-branch", "فروعي"], ["t-co", "الشركات"], ["t-it", "الأصناف"], ["t-st", "المخزن والصلاحية"],
  ["t-buy", "فاتورة شراء"], ["t-inv", "فاتورة بيع"], ["t-hist", "الفواتير"], ["t-otc", "أوتوسي (OTC)"], ["t-exp", "الإكسبير"],
  ["t-fin", "ماليات الصيدلية"], ["t-lb", "ملصق باركود"], ["t-set", "بيانات الصيدلية"]
];
$("home_grid").innerHTML = TILES.map(([k, l]) => `<button class="tile" id="tile_${k.slice(2)}" data-go="${k}" ${k === "t-pharm" || k === "t-branch" ? "hidden" : ""}>${svgFor(k)}<span>${l}</span></button>`).join("");
document.querySelectorAll(".tile").forEach(t => t.onclick = () => showTab(t.dataset.go));
// الزرار الرئيسي للرجوع
$("nav").innerHTML = `<button class="on" data-t="t-home">${svgFor("t-home")}الرئيسية</button>`;
$("nav").querySelector("button").onclick = () => showTab("t-home");

// ---------- القائمة الجانبية الثابتة (على الكمبيوتر) ----------
$("side").innerHTML = `<div class="side-brand">برنامج الصيدلية</div>` + [["t-home", "الرئيسية"], ...TILES].map(([k, l]) => `<button data-side="${k}">${svgFor(k)}<span>${l}</span></button>`).join("");
$("side").querySelectorAll("button").forEach(b => b.onclick = () => showTab(b.dataset.side));
function syncSide(id) {
  $("side").querySelectorAll("button").forEach(b => {
    const k = b.dataset.side;
    b.classList.toggle("on", k === id);
    const tile = k === "t-home" ? null : $("tile_" + k.slice(2));
    b.hidden = !!(tile && tile.hidden);
  });
}
function showTab(id) {
  syncSide(id);
  document.querySelectorAll("section").forEach(s => s.classList.toggle("on", s.id === id));
  $("nav").hidden = id === "t-home";
  window.scrollTo(0, 0);
  renderAll();
}
$("nav").hidden = true;

// ---------- الأوفلاين: الحفظ على الجهاز والرفع تلقائي ----------
function savedMsg(ok = "تم الحفظ") {
  return navigator.onLine ? ok : "اتحفظ على الجهاز، هيترفع للسيرفر أول ما النت يرجع";
}
const netbar = $("netbar");
function netCheck() { netbar.style.display = navigator.onLine ? "none" : "block"; }
window.addEventListener("online", netCheck);
window.addEventListener("offline", netCheck);
netCheck();

// ---------- ماليات الصيدلية: خزنة، تقويم، مصروفات، تحصيلات الشركات ----------
const WEEK_AR = ["سبت", "أحد", "اتنين", "تلاتا", "أربع", "خميس", "جمعة"];
let finMonth = new Date(); finMonth.setDate(1);
let finDay = todayStr();
const dayKeyOf = ts => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const invPaid = i => Number(i.paid ?? i.total) || 0;
const coNameOf = id => S?.companies.find(c => c.id === id)?.name || "-";
function cashTotals() {
  const open = Number(S.pharmacy.cashOpen) || 0;
  const inn = S.invoices.reduce((s, i) => s + invPaid(i), 0);
  const out = S.expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  return { open, inn, out, cash: open + inn - out };
}
function dayTotals(day) {
  const invs = S.invoices.filter(i => dayKeyOf(i.ts || 0) === day);
  const exps = S.expenses.filter(e => e.day === day);
  const sales = invs.reduce((s, i) => s + (Number(i.total) || 0), 0);
  const paid = invs.reduce((s, i) => s + invPaid(i), 0);
  const exp = exps.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  return { invs, exps, sales, paid, debt: sales - paid, exp, net: paid - exp };
}
const expRow = e => `<tr><td>${e.kind === "company" ? "تحصيل شركة: " + esc(coNameOf(e.companyId)) : "مصروف"}</td><td>${esc(e.note || "")}</td><td>${Number(e.amount).toFixed(2)}</td><td>${esc(e.day)}</td><td><button class="sec" onclick="window.__fdel('${esc(e.id)}', this)">حذف</button></td></tr>`;
const expTable = list => `<div class="wrap"><table><thead><tr><th>البيان</th><th>ملاحظة</th><th>المبلغ</th><th>التاريخ</th><th></th></tr></thead><tbody>${list.map(expRow).join("") || `<tr><td colspan="5" class="muted">مفيش</td></tr>`}</tbody></table></div>`;
function renderFin() {
  if (!S) return;
  const c = cashTotals();
  $("f_cash").textContent = c.cash.toFixed(2);
  if (document.activeElement !== $("f_open")) $("f_open").value = S.pharmacy.cashOpen ?? "";
  const t = dayTotals(todayStr());
  $("f_today").innerHTML = `<p>عدد الفواتير: <strong>${t.invs.length}</strong> | إجمالي المبيعات: <strong>${t.sales.toFixed(2)}</strong> | المقبوض: <strong>${t.paid.toFixed(2)}</strong> | الآجل: <strong>${t.debt.toFixed(2)}</strong></p><p>مصروفات النهارده: <strong>${t.exp.toFixed(2)}</strong> | صافي الخزنة لليوم: <strong>${t.net.toFixed(2)}</strong></p>`;
  const cur = $("f_co").value;
  $("f_co").innerHTML = S.companies.slice().sort((a, b) => a.name.localeCompare(b.name, "ar")).map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join("") || `<option value="">ضيف شركات الأول</option>`;
  if (cur && S.companies.some(x => x.id === cur)) $("f_co").value = cur;
  if (!$("f_date").value) $("f_date").value = todayStr();
  if (!$("f_xdate").value) $("f_xdate").value = todayStr();
  // التقويم
  const y = finMonth.getFullYear(), m = finMonth.getMonth();
  $("f_month").textContent = finMonth.toLocaleDateString("ar-EG", { month: "long", year: "numeric" });
  const offset = (new Date(y, m, 1).getDay() + 1) % 7;
  const days = new Date(y, m + 1, 0).getDate();
  const today = todayStr();
  let html = WEEK_AR.map(w => `<div class="cal-h">${w}</div>`).join("");
  for (let i = 0; i < offset; i++) html += `<div></div>`;
  for (let d = 1; d <= days; d++) {
    const key = `${y}-${pad(m + 1)}-${pad(d)}`;
    const tot = dayTotals(key).sales;
    html += `<div class="cal-d${key === finDay ? " sel" : ""}${key === today ? " tod" : ""}" data-d="${key}"><b>${d}</b><small>${tot ? tot.toFixed(0) : ""}</small></div>`;
  }
  $("f_cal").innerHTML = html;
  // تفاصيل اليوم المختار
  const dt = dayTotals(finDay);
  $("f_dayt").textContent = "تفاصيل يوم " + finDay;
  $("f_day").innerHTML = `<p>المبيعات: <strong>${dt.sales.toFixed(2)}</strong> | المقبوض: <strong>${dt.paid.toFixed(2)}</strong> | الآجل: <strong>${dt.debt.toFixed(2)}</strong> | المصروفات: <strong>${dt.exp.toFixed(2)}</strong> | صافي الخزنة لليوم: <strong>${dt.net.toFixed(2)}</strong></p>
    <h3>فواتير البيع</h3><div class="wrap"><table><thead><tr><th>رقم</th><th>العميل</th><th>الإجمالي</th><th>المدفوع</th><th>الباقي</th></tr></thead><tbody>${dt.invs.map(i => `<tr><td>${i.no}</td><td>${esc(i.customer || "-")}</td><td>${Number(i.total).toFixed(2)}</td><td>${invPaid(i).toFixed(2)}</td><td>${(Number(i.total) - invPaid(i)).toFixed(2)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">مفيش فواتير في اليوم ده</td></tr>`}</tbody></table></div>
    <h3>المصروفات والتحصيلات</h3>${expTable(dt.exps)}`;
  $("f_all").innerHTML = expTable(S.expenses.slice().sort((a, b) => (b.day || "").localeCompare(a.day || "") || (b.ts || 0) - (a.ts || 0)));
}
function saveExpense(rec, msgEl) {
  addDoc(collection(db, "pharmacies", S.pid, "expenses"), { ...rec, ts: Date.now() })
    .catch(e => { console.error(e); msgEl.textContent = "ما اتسجلش: " + (e.code || e.message); });
  msgEl.textContent = savedMsg("اتسجل");
  finDay = rec.day;
  finMonth = new Date(Number(rec.day.slice(0, 4)), Number(rec.day.slice(5, 7)) - 1, 1);
  renderFin();
}
$("f_cal").onclick = e => { const c = e.target.closest("[data-d]"); if (c) { finDay = c.dataset.d; renderFin(); } };
$("f_prev").onclick = () => { finMonth = new Date(finMonth.getFullYear(), finMonth.getMonth() - 1, 1); renderFin(); };
$("f_next").onclick = () => { finMonth = new Date(finMonth.getFullYear(), finMonth.getMonth() + 1, 1); renderFin(); };
$("f_open_save").onclick = () => {
  if (!S) return;
  const v = Number($("f_open").value) || 0;
  S.pharmacy.cashOpen = v;
  updateDoc(doc(db, "pharmacies", S.pid), { cashOpen: v }).catch(() => { $("f_open_msg").textContent = "ما اتحفظش على السيرفر"; });
  $("f_open_msg").textContent = savedMsg("تم الحفظ");
  renderFin();
};
$("f_pay").onclick = () => {
  if (!S) return;
  const companyId = $("f_co").value, amount = Number($("f_amt").value) || 0;
  if (!companyId) { $("f_msg").textContent = "اختار شركة من المحفوظة"; return; }
  if (amount <= 0) { $("f_msg").textContent = "اكتب المبلغ اللي دفعته"; return; }
  saveExpense({ kind: "company", companyId, amount, day: $("f_date").value || todayStr(), note: $("f_note").value.trim() }, $("f_msg"));
  $("f_amt").value = ""; $("f_note").value = "";
};
$("f_exp_save").onclick = () => {
  if (!S) return;
  const amount = Number($("f_xamt").value) || 0;
  if (amount <= 0) { $("f_xmsg").textContent = "اكتب المبلغ"; return; }
  saveExpense({ kind: "expense", amount, day: $("f_xdate").value || todayStr(), note: $("f_xnote").value.trim() }, $("f_xmsg"));
  $("f_xamt").value = ""; $("f_xnote").value = "";
};
window.__fdel = (id, btn) => {
  if (btn.dataset.armed !== "1") { btn.dataset.armed = "1"; btn.textContent = "تأكيد"; return; }
  deleteDoc(doc(db, "pharmacies", S.pid, "expenses", id)).catch(e => window.alert("ما اتحذفش: " + (e.code || e.message)));
};

// ---------- الشركات ----------
function clearCo() { ["c_name", "c_rep", "c_phone", "c_dist", "c_notes", "c_disc", "c_edit"].forEach(i => $(i).value = ""); $("c_hint").textContent = ""; }
$("c_save").onclick = async () => {
  if (!S) { $("c_hint").textContent = "الصيدلية لسه مش متحملة، استنى ثانية وجرب تاني"; return; }
  const name = $("c_name").value.trim(); if (!name) { $("c_hint").textContent = "اكتب اسم الشركة الأول"; return; }
  const rec = { name, rep: $("c_rep").value.trim(), phone: $("c_phone").value.trim(), dist: $("c_dist").value.trim(), notes: $("c_notes").value.trim(), disc: Math.min(100, Math.max(0, Number($("c_disc").value) || 0)) };
  const ed = $("c_edit").value;
  $("c_hint").textContent = "جاري الحفظ...";
  const op = ed ? updateDoc(doc(db, "pharmacies", S.pid, "companies", ed), rec)
    : addDoc(collection(db, "pharmacies", S.pid, "companies"), { ...rec, code: "C" + String(Date.now()).slice(-6) });
  clearCo();
  $("c_hint").textContent = savedMsg();
  op.catch(e => { console.error(e); $("c_hint").textContent = "الشركة ما اتحفظتش: " + (e.code || e.message); });
};
$("c_clear").onclick = clearCo;
$("co_q").oninput = () => renderCo();
$("co_chart_btn").onclick = () => { $("co_chart_wrap").hidden = !$("co_chart_wrap").hidden; };
window.__ed = (kind, id) => {
  if (kind === "co") {
    const c = S.companies.find(x => x.id === id);
    $("c_name").value = c.name; $("c_rep").value = c.rep || ""; $("c_phone").value = c.phone || ""; $("c_dist").value = c.dist || ""; $("c_notes").value = c.notes || ""; $("c_disc").value = c.disc || "";
    $("c_edit").value = id; $("c_hint").textContent = "تعديل الشركة كود " + c.code;
  } else {
    const i = S.items.find(x => x.id === id);
    $("i_name").value = i.name; $("i_company").value = i.companyId; $("i_form").value = i.form; $("i_group").value = i.group;
    $("i_doctor").value = i.doctor || ""; $("i_barcode").value = i.barcode; $("i_perbox").value = i.perBox; $("i_price").value = i.price;
    $("i_boxes").value = i.boxes; $("i_expiry").value = i.expiry || ""; $("i_disc").value = i.disc ?? ""; $("i_edit").value = id;
    window.scrollTo(0, 0);
  }
};
window.__qty = async id => {
  const it = S?.items.find(x => x.id === id);
  if (!it) return;
  const v = window.prompt(`الكمية الحالية من ${it.name} (علب): ${boxesOf(it)}\nاكتب الكمية الجديدة`, String(boxesOf(it)));
  if (v === null || v.trim() === "") return;
  const n = Math.max(0, Number(v) || 0);
  updateDoc(doc(db, "pharmacies", S.pid, "items", id), { boxes: n })
    .catch(e => { console.error(e); window.alert("الكمية ما اتحفظتش: " + (e.code || e.message)); });
};
window.__addItemTo = id => {
  showTab("t-it");
  $("i_company").value = id;
  $("i_name").focus();
};
window.__del = (kind, id, btn) => {
  if (btn.dataset.armed !== "1") { btn.dataset.armed = "1"; btn.textContent = "تأكيد"; return; }
  if (kind === "co") {
    S.items.filter(i => i.companyId === id).forEach(i => deleteDoc(doc(db, "pharmacies", S.pid, "items", i.id)).catch(console.error));
    deleteDoc(doc(db, "pharmacies", S.pid, "companies", id)).catch(console.error);
  } else {
    deleteDoc(doc(db, "pharmacies", S.pid, "items", id)).catch(console.error);
  }
};

let openCoId = null;
const digits = s => String(s || "").replace(/\D/g, "");
function coMatches(c, q) {
  if (!q) return true;
  const ql = q.toLowerCase(), qd = digits(q);
  if (String(c.code || "").toLowerCase().includes(ql)) return true;
  if (String(c.name || "").toLowerCase().includes(ql)) return true;
  if (String(c.rep || "").toLowerCase().includes(ql)) return true;
  if (qd && (digits(c.phone).includes(qd) || digits(c.dist).includes(qd))) return true;
  return S.items.some(i => i.companyId === c.id && (String(i.name || "").toLowerCase().includes(ql) || String(i.barcode || "").includes(q)));
}
function renderCo() {
  if (!S) return;
  const q = ($("co_q")?.value || "").trim();
  const list = S.companies.filter(c => coMatches(c, q));
  $("co_body").innerHTML = list.map(c => {
    const its = S.items.filter(i => i.companyId === c.id);
    const boxes = its.reduce((s, i) => s + boxesOf(i), 0);
    const val = its.reduce((s, i) => s + boxesOf(i) * (Number(i.price) || 0), 0);
    return `<tr><td><span class="tag">${esc(c.code)}</span></td><td><button class="sec" onclick="window.__prof('${c.id}')">${esc(c.name)}</button></td><td>${esc(c.rep)}</td><td>${esc(c.phone)}</td><td>${its.length}</td><td>${boxes}</td><td>${val.toFixed(2)}</td><td class="row"><button class="sec" onclick="window.__addItemTo('${c.id}')">+ صنف</button><button class="sec" onclick="window.__ed('co','${c.id}')">تعديل</button><button class="sec del" onclick="window.__del('co','${c.id}',this)">حذف</button></td></tr>`;
  }).join("") || `<tr><td colspan="8" class="muted">مفيش شركات</td></tr>`;
  renderProfile();
}
window.__prof = id => { openCoId = id; renderProfile(); $("co_prof").scrollIntoView({ behavior: "smooth" }); };
$("co_prof_close").onclick = () => { openCoId = null; renderProfile(); };
$("co_prof_debt").onclick = () => {
  if (!openCoId) return;
  showTab("t-buy");
  $("b_company").value = openCoId;
  renderBuy();
  $("b_no").focus();
};
function renderProfile() {
  const card = $("co_prof");
  const c = openCoId && S?.companies.find(x => x.id === openCoId);
  card.hidden = !c;
  if (!c) return;
  const its = S.items.filter(i => i.companyId === c.id);
  const ids = new Set(its.map(i => i.id));
  const boxes = its.reduce((s, i) => s + boxesOf(i), 0);
  const stockVal = its.reduce((s, i) => s + boxesOf(i) * (Number(i.price) || 0), 0);
  const lines = [];
  let sold = 0;
  S.invoices.slice().sort((a, b) => b.no - a.no).forEach(inv => inv.lines.forEach(l => {
    if (ids.has(l.itemId)) { sold += l.total; lines.push({ inv, l }); }
  }));
  const buys = S.purchases.filter(p => p.companyId === c.id).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const owed = buys.reduce((s, p) => s + (p.remaining || 0), 0);
  $("co_prof_title").textContent = `${c.name} (${c.code})`;
  $("co_prof_buy").innerHTML = buys.map(p => `<tr><td>${esc(p.supplierNo)}</td><td>${esc(p.date)}</td><td>${p.total.toFixed(2)}</td><td>${(p.paid ?? p.total).toFixed(2)}</td><td>${(p.remaining || 0).toFixed(2)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">مفيش فواتير شراء من الشركة دي</td></tr>`;
  $("co_prof_info").innerHTML = `
    <div class="grid">
      <div><span class="muted">المندوب:</span> ${esc(c.rep) || "-"}</div>
      <div><span class="muted">هاتف المندوب:</span> ${esc(c.phone) || "-"}</div>
      <div><span class="muted">رقم الموزع:</span> ${esc(c.dist) || "-"}</div>
      <div><span class="muted">ملاحظات:</span> ${esc(c.notes) || "-"}</div>
      <div><span class="muted">عدد الأصناف:</span> ${its.length}</div>
      <div><span class="muted">المخزن (علب):</span> ${boxes}</div>
      <div><span class="muted">قيمة المخزن:</span> ${stockVal.toFixed(2)}</div>
      <div><span class="muted">إجمالي المبيعات من أصنافها:</span> ${sold.toFixed(2)}</div>
      <div><strong>مديونية عليا للشركة:</strong> ${owed.toFixed(2)}</div>
      <div><span class="muted">الخصم الافتراضي من الشركة:</span> ${Number(c.disc || 0)}%</div>
      <div><strong>الكسب المتوقع من مخزن الشركة:</strong> ${its.reduce((s, i) => s + gainOf(i) * boxesOf(i), 0).toFixed(2)}</div>
    </div>`;
  $("co_prof_items").innerHTML = its.map(i => `<tr><td>${esc(i.name)}</td><td>${esc(i.form)}</td><td>${esc(i.group)}${i.doctor ? " - " + esc(i.doctor) : ""}</td><td>${esc(i.barcode)}</td><td>${Number(i.price || 0).toFixed(2)}</td><td>${discOf(i)}%</td><td>${costOf(i).toFixed(2)}</td><td>${gainOf(i).toFixed(2)}</td><td>${boxesOf(i)}</td><td>${(gainOf(i) * boxesOf(i)).toFixed(2)}</td><td>${esc(i.expiry) || "-"}</td></tr>`).join("") || `<tr><td colspan="11" class="muted">مفيش أصناف للشركة دي لسه</td></tr>`;
  $("co_prof_inv").innerHTML = lines.map(({ inv, l }) => `<tr><td>${inv.no}</td><td>${esc(inv.date)}</td><td>${esc(inv.customer || "-")}</td><td>${esc(l.name)}</td><td>${l.qty} ${l.unit}</td><td>${l.total.toFixed(2)}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">مفيش فواتير على أصناف الشركة دي</td></tr>`;
}

// ---------- الأصناف ----------
function clearIt() { ["i_name", "i_doctor", "i_barcode", "i_price", "i_expiry", "i_disc", "i_edit"].forEach(i => $(i).value = ""); $("i_perbox").value = "1"; $("i_boxes").value = "0"; $("i_group").value = "normal"; $("i_form").value = "أقراص"; }
$("i_save").onclick = () => {
  if (!S) return;
  const name = $("i_name").value.trim(); const companyId = $("i_company").value;
  if (!name || !companyId) return;
  const group = $("i_group").value;
  const rec = {
    name, companyId, form: $("i_form").value, group,
    doctor: group === "doctor" ? $("i_doctor").value.trim() : "",
    barcode: $("i_barcode").value.trim() || ("6" + String(Date.now()).slice(-11)),
    perBox: Math.max(1, Number($("i_perbox").value) || 1),
    price: Number($("i_price").value) || 0,
    boxes: Math.max(0, Number($("i_boxes").value) || 0),
    expiry: $("i_expiry").value,
    disc: $("i_disc").value === "" ? "" : Math.min(100, Math.max(0, Number($("i_disc").value) || 0))
  };
  const ed = $("i_edit").value;
  if (ed) updateDoc(doc(db, "pharmacies", S.pid, "items", ed), rec).catch(console.error);
  else addDoc(collection(db, "pharmacies", S.pid, "items"), rec).catch(console.error);
  clearIt();
};
$("i_clear").onclick = clearIt;
// معاينة فورية: التكلفة عليك بعد الخصم والكسب
function previewIt() {
  const price = Number($("i_price").value) || 0;
  const d = $("i_disc").value === "" ? (S?.companies.find(c => c.id === $("i_company").value)?.disc || 0) : (Number($("i_disc").value) || 0);
  const cost = price * (1 - d / 100);
  $("i_calc").textContent = price ? `الخصم ${d}% - التكلفة عليك للعلبة: ${cost.toFixed(2)} - الكسب للعلبة: ${(price - cost).toFixed(2)}` : "";
}
["i_price", "i_disc", "i_company"].forEach(id => $(id).addEventListener("input", previewIt));
$("i_company").addEventListener("change", previewIt);
$("i_search").oninput = renderIt; $("i_filter").onchange = renderIt;

function expTag(it) {
  if (!it.expiry) return `<span class="muted">-</span>`;
  const d = daysLeft(it.expiry);
  if (d < 0) return `<span class="tag exp">منتهي</span>`;
  if (d <= 90) return `<span class="tag near">باقي ${d} يوم</span>`;
  return `<span class="tag ok">${esc(it.expiry)}</span>`;
}
function renderIt() {
  if (!S) return;
  const q = $("i_search").value.trim().toLowerCase(), f = $("i_filter").value;
  const list = S.items.filter(i => (!f || i.group === f) && (!q || i.name.toLowerCase().includes(q) || String(i.barcode).includes(q)));
  $("it_body").innerHTML = list.map(i => `<tr><td>${esc(i.name)}${i.doctor ? `<div class="muted">د. ${esc(i.doctor)}</div>` : ""}</td><td>${esc(coName(i.companyId))}</td><td>${esc(i.form)}</td><td>${GROUPS[i.group] || ""}</td><td>${esc(i.barcode)}</td><td>${i.perBox}</td><td>${(Number(i.price) || 0).toFixed(2)}</td><td>${discOf(i)}%</td><td>${costOf(i).toFixed(2)}</td><td>${gainOf(i).toFixed(2)}</td><td>${boxesOf(i)}</td><td>${expTag(i)}</td><td class="row"><button class="sec" onclick="window.__qty('${i.id}')">الكمية</button><button class="sec" onclick="window.__ed('it','${i.id}')">تعديل</button><button class="sec del" onclick="window.__del('it','${i.id}',this)">حذف</button></td></tr>`).join("") || `<tr><td colspan="13" class="muted">مفيش أصناف</td></tr>`;
  const cur = $("i_company").value;
  $("i_company").innerHTML = companyOptions("i_cosearch", $("i_company").value) || `<option value="">أضف شركة الأول</option>`;
  if (cur) $("i_company").value = cur;
}

// ---------- المخزن والصلاحية ----------
// ---------- حركة صنف: بيع وشراء بالتاريخ ----------
let mvId = null;
function renderMovement() {
  if (!S) return;
  const q = ($("mv_q")?.value || "").trim().toLowerCase();
  const found = q ? S.items.filter(i => String(i.name || "").toLowerCase().includes(q) || String(i.barcode || "").includes(q)).slice(0, 12) : [];
  $("mv_list").innerHTML = found.map(i => `<button class="sec" onclick="window.__mv('${i.id}')">${esc(i.name)} (${esc(i.form)})</button>`).join("") || (q ? `<span class="muted">مفيش صنف بالاسم ده</span>` : "");
  const it = mvId && S.items.find(x => x.id === mvId);
  if (!it) { $("mv_out").innerHTML = ""; return; }
  const sales = [];
  S.invoices.forEach(inv => inv.lines.forEach(l => {
    if (l.itemId === it.id) sales.push({ ts: inv.ts || 0, date: inv.date, no: inv.no, who: inv.customer || "-", qty: l.qty, unit: l.unit, boxes: boxesNeeded(it, l.unit, l.qty) });
  }));
  const buys = [];
  S.purchases.forEach(p => p.lines.forEach(l => {
    if (l.itemId === it.id) buys.push({ ts: p.ts || 0, date: p.date, no: p.supplierNo, who: coName(p.companyId), qty: l.qty, bonus: l.bonus || 0 });
  }));
  sales.sort((a, b) => b.ts - a.ts); buys.sort((a, b) => b.ts - a.ts);
  const soldBoxes = sales.reduce((s, x) => s + x.boxes, 0);
  const boughtBoxes = buys.reduce((s, x) => s + x.qty + x.bonus, 0);
  $("mv_out").innerHTML = `
    <h3>${esc(it.name)} (${esc(it.form)}) - الباركود ${esc(it.barcode)}</h3>
    <p>الموجود دلوقتي: <strong>${boxesOf(it)}</strong> علبة | اتباع منه: <strong>${soldBoxes.toFixed(2)}</strong> علبة | اتشرى منه (مع البونص): <strong>${boughtBoxes}</strong> علبة</p>
    <h3>مرات البيع</h3>
    <div class="wrap"><table><thead><tr><th>التاريخ</th><th>رقم الفاتورة</th><th>العميل</th><th>الكمية</th><th>بالعلبة</th></tr></thead><tbody>${sales.map(x => `<tr><td>${esc(x.date)}</td><td>${x.no}</td><td>${esc(x.who)}</td><td>${x.qty} ${esc(x.unit)}</td><td>${x.boxes.toFixed(2)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">مفيش بيع للصنف ده</td></tr>`}</tbody></table></div>
    <h3>مرات الشراء</h3>
    <div class="wrap"><table><thead><tr><th>التاريخ</th><th>رقم فاتورة الشركة</th><th>الشركة</th><th>الكمية</th><th>البونص</th></tr></thead><tbody>${buys.map(x => `<tr><td>${esc(x.date)}</td><td>${esc(x.no)}</td><td>${esc(x.who)}</td><td>${x.qty}</td><td>${x.bonus}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">مفيش شراء للصنف ده</td></tr>`}</tbody></table></div>`;
}
window.__mv = id => { mvId = id; renderMovement(); };
$("mv_q").oninput = () => renderMovement();

function renderSt() {
  if (!S) return;
  renderMovement();
  const live = S.items.filter(i => !isExpired(i));
  $("st_body").innerHTML = live.map(i => {
    const d = daysLeft(i.expiry);
    const st = !i.expiry ? `<span class="muted">بدون تاريخ</span>` : d <= 90 ? `<span class="tag near">قرب الانتهاء</span>` : `<span class="tag ok">سليم</span>`;
    return `<tr><td>${esc(i.name)}</td><td>${esc(coName(i.companyId))}</td><td>${boxesOf(i)}</td><td>${esc(i.expiry || "-")}</td><td>${st}</td></tr>`;
  }).join("") || `<tr><td colspan="5" class="muted">مفيش أصناف سليمة</td></tr>`;
}

// ---------- الفواتير ----------
function renderInvSel() {
  if (!S) return;
  const cur = $("v_item").value;
  const av = S.items.filter(i => !isExpired(i) && boxesOf(i) > 0);
  $("v_item").innerHTML = av.map(i => `<option value="${i.id}">${esc(i.name)} - ${esc(coName(i.companyId))} (متاح ${boxesOf(i)} علبة)</option>`).join("") || `<option value="">مفيش أصناف متاحة</option>`;
  if (cur && av.some(i => i.id === cur)) $("v_item").value = cur;
}
function invTotals() {
  const sub = cart.reduce((s, l) => s + l.total, 0);
  const pct = Math.min(100, Math.max(0, Number($("v_disc").value) || 0));
  const discount = Math.round(sub * pct) / 100;
  return { sub, pct, discount, total: sub - discount };
}
$("v_disc").addEventListener("input", () => renderCart());
function renderCart() {
  $("v_lines").innerHTML = cart.map((l, i) => `<tr><td>${esc(l.name)}</td><td>${l.unit}</td><td>${l.qty}</td><td>${l.unitPrice.toFixed(2)}</td><td>${l.total.toFixed(2)}</td><td><button class="sec del" onclick="window.__rm(${i})">حذف</button></td></tr>`).join("") || `<tr><td colspan="6" class="muted">الفاتورة فاضية</td></tr>`;
  const t = invTotals();
  $("v_sub").textContent = t.sub.toFixed(2);
  $("v_damt").textContent = t.discount.toFixed(2);
  $("v_total").textContent = t.total.toFixed(2);
}
window.__rm = i => { cart.splice(i, 1); renderCart(); };
$("v_add").onclick = () => {
  const it = itemById($("v_item").value); const q = Number($("v_qty").value); const u = $("v_unit").value;
  $("v_msg").textContent = "";
  if (!it || !(q > 0)) { $("v_msg").textContent = "اختار صنف وكمية"; return; }
  const need = cart.filter(l => l.itemId === it.id).reduce((s, l) => s + boxesNeeded(it, l.unit, l.qty), 0) + boxesNeeded(it, u, q);
  if (need > boxesOf(it)) { $("v_msg").textContent = "الكمية المتاحة مش كفاية"; return; }
  const up = unitPrice(it, u);
  cart.push({ itemId: it.id, name: it.name, unit: u, qty: q, unitPrice: up, total: up * q });
  renderCart();
};
$("v_clear").onclick = () => { cart = []; $("v_cust").value = ""; $("v_paid").value = ""; $("v_disc").value = ""; $("v_msg").textContent = ""; renderCart(); };
$("v_save").onclick = async () => {
  if (!S) return;
  if (!cart.length) { $("v_msg").textContent = "ضيف أصناف الأول"; return; }
  const { sub, pct, discount, total } = invTotals();
  const pv = $("v_paid").value;
  const paid = pv === "" ? total : Math.min(Math.max(0, Number(pv) || 0), total);
  const no = S.invoices.reduce((m, i) => Math.max(m, i.no || 0), 0) + 1;
  // خصم المخزن بالتجميع عشان لو الصنف اتكرر في أكتر من سطر
  const newBoxes = {};
  cart.forEach(l => { const it = itemById(l.itemId); if (!it) return; newBoxes[it.id] = (newBoxes[it.id] ?? boxesOf(it)) - boxesNeeded(it, l.unit, l.qty); });
  const batch = writeBatch(db);
  Object.entries(newBoxes).forEach(([id, v]) => batch.update(doc(db, "pharmacies", S.pid, "items", id), { boxes: Math.max(0, v) }));
  batch.set(doc(collection(db, "pharmacies", S.pid, "invoices")), {
    no, ts: Date.now(), date: new Date().toLocaleString("ar-EG"), customer: $("v_cust").value.trim(),
    lines: cart, subtotal: sub, discountPct: pct, discount, total, paid, remaining: total - paid
  });
  batch.commit().catch(console.error);
  cart = []; $("v_cust").value = ""; $("v_paid").value = ""; $("v_disc").value = ""; $("v_msg").textContent = "تم حفظ الفاتورة رقم " + no;
  renderCart(); showInv(no, "inv_view");
};

function showInv(no, target) {
  const inv = S?.invoices.find(x => x.no === no);
  if (!inv) { $(target).innerHTML = ""; return; }
  const p = S.pharmacy || {};
  $(target).innerHTML = `<div style="text-align:center"><strong>${esc(p.name || "اسم الصيدلية")}</strong><div class="muted">${esc(p.addr)} - ${esc(p.phone)}</div></div>
  <div class="row" style="justify-content:space-between;margin:10px 0"><span>فاتورة رقم <strong>${inv.no}</strong></span><span>${esc(inv.date)}</span><span>العميل: ${esc(inv.customer || "-")}</span></div>
  <table><thead><tr><th>الصنف</th><th>الوحدة</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>${inv.lines.map(l => `<tr><td>${esc(l.name)}</td><td>${l.unit}</td><td>${l.qty}</td><td>${l.unitPrice.toFixed(2)}</td><td>${l.total.toFixed(2)}</td></tr>`).join("")}</tbody></table>
  <div style="margin-top:10px">${inv.discount ? `<div>قبل الخصم: ${(inv.subtotal ?? inv.total).toFixed(2)} | الخصم (${inv.discountPct || 0}%): ${inv.discount.toFixed(2)}</div>` : ""}<strong>الإجمالي: ${inv.total.toFixed(2)}</strong> | المدفوع: ${inv.paid.toFixed(2)} | المتبقي: ${inv.remaining.toFixed(2)}</div>`;
}
function renderHist() {
  if (!S) return;
  const q = $("h_q").value.trim().toLowerCase();
  const list = S.invoices.slice().sort((a, b) => b.no - a.no).filter(inv => !q || String(inv.no) === q || inv.lines.some(l => l.name.toLowerCase().includes(q)));
  $("h_body").innerHTML = list.map(inv => `<tr><td>${inv.no}</td><td>${esc(inv.date)}</td><td>${esc(inv.customer || "-")}</td><td>${inv.total.toFixed(2)}</td><td>${inv.paid.toFixed(2)}</td><td>${inv.remaining.toFixed(2)}</td><td><button class="sec" onclick="window.__inv(${inv.no})">عرض</button></td></tr>`).join("") || `<tr><td colspan="7" class="muted">مفيش فواتير</td></tr>`;
}
window.__inv = no => showInv(no, "h_view");
$("h_q").oninput = renderHist;

// ---------- أوتوسي والإكسبير ----------
function renderOtc() {
  if (!S) return;
  const its = S.items.filter(i => i.group === "otc");
  const val = its.reduce((s, i) => s + boxesOf(i) * (Number(i.price) || 0), 0);
  const boxes = its.reduce((s, i) => s + boxesOf(i), 0);
  const ids = new Set(its.map(i => i.id));
  let sales = 0; S.invoices.forEach(inv => inv.lines.forEach(l => { if (ids.has(l.itemId)) sales += l.total; }));
  $("o_sum").innerHTML = `<div class="stats"><div class="card"><div class="muted">عدد الأصناف</div><strong>${its.length}</strong></div><div class="card"><div class="muted">الكمية (علب)</div><strong>${boxes}</strong></div><div class="card"><div class="muted">قيمة المخزن</div><strong>${val.toFixed(2)}</strong></div><div class="card"><div class="muted">مبيعات الأوتوسي</div><strong>${sales.toFixed(2)}</strong></div></div>`;
  $("o_body").innerHTML = its.map(i => `<tr><td>${esc(i.name)}</td><td>${esc(coName(i.companyId))}</td><td>${esc(i.form)}</td><td>${esc(i.barcode)}</td><td>${boxesOf(i)}</td><td>${(Number(i.price) || 0).toFixed(2)}</td><td>${expTag(i)}</td></tr>`).join("") || `<tr><td colspan="7" class="muted">مفيش أصناف أوتوسي</td></tr>`;
}
function renderExp() {
  if (!S) return;
  const ex = S.items.filter(isExpired);
  const val = ex.reduce((s, i) => s + boxesOf(i) * (Number(i.price) || 0), 0);
  const boxes = ex.reduce((s, i) => s + boxesOf(i), 0);
  $("e_sum").innerHTML = `<div class="stats"><div class="card"><div class="muted">عدد الأصناف المنتهية</div><strong>${ex.length}</strong></div><div class="card"><div class="muted">الكمية (علب)</div><strong>${boxes}</strong></div><div class="card"><div class="muted">قيمة المنتهي</div><strong>${val.toFixed(2)}</strong></div></div>`;
  $("e_body").innerHTML = ex.map(i => `<tr><td>${esc(i.name)}</td><td>${esc(coName(i.companyId))}</td><td>${GROUPS[i.group] || ""}</td><td>${esc(i.expiry)}</td><td>${boxesOf(i)}</td><td>${(boxesOf(i) * (Number(i.price) || 0)).toFixed(2)}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">مفيش أصناف منتهية</td></tr>`;
}

// ---------- الباركود وبيانات الصيدلية ----------
function renderLabel() {
  if (!S) return;
  const sel = $("l_item"); const cur = sel.value;
  sel.innerHTML = S.items.map(i => `<option value="${i.id}">${esc(i.name)}</option>`).join("") || `<option value="">مفيش أصناف</option>`;
  if (cur) sel.value = cur;
  const it = itemById(sel.value); const out = $("l_out");
  if (!it) { out.innerHTML = ""; return; }
  out.innerHTML = `<div class="pn">${esc(S.pharmacy.name || "اسم الصيدلية")}</div><div>${esc(it.name)}</div><svg id="bc"></svg><div class="muted">${esc(S.pharmacy.phone || "")}</div>`;
  try { window.JsBarcode("#bc", String(it.barcode), { format: "CODE128", displayValue: true, width: Number($("l_w").value) || 1.5, height: 50, fontSize: 12, margin: 4 }); }
  catch (e) { out.insertAdjacentHTML("beforeend", `<div class="muted">الباركود مش متوافق</div>`); }
}
$("l_item").onchange = renderLabel; $("l_w").oninput = renderLabel;

function renderSet() {
  if (!S || document.activeElement?.closest("#t-set")) return;
  $("p_name").value = S.pharmacy.name || ""; $("p_phone").value = S.pharmacy.phone || ""; $("p_addr").value = S.pharmacy.addr || "";
  $("p_logo_prev").hidden = !S.pharmacy.logo;
  if (S.pharmacy.logo) $("p_logo_prev").src = S.pharmacy.logo;
}
$("p_save").onclick = async () => {
  if (!S) return;
  updateDoc(doc(db, "pharmacies", S.pid), { name: $("p_name").value.trim(), phone: $("p_phone").value.trim(), addr: $("p_addr").value.trim() })
    .catch(() => { $("p_msg").textContent = "ما اتحفظش، راجع الصلاحيات"; });
  $("p_msg").textContent = savedMsg();
};

// ---------- صيدلياتي (للمالك) ----------
function renderPharm() {
  if (me?.role !== "owner") return;
  $("pharm_body").innerHTML = pharms.map(p => `<tr><td><span class="tag">${esc(p.id)}</span></td><td>${esc(p.name)}</td><td>${esc(p.phone)}</td><td>${esc(p.addr)}</td><td><button class="sec" onclick="window.__open('${esc(p.id)}')">فتح</button></td></tr>`).join("") || `<tr><td colspan="5" class="muted">مفيش صيدليات</td></tr>`;
}
window.__open = pid => { selectPharm(pid); showTab("t-home"); };
$("np_add").onclick = async () => {
  const email = $("np_email").value.trim().toLowerCase(), name = $("np_name").value.trim(), pass = $("np_pass").value;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || pass.length < 6 || !name) {
    $("np_msg").textContent = "اكتب إيميل صحيح، وكلمة سر 6 حروف على الأقل، واسم الصيدلية"; return;
  }
  // كود داخلي للصيدلية (ID للمستند) مش هيظهر للمستخدم
  const pid = "p" + Date.now().toString(36);
  try {
    const cred = await createUserWithEmailAndPassword(secAuth, email, pass);
    await signOut(secAuth);
    await setDoc(doc(db, "users", cred.user.uid), { role: "pharmacy", pid, email });
    await setDoc(doc(db, "pharmacies", pid), { name, email, phone: $("np_phone").value.trim(), addr: $("np_addr").value.trim(), createdAt: Date.now() });
    $("np_msg").textContent = "تمت إضافة الصيدلية، تقدر تدخل بالإيميل وكلمة السر";
    ["np_email", "np_name", "np_pass", "np_phone", "np_addr"].forEach(i => $(i).value = "");
    await loadPharms();
  } catch (e) { $("np_msg").textContent = "حصل خطأ: " + (e.code || e.message); }
};

// ---------- الرسوم البيانية ----------
function mkChart(id, type, labels, data, opts = {}) {
  const c = $(id);
  if (!c || typeof Chart === "undefined") return;
  c.__ch && c.__ch.destroy();
  c.__ch = new Chart(c, {
    type,
    data: { labels, datasets: [{ label: opts.label || "", data, backgroundColor: labels.map((_, i) => PAL[i % PAL.length]), borderRadius: 6 }] },
    options: { responsive: true, plugins: { legend: { display: type === "doughnut", position: "bottom" }, title: { display: !!opts.title, text: opts.title || "" } } }
  });
}
function drawCharts() {
  if (!S) return;
  const cos = S.companies;
  mkChart("ch_co", "bar", cos.map(c => c.name), cos.map(c => S.items.filter(i => i.companyId === c.id).reduce((s, i) => s + boxesOf(i) * (Number(i.price) || 0), 0)), { label: "قيمة المخزن", title: "قيمة المخزن لكل شركة" });
  const gr = ["normal", "otc", "doctor"];
  mkChart("ch_it", "doughnut", gr.map(g => GROUPS[g]), gr.map(g => S.items.filter(i => i.group === g).length), { title: "الأصناف حسب المجموعة" });
  const live = S.items.filter(i => !isExpired(i));
  const near = live.filter(i => i.expiry && daysLeft(i.expiry) <= 90).length;
  const ok = live.filter(i => !i.expiry || daysLeft(i.expiry) > 90).length;
  mkChart("ch_st", "doughnut", ["سليم", "قرب الانتهاء", "منتهي"], [ok, near, S.items.filter(isExpired).length], { title: "حالة الصلاحية" });
  mkChart("ch_stc", "bar", cos.map(c => c.name), cos.map(c => S.items.filter(i => i.companyId === c.id && !isExpired(i)).reduce((s, i) => s + boxesOf(i), 0)), { label: "علب", title: "الكمية بالعلب لكل شركة" });
  const sales = {};
  S.invoices.forEach(inv => inv.lines.forEach(l => { const it = itemById(l.itemId); const n = it ? coName(it.companyId) : "-"; sales[n] = (sales[n] || 0) + l.total; }));
  mkChart("ch_sales", "bar", Object.keys(sales), Object.values(sales), { label: "المبيعات", title: "المبيعات لكل شركة" });
  mkChart("ch_line", "bar", S.invoices.map(i => "#" + i.no), S.invoices.map(i => i.total), { label: "إجمالي الفاتورة", title: "إجمالي كل فاتورة" });
}
function drawHome() {
  if (!S) return;
  const sold = {}, sales = {};
  S.invoices.forEach(inv => inv.lines.forEach(l => {
    const it = itemById(l.itemId); if (!it) return;
    sold[it.name] = (sold[it.name] || 0) + boxesNeeded(it, l.unit, l.qty);
    const cn = coName(it.companyId); sales[cn] = (sales[cn] || 0) + l.total;
  }));
  const top = Object.entries(sold).sort((a, b) => b[1] - a[1]).slice(0, 10);
  mkChart("h_top", "bar", top.map(x => x[0]), top.map(x => +x[1].toFixed(2)), { label: "علب", title: "أكثر الأصناف مبيعا" });
  const days = [0, 0, 0, 0, 0, 0, 0];
  S.invoices.forEach(inv => { if (inv.ts) days[new Date(inv.ts).getDay()] += inv.total; });
  mkChart("h_day", "bar", WD, days.map(x => +x.toFixed(2)), { label: "الإجمالي", title: "الفلوس اليومية حسب يوم الأسبوع" });
  const topCo = Object.entries(sales).sort((a, b) => b[1] - a[1]).slice(0, 10);
  mkChart("h_co", "bar", topCo.map(x => x[0]), topCo.map(x => +x[1].toFixed(2)), { label: "المبيعات", title: "أعلى 10 شركات مبيعات" });
}

// ---------- رسم كل حاجة ----------
function renderAll() {
  renderHeader();
  syncSide(document.querySelector("section.on")?.id || "t-home");
  if (!S) { if (me?.role === "owner") renderPharm(); return; }
  renderCo(); renderIt(); renderSt(); renderInvSel(); renderCart(); renderHist(); renderBuy();
  renderOtc(); renderExp(); renderFin(); renderLabel(); renderSet(); renderPharm();
  drawCharts(); drawHome();
}


// ---------- فاتورة الشراء من الشركة ----------
let buyCart = [];
let gridCo = null, gridCount = -1;
function renderBuyGrid(force) {
  if (!S) return;
  const cid = $("b_company").value;
  if (!force && cid === gridCo && S.items.length === gridCount) return;
  gridCo = cid; gridCount = S.items.length;
  $("b_grid").innerHTML = buyItemsOf(cid).map(i => `<tr data-id="${i.id}"><td>${esc(i.name)}<div class="muted">${esc(i.form)} | جمهور ${Number(i.price || 0).toFixed(2)} | خصم ${discOf(i)}%</div></td><td>${boxesOf(i)}</td><td><input type="number" min="0" class="b_gq" style="width:90px"></td><td><input type="number" min="0" class="b_gb" style="width:90px"></td><td><input type="number" step="0.01" class="b_gp" value="${Number(i.price || 0)}" style="width:100px"></td><td><input type="number" step="0.01" class="b_gc" value="${costOf(i).toFixed(2)}" style="width:110px"></td><td><input type="number" min="0" max="100" step="0.01" class="b_gd" value="${discOf(i)}" style="width:80px"></td></tr>`).join("") || `<tr><td colspan="5" class="muted">مفيش أصناف للشركة دي. ضيف صنف جديد من تحت</td></tr>`;
}
// تغيير الخصم في السطر بيحسب سعر الشراء تلقائي من سعر الجمهور
$("b_grid").addEventListener("input", e => {
  if (!e.target.classList.contains("b_gd") && !e.target.classList.contains("b_gp")) return;
  const tr = e.target.closest("tr[data-id]");
  const p = Math.max(0, Number(tr.querySelector(".b_gp").value) || 0);
  const d = Math.min(100, Math.max(0, Number(tr.querySelector(".b_gd").value) || 0));
  tr.querySelector(".b_gc").value = (p * (1 - d / 100)).toFixed(2);
});
$("b_grid_add").onclick = () => {
  const rows = readBuyGrid();
  if (!rows.length) { $("b_grid_msg").textContent = "اكتب كمية لصنف واحد على الأقل"; return; }
  buyCart.push(...rows);
  renderBuyGrid(true);
  $("b_grid_msg").textContent = `اتضاف ${rows.length} صنف للفاتورة`;
  renderBuy();
  $("b_cart").closest(".card").scrollIntoView({ behavior: "smooth", block: "start" });
};
function readBuyGrid() {
  const out = [];
  document.querySelectorAll("#b_grid tr[data-id]").forEach(tr => {
    const qty = Number(tr.querySelector(".b_gq").value) || 0;
    if (qty <= 0) return;
    const bonus = Math.max(0, Number(tr.querySelector(".b_gb").value) || 0);
    const it = S.items.find(x => x.id === tr.dataset.id);
    if (!it) return;
    const cost = Number(tr.querySelector(".b_gc").value);
    const c = Number.isFinite(cost) && tr.querySelector(".b_gc").value !== "" ? cost : costOf(it);
    const price = Math.max(0, Number(tr.querySelector(".b_gp").value) || 0);
    out.push({ itemId: it.id, name: it.name, qty, bonus, price, cost: c, total: qty * c, isNew: false, disc: Number(tr.querySelector(".b_gd").value) || 0 });
  });
  return out;
}
function buyTotals(list = buyCart) {
  const cost = list.reduce((s, l) => s + l.total, 0);
  const retail = list.reduce((s, l) => s + l.qty * (Number(l.price) || 0), 0);
  const pct = Math.min(100, Math.max(0, Number($("b_inv_disc").value) || 0));
  const invDisc = Math.round(cost * pct) / 100;
  const total = cost - invDisc;
  return { sub: retail, cost, pct, discount: retail - total, total };
}
$("b_inv_disc").addEventListener("input", () => renderBuy());
const buyItemsOf = cid => S.items.filter(i => i.companyId === cid);
function renderBuyItems() {
  if (!S) return;
  const cid = $("b_company").value;
  const its = buyItemsOf(cid);
  $("b_item").innerHTML = `<option value="">— صنف جديد —</option>` + its.map(i => `<option value="${i.id}">${esc(i.name)} (${esc(i.form)})</option>`).join("");
}
function renderBuy() {
  if (!S) return;
  const curCo = $("b_company").value;
  $("b_company").innerHTML = companyOptions("b_cosearch", $("b_company").value) || `<option value="">أضف شركة الأول</option>`;
  if (curCo) $("b_company").value = curCo;
  renderBuyItems();
  renderBuyGrid();
  const newItem = $("b_item").value === "";
  $("b_newbox").hidden = false;
  $("b_cart").innerHTML = buyCart.map((l, i) => `<tr><td>${esc(l.name)}${l.isNew ? ' <span class="tag near">جديد</span>' : ""}</td><td>${l.qty}</td><td>${l.bonus || 0}</td><td>${Number(l.price || 0).toFixed(2)}</td><td>${Number(l.disc || 0)}%</td><td>${l.cost.toFixed(2)}</td><td>${l.total.toFixed(2)}</td><td><button class="sec del" onclick="window.__buyRm(${i})">حذف</button></td></tr>`).join("") || `<tr><td colspan="8" class="muted">الفاتورة فاضية</td></tr>`;
  const bt = buyTotals();
  $("b_total").textContent = bt.sub.toFixed(2);
  $("b_sub").textContent = bt.sub.toFixed(2);
  $("b_damt").textContent = bt.discount.toFixed(2);
  $("b_net").textContent = bt.total.toFixed(2);
  $("b_hist").innerHTML = S.purchases.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0)).map(p => `<tr><td>${esc(p.supplierNo)}</td><td>${esc(p.date)}</td><td>${esc(coName(p.companyId))}</td><td>${p.lines.length}</td><td>${p.total.toFixed(2)}</td><td>${(p.paid ?? p.total).toFixed(2)}</td><td>${(p.remaining || 0).toFixed(2)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">مفيش فواتير شراء لسه</td></tr>`;
}
$("b_company").onchange = () => { renderBuyGrid(true); renderBuy(); };
$("b_cosearch").oninput = () => renderBuy();
$("i_cosearch").oninput = () => renderIt();
const BUY_FIELDS = ["b_name", "b_form", "b_group", "b_barcode", "b_perbox", "b_price", "b_disc", "b_expiry"];
function fillBuyDetails() {
  const it = S?.items.find(x => x.id === $("b_item").value);
  if (it) {
    $("b_name").value = it.name; $("b_form").value = it.form || "أقراص"; $("b_group").value = it.group || "normal";
    $("b_barcode").value = it.barcode || ""; $("b_perbox").value = it.perBox || 1; $("b_price").value = it.price || 0;
    $("b_disc").value = discOf(it); $("b_expiry").value = it.expiry || "";
    $("b_cost").value = costOf(it).toFixed(2);
    BUY_FIELDS.forEach(f => $(f).disabled = true);
  } else {
    if ($("b_name").disabled) {
      ["b_name", "b_barcode", "b_price", "b_disc", "b_expiry"].forEach(f => $(f).value = "");
      $("b_form").value = "أقراص"; $("b_group").value = "normal"; $("b_perbox").value = "1";
    }
    BUY_FIELDS.forEach(f => $(f).disabled = false);
  }
}
$("b_item").onchange = () => { fillBuyDetails(); renderBuy(); };
window.__buyRm = i => { buyCart.splice(i, 1); renderBuy(); };
$("b_date").value = todayStr();
$("b_addline").onclick = () => {
  const msg = t => { $("b_msg").textContent = t; };
  const qty = Math.max(0, Number($("b_qty").value) || 0);
  const cost = Number($("b_cost").value) || 0;
  const bonus = Math.max(0, Number($("b_bonus").value) || 0);
  if (!$("b_company").value) return msg("اختار الشركة الأول");
  if (!qty) return msg("اكتب عدد العلب");
  const itemId = $("b_item").value;
  if (itemId) {
    const it = S.items.find(x => x.id === itemId);
    buyCart.push({ itemId, name: it.name, qty, bonus, price: Number(it.price) || 0, disc: discOf(it), cost: cost || costOf(it), total: qty * (cost || costOf(it)), isNew: false });
  } else {
    const name = $("b_name").value.trim();
    if (!name) return msg("اكتب اسم الصنف الجديد");
    const rec = {
      name, companyId: $("b_company").value, form: $("b_form").value, group: $("b_group").value,
      doctor: "", barcode: $("b_barcode").value.trim() || ("6" + String(Date.now()).slice(-11)),
      perBox: Math.max(1, Number($("b_perbox").value) || 1), price: Number($("b_price").value) || 0,
      disc: $("b_disc").value === "" ? "" : Number($("b_disc").value) || 0,
      boxes: 0, expiry: $("b_expiry").value
    };
    const c2 = cost || costOf(rec);
    buyCart.push({ itemId: null, rec, name, qty, bonus, price: rec.price, disc: rec.disc === "" ? 0 : rec.disc, cost: c2, total: qty * c2, isNew: true });
    ["b_name", "b_barcode", "b_price", "b_disc", "b_expiry"].forEach(i => $(i).value = "");
  }
  $("b_qty").value = ""; $("b_cost").value = ""; $("b_bonus").value = "";
  msg("");
  renderBuy();
};
$("b_save").onclick = async () => {
  if (!S) return;
  const msg = t => { $("b_msg").textContent = t; };
  const cid = $("b_company").value;
  const no = $("b_no").value.trim();
  if (!cid) return msg("اختار الشركة");
  if (!no) return msg("اكتب رقم فاتورة الشركة");
  const cartAll = [...buyCart, ...readBuyGrid()];
  if (!cartAll.length) return msg("اكتب كمية لصنف واحد على الأقل");
  if (S.purchases.some(p => p.companyId === cid && p.supplierNo === no)) return msg("الفاتورة دي اتسجلت قبل كده بنفس الرقم");
  msg("جاري الحفظ...");
  try {
    const batch = writeBatch(db);
    const lines = [];
    cartAll.forEach(l => {
      let itemId = l.itemId;
      if (l.isNew) {
        const ref = doc(collection(db, "pharmacies", S.pid, "items"));
        batch.set(ref, { ...l.rec, boxes: l.qty + (l.bonus || 0) });
        itemId = ref.id;
      } else {
        const upd = { boxes: increment(l.qty + (l.bonus || 0)) };
        const cur = S.items.find(x => x.id === itemId);
        if (cur && l.price !== undefined && Number(l.price) !== Number(cur.price)) upd.price = Number(l.price) || 0;
        batch.update(doc(db, "pharmacies", S.pid, "items", itemId), upd);
      }
      lines.push({ itemId, name: l.name, qty: l.qty, bonus: l.bonus || 0, price: Number(l.price) || 0, disc: Number(l.disc) || 0, cost: l.cost, total: l.total });
    });
    const bt = buyTotals(cartAll);
    const total = bt.total;
    const paid = Math.min(total, Math.max(0, Number($("b_paid").value) || 0));
    batch.set(doc(collection(db, "pharmacies", S.pid, "purchases")), {
      supplierNo: no, companyId: cid, date: $("b_date").value || todayStr(), ts: Date.now(), lines,
      subtotal: bt.sub, discountPct: bt.pct, discount: bt.discount, total, paid, remaining: total - paid
    });
    batch.commit().catch(e => { console.error(e); msg("الفاتورة اترفضت من السيرفر: " + (e.code || e.message)); });
    buyCart = [];
    renderBuyGrid(true);
    ["b_no", "b_qty", "b_bonus", "b_cost", "b_paid", "b_inv_disc"].forEach(i => $(i).value = "");
    msg(savedMsg("تم حفظ فاتورة الشراء وزادت الكميات في المخزن"));
    renderBuy();
  } catch (e) { console.error(e); msg("الفاتورة ما اتحفظتش: " + (e.code || e.message)); }
};

// ---------- الهيدر: اسم الصيدلية واللوجو ----------
function renderHeader() {
  const p = S?.pharmacy || {};
  $("hd_name").textContent = S ? (p.name || "") : "";
  $("hd_logo").hidden = !p.logo;
  if (p.logo) $("hd_logo").src = p.logo;
  $("who").textContent = me?.role === "owner" && !S ? "المالك" : "";
}

// ---------- اللوجو ----------
function resizeImage(file, max) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}
$("p_logo").onchange = async e => {
  const f = e.target.files[0];
  if (!f || !S) return;
  $("p_logo_msg").textContent = "جاري التجهيز...";
  try {
    const dataUrl = await resizeImage(f, 160);
    updateDoc(doc(db, "pharmacies", S.pid), { logo: dataUrl })
      .catch(() => { $("p_logo_msg").textContent = "اللوجو ما اتحفظش على السيرفر"; });
    $("p_logo_msg").textContent = savedMsg("تم حفظ اللوجو");
  } catch (err) { $("p_logo_msg").textContent = "الصورة ما اتحفظتش"; }
};
$("p_logo_rm").onclick = () => { if (S) updateDoc(doc(db, "pharmacies", S.pid), { logo: "" }).catch(console.error); };

// ---------- الفروع (للمدير) ----------
function renderBranches() {
  if (!me || me.role !== "pharmacy" || me.parent) return;
  $("br_body").innerHTML = pharms.filter(p => p.id !== me.pid).map(p =>
    `<tr><td>${esc(p.name)}</td><td>${esc(p.email)}</td><td>${esc(p.phone)}</td><td><button class="sec" onclick="window.__open('${esc(p.id)}')">فتح</button></td></tr>`
  ).join("") || `<tr><td colspan="4" class="muted">مفيش فروع لسه</td></tr>`;
}
$("br_add").onclick = async () => {
  if (!me || me.role !== "pharmacy" || me.parent) return;
  const email = $("br_email").value.trim().toLowerCase(), name = $("br_name").value.trim(), pass = $("br_pass").value;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || pass.length < 6 || !name) {
    $("br_msg").textContent = "اكتب إيميل صحيح، وكلمة سر 6 حروف على الأقل، واسم الفرع"; return;
  }
  const pid = "b" + Date.now().toString(36);
  try {
    const cred = await createUserWithEmailAndPassword(secAuth, email, pass);
    await signOut(secAuth);
    await setDoc(doc(db, "users", cred.user.uid), { role: "pharmacy", pid, parent: me.pid, email });
    await setDoc(doc(db, "pharmacies", pid), { name, email, phone: $("br_phone").value.trim(), addr: $("br_addr").value.trim(), parent: me.pid, createdAt: Date.now() });
    await updateDoc(doc(db, "pharmacies", me.pid), { branches: arrayUnion(pid) });
    $("br_msg").textContent = "تم إضافة الفرع";
    ["br_name", "br_email", "br_pass", "br_phone", "br_addr"].forEach(i => $(i).value = "");
    await loadPharms();
  } catch (e) { $("br_msg").textContent = "حصل خطأ: " + (e.code || e.message); }
};

// ---------- كل الرسومات: زرار يظهرها ويخفيها ----------
function wrapCharts() {
  document.querySelectorAll("canvas").forEach(cv => {
    if (cv.closest("[data-chartbox]") || cv.closest("#co_chart_wrap")) return;
    const wrap = document.createElement("div");
    wrap.dataset.chartbox = "1";
    const btn = document.createElement("button");
    btn.className = "sec";
    btn.textContent = "إظهار / إخفاء الرسم البياني";
    const body = document.createElement("div");
    body.hidden = true;
    body.style.marginTop = "8px";
    cv.parentNode.insertBefore(wrap, cv);
    body.appendChild(cv);
    wrap.append(btn, body);
    btn.onclick = () => { body.hidden = !body.hidden; };
  });
}
wrapCharts();

// ---------- PWA ----------
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
