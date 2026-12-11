import { t, dateFormatter } from './student-language.js';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const BANGKOK_OFFSET = 7 * HOUR;
const monthLabel = dateFormatter({ timeZone: 'UTC', month: 'long', year: 'numeric' });
const dayLabel = dateFormatter({ timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const byId = (id) => document.getElementById(id);
const modeLabels = { onsite: 'Onsite', online: 'Online' };

// The banner follows the current month in Thailand, independently of the month being browsed.
const seasons = [
  ['ปีใหม่', 'New Year', '✨🎆✨', '#26214b', '#554585'],
  ['วาเลนไทน์', 'Valentine’s Day', '🌷💌🌷', '#762345', '#963d63'],
  ['ฤดูดอกไม้บาน', 'Spring in bloom', '🌼🌷🌱', '#264936', '#386847'],
  ['สงกรานต์', 'Songkran', '💧🌺💦', '#124757', '#237081'],
  ['ฤดูแห่งการเติบโต', 'Growing season', '🌿🪴🌿', '#23452f', '#41623f'],
  ['ฤดูฝน', 'Rainy season', '💧☔💧', '#263858', '#44618a'],
  ['ท้องฟ้าหลังฝน', 'After the rain', '☁️🌈☁️', '#224863', '#37687e'],
  ['เดือนแห่งดอกมะลิ', 'Jasmine season', '🌿🌼🌿', '#244b47', '#376762'],
  ['ค่ำคืนใต้แสงจันทร์', 'Moonlit nights', '✨🌕☁️', '#323250', '#534675'],
  ['ฮาโลวีน', 'Halloween', '🦇🎃🦇', '#291c42', '#58375f'],
  ['แสงโคมเดือนพฤศจิกายน', 'November lanterns', '✨🏮✨', '#53304b', '#79405b'],
  ['คริสต์มาส', 'Christmas', '✨🎄🎁', '#103f36', '#286452'],
];

function initSeasonBanner() {
  const heading = document.querySelector('#calendar .calendar-heading');
  const symbols = heading.querySelector('.season-art').children;
  let timer;
  function update() {
    const now = Date.now();
    const local = new Date(now + BANGKOK_OFFSET);
    const month = local.getUTCMonth();
    if (heading.dataset.month !== String(month + 1)) {
      const [thai, english, art, dark, light] = seasons[month];
      heading.dataset.month = String(month + 1);
      heading.querySelector('[lang="th"]').textContent = thai;
      heading.querySelector('[lang="en"]').textContent = english;
      const glyphs = Array.from(art.replaceAll('️', ''));
      Array.from(symbols).forEach((node, index) => {
        node.textContent = glyphs[index];
      });
      heading.style.setProperty('--season-dark', dark);
      heading.style.setProperty('--season-light', light);
    }
    clearTimeout(timer);
    timer = setTimeout(update, DAY - ((now + BANGKOK_OFFSET) % DAY));
  }
  update();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) update(); });
}

function firstOfMonth(date, offset = 0) {
  const value = new Date(date);
  return Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + offset, 1);
}

function weekdayIndex(date) {
  return (new Date(date).getUTCDay() + 6) % 7;
}

function visibleDay(date) {
  const index = weekdayIndex(date);
  if (index < 5) return date;
  const next = date + (7 - index) * DAY;
  return firstOfMonth(next) === firstOfMonth(date) ? next : date - (index - 4) * DAY;
}

function localInput(instant) {
  return new Date(new Date(instant).getTime() + BANGKOK_OFFSET).toISOString().slice(0, 19);
}

function dateText(isoDate) {
  return isoDate.slice(0, 10).split('-').reverse().join('/');
}

function parseTime(day, time) {
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(day) || !/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time)) return NaN;
  const iso = day.split('/').reverse().join('-');
  const instant = Date.parse(iso + 'T' + time + '+07:00');
  return Number.isFinite(instant) && localInput(instant).startsWith(iso) ? instant : NaN;
}

function add(parent, tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  parent.append(element);
  return element;
}

