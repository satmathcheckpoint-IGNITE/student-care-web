import { projectUrl, publishableKey } from './config.js';

const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];
const maxSourceBytes = 20 * 1024 * 1024;
const maxUploadBytes = 5 * 1024 * 1024;
const maxImageSide = 1600;
const imageToken = /\[\[image:([0-9a-f-]{36}\.(?:png|jpg|webp))\|([^\]\n]*)\]\](?:\[\[size:(35|50|75|100)\]\])?/g;

const mathGroups = [
  ['โครงสร้าง', [
    ['เศษส่วน', '\\frac{a}{b}'], ['เลขยกกำลัง', 'x^{2}'], ['ตัวห้อย', 'x_{1}'],
    ['รากที่สอง', '\\sqrt{x}'], ['รากลำดับ n', '\\sqrt[n]{x}'], ['ค่าสัมบูรณ์', '\\lvert x\\rvert'],
    ['วงเล็บ', '\\left(x\\right)'], ['ค่าเฉลี่ย', '\\overline{x}'],
  ]],
  ['เครื่องหมาย', [
    ['คูณ', '\\times'], ['หาร', '\\div'], ['บวกลบ', '\\pm'], ['ไม่เท่ากับ', '\\ne'],
    ['น้อยกว่าหรือเท่ากับ', '\\le'], ['มากกว่าหรือเท่ากับ', '\\ge'], ['ประมาณ', '\\approx'],
    ['จุดคูณ', '\\cdot'], ['องศา', '^{\\circ}'], ['เปอร์เซ็นต์', '\\%'],
  ]],
  ['เรขาคณิต', [
    ['พาย', '\\pi'], ['ทีตา', '\\theta'], ['มุม', '\\angle'], ['สามเหลี่ยม', '\\triangle'],
    ['ขนาน', '\\parallel'], ['ตั้งฉาก', '\\perp'], ['เส้นตรงระหว่างจุด', '\\overline{AB}'],
  ]],
  ['ฟังก์ชัน', [
    ['ฟังก์ชัน', 'f(x)'], ['ไซน์', '\\sin(x)'], ['โคไซน์', '\\cos(x)'],
    ['แทนเจนต์', '\\tan(x)'], ['ลอการิทึม', '\\log(x)'],
  ]],
];

function renderMath(element, value, displayMode = false) {
  if (!window.katex) {
    element.textContent = value;
    return;
  }
  window.katex.render(value, element, { displayMode, throwOnError: false, trust: false, maxExpand: 100, maxSize: 10 });
}

async function readPrivateImage(db, path) {
  const { data, error } = await db.auth.getSession();
  const token = data?.session?.access_token;
  if (error || !token) return null;
  const response = await fetch(projectUrl + '/storage/v1/object/authenticated/exam-images/' + encodeURIComponent(path), {
    headers: { apikey: publishableKey, Authorization: 'Bearer ' + token },
    cache: 'no-store',
  });
  return response.ok ? response.blob() : null;
}


function addButton(parent, label, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary';
  button.textContent = label;
  button.addEventListener('click', action);
  parent.append(button);
  return button;
}

export function validGridAnswer(value) {
  if (typeof value !== 'string' || value.trim().length > 32) return false;
  const input = value.trim();
  if (/^[+-]?(?:[0-9]+(?:[.][0-9]*)?|[.][0-9]+)$/.test(input)) return true;
  const fraction = input.match(/^[+-]?[0-9]+ *\/ *([0-9]+)$/);
  return Boolean(fraction && /[1-9]/.test(fraction[1]));
}

