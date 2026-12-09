import { projectUrl, publishableKey } from './config.js';
import { createCalendar } from './calendar.js';

const byId = (id) => document.getElementById(id);
const loginForm = byId('login-form');
const registerForm = byId('register-form');
const form = byId('appointment-form');
const list = byId('appointments');
const dateFormat = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short',
});
let db;
let calendar;
let currentUser = null;
let signedInUser = null;
let editing = null;

function notify(message) {
  byId('notice').textContent = message;
}

function resetEditor() {
  editing = null;
  HTMLFormElement.prototype.reset.call(form);
  byId('editor-title').textContent = 'สร้างนัด';
  byId('reset').hidden = true;
}

function addText(parent, tag, value) {
  const element = document.createElement(tag);
  element.textContent = value;
  parent.append(element);
  return element;
}

function button(parent, label, action) {
  const control = addText(parent, 'button', label);
  control.type = 'button';
  control.className = 'secondary';
  control.addEventListener('click', action);
}

function editAppointment(row) {
  editing = row.id;
  form.elements.student_id.value = row.student_id;
  form.elements.title.value = row.title;
  const bangkokTime = new Date(Date.parse(row.starts_at) + 7 * 60 * 60 * 1000);
  form.elements.starts_at.value = bangkokTime.toISOString().slice(0, 16);
  form.elements.location.value = row.location || '';
  byId('editor-title').textContent = 'แก้ไขนัด';
  byId('reset').hidden = false;
  form.elements.title.focus();
}

async function cancelAppointment(row, event) {
  if (!window.confirm('ยกเลิกนัดนี้ใช่ไหม?')) return;
  const control = event.currentTarget;
  control.disabled = true;
  try {
    const { error } = await db.from('appointments')
      .update({ status: 'cancelled' }).eq('id', row.id).eq('status', 'scheduled').select('id').single();
    if (error) throw error;
    if (editing === row.id) resetEditor();
    await loadAppointments();
    notify('ยกเลิกนัดแล้ว');
  } catch {
    notify('ยกเลิกนัดไม่สำเร็จ ลองโหลดหน้าใหม่แล้วตรวจสถานะนัด');
  } finally {
    control.disabled = false;
  }
}

async function loadAppointments() {
  const user = currentUser;
  if (!user) return;
  const admin = user.role === 'admin';
  const fields = 'id,student_id,title,starts_at,location,status';
  const { data, error } = await db.from('appointments')
    .select(admin ? fields + ',profiles(display_name)' : fields)
    .order('starts_at', { ascending: true });
  if (currentUser !== user) return;
  if (error) throw error;
  list.replaceChildren();
  byId('empty').hidden = data.length > 0;
  for (const row of data) {
    const item = addText(list, 'li', '');
    addText(item, 'strong', row.title);
    addText(item, 'p', dateFormat.format(new Date(row.starts_at)));
    if (admin) addText(item, 'p', 'นักเรียน · ' + (row.profiles?.display_name || ''));
    if (row.location) addText(item, 'p', row.location);
    if (row.status === 'cancelled') addText(item, 'p', 'ยกเลิกแล้ว');
    if (admin && row.status === 'scheduled') {
      const actions = addText(item, 'div', '');
      actions.className = 'actions';
      button(actions, 'แก้ไข', () => editAppointment(row));
      button(actions, 'ยกเลิกนัด', (event) => cancelAppointment(row, event));
    }
  }
}

let viewVersion = 0;
async function showSession(authUser) {
  const version = ++viewVersion;
  signedInUser = authUser || null;
  const userId = authUser?.id;
  currentUser = null;
  calendar.showFor(null);
  list.replaceChildren();
  byId('empty').hidden = true;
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
  if (error || data?.role !== 'admin') {
    const access = await db.rpc('student_has_access');
    if (version !== viewVersion) return;
    if (error || access.error || !data || access.data !== true) {
      byId('claim').hidden = Boolean(error || data?.role === 'admin');
      notify(error || access.error
        ? 'ตรวจสิทธิ์ไม่สำเร็จ กรุณาลองใหม่'
        : 'บัญชีนี้ยังไม่มีสิทธิ์ใช้งาน ตรวจรหัสนักเรียน อีเมล และวันหมดอายุ');
      return;
    }
  }
  if (!data) {
    return;
  }
  currentUser = data;
  const admin = data.role === 'admin';
  byId('title').textContent = admin ? 'จัดการนัดนักเรียน' : 'นัดของฉัน';
  byId('identity').textContent = data.display_name;
  byId('layout').classList.toggle('admin', admin);
  byId('editor').hidden = !admin;
  byId('dashboard').hidden = false;
  calendar.showFor(data);
  try {
    if (admin) {
      const { data: students, error: studentError } = await db.from('profiles')
        .select('id,display_name').eq('role', 'student').order('display_name');
      if (version !== viewVersion) return;
      if (studentError) throw studentError;
      form.elements.student_id.replaceChildren(new Option('เลือกนักเรียน', ''));
      for (const student of students) {
        form.elements.student_id.add(new Option(student.display_name, student.id));
      }
      resetEditor();
      byId('save').disabled = students.length === 0;
      if (!students.length) notify('ยังไม่มีบัญชีนักเรียนสำหรับสร้างนัด');
    }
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

byId('reset').addEventListener('click', resetEditor);
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (currentUser?.role !== 'admin') return;
  const values = new FormData(form);
  const title = values.get('title').trim();
  if (!title) {
    notify('กรุณาระบุหัวข้อนัด');
    return;
  }
  const changes = {
    student_id: values.get('student_id'),
    title,
    starts_at: new Date(values.get('starts_at') + ':00+07:00').toISOString(),
    location: values.get('location').trim(),
  };
  const save = byId('save');
  save.disabled = true;
  try {
    const query = db.from('appointments');
    const result = editing
      ? await query.update(changes).eq('id', editing).eq('status', 'scheduled').select('id').single()
      : await query.insert(changes);
    if (result.error) throw result.error;
    resetEditor();
    notify('บันทึกนัดแล้ว');
    try {
      await loadAppointments();
    } catch {
      notify('บันทึกนัดแล้ว แต่โหลดรายการไม่สำเร็จ กรุณาโหลดหน้าใหม่');
    }
  } catch {
    notify('บันทึกนัดไม่สำเร็จ ตรวจข้อมูลแล้วลองอีกครั้ง');
  } finally {
    save.disabled = false;
  }
});

async function start() {
  if (!projectUrl || !publishableKey) {
    notify('กรุณาตั้งค่า Supabase ใน config.js');
    return;
  }
  try {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    db = createClient(projectUrl, publishableKey);
    calendar = createCalendar(db);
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
      const access = await db.rpc('student_has_access');
      if (currentUser === profile && (access.error || access.data !== true)) {
        await showSession(signedInUser);
      }
    }, 60000);
  } catch {
    notify('เชื่อมต่อ Supabase ไม่สำเร็จ กรุณาตรวจการตั้งค่าแล้วลองใหม่');
  }
}

start();
