import { t, dateFormatter } from './student-language.js';
import { enhanceExamField, renderExamContent, validGridAnswer, validGridEntry } from './exam-content.js?v=16';

const byId = id => document.getElementById(id);
const labels = ['A', 'B', 'C', 'D'];
const thaiTime = dateFormatter({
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
  const reportRound = byId('report-round');
  const reportExam = byId('report-exam');
  const reportRows = byId('report-rows');
  const reportSummary = byId('report-summary');
  const reportMessage = byId('report-status');
  const refreshDashboard = byId('report-refresh');
  let reportRounds = [];
  let reportVersion = 0;
  const questions = byId('exam-questions');
  const nextQuestion = byId('exam-next-question');
  const previousQuestion = byId('exam-previous-question');
  const questionCount = byId('exam-question-count');
  const saveButton = author.querySelector('button[type="submit"]');
  const resetButton = byId('exam-new');
  const mode = byId('exam-author-mode');
  const message = byId('exam-list-status');
  let selectedExam = null;
  let loadVersion = 0;
  let user = null;
  let dialogRequest = 0;
  let stopAttempt = () => {};
  let draft = [];
  let authorIndex = 0;

  function updateQuestions() {
    authorIndex = Math.min(authorIndex, Math.max(0, draft.length - 1));
    draft.forEach((q, i) => {
      q.legend.textContent = t('ข้อ ') + (i + 1);
      q.remove.disabled = draft.length === 1;
      q.row.hidden = i !== authorIndex;
    });
    previousQuestion.disabled = authorIndex === 0;
    nextQuestion.disabled = authorIndex >= draft.length - 1 && (Boolean(selectedExam) || draft.length >= 50);
    questionCount.textContent = t('ข้อ ') + (authorIndex + 1) + t(' จาก ') + draft.length;
    draft[authorIndex]?.updatePreview();
  }

  function showAuthorQuestion(index) {
    authorIndex = index;
    updateQuestions();
  }
  function addQuestion() {
    const row = add(questions, 'fieldset');
    const legend = add(row, 'legend');
    const layout = add(row, 'div');
    layout.className = 'exam-edit-layout';
    const editor = add(layout, 'div');
    editor.className = 'exam-editor';
    const kind = control(editor, 'รูปแบบคำตอบ', 'select');
    selectOption(kind, 'เลือกตอบ A–D', 'choice');
    selectOption(kind, 'Grid-in (กรอกตัวเลข)', 'grid');
    const tags = control(editor, 'แท็กบทเรียน (คั่นด้วยจุลภาค)', 'input', 609);
    tags.required = false;
    tags.placeholder = 'Algebra, Quadratic Equations';
    const prompt = control(editor, 'โจทย์', 'textarea', 8000);
    prompt.rows = 9;
    prompt.placeholder = 'พิมพ์โจทย์ หรือใช้ปุ่มช่วยแทรกสมการ รูป และตาราง';
    const tools = [enhanceExamField(prompt, db, true)];
    const choices = labels.map(label => {
      const choice = control(editor, 'ตัวเลือก ' + label, 'textarea', 8000);
      choice.rows = 2;
      tools.push(enhanceExamField(choice, db));
      return choice;
    });
    const correct = control(editor, 'คำตอบที่ถูก', 'select');
    selectOption(correct, 'เลือกคำตอบ', '');
    labels.forEach((label, index) => selectOption(correct, label, String(index)));
    const remove = add(editor, 'button', 'เอาข้อนี้ออก');
    remove.type = 'button';
    remove.className = 'secondary';
    const grid = control(editor, 'เฉลย Grid-in', 'input', 32);
    grid.placeholder = 'เช่น -3, 0.5 หรือ 1/2';
    const preview = add(editor, 'button', 'ดูตัวอย่างแบบนักเรียน');
    preview.type = 'button';
    preview.className = 'secondary';
    const pane = add(layout, 'aside');
    pane.className = 'exam-preview';
    add(pane, 'h4', 'ตัวอย่างแบบนักเรียน');
    add(pane, 'p', 'เฉลยที่ไฮไลต์แสดงเฉพาะแอดมิน').className = 'muted';
    const output = add(pane, 'div');
    output.className = 'exam-attempt';
    const images = new Map();
    let updateTimer;
    const entry = { row, legend, kind, tags, prompt, choices, correct, grid, remove, refresh, updatePreview };
    function updatePreview() {
      const index = draft.indexOf(entry);
      if (index === -1 || row.hidden) return;
      output.replaceChildren();
      const question = readQuestion(entry);
      const key = question.kind === 'grid' ? grid.value.trim() : correct.value;
      showQuestion(output, question, index, draft.length, null, () => {}, { key, images });
    }
    editor.addEventListener('input', () => {
      clearTimeout(updateTimer);
      updateTimer = setTimeout(updatePreview, 120);
    });
    editor.addEventListener('change', updatePreview);
    function refresh() {
      const isGrid = kind.value === 'grid';
      choices.forEach((choice, index) => {
        choice.required = !isGrid;
        choice.parentElement.hidden = isGrid;
        tools[index + 1].hidden = isGrid || choice.readOnly;
      });
      correct.required = !isGrid;
      correct.parentElement.hidden = isGrid;
      grid.required = isGrid;
      grid.parentElement.hidden = !isGrid;
      tools[0].hidden = prompt.readOnly;
      updatePreview();
    }
    kind.addEventListener('change', refresh);
    refresh();
    preview.addEventListener('click', () => {
      if (dialog.open) return;
      body.replaceChildren();
      status.textContent = '';
      byId('exam-dialog-title').textContent = 'ตัวอย่างแบบนักเรียน';
      dialog.showModal();
      const example = add(body, 'div');
      example.className = 'exam-attempt';
      showQuestion(example, readQuestion(entry), draft.indexOf(entry), draft.length, null, () => {});
    });
    draft.push(entry);
    remove.addEventListener('click', () => {
      draft = draft.filter(question => question !== entry);
      clearTimeout(updateTimer);
      row.remove();
      updateQuestions();
    });
    updateQuestions();
  }

  function readQuestion(entry) {
    const kind = entry.kind.value;
    return {
      kind,
      tags: [...new Set(entry.tags.value.split(',').map(tag => tag.trim()).filter(Boolean))],
      prompt: entry.prompt.value.trim(),
      choices: kind === 'grid' ? [] : entry.choices.map(choice => choice.value.trim()),
      correct: kind === 'grid' ? entry.grid.value.trim() : Number(entry.correct.value),
    };
  }

  function showQuestion(parent, question, index, count, answer, onAnswer, preview = null) {
    const fieldset = add(parent, 'fieldset');
    const legend = add(fieldset, 'legend', t('ข้อ ') + (index + 1) + t(' จาก ') + count);
    legend.tabIndex = -1;
    const prompt = add(fieldset, 'div');
    prompt.className = 'exam-question-text';
    if (preview && !question.prompt) add(prompt, 'p', 'ยังไม่ได้พิมพ์โจทย์').className = 'muted';
    else renderExamContent(prompt, question.prompt, db, preview?.images);
    if (question.kind === 'grid') {
      const input = control(fieldset, t('คำตอบ Grid-in'), 'input', 6);
      input.required = false;
      input.value = answer ?? '';
      input.disabled = Boolean(preview);
      if (preview?.key) add(fieldset, 'p', 'เฉลย ' + preview.key).className = 'exam-preview-key';
      add(fieldset, 'small', t('กรอกได้ 5 อักขระ หรือ 6 ถ้ามีเครื่องหมายลบ สำหรับทศนิยมซ้ำให้กรอกเต็มช่อง โดยปัดหรือตัดที่หลักสุดท้าย'));
      input.addEventListener('input', () => onAnswer(input.value.trim() || null));
      return;
    }
    question.choices.forEach((choice, i) => {
      const label = add(fieldset, 'label');
      const radio = add(label, 'input');
      radio.type = 'radio';
      if (preview) radio.disabled = true;
      else radio.name = 'answer';
      if (preview?.key === String(i)) label.classList.add('exam-preview-key');
      radio.checked = answer === i;
      radio.addEventListener('change', () => onAnswer(i));
      const content = add(label, 'span', labels[i] + '. ');
      content.className = 'exam-choice-content';
      renderExamContent(content, choice, db, preview?.images);
    });
  }

  function resetDraft() {
    loadVersion++;
    selectedExam = null;
    mode.textContent = 'สร้างชุดข้อสอบ';
    saveButton.textContent = 'บันทึกชุดข้อสอบ';
    resetButton.hidden = true;
    authorIndex = 0;
    author.elements.title.readOnly = false;
    author.reset();
    questions.replaceChildren();
    draft = [];
    addQuestion();
  }

    async function linkPractice(source, sets, trigger) {
    const owner = user;
    trigger.disabled = true;
    const [mapping, rounds] = await Promise.all([
      db.rpc('admin_exam_practice_link', { p_source: source.id }),
      db.rpc('admin_exam_report_rounds'),
    ]);
    const link = mapping.data;
    if (owner !== user || !trigger.isConnected) return;
    trigger.disabled = false;
    if (mapping.error || rounds.error) {
      message.textContent = 'โหลดการผูกชุดฝึกไม่สำเร็จ กรุณาลองใหม่';
      return;
    }

    const picker = add(document.body, 'dialog');
    picker.className = 'exam-library exam-practice-picker';
    picker.setAttribute('aria-label', 'ผูกชุดฝึกแก้ข้อผิด');
    add(picker, 'h2', 'ผูกชุดฝึกแก้ข้อผิด');
    add(picker, 'p', 'ชุดต้นฉบับ · ' + source.title);
    const form = add(picker, 'form');
    const label = add(form, 'label', 'ชุดฝึก');
    const select = add(label, 'select');
    select.required = true;
    select.add(new Option('เลือกชุดฝึก', ''));
    const attached = new Set(rounds.data.map(round => round.exam_id));
    const eligible = sets.filter(set => set.id !== source.id &&
      set.question_count >= source.question_count && !attached.has(set.id));
    add(form, 'small', 'ชุดที่ผูกกับรอบในปฏิทินจะเลือกได้เมื่อถอดออกจากทุกรอบ');
    for (const set of eligible) select.add(new Option(set.title + ' · ' + set.question_count + t(' ข้อ'), set.id));
    const defaultCopy = eligible.filter(set => set.title === 'สำเนา ' + source.title);
    select.value = link?.practice_id || (defaultCopy.length === 1 ? defaultCopy[0].id : '');
    if (!select.value) select.value = '';
    const pairs = add(form, 'div');
    pairs.className = 'exam-practice-pairs';
    const feedback = add(form, 'p');
    feedback.setAttribute('role', 'status');
    const actions = add(form, 'div');
    actions.className = 'actions';
    if (link) {
      const unlink = add(actions, 'button', 'ยกเลิกการผูก');
      unlink.type = 'button';
      unlink.className = 'secondary exam-remove';
      unlink.addEventListener('click', async () => {
        if (!window.confirm('ยกเลิกการผูกชุดฝึกไหม')) return;
        const controls = [...form.querySelectorAll('button, select')];
        for (const control of controls) control.disabled = true;
        const result = await db.rpc('admin_unlink_exam_practice', { p_source: source.id });
        if (!picker.open || owner !== user) return;
        if (result.error || !result.data) {
          for (const control of controls) control.disabled = false;
          feedback.textContent = 'ยกเลิกการผูกไม่สำเร็จ กรุณาลองใหม่';
          return;
        }
        picker.close();
        await showSets();
        if (owner === user) message.textContent = 'ยกเลิกการผูกชุดฝึกแล้ว';
      });
    }
    const save = add(actions, 'button', 'บันทึกการผูก');
    save.type = 'submit';
    const cancel = add(actions, 'button', t('ปิด'));
    cancel.type = 'button';
    cancel.className = 'secondary';
    cancel.addEventListener('click', () => picker.close());
    picker.addEventListener('close', () => picker.remove(), { once: true });

    function renderPairs() {
      const target = eligible.find(set => set.id === select.value);
      pairs.replaceChildren();
      save.disabled = !target;
      if (!target) return;
      for (let i = 1; i <= source.question_count; i++) {
        const label = add(pairs, 'label', t('ข้อ ') + i + ' → ข้อในชุดฝึก');
        const choice = add(label, 'select');
        for (let n = 1; n <= target.question_count; n++) choice.add(new Option(t('ข้อ ') + n, String(n)));
        choice.value = String(target.id === link?.practice_id ? link.question_map[i - 1] : i);
      }
    }

    select.addEventListener('change', renderPairs);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (save.disabled || owner !== user) return;
      const map = Array.from(pairs.querySelectorAll('select'), field => Number(field.value));
      if (new Set(map).size !== map.length) {
        feedback.textContent = 'เลือกข้อในชุดฝึกให้ต่างกันในแต่ละคู่';
        return;
      }
      save.disabled = select.disabled = true;
      const result = await db.rpc('admin_save_exam_practice_link', {
        p_source: source.id, p_practice: select.value, p_map: map,
      });
      if (!picker.open || owner !== user) return;
      if (result.error || !result.data) {
        save.disabled = select.disabled = false;
        feedback.textContent = 'บันทึกการผูกไม่สำเร็จ ตรวจว่าชุดฝึกไม่ได้ผูกกับรอบในปฏิทินและคู่ข้อถูกต้อง';
        return;
      }
      picker.close();
      await showSets();
      if (owner !== user) return;
      message.textContent = 'บันทึกการผูกชุดฝึกแล้ว';
    });
    if (!eligible.length) feedback.textContent = 'ต้องมีชุดฝึกอีกชุดที่มีจำนวนข้อเพียงพอ';
    renderPairs();
    picker.showModal();
  }

  async function showSets() {
    if (user?.role !== 'admin') return;
    const owner = user;
    const list = byId('exam-list');
    const result = await db.rpc('admin_exam_sets_with_duration');
    if (owner !== user) return;
    list.replaceChildren();
    if (result.error) {
      message.textContent = 'โหลดชุดข้อสอบไม่สำเร็จ';
      return;
    }
    const sets = result.data;
    const links = await Promise.all(sets.map(exam => db.rpc('admin_exam_practice_link', { p_source: exam.id })));
    if (owner !== user) return;
    const byExamId = new Map(sets.map(exam => [exam.id, exam]));
    const targets = new Map();
    links.forEach(({ data }, i) => {
      if (byExamId.has(data?.practice_id)) targets.set(sets[i].id, byExamId.get(data.practice_id));
    });
    const children = new Set(Array.from(targets.values(), exam => exam.id));
    list.replaceChildren();
    message.textContent = links.some(link => link.error) ? 'โหลดการผูกชุดฝึกบางชุดไม่สำเร็จ'
      : sets.length ? '' : 'ยังไม่มีชุดข้อสอบ';
    for (const exam of sets) {
      if (children.has(exam.id) && !targets.has(exam.id)) continue;
      const group = add(list, 'li');
      renderRow(group, exam, false);
      if (targets.has(exam.id)) {
        const branch = add(group, 'ul');
        branch.className = 'exam-practice-branch';
        renderRow(add(branch, 'li'), targets.get(exam.id), true);
      }
    }

    function renderRow(parent, exam, linked) {
      const row = add(parent, 'div');
      row.className = 'exam-set-row';
      add(row, 'span', exam.title + ' · ' + exam.question_count + ' ข้อ · ' +
        (exam.duration_minutes ? exam.duration_minutes + t(' นาที ') : 'ยังไม่ได้กำหนดเวลา '));
      for (const [label, isCopy] of [['ดูโจทย์', false], ['ทำสำเนา', true]]) {
        if (linked && isCopy) continue;
        const button = add(row, 'button', label);
        button.type = 'button';
        button.className = 'secondary';
        button.setAttribute('aria-label', label + ' ' + exam.title);
        button.addEventListener('click', () => loadSet(exam, isCopy, button));
      }
            if (!linked) {
        const label = targets.has(exam.id) ? 'แก้ไขการผูกชุดฝึก' : 'ผูกชุดฝึกแก้ข้อผิด';
        const practice = add(row, 'button', label);
        practice.type = 'button';
        practice.className = 'secondary';
        practice.setAttribute('aria-label', label + ' ' + exam.title);
        practice.addEventListener('click', () => linkPractice(exam, sets, practice));
      }
const remove = add(row, 'button', 'ลบชุดข้อสอบ');
      remove.type = 'button';
      remove.className = 'secondary exam-remove';
      remove.setAttribute('aria-label', 'ลบชุดข้อสอบ ' + exam.title);
      remove.addEventListener('click', async () => {
        if (saveButton.disabled || !window.confirm('ลบชุด “' + exam.title + '” หรือไม่? ทุกคนที่กำลังทำชุดนี้จะส่งคำตอบต่อไม่ได้')) return;
        remove.disabled = true;
        const { data, error } = await db.rpc('admin_remove_exam_set', { p_exam_id: exam.id });
        if (owner !== user) return;
        if (error || data !== 'removed') {
          remove.disabled = false;
          message.textContent = 'ลบชุดข้อสอบไม่สำเร็จ';
          return;
        }
        loadVersion++;
        if (selectedExam?.id === exam.id) resetDraft();
        await showSets();
        if (owner === user) message.textContent = 'ลบชุดข้อสอบแล้ว';
      });
    }
  }

  function hasUnsavedChanges() {
    const minutes = author.elements.exam_minutes.value;
    if (selectedExam) return minutes !== String(selectedExam.duration_minutes ?? '');
    return Boolean(minutes || author.elements.title.value.trim() || draft.some(q =>
      q.prompt.value.trim() || q.tags.value.trim() || q.grid.value.trim() || q.kind.value === 'grid' || q.choices.some(c => c.value.trim()) || q.correct.value !== ''));
  }

  async function loadSet(exam, isCopy, button) {
    if (saveButton.disabled || (hasUnsavedChanges() && !window.confirm('ละทิ้งการแก้ไขที่ยังไม่ได้บันทึกหรือไม่?'))) return;
    const version = ++loadVersion;
    const owner = user;
    button.disabled = true;
    const { data, error } = await db.rpc('admin_exam_copy_source', { p_exam_id: exam.id });
    button.disabled = false;
    if (version !== loadVersion || owner !== user) return;
    if (error || !data) {
      message.textContent = 'โหลดชุดข้อสอบไม่สำเร็จ';
      return;
    }
    questions.replaceChildren();
    draft = [];
    for (const question of data) {
      addQuestion();
      const entry = draft.at(-1);
      entry.kind.value = question.kind === 'grid' ? 'grid' : 'choice';
      entry.kind.disabled = !isCopy;
      entry.tags.value = (question.tags || []).join(', ');
      entry.tags.readOnly = !isCopy;
      entry.grid.value = question.kind === 'grid' ? String(question.correct) : '';
      entry.grid.readOnly = !isCopy;
      entry.prompt.value = question.prompt;
      entry.prompt.readOnly = !isCopy;
      entry.choices.forEach((choice, index) => {
        choice.value = question.choices?.[index] ?? '';
        choice.readOnly = !isCopy;
      });
      entry.correct.value = String(question.correct);
      entry.correct.disabled = !isCopy;
      entry.remove.hidden = !isCopy;
      entry.refresh();
    }

    selectedExam = isCopy ? null : exam;
    const title = author.elements.title;
    title.value = isCopy ? ('สำเนา ' + exam.title).slice(0, title.maxLength) : exam.title;
    title.readOnly = !isCopy;
    author.elements.exam_minutes.value = exam.duration_minutes ?? '';
    mode.textContent = isCopy ? 'สร้างสำเนาชุดข้อสอบ' : 'ดูชุดข้อสอบ';
    showAuthorQuestion(0);
    resetButton.hidden = false;
    saveButton.textContent = isCopy ? 'บันทึกชุดข้อสอบ' : 'บันทึกเวลา';
    message.textContent = '';
    title.focus();
    if (isCopy) title.select();
  }

  resetButton.addEventListener('click', () => {
    if (saveButton.disabled || (hasUnsavedChanges() && !window.confirm('ละทิ้งการแก้ไขที่ยังไม่ได้บันทึกหรือไม่?'))) return;
    resetDraft();
    author.elements.title.focus();
  });

  previousQuestion.addEventListener('click', () => showAuthorQuestion(authorIndex - 1));
  nextQuestion.addEventListener('click', () => {
    if (authorIndex === draft.length - 1) {
      if (selectedExam || draft.length >= 50) return;
      addQuestion();
    }
    showAuthorQuestion(authorIndex + 1);
    draft[authorIndex].prompt.focus({ preventScroll: true });
  });
  author.addEventListener('submit', async event => {
    event.preventDefault();
    if (user?.role !== 'admin') return;
    const owner = user;
    const button = saveButton;
    const minutes = author.elements.exam_minutes;
    if (!minutes.reportValidity()) return;
    const value = minutes.value === '' ? null : minutes.valueAsNumber;
    if (selectedExam) {
      const exam = selectedExam;
      button.disabled = true;
      try {
        const { data, error } = await db.rpc('admin_set_exam_set_duration', { p_exam_id: exam.id, p_minutes: value });
        if (owner !== user) return;
        if (error || data !== 'saved') {
          message.textContent = 'บันทึกเวลาทำข้อสอบไม่สำเร็จ';
          return;
        }
        exam.duration_minutes = value;
        await showSets();
        if (owner === user && !message.textContent) message.textContent = 'บันทึกเวลาทำข้อสอบแล้ว';
      } finally {
        button.disabled = false;
      }
      return;
    }
    const title = author.elements.title.value.trim();
    const values = draft.map(readQuestion);
    if (!title) {
      message.textContent = 'กรุณากรอกชื่อชุดข้อสอบ';
      author.elements.title.focus();
      return;
    }
    for (const [index, q] of values.entries()) {
      const entry = draft[index];
      const invalid = !q.prompt ? entry.prompt
        : q.tags.length > 10 || q.tags.some(tag => tag.length > 60) ? entry.tags
        : q.kind === 'grid' ? (!validGridAnswer(q.correct) ? entry.grid : null)
        : entry.choices.find(choice => !choice.value.trim()) || (!entry.correct.value ? entry.correct : null);
      if (!invalid) continue;
      showAuthorQuestion(index);
      invalid.focus();
      message.textContent = invalid === entry.tags ? 'ใส่ได้ไม่เกิน 10 แท็กต่อข้อ และแท็กละไม่เกิน 60 ตัวอักษร'
        : invalid === entry.grid ? 'กรุณากรอกเฉลย Grid-in เป็นจำนวนเต็ม ทศนิยม หรือเศษส่วน'
        : 'กรุณากรอกโจทย์ ตัวเลือก และเฉลยให้ครบ';
      return;
    }
    button.disabled = true;
    try {
      const { error } = await db.rpc('admin_create_rich_exam', {
        p_title: title, p_questions: values, p_minutes: value,
      });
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

  function formatTime(ms) {
    if (ms == null) return t('ไม่มีข้อมูลเวลา');
    const seconds = Math.floor(ms / 1000);
    return Math.floor(seconds / 60) + t(' นาที ') + String(seconds % 60).padStart(2, '0') + t(' วินาที');
  }

  async function showTiming(slot, request, admin = false) {
    const summary = add(body, 'section');
    summary.className = 'exam-timing';
    add(summary, 'h3', t('สรุปเวลาทำข้อสอบ'));
    const note = add(summary, 'p', t('กำลังโหลด…'));
    const { data, error } = await db.rpc('slot_exam_timing', { p_slot_id: slot.id });
    if (request !== dialogRequest) return;
    if (error || !data) {
      note.textContent = t('โหลดสถิติเวลาไม่สำเร็จ');
      return;
    }
    note.textContent = data.average_ms ? '' : t('ค่าเฉลี่ยจะแสดงเมื่อรอบนี้ปิดรับคำตอบ');
    if (!note.textContent) note.remove();
    const table = add(summary, 'table');
    const header = add(add(table, 'thead'), 'tr');
    const columns = [t('ข้อ')];
    if (!admin) columns.push(t('เวลาที่คุณใช้'));
    columns.push(t('เฉลี่ยของคนที่ตอบถูก'));
    for (const column of columns) add(header, 'th', column).scope = 'col';
    const rows = add(table, 'tbody');
    for (let i = 0; i < data.count; i++) {
      const row = add(rows, 'tr');
      add(row, 'th', String(i + 1)).scope = 'row';
      if (!admin) add(row, 'td', formatTime(data.own_ms?.[i]));
      add(row, 'td', data.average_ms ? formatTime(data.average_ms[i]) : t('รอปิดรับคำตอบ'));
    }
  }

  function showStudent(slot, data, request) {
    const messages = {
      early: t('ข้อสอบจะเปิดตามเวลาที่แสดงด้านบน'),
      none: t('รอบนี้ยังไม่มีชุดข้อสอบ'),
      closed: t('ปิดรับคำตอบแล้ว'),
      expired: t('หมดเวลาทำข้อสอบแล้ว'),
      removed: t('ข้อสอบสิ้นสุดแล้ว เนื่องจากแอดมินลบชุดข้อสอบ'),
      submitted: t('ส่งคำตอบแล้ว'),
      denied: t('บัญชีนี้ไม่มีสิทธิ์เปิดข้อสอบของรอบนี้'),
    };
    if (data.title && data.status !== 'open') add(body, 'h3', data.title);
    if (data.opens_at && data.status !== 'open') add(body, 'p', t('เปิด ') + thaiTime().format(new Date(data.opens_at)) +
      t(' · ปิด ') + thaiTime().format(new Date(data.closes_at)) + t(' เวลาไทย'));
    if (data.status === 'ready') {
      status.textContent = t('มีเวลาทำข้อสอบ ') + data.duration_minutes + t(' นาที');
      add(body, 'p', t('เมื่อเริ่มแล้ว เวลาจะเดินต่อแม้ปิดหน้าข้อสอบหรือรีเฟรช'));
      const start = add(body, 'button', t('เริ่มทำข้อสอบ'));
      start.type = 'button';
      start.addEventListener('click', async () => {
        start.disabled = true;
        const result = await db.rpc('start_slot_exam', { p_slot_id: slot.id });
        if (request !== dialogRequest) return;
        if (result.error || !result.data || result.data.status === 'ready') {
          status.textContent = t('เริ่มทำข้อสอบไม่สำเร็จ กรุณาลองใหม่');
          start.disabled = false;
          return;
        }
        body.replaceChildren();
        status.textContent = '';
        showStudent(slot, result.data, request);
      });
      return;
    }
    if (data.status !== 'open') {
      status.textContent = messages[data.status] || t('เปิดข้อสอบไม่สำเร็จ');
      if (data.status === 'submitted') void showTiming(slot, request);
      return;
    }

    const count = data.questions.length;
    const storageKey = 'checkpoint-exam:' + user.id + ':' + slot.id;
    const closes = Date.parse(data.deadline || data.closes_at);
    const serverTime = Date.parse(data.server_now);
    const timeOffset = Number.isFinite(serverTime) ? serverTime - Date.now() : 0;
    const examNow = () => Date.now() + timeOffset;
    let saved;
    try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch { /* Storage is optional. */ }
    const answers = data.questions.map((question, i) => {
      const answer = saved?.answers?.[i];
      if (question.kind === 'grid') return typeof answer === 'string' ? answer.slice(0, 32) : null;
      return Number.isInteger(answer) && answer >= 0 && answer < 4 ? answer : null;
    });
    const elapsed = data.questions.map((_, i) =>
      Number.isInteger(saved?.elapsed?.[i]) && saved.elapsed[i] >= 0 && saved.elapsed[i] <= 86400000 ? saved.elapsed[i] : 0);
    let index = Number.isInteger(saved?.index) && saved.index >= 0 && saved.index < count ? saved.index : 0;
    let lastTick = performance.now();
    let pending = false;
    const form = add(body, 'form');
    form.className = 'exam-attempt';
    const toolbar = add(form, 'div');
        toolbar.className = 'exam-attempt-header';
    const overview = add(toolbar, 'div');
    add(overview, 'h3', data.title || t('ข้อสอบ'));
    const progressLabel = add(overview, 'p');
    const progress = add(overview, 'progress');
    progress.max = count;
    progress.value = 0;
    progress.setAttribute('aria-label', t('จำนวนข้อที่ตอบแล้ว'));
    const desmos = add(toolbar, 'a', 'Desmos ↗');
desmos.href = 'https://www.desmos.com/calculator';
    desmos.target = '_blank';
    desmos.rel = 'noopener noreferrer';
    const page = add(form, 'div');
    page.className = 'exam-active-question';
    const nav = add(form, 'nav');
    nav.className = 'exam-question-nav';
    nav.setAttribute('aria-label', t('เลือกข้อสอบ'));
    const footer = add(form, 'div');
    footer.className = 'exam-attempt-footer';

    function accountTime() {
      const now = performance.now();
      const untilClosed = Math.max(0, closes - examNow() + (now - lastTick));
      if (!pending) elapsed[index] += Math.round(Math.min(now - lastTick, untilClosed));
      lastTick = now;
    }

    function persist() {
      try { localStorage.setItem(storageKey, JSON.stringify({ index, answers, elapsed })); } catch { /* Storage is optional. */ }
    }

    function go(next) {
      accountTime();
      index = next;
      persist();
      render();
      page.querySelector('legend').focus();
    }

    function navButton(parent, label, next) {
      const button = add(parent, 'button', label);
      button.type = 'button';
      button.className = 'secondary';
      button.disabled = next < 0 || next >= count;
      button.addEventListener('click', () => go(next));
      return button;
    }

    function updateNav() {
      const completed = answers.filter(answer => answer !== null).length;
      progress.value = completed;
      progressLabel.textContent = t('ตอบแล้ว ') + completed + ' / ' + count + t(' ข้อ');
      nav.replaceChildren();
      answers.forEach((answer, i) => {
        const button = navButton(nav, String(i + 1), i);
        button.setAttribute('aria-label', t('ข้อ ') + (i + 1) + (answer === null ? t(' ยังไม่ตอบ') : t(' ตอบแล้ว')));
        if (i === index) button.setAttribute('aria-current', 'step');
        if (answer !== null) button.classList.add('answered');
      });
    }

    function render() {
      page.replaceChildren();
      showQuestion(page, data.questions[index], index, count, answers[index], answer => {
        answers[index] = answer;
        persist();
        updateNav();
      });
      updateNav();
      footer.replaceChildren();
      navButton(footer, t('← ก่อนหน้า'), index - 1);
      navButton(footer, t('ถัดไป →'), index + 1);
      add(footer, 'button', t('ส่งคำตอบ')).type = 'submit';
    }

    function checkpoint() {
      accountTime();
      persist();
    }

    function endRemoved() {
      stopAttempt();
      try { localStorage.removeItem(storageKey); } catch { /* Storage is optional. */ }
      form.remove();
      status.textContent = messages.removed;
    }

    let checkingRemoval = false;
    async function checkRemoval() {
      if (document.hidden || pending || checkingRemoval || request !== dialogRequest || !form.isConnected) return;
      checkingRemoval = true;
      try {
        const result = await db.rpc('slot_exam_was_removed', { p_slot_id: slot.id });
        if (!result.error && result.data === true && request === dialogRequest && form.isConnected && !pending) endRemoved();
      } catch {
        // A failed status check is retried on the next interval.
      } finally {
        checkingRemoval = false;
      }
    }

    render();
    const removalTimer = window.setInterval(() => void checkRemoval(), 3000);
    document.addEventListener('visibilitychange', checkRemoval);
    const timer = window.setInterval(() => {
      checkpoint();
      if (examNow() >= closes && !pending) {
        stopAttempt();
        form.remove();
        status.textContent = t('หมดเวลาส่งคำตอบแล้ว');
      }
    }, 1000);
    window.addEventListener('pagehide', checkpoint);
    stopAttempt = () => {
      window.clearInterval(timer);
      window.clearInterval(removalTimer);
      document.removeEventListener('visibilitychange', checkRemoval);
      window.removeEventListener('pagehide', checkpoint);
      checkpoint();
      stopAttempt = () => {};
    };

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (pending) return;
      const missing = answers.indexOf(null);
      if (missing !== -1) {
        go(missing);
        status.textContent = t('กรุณาตอบให้ครบทุกข้อก่อนส่ง');
        return;
      }
      const invalid = data.questions.findIndex((q, i) => q.kind === 'grid' && !validGridEntry(answers[i]));
      if (invalid !== -1) {
        go(invalid);
        status.textContent = t('ตรวจคำตอบ Grid-in ให้เป็นจำนวนเต็ม ทศนิยม หรือเศษส่วน ใช้ไม่เกิน 5 อักขระ หรือ 6 ถ้ามีเครื่องหมายลบ');
        return;
      }
      if (!window.confirm(t('ส่งคำตอบชุดนี้หรือไม่? เมื่อส่งแล้วจะแก้ไขคำตอบไม่ได้'))) return;
      checkpoint();
      pending = true;
      for (const field of form.querySelectorAll('button, input')) field.disabled = true;
      const { data: outcome, error } = await db.rpc('submit_timed_slot_exam', {
        p_slot_id: slot.id, p_answers: answers, p_elapsed_ms: elapsed,
      });
      if (request !== dialogRequest) return;
      if (outcome === 'removed') {
        endRemoved();
        return;
      }
      if (error || outcome !== 'submitted') {
        lastTick = performance.now();
        pending = false;
        render();
        status.textContent = outcome === 'closed' ? t('หมดเวลาส่งคำตอบแล้ว') : t('ส่งคำตอบไม่สำเร็จ กรุณาลองใหม่');
        return;
      }
      stopAttempt();
      try { localStorage.removeItem(storageKey); } catch { /* Storage is optional. */ }
      form.remove();
      status.textContent = t('ส่งคำตอบแล้ว');
      void showTiming(slot, request);
    });
  }

  function showSubmissions(container, data) {
    container.replaceChildren();
    if (!data.submissions.length) {
      add(container, 'p', 'ยังไม่มีผู้ส่งคำตอบ');
      return;
    }
    function answerLabel(answer, question) {
      if (answer == null) return '—';
      return question.kind === 'grid' ? String(answer) : labels[Number(answer)] || '—';
    }
    for (const record of data.submissions) {
      const detail = add(container, 'details');
      detail.className = 'exam-submission';
      add(detail, 'summary', record.name + ' · ' + record.score + '/' + data.questions.length + t(' คะแนน'));
      if (record.submitted_at) add(detail, 'p', 'ส่ง ' + thaiTime().format(new Date(record.submitted_at)) + t(' เวลาไทย'));
      const wrapper = add(detail, 'div');
      wrapper.className = 'exam-timing';
      const table = add(wrapper, 'table');
      const header = add(add(table, 'thead'), 'tr');
      for (const label of [t('ข้อ'), 'คำตอบที่ส่ง', 'เฉลย', 'ผลตรวจ', 'เวลาที่ใช้']) {
        add(header, 'th', label).scope = 'col';
      }
      const rows = add(table, 'tbody');
      data.questions.forEach((question, i) => {
        const row = add(rows, 'tr');
        add(row, 'th', String(i + 1)).scope = 'row';
        add(row, 'td', answerLabel(record.answers[i], question));
        add(row, 'td', answerLabel(question.correct, question));
        add(row, 'td', record.correct_by_question?.[i] == null ? '—'
          : record.correct_by_question[i] ? 'ถูก' : 'ผิด');
        add(row, 'td', formatTime(record.elapsed_ms?.[i]));
      });
    }
  }

  function reportRoundLabel(round) {
    return thaiTime().format(new Date(round.starts_at)) + ' · ' + round.lesson_title;
  }

  function renderReports() {
    const rows = reportRounds.filter(round =>
      (!reportRound.value || reportRound.value === round.slot_id)
      && (!reportExam.value || reportExam.value === round.exam_id));
    reportRows.replaceChildren();
    const submitted = rows.reduce((total, round) => total + round.submission_count, 0);
    reportSummary.textContent = rows.length + ' รอบ · ส่งข้อสอบแล้ว ' + submitted + ' รายการ';
    reportMessage.textContent = rows.length ? '' : 'ไม่พบรอบที่ตรงกับตัวกรอง';
    for (const round of rows) {
      const row = add(reportRows, 'tr');
      add(row, 'th', reportRoundLabel(round)).scope = 'row';
      add(row, 'td', round.exam_title + (round.archived ? ' (ลบแล้ว)' : ''));
      add(row, 'td', String(round.submission_count));
      const view = add(add(row, 'td'), 'button', 'ดูผลสอบ');
      view.type = 'button';
      view.className = 'secondary';
      view.setAttribute('aria-label', 'ดูผลสอบ ' + reportRoundLabel(round));
      view.addEventListener('click', () => void openReport(round));
    }
  }

  async function showReports() {
    if (user?.role !== 'admin') return;
    const owner = user;
    const version = ++reportVersion;
    refreshDashboard.disabled = true;
    reportMessage.textContent = 'กำลังโหลดผลสอบ…';
    const { data, error } = await db.rpc('admin_exam_report_rounds');
    if (owner !== user || version !== reportVersion) return;
    refreshDashboard.disabled = false;
    if (error || !Array.isArray(data)) {
      reportMessage.textContent = 'โหลดผลสอบรวมไม่สำเร็จ กรุณาลองใหม่';
      return;
    }
    reportRounds = data;
    const selectedRound = reportRound.value;
    const selectedExam = reportExam.value;
    reportRound.replaceChildren();
    reportExam.replaceChildren();
    selectOption(reportRound, 'ทุกรอบ', '');
    selectOption(reportExam, 'ทุกชุดข้อสอบ', '');
    const sets = new Map();
    for (const round of reportRounds) {
      selectOption(reportRound, reportRoundLabel(round), round.slot_id);
      sets.set(round.exam_id, round.exam_title + (round.archived ? ' (ลบแล้ว)' : ''));
    }
    for (const [id, title] of sets) selectOption(reportExam, title, id);
    reportRound.value = reportRounds.some(round => round.slot_id === selectedRound) ? selectedRound : '';
    reportExam.value = sets.has(selectedExam) ? selectedExam : '';
    renderReports();
  }

  async function openReport(round) {
    if (user?.role !== 'admin') return;
    const request = ++dialogRequest;
    body.replaceChildren();
    byId('exam-dialog-title').textContent = 'ผลสอบรายรอบ';
    status.textContent = t('กำลังโหลด…');
    dialog.showModal();
    const { data, error } = await db.rpc('slot_exam', { p_slot_id: round.slot_id });
    if (request !== dialogRequest) return;
    if (error || data?.status !== 'admin') {
      status.textContent = 'โหลดผลสอบไม่สำเร็จ กรุณาลองใหม่';
      return;
    }
    status.textContent = '';
    add(body, 'h3', reportRoundLabel(round));
    add(body, 'p', data.exam_title || round.exam_title);
    showReportPanel(round.slot_id, data, request);
  }

  reportRound.addEventListener('change', renderReports);
  reportExam.addEventListener('change', renderReports);
  refreshDashboard.addEventListener('click', () => void showReports());

  async function calendarExamSets() {
    const result = await db.rpc('admin_exam_sets_with_duration');
    if (result.error) return result;
    const links = await Promise.all(result.data.map(exam =>
      db.rpc('admin_exam_practice_link', { p_source: exam.id })));
    const failed = links.find(link => link.error);
    if (failed) return failed;
    const practiceIds = new Set(links.map(link => link.data?.practice_id));
    return { data: result.data.filter(exam => !practiceIds.has(exam.id)) };
  }

  function showAdmin(slot, data, sets, request) {
    add(body, 'p', 'ข้อสอบเปิด ' + thaiTime().format(new Date(data.opens_at)) + t(' เวลาไทย'));
    const form = add(body, 'form');
    const picker = control(form, 'ชุดข้อสอบของรอบนี้', 'select');
    picker.required = false;
    selectOption(picker, 'ไม่มีชุดข้อสอบ', '');
    for (const exam of sets) selectOption(picker, exam.title, exam.id);
    if (data.exam_id && !sets.some(exam => exam.id === data.exam_id)) {
      const suffix = data.archived ? ' (ลบแล้ว)' : ' (ชุดฝึกที่ผูกกับรอบไว้แล้ว)';
      const current = new Option((data.exam_title || 'ชุดข้อสอบ') + suffix, data.exam_id);
      current.disabled = true;
      picker.add(current);
    }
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
        : result === 'locked' ? 'ข้อสอบเปิดแล้ว จึงเปลี่ยนชุดไม่ได้'
        : result === 'practice_only' ? 'ชุดนี้กำลังใช้เป็นชุดฝึก กรุณาเลือกชุดอื่น' : 'บันทึกไม่สำเร็จ';
    });
    const duration = add(form, 'p');
    function describeDuration() {
      const selected = sets.find(exam => exam.id === picker.value);
      duration.textContent = !selected ? '' : selected.duration_minutes
        ? 'เวลาตามชุดข้อสอบ ' + selected.duration_minutes + t(' นาที')
        : 'ชุดนี้ใช้เวลาได้จนถึงเวลาเริ่มเรียน';
    }
    picker.addEventListener('change', describeDuration);
    describeDuration();
    if (data.exam_id) void showTiming(slot, request, true);
    showReportPanel(slot.id, data, request);
  }

  function showReportPanel(slotId, data, request) {
    add(body, 'h3', 'ผลสอบรายคน');
    const refreshResults = add(body, 'button', 'อัปเดตรายการคำตอบ');
    refreshResults.type = 'button';
    refreshResults.className = 'secondary';
    const results = add(body, 'div');
    showSubmissions(results, data);
    refreshResults.addEventListener('click', async () => {
      refreshResults.disabled = true;
      const { data: report, error } = await db.rpc('slot_exam', { p_slot_id: slotId });
      if (request !== dialogRequest) return;
      refreshResults.disabled = false;
      if (error || report?.status !== 'admin') {
        status.textContent = 'โหลดผลสอบไม่สำเร็จ กรุณาลองใหม่';
        return;
      }
      showSubmissions(results, report);
      status.textContent = 'อัปเดตรายการคำตอบแล้ว';
    });
  }

    let practiceVersion = 0;

  function setPracticeCount(count) {
    for (const id of ['practice-badge', 'booking-badge']) {
      const badge = byId(id);
      badge.hidden = !(count > 0);
      badge.textContent = count > 0 ? String(count) : '';
      badge.setAttribute('aria-label', count + t(' งานที่ยังไม่ได้ส่ง'));
    }
  }

  async function showPractice() {
    if (user?.role !== 'student' || !user.practice) return;
    const request = ++practiceVersion;
    const list = byId('practice-list');
    const notice = byId('practice-status');
    list.replaceChildren();
    notice.textContent = t('กำลังโหลดแบบฝึก…');
    const { data, error } = await db.rpc('my_exam_practice');
    if (request !== practiceVersion) return;
    notice.textContent = error ? t('โหลดแบบฝึกไม่สำเร็จ กรุณาเปิดแท็บอีกครั้ง')
      : data.length ? '' : t('ยังไม่มีแบบฝึกที่ได้รับมอบหมาย');
    if (error) return;
    setPracticeCount(data.filter(task => !task.submitted_at).length);
    for (const task of data) {
      const card = add(list, 'article');
      card.className = 'operation-round';
      add(card, 'h3', task.practice_title);
      add(card, 'p', t('ข้อเดิมที่ฝึกแก้ · ') + task.source_numbers.join(', '));
      if (task.submitted_at) {
        add(card, 'p', t('ส่งแล้ว · ') + task.score + '/' + task.source_numbers.length + t(' คะแนน'));
      } else {
        const start = add(card, 'button', t('เปิดแบบฝึก'));
        start.type = 'button';
        start.addEventListener('click', () => openPractice(task));
      }
    }
  }

  function openPractice(task) {
    const request = ++dialogRequest;
    stopAttempt();
    const title = byId('exam-dialog-title');
    title.textContent = t('แบบฝึกแก้ข้อผิด');
    status.textContent = '';
    body.replaceChildren();
    add(body, 'h3', task.practice_title);
    const form = add(body, 'form');
    form.className = 'exam-attempt';
    const page = add(form, 'div');
    page.className = 'exam-active-question';
    const footer = add(form, 'div');
    footer.className = 'exam-attempt-footer';
    const answers = task.questions.map(() => null);
    let index = 0;
    let submitting = false;

    function render() {
      page.replaceChildren();
      footer.replaceChildren();
      const count = task.questions.length;
      add(page, 'p', t('อ้างอิงข้อ ') + task.source_numbers[index] + t(' ของชุดเดิม')).className = 'muted';
      showQuestion(page, task.questions[index], index, count, answers[index], answer => { answers[index] = answer; });
      for (const [text, next] of [[t('← ก่อนหน้า'), index - 1], [t('ถัดไป →'), index + 1]]) {
        const button = add(footer, 'button', text);
        button.type = 'button';
        button.className = 'secondary';
        button.disabled = next < 0 || next >= count;
        button.addEventListener('click', () => {
          status.textContent = '';
          index = next;
          render();
          page.querySelector('legend').focus();
        });
      }
      add(footer, 'button', t('ส่งแบบฝึก')).type = 'submit';
    }

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submitting) return;
      const missing = answers.findIndex((answer, i) => answer === null ||
        (task.questions[i].kind === 'grid' && !validGridEntry(answer)));
      if (missing !== -1) {
        index = missing;
        render();
        status.textContent = t('กรุณาตอบให้ครบและตรวจรูปแบบคำตอบ');
        page.querySelector('legend').focus();
        return;
      }
      if (!window.confirm(t('ส่งแบบฝึกชุดนี้หรือไม่?'))) return;
      submitting = true;
      for (const control of form.querySelectorAll('button, input')) control.disabled = true;
      const { data, error } = await db.rpc('submit_exam_practice', { p_slot: task.slot_id, p_answers: answers });
      if (request !== dialogRequest) return;
      if (error || data !== 'submitted') {
        submitting = false;
        render();
        status.textContent = t('ส่งแบบฝึกไม่สำเร็จ กรุณาลองใหม่');
        return;
      }
      form.remove();
      status.textContent = t('ส่งแบบฝึกแล้ว');
      void showPractice();
    });

    render();
    dialog.showModal();
  }

