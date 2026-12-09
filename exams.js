const byId = id => document.getElementById(id);
const labels = ['A', 'B', 'C', 'D'];
const thaiTime = new Intl.DateTimeFormat('th-TH-u-ca-gregory', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok',
});

function add(parent, tag, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}

function control(parent, label, tag, max) {
  const field = add(add(parent, 'label', label), tag);
  field.required = true;
  if (max) field.maxLength = max;
  return field;
}

function selectOption(select, label, value) {
  select.add(new Option(label, value));
}

export function createExams(db) {
  const dialog = byId('exam-dialog');
  const body = byId('exam-dialog-body');
  const status = byId('exam-dialog-status');
  const author = byId('exam-author');
  const questions = byId('exam-questions');
  const addButton = byId('exam-add-question');
  let user = null;
  let dialogRequest = 0;
  let draft = [];

  function updateQuestions() {
    draft.forEach((q, i) => {
      q.legend.textContent = 'ข้อ ' + (i + 1);
      q.remove.disabled = draft.length === 1;
    });
    addButton.disabled = draft.length >= 50;
  }

  function addQuestion() {
    const row = add(questions, 'fieldset');
    const legend = add(row, 'legend');
    const prompt = control(row, 'โจทย์', 'textarea', 2000);
    const choices = labels.map(label => control(row, 'ตัวเลือก ' + label, 'input', 500));
    const correct = control(row, 'คำตอบที่ถูก', 'select');
    selectOption(correct, 'เลือกคำตอบ', '');
    labels.forEach((label, index) => selectOption(correct, label, String(index)));
    const remove = add(row, 'button', 'เอาข้อนี้ออก');
    remove.type = 'button';
    remove.className = 'secondary';
    const entry = { legend, prompt, choices, correct, remove };
    draft.push(entry);
    remove.addEventListener('click', () => {
      draft = draft.filter(question => question !== entry);
      row.remove();
      updateQuestions();
    });
    updateQuestions();
  }

  function resetDraft() {
    author.reset();
    questions.replaceChildren();
    draft = [];
    addQuestion();
  }

  async function showSets() {
    if (user?.role !== 'admin') return;
    const owner = user;
    const list = byId('exam-list');
    const message = byId('exam-list-status');
    const result = await db.rpc('admin_exam_sets');
    if (owner !== user) return;
    list.replaceChildren();
    if (result.error) {
      message.textContent = 'โหลดชุดข้อสอบไม่สำเร็จ';
      return;
    }
    message.textContent = result.data.length ? '' : 'ยังไม่มีชุดข้อสอบ';
    for (const exam of result.data) {
      const row = add(list, 'li');
      add(row, 'span', exam.title + ' · ' + exam.question_count + ' ข้อ ');
      const copy = add(row, 'button', 'ทำสำเนา');
      copy.type = 'button';
      copy.className = 'secondary';
      copy.setAttribute('aria-label', 'ทำสำเนา ' + exam.title);
      copy.addEventListener('click', async () => {
        const hasDraft = author.elements.title.value.trim() || draft.some(q =>
          q.prompt.value.trim() || q.choices.some(c => c.value.trim()) || q.correct.value !== '');
        if (hasDraft && !window.confirm('แทนที่แบบร่างที่ยังไม่ได้บันทึกด้วยสำเนาชุดนี้หรือไม่?')) return;
        copy.disabled = true;
        const { data, error } = await db.rpc('admin_exam_copy_source', { p_exam_id: exam.id });
        copy.disabled = false;
        if (owner !== user) return;
        if (error || !data) {
          message.textContent = 'โหลดชุดข้อสอบสำหรับทำสำเนาไม่สำเร็จ';
          return;
        }
        author.reset();
        questions.replaceChildren();
        draft = [];
        for (const question of data) {
          addQuestion();
          const entry = draft.at(-1);
          entry.prompt.value = question.prompt;
          entry.choices.forEach((choice, index) => { choice.value = question.choices[index]; });
          entry.correct.value = String(question.correct);
        }
        const title = author.elements.title;
        const prefix = 'สำเนา ';
        title.value = prefix + exam.title.slice(0, title.maxLength - prefix.length);
        message.textContent = 'แก้ไขสำเนาแล้วกดบันทึกชุดข้อสอบ';
        title.focus();
        title.select();
      });
    }
  }

  addButton.addEventListener('click', addQuestion);
  author.addEventListener('submit', async event => {
    event.preventDefault();
    if (user?.role !== 'admin') return;
    const owner = user;
    const button = author.querySelector('button[type="submit"]');
    const message = byId('exam-list-status');
    const title = author.elements.title.value.trim();
    const values = draft.map(q => ({
      prompt: q.prompt.value.trim(), choices: q.choices.map(c => c.value.trim()), correct: Number(q.correct.value),
    }));
    if (!title || values.some(q => !q.prompt || q.choices.some(c => !c))) {
      message.textContent = 'กรุณากรอกชื่อชุด โจทย์ และตัวเลือกให้ครบ';
      return;
    }
    button.disabled = true;
    try {
      const { error } = await db.rpc('admin_create_exam', { p_title: title, p_questions: values });
      if (owner !== user) return;
      if (error) {
        message.textContent = 'บันทึกชุดข้อสอบไม่สำเร็จ';
        return;
      }
      resetDraft();
      await showSets();
      if (owner === user && !message.textContent) message.textContent = 'บันทึกชุดข้อสอบแล้ว';
    } finally {
      button.disabled = false;
    }
  });
  resetDraft();

  function showStudent(slot, data, request) {
    const messages = {
      early: 'ข้อสอบจะเปิดตามเวลาที่แสดงด้านบน',
      none: 'รอบนี้ยังไม่มีชุดข้อสอบ',
      closed: 'ปิดรับคำตอบแล้ว',
      submitted: 'ส่งคำตอบแล้ว',
      denied: 'บัญชีนี้ไม่มีสิทธิ์เปิดข้อสอบของรอบนี้',
    };
    if (data.title) add(body, 'h3', data.title);
    if (data.opens_at) add(body, 'p', 'เปิด ' + thaiTime.format(new Date(data.opens_at)) +
      ' · ปิด ' + thaiTime.format(new Date(data.closes_at)) + ' เวลาไทย');
    if (data.status !== 'open') {
      status.textContent = messages[data.status] || 'เปิดข้อสอบไม่สำเร็จ';
      return;
    }
    const form = add(body, 'form');
    form.className = 'exam-attempt';
    data.questions.forEach((question, i) => {
      const fieldset = add(form, 'fieldset');
      add(fieldset, 'legend', (i + 1) + '. ' + question.prompt);
      question.choices.forEach((choice, j) => {
        const label = add(fieldset, 'label');
        const radio = add(label, 'input');
        radio.type = 'radio';
        radio.name = 'question-' + i;
        radio.value = String(j);
        radio.required = true;
        add(label, 'span', labels[j] + '. ' + choice);
      });
    });
    const submit = add(form, 'button', 'ส่งคำตอบ');
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const answers = new FormData(form);
      submit.disabled = true;
      const { data: outcome, error } = await db.rpc('submit_slot_exam', {
        p_slot_id: slot.id, p_answers: data.questions.map((_, i) => Number(answers.get('question-' + i))),
      });
      if (request !== dialogRequest) return;
      submit.disabled = false;
      if (error || outcome !== 'submitted') {
        status.textContent = outcome === 'closed' ? 'หมดเวลาส่งคำตอบแล้ว' : 'ส่งคำตอบไม่สำเร็จ';
        return;
      }
      form.remove();
      status.textContent = 'ส่งคำตอบแล้ว';
    });
  }

  function showAdmin(slot, data, sets, request) {
    add(body, 'p', 'ข้อสอบเปิด ' + thaiTime.format(new Date(data.opens_at)) + ' เวลาไทย');
    const form = add(body, 'form');
    const picker = control(form, 'ชุดข้อสอบของรอบนี้', 'select');
    picker.required = false;
    selectOption(picker, 'ไม่มีชุดข้อสอบ', '');
    for (const exam of sets) selectOption(picker, exam.title, exam.id);
    picker.value = data.exam_id || '';
    const button = add(form, 'button', 'บันทึกการผูกชุดข้อสอบ');
    form.addEventListener('submit', async event => {
      event.preventDefault();
      button.disabled = true;
      const { data: result, error } = await db.rpc('admin_attach_exam', {
        p_slot_id: slot.id, p_exam_id: picker.value || null,
      });
      if (request !== dialogRequest) return;
      button.disabled = false;
      status.textContent = !error && result === 'saved' ? 'บันทึกแล้ว'
        : result === 'locked' ? 'ข้อสอบเปิดแล้ว จึงเปลี่ยนชุดไม่ได้' : 'บันทึกไม่สำเร็จ';
    });
    add(body, 'h3', 'คำตอบที่ส่งแล้ว');
    if (!data.submissions.length) add(body, 'p', 'ยังไม่มีผู้ส่งคำตอบ');
    for (const record of data.submissions) {
      const row = add(body, 'details');
      const points = record.answers.filter((answer, index) => answer === data.questions[index].correct).length;
      add(row, 'summary', record.name + ' · ' + points + '/' + record.answers.length);
      add(row, 'p', record.answers.map((answer, index) => (index + 1) + '. ' + labels[answer]).join(' · '));
    }
  }

  dialog.addEventListener('close', () => {
    dialogRequest++;
    body.replaceChildren();
  });

  return {
    showSets,
    setUser(profile) {
      user = profile;
      if (dialog.open) dialog.close();
      if (!profile) resetDraft();
    },
    async open(slot) {
      if (!user?.booking) return;
      const request = ++dialogRequest;
      const admin = user.role === 'admin';
      body.replaceChildren();
      status.textContent = 'กำลังโหลด…';
      byId('exam-dialog-title').textContent = admin ? 'ผูกชุดข้อสอบกับรอบ' : 'ข้อสอบ';
      if (!dialog.open) dialog.showModal();
      const [exam, sets] = await Promise.all([
        db.rpc('slot_exam', { p_slot_id: slot.id }),
        admin ? db.rpc('admin_exam_sets') : Promise.resolve({ data: [] }),
      ]);
      if (request !== dialogRequest) return;
      if (exam.error || sets.error) {
        status.textContent = 'โหลดข้อสอบไม่สำเร็จ กรุณาลองใหม่';
        return;
      }
      status.textContent = '';
      if (admin && exam.data.status === 'admin') showAdmin(slot, exam.data, sets.data, request);
      else showStudent(slot, exam.data, request);
    },
  };
}