function chooseCrop(image) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'exam-library exam-crop';
    dialog.setAttribute('aria-label', 'ครอบรูปก่อนอัปโหลด');
    const title = document.createElement('h2');
    title.textContent = 'ครอบรูปก่อนอัปโหลด';
    const hint = document.createElement('p');
    hint.textContent = 'ปรับขอบทั้งสี่ด้าน พื้นที่สว่างคือส่วนที่จะเก็บไว้';
    const frame = document.createElement('div');
    frame.className = 'exam-crop-frame';
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 620 / image.width, 360 / image.height);
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const selection = document.createElement('div');
    selection.className = 'exam-crop-selection';
    frame.append(canvas, selection);
    const controls = document.createElement('div');
    controls.className = 'exam-crop-controls';
    const edges = {};
    const amount = document.createElement('p');
    amount.className = 'muted';
    const actions = document.createElement('div');
    actions.className = 'exam-toolbar';
    let result = null;
    const full = { x: 0, y: 0, width: image.width, height: image.height };
    function bounds() {
      const x = Math.floor(image.width * edges.left.valueAsNumber / 100);
      const y = Math.floor(image.height * edges.top.valueAsNumber / 100);
      return {
        x, y,
        width: Math.max(1, image.width - x - Math.floor(image.width * edges.right.valueAsNumber / 100)),
        height: Math.max(1, image.height - y - Math.floor(image.height * edges.bottom.valueAsNumber / 100)),
      };
    }
    const crop = addButton(actions, 'ครอบแล้วอัปโหลด', () => {
      result = bounds();
      dialog.close();
    });
    addButton(actions, 'ใช้ทั้งรูป', () => {
      result = full;
      dialog.close();
    });
    addButton(actions, 'ยกเลิก', () => dialog.close());
    for (const [edge, name] of [['left', 'ตัดขอบซ้าย'], ['right', 'ตัดขอบขวา'], ['top', 'ตัดขอบบน'], ['bottom', 'ตัดขอบล่าง']]) {
      const label = document.createElement('label');
      label.textContent = name;
      const range = document.createElement('input');
      range.type = 'range';
      range.min = '0';
      range.max = '95';
      range.value = '0';
      range.addEventListener('input', update);
      edges[edge] = range;
      label.append(range);
      controls.append(label);
    }
    function update() {
      for (const [edge, opposite] of [['left','right'], ['right','left'], ['top','bottom'], ['bottom','top']]) {
        edges[edge].max = String(95 - edges[opposite].valueAsNumber);
        selection.style[edge] = edges[edge].value + '%';
        edges[edge].setAttribute('aria-valuetext', edges[edge].value + '%');
      }
      const region = bounds();
      crop.disabled = region.width === image.width && region.height === image.height;
      amount.textContent = 'พื้นที่ที่เลือก ' + region.width + ' × ' + region.height + ' พิกเซล';
    }
    update();
    dialog.append(title, hint, frame, controls, amount, actions);
    document.body.append(dialog);
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(result);
    }, { once: true });
    dialog.showModal();
  });
}

async function prepareWebP(file) {
  const image = await createImageBitmap(file);
  try {
    const region = await chooseCrop(image);
    if (!region) return null;
    const scale = Math.min(1, maxImageSide / Math.max(region.width, region.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(region.width * scale));
    canvas.height = Math.max(1, Math.round(region.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, region.x, region.y, region.width, region.height, 0, 0, canvas.width, canvas.height);
    const webp = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.86));
    if (webp?.type !== 'image/webp') throw new Error('WebP encoder unavailable');
    if (file.type === 'image/webp' && scale === 1 && region.width === image.width
      && region.height === image.height && file.size <= webp.size) return file;
    return webp;
  } finally {
    image.close();
  }
}


function fileSize(bytes) {
  return bytes >= 1024 * 1024
    ? (bytes / (1024 * 1024)).toFixed(2) + ' MB'
    : (bytes / 1024).toFixed(1) + ' KB';
}

