import { createAvatarPicker } from './profile-avatar.js';
import { t, dateFormatter, setLanguage } from './student-language.js';
import { projectUrl, publishableKey } from './config.js';
import { createCalendar } from './calendar.js?v=19';
import { createOperations } from './operations.js?v=2';
import { createExams } from './exams.js?v=48';

const byId = (id) => document.getElementById(id);
const loginForm = byId('login-form');
const registerForm = byId('register-form');
const upcoming = byId('upcoming-appointments');
const history = byId('appointment-history');
const dateFormat = dateFormatter({
  timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23',
});
let db;
let avatar;
let calendar;
let operations;
let exams;
let currentUser = null;
let signedInUser = null;
let activeSection = 'booking';

function notify(message) {
  byId('notice').textContent = message;
}

function addText(parent, tag, value) {
  const element = document.createElement(tag);
  element.textContent = value;
  parent.append(element);
  return element;
}

let appointmentLoad = 0;
async function loadAppointments() {
  const user = currentUser;
  const request = ++appointmentLoad;
  const state = byId('appointment-status');
  upcoming.replaceChildren();
  history.replaceChildren();
  state.textContent = t('กำลังโหลดนัดหมาย…');
  const { data, error } = await db.rpc('my_appointments');
  if (currentUser !== user || request !== appointmentLoad || activeSection !== 'appointments') return;
  state.textContent = error ? t('โหลดนัดหมายไม่สำเร็จ กรุณาเปิดแท็บนี้อีกครั้ง') : '';
  if (error) return;

  const now = Date.now();
  const isUpcoming = (row) => !row.cancelled && Date.parse(row.ends_at || row.starts_at) > now;
  const sorted = [...data].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  for (const [target, rows, empty] of [
    [upcoming, sorted.filter(isUpcoming), t('ยังไม่มีนัดหมายที่กำลังจะมาถึง')],
    [history, sorted.filter((row) => !isUpcoming(row)).reverse(), t('ยังไม่มีประวัติการจองนัดหมาย')],
  ]) {
    if (!rows.length) addText(target, 'li', empty);
    for (const row of rows) {
      const item = addText(target, 'li', '');
      addText(item, 'strong', row.title);
      const start = new Date(row.starts_at);
      const date = row.ends_at
        ? dateFormat().formatRange(start, new Date(row.ends_at))
        : dateFormat().format(start);
      addText(item, 'p', date);
      const mode = { onsite: 'Onsite', online: 'Online' }[row.attendance_mode];
      if (mode || row.location) addText(item, 'p', mode || row.location);
      if (row.cancelled) addText(item, 'p', t('ยกเลิกแล้ว'));
      else if (target === upcoming && start.getTime() <= now) addText(item, 'p', t('กำลังเรียน'));
    }
  }
}

async function selectSection(section) {
  const user = currentUser;
  if (!user?.[section]) return;
  activeSection = section;
  byId('exam-practice').hidden = section !== 'practice';
  byId('show-practice').setAttribute('aria-pressed', String(section === 'practice'));
  byId('operations').hidden = section !== 'operations';
  byId('show-operations').setAttribute('aria-pressed', String(section === 'operations'));
  if (section !== 'operations') operations.clear();
  const booking = section === 'booking';
  const bookingGroup = booking || section === 'appointments' || section === 'practice';
  byId('booking-subnav').hidden = user.role !== 'student' || !bookingGroup;
  byId('show-calendar').setAttribute('aria-pressed', String(booking));
  const papers = section === 'papers';
  byId('calendar').hidden = !booking;
  byId('student-appointments').hidden = section !== 'appointments';
  byId('show-appointments').setAttribute('aria-pressed', String(section === 'appointments'));
  byId('past-papers').hidden = !papers;
  byId('exam-sets').hidden = section !== 'exams';
  byId('exam-reports').hidden = section !== 'reports';
  byId('show-bookings').setAttribute('aria-pressed', String(bookingGroup));
  byId('show-papers').setAttribute('aria-pressed', String(papers));
  byId('show-exams').setAttribute('aria-pressed', String(section === 'exams'));
  byId('show-reports').setAttribute('aria-pressed', String(section === 'reports'));
  if (section === 'appointments') return loadAppointments();
  if (section === 'practice') return exams.showPractice();
  if (section === 'operations') return operations.load();
  if (section === 'reports') return exams.showReports();
  if (section === 'exams') return exams.showSets();
  if (!papers) return;
  const target = byId('paper-links');
  const state = byId('paper-status');
  target.replaceChildren();
  state.textContent = t('กำลังโหลดข้อสอบเก่า…');
  const { data, error } = await db.rpc('checkpoint_past_papers');
  if (currentUser !== user || activeSection !== 'papers') return;
  state.textContent = error ? t('โหลดข้อสอบเก่าไม่สำเร็จ กรุณาลองใหม่') : data.length ? '' : t('ยังไม่มีข้อสอบเผยแพร่');
  if (error) return;
  let group = '';
  let sectionList = target;
  for (const row of data) {
    if (row.heading && row.heading !== group) {
      group = row.heading;
      sectionList = addText(target, 'section', '');
      addText(sectionList, 'h3', group);
    }
    if (row.url && /^https?:\/\//i.test(row.url)) {
      const anchor = addText(sectionList, 'a', row.title);
      anchor.href = row.url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
    }
    if (row.note) addText(sectionList, 'p', row.note).className = 'paper-note';
  }
}