export function createCalendar(db, openExam) {
  initSeasonBanner();
  const form = byId('calendar-form');
  const editor = byId('calendar-editor');
  const days = byId('calendar-days');
  const details = byId('calendar-day-details');
  const save = byId('calendar-save');
  const reset = byId('calendar-reset');
  const status = byId('calendar-status');
  let user = null;
  let month;
  let selectedDay;
  let slotsByDay = new Map();
  let editing = null;
  let request = 0;

  function resetEditor() {
    editing = null;
    form.reset();
    form.elements.booking_date.value = dateText(new Date(selectedDay).toISOString());
    reset.hidden = true;
    byId('calendar-editor-title').textContent = 'เปิดรอบจอง';
  }

  function edit(slot) {
    editing = slot.id;
    form.elements.booking_date.value = dateText(localInput(slot.starts_at));
    form.elements.start_time.value = localInput(slot.starts_at).slice(11);
    form.elements.end_time.value = localInput(slot.ends_at).slice(11);
    form.elements.lesson_title.value = slot.lesson_title;
    form.elements.lesson_details.value = slot.lesson_details;
    form.elements.is_open.checked = slot.is_open;
    byId('calendar-editor-title').textContent = 'แก้ไขช่วงเวลา';
    reset.hidden = false;
    editor.open = true;
    form.elements.lesson_title.focus();
    editor.scrollIntoView({ block: 'nearest' });
  }

  async function book(slot, mode, control) {
    const owner = user;
    control.disabled = true;
    const { data, error } = await db.rpc('book_calendar_slot', { p_slot_id: slot.id, p_mode: mode });
    if (owner !== user) return;
    const message = {
      booked: t('จองที่นั่งสำเร็จ'),
      already_booked: t('คุณจองรอบเรียนในวันนี้แล้ว'),
      full: t('ที่นั่งของวันนี้เต็มแล้ว'),
      closed: t('รอบนี้ปิดรับจองแล้ว'),
      not_eligible: t('บัญชีนี้ยังไม่มีสิทธิ์จอง'),
      mode_required: t('กรุณาเลือกรูปแบบการเรียนก่อนจอง'),
    };
    await load();
    if (owner === user) status.textContent = error
      ? t('จองไม่สำเร็จ กรุณาตรวจสถานะแล้วลองใหม่')
      : message[data] || t('ตรวจสถานะการจองไม่สำเร็จ');
  }

  function cancellationControl(item, slot) {
    const wrapper = add(item, 'div', '');
    wrapper.className = 'calendar-cancellation';
    const start = add(wrapper, 'button', t('ยกเลิกการจอง'));
    start.type = 'button';
    start.className = 'secondary';
    const confirmation = add(wrapper, 'div', '');
    confirmation.hidden = true;
    add(confirmation, 'p', t('ยืนยันยกเลิกการจองรอบนี้ไหม?'));
    const actions = add(confirmation, 'div', '');
    actions.className = 'actions';
    const submit = add(actions, 'button', t('ยืนยันยกเลิก'));
    submit.type = 'button';
    const keep = add(actions, 'button', t('เก็บการจองไว้'));
    keep.type = 'button';
    keep.className = 'secondary';

    start.addEventListener('click', () => {
      start.hidden = true;
      confirmation.hidden = false;
      keep.focus();
    });
    keep.addEventListener('click', () => {
      confirmation.hidden = true;
      start.hidden = false;
      start.focus();
    });
    submit.addEventListener('click', async () => {
      const owner = user;
      submit.disabled = true;
      keep.disabled = true;
      const { data, error } = await db.rpc('cancel_calendar_booking', { p_slot_id: slot.id });
      if (owner !== user) return;
      const messages = {
        cancelled: t('ยกเลิกการจองแล้ว ที่นั่งคืนเข้าโควตาของวันนี้แล้ว'),
        started: t('รอบเรียนเริ่มแล้ว จึงยกเลิกไม่ได้'),
        not_booked: t('ไม่พบการจองของคุณในรอบนี้'),
      };
      await load();
      if (owner === user) status.textContent = error
        ? t('ยกเลิกไม่สำเร็จ กรุณาตรวจสถานะการจองแล้วลองใหม่')
        : messages[data] || t('ตรวจสถานะการยกเลิกไม่สำเร็จ');
    });
  }

  async function load() {
    const version = ++request;
    days.replaceChildren();
    details.replaceChildren();
    if (!user) return;
    byId('calendar-month').textContent = monthLabel().format(month);
    status.textContent = t('กำลังโหลดช่วงเวลา…');
    const monthEnd = firstOfMonth(month, 1);
    const requests = [];
    for (let start = month; start < monthEnd; start += 7 * DAY) {
      requests.push(db.rpc('calendar_booking_modes', {
        p_start: new Date(start - BANGKOK_OFFSET).toISOString(),
        p_end: new Date(Math.min(start + 7 * DAY, monthEnd) - BANGKOK_OFFSET).toISOString(),
      }));
    }
    const ownersRequest = user.role === 'admin' ? db.rpc('admin_slot_owners', {
      p_start: new Date(month - BANGKOK_OFFSET).toISOString(),
      p_end: new Date(monthEnd - BANGKOK_OFFSET).toISOString(),
    }) : null;
    const [results, owners] = await Promise.all([Promise.all(requests), ownersRequest]);
    if (version !== request) return;
    if (results.some(result => result.error)) {
      status.textContent = t('โหลดปฏิทินไม่สำเร็จ กรุณาลองใหม่');
      return;
    }
    status.textContent = owners?.error ? 'โหลดผู้รับผิดชอบไม่สำเร็จ' : '';
    const ownerNames = new Map((owners?.data || []).map(row => [row.slot_id, row.names]));
    slotsByDay = new Map();
    for (const slot of results.flatMap(result => result.data)) {
      const key = Date.parse(localInput(slot.starts_at).slice(0, 10));
      if (!slotsByDay.has(key)) slotsByDay.set(key, []);
      slotsByDay.get(key).push({ ...slot, owners: ownerNames.get(slot.id) || [], ownersLoaded: !owners?.error });
    }
    renderMonth(monthEnd);
    renderDay();
  }

  function renderMonth(monthEnd) {
    const today = Date.parse(localInput(Date.now()).slice(0, 10));
    for (let date = month; date < monthEnd; date += DAY) {
      const column = weekdayIndex(date);
      if (column >= 5) continue;
      const iso = new Date(date).toISOString().slice(0, 10);
      const cell = add(days, 'button', String(new Date(date).getUTCDate()));
      cell.className = 'calendar-cell';
      cell.style.gridColumnStart = String(column + 1);
      const slots = slotsByDay.get(date);
      cell.type = 'button';
      const titles = slots ? [...new Set(slots.map(slot => slot.lesson_title))] : [];
      cell.setAttribute('aria-label', dayLabel().format(date)
        + (titles.length ? ' ' + titles.join(', ') : ''));
      cell.setAttribute('aria-pressed', String(date === selectedDay));
      if (date === today) cell.setAttribute('aria-current', 'date');
      if (slots) {
        add(cell, 'span', titles.join(' · ')).className = 'calendar-cell-title';
        if (user.role === 'admin') {
          const names = [...new Set(slots.filter(slot => slot.is_open).flatMap(slot => slot.owners))];
          for (const name of names) add(cell, 'span', name).className = 'calendar-owner-tag';
          if (names.length) cell.setAttribute('aria-label', cell.getAttribute('aria-label') + ' · ผู้รับผิดชอบ ' + names.join(', '));
        }
        if (slots.some(slot => slot.booked_by_me)) cell.classList.add('calendar-booked');
      }
      cell.addEventListener('click', () => {
        days.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
        selectedDay = date;
        cell.setAttribute('aria-pressed', 'true');
        days.querySelector('.calendar-gold-trace')?.remove();
        if (byId('calendar').querySelector('.calendar-heading').dataset.month !== '12' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          const trace = add(cell, 'span', '');
          trace.className = 'calendar-gold-trace';
          trace.setAttribute('aria-hidden', 'true');
          trace.addEventListener('animationend', () => trace.remove(), { once: true });
        }
        if (!editing) form.elements.booking_date.value = dateText(iso);
        renderDay();
      });
    }
  }

  function renderDay() {
    const date = selectedDay;
    const dateKey = new Date(date).toISOString().slice(0, 10);
    details.replaceChildren();
    const heading = add(details, 'h4', dayLabel().format(date));
    const slots = slotsByDay.get(date) || [];
    if (!slots.length) add(details, 'p', t('ไม่มีรอบจองในวันนี้')).className = 'muted';
    const summary = slots[0];
    if (summary) {
      if (user.role === 'admin') {
        const names = add(details, 'details', '');
        names.className = 'calendar-roster';
        add(names, 'summary', 'รายชื่อผู้จอง');
        if (summary.day_bookings.length) {
          const roster = add(names, 'ol', '');
          for (const booking of summary.day_bookings) {
            add(roster, 'li', booking.name + ' · ' + (modeLabels[booking.mode] || 'ยังไม่ระบุรูปแบบ'));
          }
        } else {
          add(names, 'p', 'ยังไม่มีผู้จอง').className = 'muted';
        }
      }
    }
    for (const slot of slots) {
      const item = add(details, 'article', '');
      const starts = localInput(slot.starts_at);
      const ends = localInput(slot.ends_at);
      const endLabel = starts.slice(0, 10) === ends.slice(0, 10)
        ? ends.slice(11)
        : dateText(ends) + ' ' + ends.slice(11);
      const lesson = add(item, 'div', '');
      lesson.className = 'calendar-lesson';
      add(lesson, 'strong', slot.lesson_title);
      add(lesson, 'span', starts.slice(11) + '–' + endLabel).className = 'calendar-time';
      if (slot === summary) add(item, 'p', summary.day_count + t('/20 จองแล้ว')).className = 'calendar-quota';
      if (slot.lesson_details) add(item, 'p', slot.lesson_details).className = 'calendar-details';
      if (user.role === 'admin') {
        if (slot.ownersLoaded) {
          const ownerEditor = add(item, 'details', '');
          add(ownerEditor, 'summary', slot.owners.length ? 'ผู้รับผิดชอบ · ' + slot.owners.join(', ') : 'ตั้งผู้รับผิดชอบ');
          const ownerForm = add(ownerEditor, 'form', '');
          const label = add(ownerForm, 'label', 'ชื่อผู้รับผิดชอบ (คั่นด้วยจุลภาค)');
          const input = add(label, 'input', '');
          input.maxLength = 300;
          input.value = slot.owners.join(', ');
          const save = add(ownerForm, 'button', 'บันทึกผู้รับผิดชอบ');
          const feedback = add(ownerForm, 'p', '');
          feedback.setAttribute('role', 'status');
          ownerForm.addEventListener('submit', async event => {
            event.preventDefault();
            save.disabled = true;
            const result = await db.rpc('admin_save_slot_owners', { p_slot: slot.id, p_names: input.value });
            save.disabled = false;
            if (result.error || !result.data) feedback.textContent = 'บันทึกไม่สำเร็จ กรุณาลองใหม่';
            else if (ownerForm.isConnected) await load();
          });
        }
        if (!slot.is_open) add(item, 'p', 'ปิดช่วงเวลา').className = 'muted';
        const control = add(item, 'button', 'แก้ไข');
        control.type = 'button';
        control.className = 'secondary calendar-edit';
        control.setAttribute('aria-label', 'แก้ไข ' + slot.lesson_title + ' ' + heading.textContent);
        control.addEventListener('click', () => edit(slot));
      } else if (slot.booked_by_me) {
        const mode = modeLabels[slot.my_mode];
        add(item, 'p', t('คุณจองรอบนี้แล้ว') + (mode ? ' · ' + mode : '')).className = 'calendar-quota';
        if (Date.parse(slot.starts_at) > Date.now()) cancellationControl(item, slot);
      } else if (slot.can_book && !slot.day_booked_by_me && slot.day_count < 20) {
        const bookingForm = add(item, 'form', '');
        bookingForm.className = 'booking-mode-form';
        const label = add(bookingForm, 'label', t('รูปแบบการเรียน'));
        const mode = add(label, 'select', '');
        mode.required = true;
        mode.add(new Option(t('เลือก Onsite หรือ Online'), ''));
        for (const [value, text] of Object.entries(modeLabels)) mode.add(new Option(text, value));
        const control = add(bookingForm, 'button', t('จองที่นั่ง'));
        control.type = 'submit';
        bookingForm.addEventListener('submit', (event) => {
          event.preventDefault();
          book(slot, mode.value, control);
        });
      } else if (slot.day_booked_by_me) {
        add(item, 'p', t('คุณจองอีกช่วงของวันนี้แล้ว'));
      }
      if (user.role === 'admin' || slot.booked_by_me) {
        const exam = add(item, 'button', user.role === 'admin' ? 'จัดการข้อสอบของรอบ' : t('ข้อสอบ'));
        exam.type = 'button';
        exam.className = 'secondary calendar-exam';
        exam.addEventListener('click', () => openExam(slot));
      }
    }
  }

  function goTo(date) {
    selectedDay = visibleDay(date);
    month = firstOfMonth(date);
    if (!editing) form.elements.booking_date.value = dateText(new Date(selectedDay).toISOString());
    return load();
  }

  const frame = days.closest('.calendar-frame');
  let reveal = null;
  function endReveal() {
    if (!reveal) return;
    reveal.animation.cancel();
    reveal.layer.remove();
    reveal = null;
    frame.style.removeProperty('min-height');
    days.inert = false;
  }

  function navigateMonth(date) {
    const changed = firstOfMonth(date) !== month;
    if (changed && byId('calendar').querySelector('.calendar-heading').dataset.month === '12'
        && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const height = frame.getBoundingClientRect().height;
      endReveal();
      frame.style.minHeight = height + 'px';
      const layer = document.createElement('div');
      layer.className = 'calendar-scene-reveal';
      layer.setAttribute('aria-hidden', 'true');
      frame.append(layer);
      days.inert = true;
      const animation = layer.animate([
        { opacity: 0 }, { opacity: 1, offset: .12 },
        { opacity: 1, offset: .82 }, { opacity: 0 },
      ], { duration: 850, easing: 'linear' });
      reveal = { layer, animation };
      animation.onfinish = () => { if (reveal?.animation === animation) endReveal(); };
    }
    return goTo(date);
  }

  const today = () => Date.parse(localInput(Date.now()).slice(0, 10));
  byId('calendar-prev').addEventListener('click', () => navigateMonth(firstOfMonth(month, -1)));
  byId('calendar-next').addEventListener('click', () => navigateMonth(firstOfMonth(month, 1)));
  byId('calendar-today').addEventListener('click', () => navigateMonth(today()));
  reset.addEventListener('click', resetEditor);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (user?.role !== 'admin') return;
    const owner = user;
    const day = form.elements.booking_date.value.trim();
    const start = parseTime(day, form.elements.start_time.value.trim());
    const end = parseTime(day, form.elements.end_time.value.trim());
    const title = form.elements.lesson_title.value.trim();
    if (!(end > start) || !title) {
      status.textContent = 'กรุณากรอกวันที่ DD/MM/YYYY เวลา HH:MM:SS และระบุหัวข้อ โดยเวลาสิ้นสุดต้องอยู่หลังเวลาเริ่ม';
      return;
    }
    if (weekdayIndex(Date.parse(localInput(start).slice(0, 10))) >= 5) {
      status.textContent = 'กรุณาเลือกวันจันทร์ถึงวันศุกร์';
      return;
    }
    const values = {
      starts_at: new Date(start).toISOString(),
      ends_at: new Date(end).toISOString(),
      lesson_title: title,
      lesson_details: form.elements.lesson_details.value.trim(),
      is_open: form.elements.is_open.checked,
    };
    save.disabled = true;
    try {
      const table = db.from('calendar_slots');
      const { error } = editing
        ? await table.update(values).eq('id', editing).select('id').single()
        : await table.insert(values);
      if (user !== owner) return;
      if (error) {
        status.textContent = error.message === 'booked_day_cannot_change'
          ? 'รอบนี้มีผู้จองแล้ว จึงย้ายไปวันอื่นไม่ได้'
          : error.message === 'exam_already_open'
          ? 'ข้อสอบเปิดแล้ว จึงเปลี่ยนเวลาเริ่มของรอบไม่ได้'
          : error.code === '23P01'
          ? 'ช่วงเวลานี้ซ้อนกับช่วงเวลาที่เปิดอยู่ กรุณาเลือกเวลาใหม่'
          : 'บันทึกช่วงเวลาไม่สำเร็จ กรุณาลองใหม่';
        return;
      }
      resetEditor();
      editor.open = false;
      await goTo(Date.parse(localInput(start).slice(0, 10)));
      if (user === owner && !status.textContent) status.textContent = 'บันทึกช่วงเวลาแล้ว';
    } finally {
      save.disabled = false;
    }
  });

  return {
    refresh() { return goTo(selectedDay); },
    showFor(profile) {
      endReveal();
      user = profile;
      editor.hidden = profile?.role !== 'admin';
      editor.open = false;
      selectedDay = today();
      resetEditor();
      return goTo(selectedDay);
    },
  };
}