function showImageLibrary(db, choose) {
  const dialog = document.createElement('dialog');
  dialog.className = 'exam-library';
  dialog.setAttribute('aria-label', 'เลือกรูปที่มีอยู่');
  const header = document.createElement('div');
  header.className = 'exam-dialog-header';
  const title = document.createElement('h2');
  title.textContent = 'เลือกรูปที่มีอยู่';
  header.append(title);
  addButton(header, 'ปิด', () => dialog.close());
  const message = document.createElement('p');
  message.setAttribute('role', 'status');
  const grid = document.createElement('div');
  grid.className = 'exam-library-grid';
  const nav = document.createElement('div');
  nav.className = 'exam-toolbar';
  const back = addButton(nav, 'หน้าก่อน', () => void load(offset - 24));
  const next = addButton(nav, 'หน้าถัดไป', () => void load(offset + 24));
  const searchForm = document.createElement('form');
  searchForm.className = 'exam-library-search';
  const searchLabel = document.createElement('label');
  searchLabel.textContent = 'ค้นหาชื่อรูป';
  const search = document.createElement('input');
  search.type = 'search';
  search.maxLength = 120;
  search.placeholder = 'พิมพ์ชื่อรูปหรือบางส่วนของชื่อ';
  searchLabel.append(search);
  const searchButton = document.createElement('button');
  searchButton.type = 'submit';
  searchButton.textContent = 'ค้นหา';
  searchForm.append(searchLabel, searchButton);
  dialog.append(header, searchForm, message, grid, nav);
  document.body.append(dialog);
  let searchTimer;
  dialog.addEventListener('close', () => {
    clearTimeout(searchTimer);
    dialog.remove();
  }, { once: true });
  searchForm.addEventListener('submit', event => {
    event.preventDefault();
    clearTimeout(searchTimer);
    void load(0);
  });
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void load(0), 250);
  });
  let offset = 0;
  let request = 0;
  async function load(start) {
    const version = ++request;
    const query = search.value.trim();
    grid.replaceChildren();
    back.disabled = true;
    next.disabled = true;
    message.textContent = 'กำลังโหลดรูป…';
    const { data, error } = await db.rpc('admin_search_exam_image_usage', { p_query: query, p_offset: start });
    if (!dialog.open || version !== request) return;
    if (error || !data) {
      message.textContent = 'โหลดคลังรูปไม่สำเร็จ';
      offset = start;
      back.disabled = offset === 0;
      return;
    }
    offset = start;
    back.disabled = offset === 0;
    next.disabled = data.length <= 24;
    message.textContent = data.length ? 'เลือกรูปเพื่อแทรกในช่องที่เปิดอยู่'
      : query ? 'ไม่พบรูปที่ตรงกับชื่อที่ค้นหา' : 'ยังไม่มีรูปในคลัง';
    for (const [index, item] of data.slice(0, 24).entries()) {
      const card = document.createElement('div');
      card.className = 'exam-library-card';
      const image = document.createElement('img');
      image.alt = 'รูปที่ ' + (offset + index + 1);
      image.className = 'exam-image';
      const meta = document.createElement('small');
      meta.textContent = new Intl.DateTimeFormat('th-TH', {
        dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok',
      }).format(new Date(item.uploaded_at)) + ' · ' + fileSize(item.bytes);
      const name = document.createElement('strong');
      name.className = 'exam-library-name';
      const label = image.alt;
      const editForm = document.createElement('form');
      editForm.hidden = true;
      const editLabel = document.createElement('label');
      editLabel.textContent = 'ชื่อรูป';
      const field = document.createElement('input');
      field.type = 'text';
      field.maxLength = 120;
      editLabel.append(field);
      const save = document.createElement('button');
      save.type = 'submit';
      save.textContent = 'บันทึกชื่อ';
      editForm.append(editLabel, save);
      const usage = document.createElement('details');
      usage.className = 'exam-image-usage';
      const summary = document.createElement('summary');
      summary.textContent = 'ดูตำแหน่งที่ใช้รูป';
      usage.append(summary);
      if (item.usage_count > 0) {
        const list = document.createElement('ul');
        for (const use of item.usage) {
          const row = document.createElement('li');
          const location = use.choice ? 'ตัวเลือก ' + String.fromCharCode(64 + use.choice) : 'โจทย์';
          row.textContent = use.title + (use.archived ? ' (เก็บถาวร)' : '') +
            ' · ข้อ ' + use.question + ' · ' + location + (use.count > 1 ? ' ×' + use.count : '');
          list.append(row);
        }
        usage.append(list);
      } else {
        const empty = document.createElement('p');
        empty.textContent = 'ยังไม่ได้ใช้ในชุดข้อสอบที่บันทึกไว้';
        usage.append(empty);
      }
      card.append(image, name, meta, usage);
      const edit = addButton(card, 'ตั้งชื่อรูป', () => {
        editForm.hidden = !editForm.hidden;
        if (!editForm.hidden) {
          field.value = item.image_title || '';
          field.focus();
          field.select();
        }
      });
      edit.setAttribute('aria-label', 'ตั้งชื่อ' + label);
      card.append(editForm);
      const describe = () => {
        name.textContent = (item.image_title || 'ยังไม่ได้ตั้งชื่อ') + ' (' + item.usage_count + ')';
        image.alt = item.image_title || label;
      };
      describe();
      editForm.addEventListener('submit', async event => {
        event.preventDefault();
        save.disabled = true;
        edit.disabled = true;
        const value = field.value.trim();
        const response = await db.rpc('admin_name_exam_image', { p_path: item.path, p_title: value });
        if (!dialog.open || version !== request) return;
        save.disabled = false;
        edit.disabled = false;
        if (response.error || response.data !== 'saved') {
          message.textContent = 'บันทึกชื่อรูปไม่สำเร็จ';
          return;
        }
        item.image_title = value;
        if (query && !value.toLowerCase().includes(query.toLowerCase())) {
          await load(0);
          return;
        }
        describe();
        editForm.hidden = true;
        edit.focus();
        message.textContent = 'บันทึกชื่อรูปแล้ว';
      });
      const button = addButton(card, 'ใช้รูปนี้', () => {
        dialog.close();
        choose(item.path);
      });
      button.setAttribute('aria-label', 'ใช้' + label);
      grid.append(card);
      void readPrivateImage(db, item.path).catch(() => null).then(blob => showImageBlob(image, blob));
    }
  }
  dialog.showModal();
  void load(0);
}