byId('show-bookings').addEventListener('click', () => selectSection('booking'));
byId('show-calendar').addEventListener('click', () => selectSection('booking'));
byId('show-appointments').addEventListener('click', () => selectSection('appointments'));
byId('show-practice').addEventListener('click', () => selectSection('practice'));
byId('show-papers').addEventListener('click', () => selectSection('papers'));
byId('show-exams').addEventListener('click', () => selectSection('exams'));
byId('show-operations').addEventListener('click', () => selectSection('operations'));
byId('show-reports').addEventListener('click', () => selectSection('reports'));

function showStudentAccess(access) {
  const expiry = byId('access-expiry');
  expiry.replaceChildren();
  const permissions = [
    [t('จองนัดและแบบฝึกแก้ข้อผิด'), access.booking, access.booking_end],
    [t('ข้อสอบเก่า'), access.papers, access.website_end],
  ];
  for (const [label, active, end] of permissions) {
    if (expiry.hasChildNodes()) expiry.append(document.createElement('br'));
    const status = end
      ? (active ? t('ใช้ได้ถึง ') : t('หมดอายุแล้วเมื่อ ')) + end.split('-').reverse().join('/')
      : t('ไม่มีสิทธิ์');
    addText(expiry, 'span', label + ' · ' + status);
  }
  expiry.hidden = false;
  exams.setPracticeCount(access.booking ? access.pending_practice : 0);
}

const languagePicker = byId('student-language');
let preference = 'th';
try { preference = localStorage.getItem('checkpoint-language') || 'th'; } catch {}
const labels = [...document.querySelectorAll('[data-student-label]')].map(element => {
  const node = element.firstChild;
  return { node, original: node.nodeValue };
});
const accessibleLabels = [...document.querySelectorAll('[data-en-label]')].map(element => ({
  element, original: element.getAttribute('aria-label'),
}));
function applyLanguage(student) {
  const lang = student && preference === 'en' ? 'en' : 'th';
  setLanguage(lang);
  languagePicker.parentElement.hidden = !student;
  languagePicker.value = lang;
  for (const { node, original } of labels) node.nodeValue = t(original.trim()) + (original.endsWith(' ') ? ' ' : '');
  for (const { element, original } of accessibleLabels)
    element.setAttribute('aria-label', lang === 'en' ? element.dataset.enLabel : original);
}
languagePicker.addEventListener('change', () => {
  if (currentUser?.role !== 'student') return;
  preference = languagePicker.value;
  try { localStorage.setItem('checkpoint-language', preference); } catch {}
  applyLanguage(true);
  avatar.refreshLanguage();
  byId('booking-label').textContent = t('นัดจอง');
  byId('show-bookings').title = currentUser.booking ? '' : t('บัญชีนี้มีสิทธิ์เฉพาะข้อสอบเก่า');
  showStudentAccess(currentUser);
  if (currentUser.booking) calendar.refresh();
  selectSection(activeSection);
});

