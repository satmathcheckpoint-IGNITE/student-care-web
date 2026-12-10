export function createOperations(db) {
  const root = document.getElementById('operations');
  const content = root.querySelector('.operation-content');
  const status = root.querySelector('[role="status"]');
  const time = new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const percent = new Intl.NumberFormat('th-TH', { style: 'percent', maximumFractionDigits: 1 });
  let version = 0;

  function add(parent, tag, text = '') {
    const element = document.createElement(tag);
    element.textContent = text;
    parent.append(element);
    return element;
  }

  function table(parent, caption, columns) {
    const container = add(parent, 'div');
    container.className = 'operation-table';
    const table = add(container, 'table');
    add(table, 'caption', caption);
    const header = add(add(table, 'thead'), 'tr');
    for (const column of columns) add(header, 'th', column).scope = 'col';
    return add(table, 'tbody');
  }

  function renderRound(round) {
    const section = add(content, 'section');
    section.className = 'operation-round';
    add(section, 'h3', round.title + ' · ' + time.formatRange(new Date(round.starts_at), new Date(round.ends_at)));
    if (round.owners.length) add(section, 'p', 'ผู้รับผิดชอบ · ' + round.owners.join(', '));
    add(section, 'p', round.exam_title ? 'ชุดข้อสอบ · ' + round.exam_title : 'รอบนี้ยังไม่ได้ผูกชุดข้อสอบ');
    const cohort = round.students.filter(student => student.before_cutoff && student.correct?.length);
    add(section, 'p', 'จอง ' + round.students.length + ' คน · ส่งก่อน 16:30 น. ' + cohort.length + ' คน');
    if (!round.students.length) return;

    const roster = table(section, 'รายชื่อนักเรียนที่จอง', ['นักเรียน', 'รูปแบบ', 'ส่งข้อสอบ', 'คะแนน', 'ข้อที่ผิด', 'รับทราบ']);
    for (const student of round.students) {
      const row = add(roster, 'tr');
      const wrong = student.correct?.flatMap((correct, i) => correct ? [] : [i + 1]);
      add(row, 'th', student.name).scope = 'row';
      add(row, 'td', { onsite: 'Onsite', online: 'Online' }[student.mode] || '—');
      add(row, 'td', student.submitted_at
        ? time.format(new Date(student.submitted_at)) + (student.before_cutoff ? '' : ' · หลังเวลาสรุป')
        : 'ยังไม่ส่ง');
      add(row, 'td', wrong ? (student.correct.length - wrong.length) + '/' + student.correct.length : '—');
      add(row, 'td', wrong ? wrong.length + ' ข้อ · ' + percent.format(wrong.length / student.correct.length)
        + (wrong.length ? ' (ข้อ ' + wrong.join(', ') + ')' : '') : '—');
      const action = add(row, 'td');
      if (!student.submitted_at) {
        action.textContent = '—';
      } else if (student.practice_numbers) {
        action.textContent = (student.practice_submitted_at ? 'ส่งแบบฝึกแล้ว' : 'มอบหมายแล้ว') +
          ' · ข้อ ' + student.practice_numbers.join(', ');
      } else if (student.acknowledged_at && !wrong?.length) {
        action.textContent = 'รับทราบแล้ว · ' + time.format(new Date(student.acknowledged_at));
      } else {
        if (wrong?.length && !round.practice_title) {
          action.textContent = 'กรุณาผูกชุดฝึกก่อน';
          continue;
        }
        if (wrong?.length) add(action, 'p', 'แบบฝึกข้อ ' + wrong.join(', ') + ' จากชุดเดิม');
        const button = add(action, 'button', 'รับทราบ');
        button.type = 'button';
        button.setAttribute('aria-label', 'รับทราบผลสอบของ ' + student.name);
        button.addEventListener('click', async () => {
          button.disabled = true;
          const { data, error } = await db.rpc('admin_acknowledge_and_assign_practice', { p_slot: round.id, p_student: student.id });
          if (!button.isConnected) return;
          if (['assigned', 'already_assigned', 'acknowledged'].includes(data)) {
            await load();
          } else {
            button.disabled = false;
            status.textContent = !error && ['unlinked', 'incomplete'].includes(data)
              ? 'ตรวจการผูกชุดฝึกและคู่ข้อก่อนมอบหมาย'
              : 'บันทึกรับทราบไม่สำเร็จ กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง';
          }
        });
      }
    }
if (!round.questions || !cohort.length) return;
    const summary = table(section, 'ข้อที่นักเรียนตอบผิดจากคำตอบที่ส่งก่อน 16:30 น.', ['ข้อ', 'ตอบผิด / ผู้ส่ง', 'ร้อยละ']);
    for (let i = 0; i < round.questions; i++) {
      const row = add(summary, 'tr');
      const wrong = cohort.filter(student => student.correct[i] === false).length;
      add(row, 'th', String(i + 1)).scope = 'row';
      add(row, 'td', wrong + '/' + cohort.length);
      add(row, 'td', percent.format(wrong / cohort.length));
    }
  }

  async function load() {
    const request = ++version;
    content.replaceChildren();
    status.textContent = 'กำลังโหลดข้อมูลวันนี้…';
    const { data, error } = await db.rpc('admin_operations_today');
    if (request !== version) return;
    if (error || !data) {
      status.textContent = 'โหลด Operation ไม่สำเร็จ กรุณาลองใหม่';
      return;
    }
    status.textContent = 'วันที่ ' + data.day.split('-').reverse().join('/') + ' · เวลาไทย';
    if (!data.rounds.length) add(content, 'p', 'วันนี้ไม่มีรอบเรียนในปฏิทิน');
    for (const round of data.rounds) renderRound(round);
  }

  root.querySelector('button').addEventListener('click', load);
  return { load, clear() { version++; content.replaceChildren(); status.textContent = ''; } };
}