dialog.addEventListener('close', () => {
    stopAttempt();
    dialogRequest++;
    byId('exam-dialog-title').textContent = t('ข้อสอบ');
    body.replaceChildren();
  });

  return {
    showSets,
    showReports,
    showPractice,
    setPracticeCount,
    setUser(profile) {
      user = profile;
      practiceVersion++;
      setPracticeCount(0);
      byId('practice-list').replaceChildren();
      byId('practice-status').textContent = '';
      if (dialog.open) dialog.close();
      if (!profile) {
        resetDraft();
        reportVersion++;
        reportRounds = [];
        reportRows.replaceChildren();
        reportRound.replaceChildren();
        reportExam.replaceChildren();
        reportSummary.textContent = '';
        reportMessage.textContent = '';
      }
    },
    async open(slot) {
      if (!user?.booking) return;
      stopAttempt();
      const request = ++dialogRequest;
      const admin = user.role === 'admin';
      body.replaceChildren();
      status.textContent = t('กำลังโหลด…');
      byId('exam-dialog-title').textContent = admin ? 'ผูกชุดข้อสอบกับรอบ' : t('ข้อสอบ');
      if (!dialog.open) dialog.showModal();
      const [exam, sets] = await Promise.all([
        db.rpc('slot_exam', { p_slot_id: slot.id }),
        admin ? calendarExamSets() : Promise.resolve({ data: [] }),
      ]);
      if (request !== dialogRequest) return;
      if (exam.error || sets.error) {
        status.textContent = t('โหลดข้อสอบไม่สำเร็จ กรุณาลองใหม่');
        return;
      }
      status.textContent = '';
      if (admin && exam.data.status === 'admin') showAdmin(slot, exam.data, sets.data, request);
      else showStudent(slot, exam.data, request);
    },
  };
}
