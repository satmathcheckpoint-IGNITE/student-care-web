const imageTypes = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const imageToken = /\[\[image:([0-9a-f-]{36}\.(?:png|jpg|webp))\|([^\]\n]*)\]\]/g;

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

export function enhanceExamField(field, db, shortcuts = false) {
  const tools = document.createElement('div');
  tools.className = 'exam-toolbar rich-tools';
  field.parentElement.after(tools);
  const insert = (content, from = field.selectionStart, to = field.selectionEnd) => {
    if (field.value.length - (to - from) + content.length > field.maxLength) {
      message.textContent = 'เนื้อหาของช่องนี้ยาวเกินกำหนด';
      return;
    }
    field.setRangeText(content, from, to, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.focus();
  };
  addButton(tools, 'สมการ', () => {
    const formula = window.prompt('ใส่สมการ LaTeX เช่น x^2 หรือ \\frac{1}{2}', field.value.slice(field.selectionStart, field.selectionEnd));
    if (formula?.trim()) insert('$' + formula.trim() + '$');
  });
  if (shortcuts) {
    addButton(tools, 'x²', () => insert('$x^{2}$'));
    addButton(tools, 'เศษส่วน', () => insert('$\\frac{a}{b}$'));
    addButton(tools, '√', () => insert('$\\sqrt{x}$'));
  }
  addButton(tools, 'ตาราง', () => insert('\n| หัวข้อ 1 | หัวข้อ 2 |\n| ข้อมูล 1 | ข้อมูล 2 |\n'));
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = Object.keys(imageTypes).join(',');
  file.hidden = true;
  tools.append(file);
  const upload = addButton(tools, 'รูป', () => file.click());
  const message = document.createElement('span');
  message.setAttribute('role', 'status');
  tools.append(message);
  file.addEventListener('change', async () => {
    const selected = file.files[0];
    file.value = '';
    if (!selected) return;
    const extension = imageTypes[selected.type];
    if (!extension || selected.size > 5242880 || !selected.size) {
      message.textContent = 'เลือกรูป PNG, JPG หรือ WebP ขนาดไม่เกิน 5 MB';
      return;
    }
    const alt = window.prompt('คำอธิบายรูปสำหรับนักเรียน');
    if (!alt?.trim()) return;
    const path = crypto.randomUUID() + '.' + extension;
    const marker = '[[image:' + path + '|' + alt.trim().replace(/[\]\r\n]/g, ' ').slice(0, 180) + ']]';
    if (field.value.length + marker.length > field.maxLength) {
      message.textContent = 'เนื้อหาของช่องนี้ยาวเกินกำหนด';
      return;
    }
    upload.disabled = true;
    message.textContent = 'กำลังอัปโหลด…';
    const { error } = await db.storage.from('exam-images').upload(path, selected, {
      contentType: selected.type, cacheControl: '0', upsert: false,
    });
    upload.disabled = false;
    if (error) {
      message.textContent = 'อัปโหลดรูปไม่สำเร็จ';
      return;
    }
    message.textContent = '';
    if (field.isConnected && !field.readOnly) insert('\n' + marker + '\n', field.value.length, field.value.length);
  });
  return tools;
}

function appendMath(parent, text) {
  for (const [i, value] of text.split(/(\$[^$\n]+\$)/g).entries()) {
    if (i % 2 && window.katex) {
      const math = document.createElement('span');
      window.katex.render(value.slice(1, -1), math, { throwOnError: false, trust: false, maxExpand: 100, maxSize: 10 });
      parent.append(math);
    } else {
      parent.append(document.createTextNode(value));
    }
  }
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
      pending = Promise.resolve(db.storage.from('exam-images').download(path));
      images?.set(path, pending);
    }
    void pending.then(({ data, error }) => {
      if (error) images?.delete(path);
      if (!image.isConnected) return;
      if (error || !data) {
        image.replaceWith(document.createTextNode('โหลดรูปไม่สำเร็จ · ' + match[2]));
        return;
      }
      const url = URL.createObjectURL(data);
      const release = () => URL.revokeObjectURL(url);
      image.addEventListener('load', release, { once: true });
      image.addEventListener('error', release, { once: true });
      image.src = url;
    });
    offset = match.index + match[0].length;
  }
  appendMath(parent, text.slice(offset));
}

export function renderExamContent(parent, text, db, images) {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*\|.*\|\s*$/.test(lines[i])) {
      if (!lines[i].trim()) continue;
      const line = document.createElement('span');
      line.className = 'exam-text-line';
      parent.append(line);
      appendInline(line, lines[i], db, images);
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