let viewVersion = 0;
async function showSession(authUser) {
  const version = ++viewVersion;
  avatar.setUser(null);
  signedInUser = authUser || null;
  const userId = authUser?.id;
  applyLanguage(false);
  currentUser = null;
  calendar.showFor(null);
  exams.setUser(null);
  operations.clear();
  upcoming.replaceChildren();
  history.replaceChildren();
  byId('paper-links').replaceChildren();
  byId('student-appointments').hidden = true;
  byId('dashboard').hidden = true;
  byId('access-expiry').hidden = true;
  byId('claim').hidden = true;
  byId('login').hidden = Boolean(userId);
  byId('logout').hidden = !userId;
  if (!userId) return;
  let { data, error } = await db.from('profiles')
    .select('id,display_name,role').eq('id', userId).maybeSingle();
  if (version !== viewVersion) return;
  if (!error && !data && authUser.user_metadata?.student_code) {
    const claim = await db.rpc('claim_student_access', { p_student_code: authUser.user_metadata.student_code });
    if (claim.data === true) {
      ({ data, error } = await db.from('profiles')
        .select('id,display_name,role').eq('id', userId).maybeSingle());
    }
    if (version !== viewVersion) return;
  }
  let rights = { booking: true, papers: true };
  if (error || data?.role !== 'admin') {
    const access = await db.rpc('checkpoint_permissions');
    if (version !== viewVersion) return;
    if (error || access.error || !data || access.data?.papers !== true) {
      byId('claim').hidden = Boolean(error || data?.role === 'admin');
      notify(error || access.error
        ? 'ตรวจสิทธิ์ไม่สำเร็จ กรุณาลองใหม่'
        : 'บัญชีนี้ยังไม่มีสิทธิ์ใช้งาน ตรวจรหัสนักเรียน อีเมล และวันหมดอายุ');
      return;
    }
    rights = access.data;
  }
  if (!data) {
    return;
  }
  const admin = data.role === 'admin';
  const nickname = authUser.user_metadata?.display_name;
  const displayName = !admin && typeof nickname === 'string' && nickname.trim()
    ? nickname.trim().slice(0, 100) : data.display_name;
  currentUser = { ...data, display_name: displayName, ...rights, exams: admin, reports: admin, operations: admin, practice: data.role === 'student' && rights.booking && rights.papers, appointments: data.role === 'student' && rights.booking };
  applyLanguage(!admin);
  exams.setUser(currentUser);
  byId('title').textContent = admin ? 'จัดการ Check Point' : 'Checkpoint';
  byId('identity').classList.toggle('student-name', !admin);
  byId('identity').textContent = displayName;
  if (!admin) avatar.setUser(currentUser, authUser.user_metadata?.checkpoint_avatar);
  byId('dashboard').hidden = false;
  const bookingTab = byId('show-bookings');
  byId('booking-label').textContent = admin ? t('จองนัด') : t('นัดจอง');
  bookingTab.disabled = !rights.booking;
  bookingTab.title = rights.booking ? '' : t('บัญชีนี้มีสิทธิ์เฉพาะข้อสอบเก่า');
  byId('show-calendar').disabled = !rights.booking;
  if (!admin) showStudentAccess(rights);
  byId('show-appointments').hidden = !currentUser.appointments;
  byId('show-exams').hidden = !admin;
  byId('show-practice').hidden = !currentUser.practice;
  byId('show-operations').hidden = !admin;
  byId('show-reports').hidden = !admin;
  notify('');
  const appointmentLink = location.hash === '#appointments' && currentUser.appointments;
  selectSection(appointmentLink ? 'appointments' : rights.booking ? 'booking' : 'papers');
  if (rights.booking) calendar.showFor(currentUser);
}

const eye = byId('eye');
const remember = byId('remember');
remember.parentElement.hidden = !(window.PasswordCredential && navigator.credentials?.store);
function showPassword(show) {
  loginForm.elements.password.type = show ? 'text' : 'password';
  eye.setAttribute('aria-pressed', String(show));
}
eye.addEventListener('click', () => showPassword(loginForm.elements.password.type === 'password'));

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const control = loginForm.querySelector('button[type=submit]');
  control.disabled = true;
  notify('');
  try {
    const { data, error } = await db.auth.signInWithPassword({
      email: loginForm.elements.email.value.trim(),
      password: loginForm.elements.password.value,
    });
    if (error) throw error;
    if (remember.checked) {
      try {
        const credential = new PasswordCredential({ id: loginForm.elements.email.value.trim(), password: loginForm.elements.password.value });
        navigator.credentials.store(credential).catch(() => {});
      } catch { /* Saving may be disabled by browser settings. */ }
    }
    showPassword(false);
    loginForm.reset();
    await showSession(data.user);
  } catch {
    notify('เข้าสู่ระบบไม่สำเร็จ ตรวจอีเมลและรหัสผ่านแล้วลองอีกครั้ง');
  } finally {
    control.disabled = false;
  }
});

function showAccessMode(register) {
  showPassword(false);
  loginForm.hidden = register;
  registerForm.hidden = !register;
  byId('show-login').setAttribute('aria-pressed', String(!register));
  byId('show-register').setAttribute('aria-pressed', String(register));
  byId('access-title').textContent = register ? 'สมัครบัญชีนักเรียน' : 'เข้าสู่ระบบ';
  byId('access-help').textContent = register
    ? 'ใช้รหัสนักเรียนและอีเมลที่ลงทะเบียนเรียน'
    : 'ใช้อีเมลและรหัสผ่านของบัญชี SAT Checkpoint';
  notify('');
}

