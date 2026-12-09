const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const BANGKOK_OFFSET = 7 * HOUR;
const weekLabel = new Intl.DateTimeFormat('th-TH', { timeZone: 'UTC', dateStyle: 'medium' });
const dayLabel = new Intl.DateTimeFormat('th-TH', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
const byId = (id) => document.getElementById(id);

function startOfWeek(instant) {
  const local = new Date(instant + BANGKOK_OFFSET);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  return midnight - ((local.getUTCDay() + 6) % 7) * DAY;
}

function localInput(instant) {
  return new Date(Date.parse(instant) + BANGKOK_OFFSET).toISOString().slice(0, 16);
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
    reset.hidden = true;
    byId('calendar-editor-title').textContent = 'เพิ่มช่วงเวลาว่าง';
  }

  function edit(slot) {
    editing = slot.id;
    form.elements.starts_at.value = localInput(slot.starts_at);
    form.elements.ends_at.value = localInput(slot.ends_at);
    form.elements.lesson_title.value = slot.lesson_title;
    form.elements.lesson_details.value = slot.lesson_details;
    form.elements.is_open.checked = slot.is_open;
    byId('calendar-editor-title').textContent = 'แก้ไขช่วงเวลา';
    reset.hidden = false;
    editor.open = true;
    form.elements.lesson_title.focus();
    editor.scrollIntoView({ block: 'nearest' });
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
    const { data, error } = await db.from('calendar_slots')
      .select('id,starts_at,ends_at,lesson_title,lesson_details,is_open')
      .gte('starts_at', start).lt('starts_at', end).order('starts_at');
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
      const heading = add(day, 'h4', dayLabel.format(date));
      const slots = data.filter(slot => localInput(slot.starts_at).startsWith(dateKey));
      if (!slots.length) add(day, 'p', '—').className = 'muted calendar-empty';
      for (const slot of slots) {
        const item = add(day, 'article', '');
        const starts = localInput(slot.starts_at);
        const ends = localInput(slot.ends_at);
        const endLabel = starts.slice(0, 10) === ends.slice(0, 10)
          ? ends.slice(11)
          : weekLabel.format(Date.parse(ends.slice(0, 10))) + ' ' + ends.slice(11);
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
    const start = Date.parse(form.elements.starts_at.value + ':00+07:00');
    const end = Date.parse(form.elements.ends_at.value + ':00+07:00');
    const title = form.elements.lesson_title.value.trim();
    if (!(end > start) || !title) {
      status.textContent = 'กรุณาระบุหัวข้อและเลือกเวลาสิ้นสุดหลังเวลาเริ่ม';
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
        status.textContent = error.code === '23P01'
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
