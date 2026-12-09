const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const BANGKOK_OFFSET = 7 * HOUR;
const weekLabel = new Intl.DateTimeFormat('th-TH', { timeZone: 'UTC', dateStyle: 'medium' });
const dayLabel = new Intl.DateTimeFormat('th-TH', { timeZone: 'UTC', weekday: 'short' });
const byId = (id) => document.getElementById(id);

function startOfWeek(instant) {
  const local = new Date(instant + BANGKOK_OFFSET);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  return midnight - ((local.getUTCDay() + 6) % 7) * DAY;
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

export function createCalendar(db) {
  const form = byId('calendar-form');
  const editor = byId('calendar-editor');
  const days = byId('calendar-days');
  const save = byId('calendar-save');
  const reset = byId('calendar-reset');
  const status = byId('calendar-status');
  let user = null;
  let week = startOfWeek(Date.now());
  let editing = null;
  let request = 0;

  function resetEditor() {
    editing = null;
    form.reset();
    form.elements.booking_date.value = dateText(localInput(Date.now()));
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

  async function book(slot, control) {
    const owner = user;
    control.disabled = true;
    const { data, error } = await db.rpc('book_calendar_slot', { p_slot_id: slot.id });
    if (owner !== user) return;
    const message = {
      booked: 'จองที่นั่งสำเร็จ',
      already_booked: 'คุณจองรอบเรียนในวันนี้แล้ว',
      full: 'ที่นั่งของวันนี้เต็มแล้ว',
      closed: 'รอบนี้ปิดรับจองแล้ว',
      not_eligible: 'บัญชีนี้ยังไม่มีสิทธิ์จอง',
    };
    await load();
    if (owner === user) status.textContent = error
      ? 'จองไม่สำเร็จ กรุณาตรวจสถานะแล้วลองใหม่'
      : message[data] || 'ตรวจสถานะการจองไม่สำเร็จ';
  }

  async function load() {
    const version = ++request;
    const visibleWeek = week;
    days.replaceChildren();
    if (!user) return;
    byId('calendar-week').textContent = weekLabel.formatRange(week, week + 6 * DAY);
    status.textContent = 'กำลังโหลดช่วงเวลา…';
    const start = new Date(week - BANGKOK_OFFSET).toISOString();
    const end = new Date(week + 7 * DAY - BANGKOK_OFFSET).toISOString();
    const { data, error } = await db.rpc('calendar_booking_week', { p_start: start, p_end: end });
    if (version !== request) return;
    if (error) {
      status.textContent = 'โหลดปฏิทินไม่สำเร็จ กรุณาลองใหม่';
      return;
    }
    status.textContent = '';
    for (let index = 0; index < 7; index++) {
      const date = visibleWeek + index * DAY;
      const dateKey = new Date(date).toISOString().slice(0, 10);
      const day = add(days, 'section', '');
      const heading = add(day, 'h4', dayLabel.format(date) + ' ' + dateText(dateKey));
      const slots = data.filter(slot => localInput(slot.starts_at).startsWith(dateKey));
      if (!slots.length) add(day, 'p', '—').className = 'muted calendar-empty';
      const summary = slots[0];
      if (summary) {
        add(day, 'p', summary.day_count + '/20 จองแล้ว').className = 'calendar-quota';
        if (user.role === 'admin') {
          const names = add(day, 'details', '');
          names.className = 'calendar-roster';
          add(names, 'summary', 'รายชื่อผู้จอง');
          if (summary.day_names.length) {
            const roster = add(names, 'ol', '');
            for (const name of summary.day_names) add(roster, 'li', name);
          } else {
            add(names, 'p', 'ยังไม่มีผู้จอง').className = 'muted';
          }
        }
      }
      for (const slot of slots) {
        const item = add(day, 'article', '');
        const starts = localInput(slot.starts_at);
        const ends = localInput(slot.ends_at);
        const endLabel = starts.slice(0, 10) === ends.slice(0, 10)
          ? ends.slice(11)
          : dateText(ends) + ' ' + ends.slice(11);
        add(item, 'p', starts.slice(11) + '–' + endLabel).className = 'calendar-time';
        add(item, 'strong', slot.lesson_title);
        if (slot.lesson_details) add(item, 'p', slot.lesson_details).className = 'calendar-details';
        if (user.role === 'admin') {
          if (!slot.is_open) add(item, 'p', 'ปิดช่วงเวลา').className = 'muted';
          const control = add(item, 'button', 'แก้ไข');
          control.type = 'button';
          control.className = 'secondary calendar-edit';
          control.setAttribute('aria-label', 'แก้ไข ' + slot.lesson_title + ' ' + heading.textContent);
          control.addEventListener('click', () => edit(slot));
        } else if (slot.booked_by_me) {
          add(item, 'p', 'คุณจองรอบนี้แล้ว').className = 'calendar-quota';
        } else if (slot.can_book && !slot.day_booked_by_me && slot.day_count < 20) {
          const control = add(item, 'button', 'จองที่นั่ง');
          control.type = 'button';
          control.className = 'calendar-edit';
          control.addEventListener('click', () => book(slot, control));
        } else if (slot.day_booked_by_me) {
          add(item, 'p', 'คุณจองอีกช่วงของวันนี้แล้ว');
        }
      }
    }
  }

  function goTo(newWeek) {
    week = newWeek;
    return load();
  }

  byId('calendar-prev').addEventListener('click', () => goTo(week - 7 * DAY));
  byId('calendar-next').addEventListener('click', () => goTo(week + 7 * DAY));
  byId('calendar-today').addEventListener('click', () => goTo(startOfWeek(Date.now())));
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
          : error.code === '23P01'
          ? 'ช่วงเวลานี้ซ้อนกับช่วงเวลาที่เปิดอยู่ กรุณาเลือกเวลาใหม่'
          : 'บันทึกช่วงเวลาไม่สำเร็จ กรุณาลองใหม่';
        return;
      }
      resetEditor();
      editor.open = false;
      await goTo(startOfWeek(start));
      if (user === owner && !status.textContent) status.textContent = 'บันทึกช่วงเวลาแล้ว';
    } finally {
      save.disabled = false;
    }
  });

  return {
    showFor(profile) {
      user = profile;
      editor.hidden = profile?.role !== 'admin';
      editor.open = false;
      resetEditor();
      return goTo(startOfWeek(Date.now()));
    },
  };
}
