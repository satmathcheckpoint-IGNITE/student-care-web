import { projectUrl, publishableKey } from './config.js';
import { createCalendar } from './calendar.js?v=11';
import { createExams } from './exams.js?v=31';

const byId = (id) => document.getElementById(id);
const loginForm = byId('login-form');
const registerForm = byId('register-form');
const list = byId('appointments');
const dateFormat = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short',
});
let db;
let calendar;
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

async function loadAppointments() {
  const user = currentUser;
  if (user?.role !== 'student' || !user.booking) return;
  const fields = 'id,student_id,title,starts_at,location,status';
  const { data, error } = await db.from('appointments')
    .select(fields)
    .order('starts_at', { ascending: true });
  if (currentUser !== user) return;
  if (error) throw error;
  list.replaceChildren();
  byId('legacy-appointments').hidden = activeSection !== 'booking' || data.length === 0;
  for (const row of data) {
    const item = addText(list, 'li', '');
    addText(item, 'strong', row.title);
    addText(item, 'p', dateFormat.format(new Date(row.starts_at)));
    if (row.location) addText(item, 'p', row.location);
    if (row.status === 'cancelled') addText(item, 'p', 'ยกเลิกแล้ว');

  }
}

async function selectSection(section) {
  const user = currentUser;
  if (!user?.[section]) return;
  activeSection = section;
  const booking = section === 'booking';
  const papers = section === 'papers';
  byId('calendar').hidden = !booking;
  byId('legacy-appointments').hidden = !booking || !list.childElementCount;
  byId('past-papers').hidden = !papers;
  byId('exam-sets').hidden = section !== 'exams';
  byId('exam-reports').hidden = section !== 'reports';
  byId('show-bookings').setAttribute('aria-pressed', String(booking));
  byId('show-papers').setAttribute('aria-pressed', String(papers));
  byId('show-exams').setAttribute('aria-pressed', String(section === 'exams'));
  byId('show-reports').setAttribute('aria-pressed', String(section === 'reports'));
  if (section === 'reports') return exams.showReports();
  if (section === 'exams') return exams.showSets();
  if (!papers) return;
  const target = byId('paper-links');
  const state = byId('paper-status');
  target.replaceChildren();
  state.textContent = 'กำลังโหลดข้อสอบเก่า…';
  const { data, error } = await db.rpc('checkpoint_past_papers');
  if (currentUser !== user || activeSection !== 'papers') return;
  state.textContent = error ? 'โหลดข้อสอบเก่าไม่สำเร็จ กรุณาลองใหม่' : data.length ? '' : 'ยังไม่มีข้อสอบเผยแพร่';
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
byId('show-papers').addEventListener('click', () => selectSection('papers'));
byId('show-exams').addEventListener('click', () => selectSection('exams'));
byId('show-reports').addEventListener('click', () => selectSection('reports'));

let viewVersion = 0;
async function showSession(authUser) {
  const version = ++viewVersion;
  signedInUser = authUser || null;
  const userId = authUser?.id;
  currentUser = null;
  calendar.showFor(null);
  exams.setUser(null);
  list.replaceChildren();
  byId('paper-links').replaceChildren();
  byId('legacy-appointments').hidden = true;
  byId('dashboard').hidden = true;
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
  currentUser = { ...data, ...rights, exams: admin, reports: admin };
  exams.setUser(currentUser);
  byId('title').textContent = admin ? 'จัดการ Check Point' : 'Check Point';
  byId('identity').textContent = data.display_name;
  byId('dashboard').hidden = false;
  byId('show-bookings').hidden = !rights.booking;
  byId('show-exams').hidden = !admin;
  byId('show-reports').hidden = !admin;
  notify('');
  selectSection(rights.booking ? 'booking' : 'papers');
  if (rights.booking) calendar.showFor(currentUser);
  try {
    await loadAppointments();
  } catch {
    if (version === viewVersion) notify('โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่');
  }
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const control = loginForm.querySelector('button');
  control.disabled = true;
  notify('');
  try {
    const { data, error } = await db.auth.signInWithPassword({
      email: loginForm.elements.email.value.trim(),
      password: loginForm.elements.password.value,
    });
    if (error) throw error;
    loginForm.reset();
    await showSession(data.user);
  } catch {
    notify('เข้าสู่ระบบไม่สำเร็จ ตรวจอีเมลและรหัสผ่านแล้วลองอีกครั้ง');
  } finally {
    control.disabled = false;
  }
});

function showAccessMode(register) {
  loginForm.hidden = register;
  registerForm.hidden = !register;
  byId('show-login').setAttribute('aria-pressed', String(!register));
  byId('show-register').setAttribute('aria-pressed', String(register));
  byId('access-title').textContent = register ? 'สมัครบัญชีนักเรียน' : 'เข้าสู่ระบบ';
  byId('access-help').textContent = register
    ? 'ใช้รหัสนักเรียนและอีเมลที่ลงทะเบียนเรียน'
    : 'ใช้อีเมลและรหัสผ่านของบัญชี Check Point';
  notify('');
}

byId('show-login').addEventListener('click', () => showAccessMode(false));
byId('show-register').addEventListener('click', () => showAccessMode(true));

registerForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const registration = event.currentTarget;
  const values = new FormData(registration);
  const control = registration.querySelector('button');
  control.disabled = true;
  try {
    const { data, error } = await db.auth.signUp({
      email: values.get('email').trim(),
      password: values.get('password'),
      options: {
        data: { student_code: values.get('student_code').trim() },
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
    exams = createExams(db);
    calendar = createCalendar(db, slot => exams.open(slot));
    db.auth.onAuthStateChange((event) => {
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
      if (currentUser === profile && (access.error || !access.data?.papers || access.data.booking !== profile.booking)) {
        await showSession(signedInUser);
      }
    }, 60000);
  } catch {
    notify('เชื่อมต่อ Supabase ไม่สำเร็จ กรุณาตรวจการตั้งค่าแล้วลองใหม่');
  }
}

start();