byId('show-login').addEventListener('click', () => showAccessMode(false));
byId('show-register').addEventListener('click', () => showAccessMode(true));

registerForm.addEventListener('input', () => {
  registerForm.elements.display_name.setCustomValidity('');
  registerForm.elements.confirm_password.setCustomValidity('');
});

registerForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const registration = event.currentTarget;
  const values = new FormData(registration);
  const displayName = values.get('display_name').trim();
  registration.elements.display_name.setCustomValidity(displayName ? '' : 'กรุณากรอกชื่อหรือชื่อเล่น');
  registration.elements.confirm_password.setCustomValidity(
    values.get('password') === values.get('confirm_password') ? '' : 'รหัสผ่านทั้งสองช่องไม่ตรงกัน'
  );
  if (!registration.reportValidity()) return;
  const control = registration.querySelector('button[type="submit"]');
  if (control.disabled) return;
  control.disabled = true;
  try {
    const { data, error } = await db.auth.signUp({
      email: values.get('email').trim(),
      password: values.get('password'),
      options: {
        data: { student_code: values.get('student_code').trim(), display_name: displayName },
        emailRedirectTo: new URL('.', window.location.href).href,
      },
    });
    if (error) throw error;
    registration.reset();
    if (data.session) await showSession(data.user);
    else {
      showAccessMode(false);
      notify('กรุณาตรวจอีเมลเพื่อยืนยันบัญชี แล้วกลับมาเข้าสู่ระบบ');
    }
  } catch (error) {
    const messages = {
      over_email_send_rate_limit: 'ส่งอีเมลยืนยันเกินจำนวนที่กำหนด กรุณารอสักพักแล้วลองใหม่',
      email_address_not_authorized: 'ระบบส่งอีเมลยืนยันไปยังอีเมลนี้ไม่ได้ กรุณาติดต่อผู้ดูแลระบบ',
      email_address_invalid: 'กรุณาใช้อีเมลจริงที่เปิดรับลิงก์ยืนยันได้',
      weak_password: 'กรุณาตั้งรหัสผ่านให้รัดกุมขึ้นแล้วลองใหม่',
    };
    notify(messages[error?.code] || 'สมัครบัญชีไม่สำเร็จ กรุณาตรวจอีเมลและรหัสผ่านแล้วลองใหม่');
  } finally {
    control.disabled = false;
  }
});

byId('claim-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const user = signedInUser;
  const code = event.currentTarget.elements.student_code.value.trim();
  const { data, error } = await db.rpc('claim_student_access', { p_student_code: code });
  if (signedInUser !== user) return;
  if (error || data !== true) {
    notify('ยังยืนยันสิทธิ์ไม่ได้ กรุณาตรวจรหัสและอีเมลที่ลงทะเบียนเรียน');
    return;
  }
  notify('');
  await showSession(user);
});

byId('logout').addEventListener('click', async () => {
  const { error } = await db.auth.signOut({ scope: 'local' });
  if (error) {
    notify('ออกจากระบบไม่สำเร็จ กรุณาลองอีกครั้ง');
    return;
  }
  notify('');
  await showSession(null);
});

async function start() {
  if (!projectUrl || !publishableKey) {
    notify('กรุณาตั้งค่า Supabase ใน config.js');
    return;
  }
  try {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    db = createClient(projectUrl, publishableKey);
    avatar = createAvatarPicker(db);
    exams = createExams(db);
    operations = createOperations(db);
  calendar = createCalendar(db, slot => exams.open(slot));
    db.auth.onAuthStateChange((event, session) => {
      if (event === 'USER_UPDATED' && session?.user.id === currentUser?.id) signedInUser = session.user;
      if (event === 'SIGNED_OUT' && signedInUser) {
        setTimeout(() => showSession(null), 0);
      }
    });
    const { data, error } = await db.auth.getSession();
    if (error) throw error;
    await showSession(data.session?.user);
    setInterval(async () => {
      const profile = currentUser;
      if (profile?.role !== 'student') return;
      const access = await db.rpc('checkpoint_permissions');
      if (currentUser !== profile) return;
      if (access.error || !access.data?.papers || access.data.booking !== profile.booking) {
        await showSession(signedInUser);
      } else {
        showStudentAccess(access.data);
      }
    }, 60000);
  } catch {
    notify('เชื่อมต่อ Supabase ไม่สำเร็จ กรุณาตรวจการตั้งค่าแล้วลองใหม่');
  }
}

start();

window.addEventListener('hashchange', () => {
  if (location.hash === '#appointments') void selectSection('appointments');
});