export function validGridEntry(value) {
  if (typeof value !== 'string') return false;
  const answer = value.trim();
  return /^-?[0-9./]+$/.test(answer) && answer.length <= (answer.startsWith('-') ? 6 : 5) && validGridAnswer(answer);
}

function showImageBlob(image, data, percent = 100) {
  if (!image.isConnected) return;
  if (!data) {
    image.replaceWith(document.createTextNode('โหลดรูปไม่สำเร็จ · ' + image.alt));
    return;
  }
  const url = URL.createObjectURL(data);
  const release = () => URL.revokeObjectURL(url);
  image.addEventListener('load', () => {
    if (percent !== 100) image.style.width = Math.max(1, Math.round(image.naturalWidth * percent / 100)) + 'px';
    release();
  }, { once: true });
  image.addEventListener('error', () => {
    release();
    image.replaceWith(document.createTextNode('ไฟล์รูปแสดงไม่ได้ · ' + image.alt));
  }, { once: true });
  image.src = url;
}


function fieldHistory(field) {
  const undo = [];
  const redo = [];
  const snapshot = () => ({ value: field.value, start: field.selectionStart, end: field.selectionEnd });
  let composing = false;
  let compositionRecorded = false;

  function remember() {
    const current = snapshot();
    if (undo.at(-1)?.value === current.value) return;
    undo.push(current);
    if (undo.length > 80) undo.shift();
    redo.length = 0;
  }

  function move(from, to) {
    const previous = from.pop();
    if (!previous) return;
    to.push(snapshot());
    field.value = previous.value;
    field.setSelectionRange(previous.start, previous.end);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  field.addEventListener('compositionstart', () => {
    composing = true;
    compositionRecorded = false;
  });
  field.addEventListener('compositionend', () => { composing = false; });
  field.addEventListener('beforeinput', event => {
    if (field.readOnly) return;
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
      if (!event.cancelable) return;
      event.preventDefault();
      if (event.inputType === 'historyUndo') move(undo, redo);
      else move(redo, undo);
      return;
    }
    if (!composing || !compositionRecorded) {
      remember();
      compositionRecorded = composing;
    }
  });
  field.addEventListener('keydown', event => {
    if (field.readOnly || event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    if (key === 'y' || event.shiftKey) move(redo, undo);
    else move(undo, redo);
  });
  return remember;
}


const centerPrefix = '[[center]]';

export function enhanceExamField(field, db, shortcuts = false) {
  const tools = document.createElement('div');
  tools.className = 'exam-toolbar rich-tools';
  field.parentElement.after(tools);
  const remember = fieldHistory(field);
  const insert = (content, from = field.selectionStart, to = field.selectionEnd) => {
    if (field.value.length - (to - from) + content.length > field.maxLength) {
      message.textContent = 'เนื้อหาของช่องนี้ยาวเกินกำหนด';
      return;
    }
    if (field.value.slice(from, to) === content) return;
    remember();
    field.setRangeText(content, from, to, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.focus();
  };
  const palette = document.createElement('details');
  palette.className = 'exam-math-palette';
  palette.open = shortcuts;
  const header = document.createElement('summary');
  header.textContent = 'ปุ่มช่วยพิมพ์สูตรและสัญลักษณ์';
  palette.append(header);
  tools.append(palette);
  function mathContext(start) {
    const before = field.value.slice(0, start);
    return [...before.matchAll(/(?<!\\)\$/g)].length % 2 === 1
      || [...before.matchAll(/(?<!\\)\$\$/g)].length % 2 === 1;
  }

  function insertMath(formula) {
    insert(mathContext(field.selectionStart) ? formula : '$' + formula + '$');
  }

  function overlineSelection() {
    const from = field.selectionStart;
    const to = field.selectionEnd;
    const raw = field.value.slice(from, to);
    if (/\r|\n/.test(raw)) {
      message.textContent = 'เลือกข้อความในบรรทัดเดียวเพื่อจัดรูปแบบ';
      return;
    }
    const trimmed = raw.trim();
    const math = trimmed.match(/^(\$\$?)(.+?)\1$/);
    const selected = math?.[2] || trimmed || 'AB';
    if (selected.includes('$')) {
      message.textContent = 'เลือกข้อความหรือสมการเดียวเพื่อจัดรูปแบบ';
      return;
    }
    const formula = '\\overline{' + selected + '}';
    const delimiter = math?.[1] || (mathContext(from) ? '' : '$');
    const prefix = raw ? raw.match(/^\s*/)[0] : '';
    const suffix = trimmed ? raw.match(/\s*$/)[0] : '';
    insert(prefix + delimiter + formula + delimiter + suffix);
  }

  const paletteActions = document.createElement('div');
  paletteActions.className = 'exam-palette-actions';
  palette.append(paletteActions);
  addButton(paletteActions, '$ $', () => {
    const { value, selectionStart: from, selectionEnd: to } = field;
    const raw = value.slice(from, to);
    if (/\r|\n/.test(raw)) {
      message.textContent = 'เลือกข้อความในบรรทัดเดียวเพื่อใส่ $ $';
      return;
    }
    if (mathContext(from) || raw.includes('$')) {
      message.textContent = 'ข้อความนี้อยู่ในสมการหรือมีเครื่องหมาย $ อยู่แล้ว';
      return;
    }
    if (!raw) {
      insert('$$', from, to);
      if (field.value !== value) field.setSelectionRange(from + 1, from + 1);
      return;
    }
    const selected = raw.trim();
    if (!selected) return;
    const prefix = raw.match(/^\s*/)[0];
    const suffix = raw.match(/\s*$/)[0];
    insert(prefix + '$' + selected + '$' + suffix, from, to);
  });

  const groups = document.createElement('div');
  groups.className = 'exam-math-groups';
  palette.append(groups);
  for (const [group, items] of mathGroups) {
    const row = document.createElement('div');
    row.className = 'exam-math-group';
    const label = document.createElement('span');
    label.textContent = group;
    row.append(label);
    groups.append(row);
    for (const [name, formula] of items) {
      const action = name === 'เส้นตรงระหว่างจุด' ? overlineSelection : () => insertMath(formula);
      const button = addButton(row, name, action);
      button.title = name;
      button.setAttribute('aria-label', name);
      renderMath(button, formula);
    }
  }
  addButton(paletteActions, 'สมการกึ่งกลาง', () => {
    const start = field.selectionStart;
    const selected = field.value.slice(start, field.selectionEnd) || 'x^2=9';
    const formula = selected.trim().replace(/^\$\$?|\$\$?$/g, '').replace(/\r?\n/g, ' ');
    const block = '\n$$' + formula + '$$\n';
    const previous = field.value;
    insert(block);
    if (field.value !== previous) field.setSelectionRange(start + 3, start + 3 + formula.length);
  });
  const formatTools = document.createElement('div');
  formatTools.className = 'exam-format-tools';
  tools.append(formatTools);
  addButton(formatTools, 'ข้อความกึ่งกลาง', () => {
    const { value, selectionStart, selectionEnd } = field;
    const from = selectionStart === 0 ? 0 : value.lastIndexOf('\n', selectionStart - 1) + 1;
    const end = selectionEnd > selectionStart && value[selectionEnd - 1] === '\n' ? selectionEnd - 1 : selectionEnd;
    const newline = value.indexOf('\n', end);
    const to = newline === -1 ? value.length : newline;
    const lines = value.slice(from, to).split('\n');
    const isTextLine = line => line.trim() && !/^\s*\|.*\|\s*$/.test(line);
    if (!lines.some(isTextLine)) return;
    const undo = lines.filter(isTextLine).every(line => line.startsWith(centerPrefix));
    const content = lines.map(line => {
      if (!isTextLine(line)) return line;
      if (undo) return line.slice(centerPrefix.length);
      if (line.startsWith(centerPrefix)) return line;
      const plain = line.trim().replace(/^\$\$(.+)\$\$$/, '$1').replace(/^\\text\{(.+)\}$/, '$1');
      return centerPrefix + plain;
    }).join('\n');
    insert(content, from, to);
    if (field.value !== value) field.setSelectionRange(from, from + content.length);
  });
  addButton(formatTools, 'ตาราง', () => insert('\n| หัวข้อ 1 | หัวข้อ 2 |\n| ข้อมูล 1 | ข้อมูล 2 |\n'));
  const imageTools = document.createElement('div');
  imageTools.className = 'exam-image-tools';
  tools.append(imageTools);
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = imageTypes.join(',');
  file.hidden = true;
  imageTools.append(file);
  const description = document.createElement('input');
  description.type = 'text';
  description.maxLength = 180;
  description.placeholder = 'คำอธิบายรูป (ถ้ามี)';
  description.setAttribute('aria-label', 'คำอธิบายรูปของ ' + field.parentElement.firstChild.textContent);
  imageTools.append(description);
  const upload = addButton(imageTools, 'เลือกรูป', () => file.click());
  const markerForImage = path => {
    const alt = description.value.trim() || 'รูปประกอบข้อสอบ';
    return '[[image:' + path + '|' + alt.replace(/[\]\r\n]/g, ' ').slice(0, 180) + ']]';
  };
  addButton(imageTools, 'เลือกรูปที่มีอยู่', () => {
    showImageLibrary(db, path => {
      if (!field.isConnected || field.readOnly) return;
      const marker = '\n' + markerForImage(path) + '\n';
      insert(marker, field.value.length, field.value.length);
      description.value = '';
    });
  });
  const message = document.createElement('span');
  message.setAttribute('role', 'status');
  message.className = 'exam-tool-status';
  const sizeLabel = document.createElement('label');
  sizeLabel.className = 'exam-image-size';
  const imageSize = document.createElement('select');
  for (const [label, value] of [['ขนาดรูป', ''], ['เล็ก 35%', '35'], ['กลาง 50%', '50'], ['ใหญ่ 75%', '75'], ['ขนาดต้นฉบับ 100%', '100']]) {
    imageSize.add(new Option(label, value));
  }
  imageSize.setAttribute('aria-label', 'ขนาดแสดงผลรูป');
  sizeLabel.append(imageSize);
  imageTools.append(sizeLabel);
  imageSize.addEventListener('change', () => {
    const percent = imageSize.value;
    if (!percent) return;
    imageSize.value = '';
    const matches = [...field.value.matchAll(imageToken)];
    const start = field.selectionStart;
    const end = field.selectionEnd;
    const hits = matches.filter(match => start === end
      ? start >= match.index && start <= match.index + match[0].length
      : start < match.index + match[0].length && end > match.index);
    const target = matches.length === 1 ? matches[0] : hits.length === 1 ? hits[0] : null;
    if (!target) {
      message.textContent = matches.length ? 'คลิกในบรรทัดของรูปที่ต้องการปรับ แล้วเลือกขนาดอีกครั้ง' : 'แทรกรูปก่อนเลือกขนาด';
      return;
    }
    const original = target[0].replace(/\[\[size:\d+\]\]$/, '');
    const marker = percent === '100' ? original : original + '[[size:' + percent + ']]';
    const previous = field.value;
    insert(marker, target.index, target.index + target[0].length);
    if (marker === target[0] || previous !== field.value) {
      field.setSelectionRange(target.index, target.index + marker.length);
      message.textContent = 'ตั้งขนาดแสดงผลรูปเป็น ' + percent + '% แล้ว';
    }
  });

  async function selectImage(selected) {
    if (!selected || upload.disabled || field.readOnly) return;

    if (!imageTypes.includes(selected.type) || selected.size > maxSourceBytes || !selected.size) {
      message.textContent = 'เลือกรูป PNG, JPG หรือ WebP ขนาดต้นฉบับไม่เกิน 20 MB';
      return;
    }
    const path = crypto.randomUUID() + '.webp';
    const marker = markerForImage(path);
    if (field.value.length + marker.length + 2 > field.maxLength) {
      message.textContent = 'เนื้อหาของช่องนี้ยาวเกินกำหนด';
      return;
    }
    upload.disabled = true;
    try {
      message.textContent = 'กำลังเปิดตัวอย่างรูป…';
      let webp;
      try {
        webp = await prepareWebP(selected);
      } catch {
        message.textContent = 'แปลงรูปเป็น WebP ไม่สำเร็จ กรุณาลองรูปอื่น';
        return;
      }
      if (!webp) {
        message.textContent = 'ยกเลิกการเลือกรูปแล้ว';
        return;
      }
      if (webp.size > maxUploadBytes) {
        message.textContent = 'รูป WebP ยังมีขนาดเกิน 5 MB กรุณาเลือกรูปที่เล็กลง';
        return;
      }
      if (!field.isConnected || field.readOnly) return;
      if (field.value.length + marker.length + 2 > field.maxLength) {
        message.textContent = 'เนื้อหาของช่องนี้ยาวเกินกำหนด';
        return;
      }
      message.textContent = 'กำลังอัปโหลด WebP…';
      const { error } = await db.storage.from('exam-images').upload(path, webp, {
        contentType: 'image/webp', cacheControl: '0', upsert: false,
      });
      if (error) throw error;
      message.textContent = 'อัปโหลด WebP แล้ว · ' + fileSize(selected.size) + ' → ' + fileSize(webp.size);
      description.value = '';
      if (field.isConnected && !field.readOnly) insert('\n' + marker + '\n', field.value.length, field.value.length);
    } catch {
      message.textContent = 'อัปโหลดรูปไม่สำเร็จ กรุณาลองใหม่';
    } finally {
      upload.disabled = false;
    }
  }
  file.addEventListener('change', () => {
    const selected = file.files[0];
    file.value = '';
    void selectImage(selected);
  });
  field.addEventListener('paste', event => {
    if (field.readOnly || !event.clipboardData) return;
    const image = Array.from(event.clipboardData.items).find(item => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile();
    if (!image) return;
    event.preventDefault();
    void selectImage(image);
  });
  const pasteHint = document.createElement('small');
  pasteHint.textContent = 'วางรูปจากคลิปบอร์ดได้ด้วย Ctrl+V';
  pasteHint.className = 'exam-paste-hint';
    if (shortcuts) {
    const layout = document.createElement('div');
    layout.className = 'exam-prompt-tools';
    const top = document.createElement('div');
    top.className = 'exam-prompt-tool-row';
    const sizing = document.createElement('div');
    sizing.className = 'exam-prompt-image-size';
    sizeLabel.prepend('ขนาดแสดงผลรูป');
    sizing.append(sizeLabel, pasteHint);
    top.append(...paletteActions.children, ...formatTools.children, ...imageTools.children);
    layout.append(top, groups, sizing, message);
    palette.append(layout);
    paletteActions.remove();
    formatTools.remove();
    imageTools.remove();
  } else {
    const options = document.createElement('div');
    options.className = 'exam-choice-advanced';
    options.append(formatTools, description);
    palette.querySelector('summary').textContent = 'สูตร ตาราง และคำอธิบายรูป';
    palette.append(options);
    imageTools.append(pasteHint, message);
    tools.append(imageTools, palette);
  }
return tools;
}

function appendMath(parent, text) {
  const tokens = /(?<!\\)(\$\$([^$\n]+)\$\$|\$([^$\n]+)\$)/g;
  let offset = 0;
  for (const match of text.matchAll(tokens)) {
    parent.append(document.createTextNode(text.slice(offset, match.index)));
    const element = document.createElement('span');
    if (match[2]) element.className = 'exam-display-math';
    renderMath(element, match[2] || match[3], Boolean(match[2]));
    parent.append(element);
    offset = match.index + match[0].length;
  }
  parent.append(document.createTextNode(text.slice(offset)));
}
function appendInline(parent, text, db, images) {
  let offset = 0;
  for (const match of text.matchAll(imageToken)) {
    appendMath(parent, text.slice(offset, match.index));
    const image = document.createElement('img');
    image.alt = match[2];
    image.className = 'exam-image';
    parent.append(image);
    const path = match[1];
    let pending = images?.get(path);
    if (!pending) {
      pending = readPrivateImage(db, path).catch(() => null);
      images?.set(path, pending);
    }
    void pending.then(data => {
      if (!data) images?.delete(path);
      showImageBlob(image, data, Number(match[3] || 100));
    });
    offset = match.index + match[0].length;
  }
  appendMath(parent, text.slice(offset));
}

export function renderExamContent(parent, text, db, images) {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*\|.*\|\s*$/.test(lines[i])) {
      if (!lines[i].trim()) {
        const space = document.createElement('span');
        space.className = 'exam-blank-line';
        space.setAttribute('aria-hidden', 'true');
        parent.append(space);
        continue;
      }
      const line = document.createElement('span');
      line.className = 'exam-text-line';
      parent.append(line);
      const centered = lines[i].startsWith(centerPrefix);
      if (centered) line.classList.add('exam-centered-text');
      appendInline(line, centered ? lines[i].slice(centerPrefix.length) : lines[i], db, images);
      continue;
    }
    const wrapper = document.createElement('span');
    wrapper.className = 'exam-table-wrap';
    const table = document.createElement('table');
    wrapper.append(table);
    parent.append(wrapper);
    let first = true;
    while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
      const row = table.insertRow();
      const cells = lines[i++].trim().slice(1, -1).split('|');
      for (const cell of cells) {
        const el = document.createElement(first ? 'th' : 'td');
        if (first) el.scope = 'col';
        row.append(el);
        appendInline(el, cell.trim(), db, images);
      }
      first = false;
    }
    i--;
  }
}
