import { projectUrl, publishableKey } from './config.js';

const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];
const maxSourceBytes = 20 * 1024 * 1024;
const maxUploadBytes = 5 * 1024 * 1024;
const maxImageSide = 1600;
const imageToken = /\[\[image:([0-9a-f-]{36}\.(?:png|jpg|webp))\|([^\]\n]*)\]\]/g;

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

async function prepareWebP(file) {
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxImageSide / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const webp = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.86));
    if (webp?.type !== 'image/webp') throw new Error('WebP encoder unavailable');
    if (file.type === 'image/webp' && scale === 1 && file.size <= webp.size) return file;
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
  dialog.append(header, message, grid, nav);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  let offset = 0;
  async function load(start) {
    grid.replaceChildren();
    back.disabled = true;
    next.disabled = true;
    message.textContent = 'กำลังโหลดรูป…';
    const { data, error } = await db.rpc('admin_exam_images', { p_offset: start });
    if (!dialog.open) return;
    if (error || !data) {
      message.textContent = 'โหลดคลังรูปไม่สำเร็จ';
      offset = start;
      back.disabled = offset === 0;
      return;
    }
    offset = start;
    back.disabled = offset === 0;
    next.disabled = data.length <= 24;
    message.textContent = data.length ? 'เลือกรูปเพื่อแทรกในช่องที่เปิดอยู่' : 'ยังไม่มีรูปในหน้านี้';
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
      card.append(image, meta);
      const button = addButton(card, 'ใช้รูปนี้', () => {
        dialog.close();
        choose(item.path);
      });
      button.setAttribute('aria-label', 'ใช้' + image.alt);
      grid.append(card);
      void readPrivateImage(db, item.path).catch(() => null).then(blob => showImageBlob(image, blob));
    }
  }
  dialog.showModal();
  void load(0);
}

function showImageBlob(image, data) {
  if (!image.isConnected) return;
  if (!data) {
    image.replaceWith(document.createTextNode('โหลดรูปไม่สำเร็จ · ' + image.alt));
    return;
  }
  const url = URL.createObjectURL(data);
  const release = () => URL.revokeObjectURL(url);
  image.addEventListener('load', release, { once: true });
  image.addEventListener('error', () => {
    release();
    image.replaceWith(document.createTextNode('ไฟล์รูปแสดงไม่ได้ · ' + image.alt));
  }, { once: true });
  image.src = url;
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
  const palette = document.createElement('details');
  palette.className = 'exam-math-palette';
  palette.open = shortcuts;
  const header = document.createElement('summary');
  header.textContent = 'ปุ่มช่วยพิมพ์สูตรและสัญลักษณ์';
  palette.append(header);
  tools.append(palette);
  function insertMath(formula) {
    const before = field.value.slice(0, field.selectionStart);
    const inside = [...before.matchAll(/(?<!\\)\$/g)].length % 2 === 1
      || [...before.matchAll(/(?<!\\)\$\$/g)].length % 2 === 1;
    insert(inside ? formula : '$' + formula + '$');
  }
  for (const [group, items] of mathGroups) {
    const row = document.createElement('div');
    row.className = 'exam-math-group';
    const label = document.createElement('span');
    label.textContent = group;
    row.append(label);
    palette.append(row);
    for (const [name, formula] of items) {
      const button = addButton(row, name, () => insertMath(formula));
      button.title = name;
      button.setAttribute('aria-label', name);
      renderMath(button, formula);
    }
  }
  addButton(tools, 'สมการ LaTeX', () => {
    const formula = window.prompt('ใส่สมการ LaTeX เช่น x^2 หรือ \\frac{1}{2}', field.value.slice(field.selectionStart, field.selectionEnd));
    if (formula?.trim()) insertMath(formula.trim());
  });

  addButton(tools, 'ตาราง', () => insert('\n| หัวข้อ 1 | หัวข้อ 2 |\n| ข้อมูล 1 | ข้อมูล 2 |\n'));
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = imageTypes.join(',');
  file.hidden = true;
  tools.append(file);
  const description = document.createElement('input');
  description.type = 'text';
  description.maxLength = 180;
  description.placeholder = 'คำอธิบายรูป (ถ้ามี)';
  description.setAttribute('aria-label', 'คำอธิบายรูปของ ' + field.parentElement.firstChild.textContent);
  tools.append(description);
  const upload = addButton(tools, 'เลือกรูป', () => file.click());
  const markerForImage = path => {
    const alt = description.value.trim() || 'รูปประกอบข้อสอบ';
    return '[[image:' + path + '|' + alt.replace(/[\]\r\n]/g, ' ').slice(0, 180) + ']]';
  };
  addButton(tools, 'เลือกรูปที่มีอยู่', () => {
    showImageLibrary(db, path => {
      if (!field.isConnected || field.readOnly) return;
      const marker = '\n' + markerForImage(path) + '\n';
      insert(marker, field.value.length, field.value.length);
      description.value = '';
    });
  });
  const message = document.createElement('span');
  message.setAttribute('role', 'status');
  tools.append(message);
  file.addEventListener('change', async () => {
    const selected = file.files[0];
    file.value = '';
    if (!selected) return;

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
      message.textContent = 'กำลังย่อและแปลงเป็น WebP…';
      let webp;
      try {
        webp = await prepareWebP(selected);
      } catch {
        message.textContent = 'แปลงรูปเป็น WebP ไม่สำเร็จ กรุณาลองรูปอื่น';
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
  });
  return tools;
}

function appendMath(parent, text) {
  const tokens = /(?<!\\)(\$\$([^$\n]+)\$\$|\$([^$\n]+)\$)/g;
  let offset = 0;
  for (const match of text.matchAll(tokens)) {
    parent.append(document.createTextNode(text.slice(offset, match.index)));
    const element = document.createElement('span');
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
      showImageBlob(image, data);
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
