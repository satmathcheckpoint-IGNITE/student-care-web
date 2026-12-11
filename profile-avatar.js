const portraits = [
  ['deer', '🦌', 'กวาง', 'Deer', '#f3e3c6'],
  ['fox', '🦊', 'จิ้งจอก', 'Fox', '#fae2ce'],
  ['rabbit', '🐰', 'กระต่าย', 'Rabbit', '#f1e0e9'],
  ['owl', '🦉', 'นกฮูก', 'Owl', '#e2e1ed'],
  ['bear', '🐻', 'หมี', 'Bear', '#e9dccd'],
  ['cat', '🐱', 'แมว', 'Cat', '#f8edc5'],
  ['panda', '🐼', 'แพนด้า', 'Panda', '#dcece3'],
  ['penguin', '🐧', 'เพนกวิน', 'Penguin', '#dfebf2'],
];
const text = (th, en) => document.documentElement.lang === 'en' ? en : th;

export function createAvatarPicker(db) {
  const get = id => document.getElementById(id);
  const opener = get('profile-avatar');
  const dialog = get('avatar-dialog');
  const choices = get('avatar-options');
  const notice = get('avatar-notice');
  const save = get('avatar-save');
  let profile, saved, draft, revision = 0, busy = false;

  function paint(node, key) {
    const item = portraits.find(row => row[0] === key);
    node.textContent = item?.[1] || Array.from(profile?.display_name?.trim() || '•')[0];
    node.style.backgroundColor = item?.[4] || '#f0e6d5';
  }
  function render() {
    opener.title = opener.ariaLabel = text('เปลี่ยนรูปโปรไฟล์', 'Change profile picture');
    paint(get('avatar-face'), saved);
    get('avatar-title').textContent = text('เลือกรูปโปรไฟล์', 'Choose a profile picture');
    get('avatar-cancel').textContent = text('ยกเลิก', 'Cancel');
    save.textContent = busy ? text('กำลังบันทึก…', 'Saving…') : text('บันทึก', 'Save');
    save.disabled = busy || draft === saved;
    choices.replaceChildren();
    for (const [key, , th, en] of [[null, '', 'อักษรชื่อ', 'Initial'], ...portraits]) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'profile-portrait';
      input.checked = key === draft;
      input.disabled = busy;
      input.addEventListener('change', () => { draft = key; save.disabled = saved === draft; notice.textContent = ''; });
      const face = document.createElement('span');
      face.className = 'avatar-face';
      face.setAttribute('aria-hidden', 'true');
      paint(face, key);
      label.append(input, face, document.createTextNode(text(th, en)));
      choices.append(label);
    }
  }
  opener.addEventListener('click', () => {
    draft = saved;
    notice.textContent = '';
    render();
    dialog.showModal();
  });
  get('avatar-cancel').addEventListener('click', () => { if (!busy) dialog.close(); });
  dialog.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
  save.addEventListener('click', async () => {
    if (!profile || busy || saved === draft) return;
    const version = revision, owner = profile.id, selected = draft;
    busy = true;
    get('avatar-cancel').disabled = true;
    render();
    try {
      const { data: auth, error: authError } = await db.auth.getSession();
      if (version !== revision) return;
      if (authError || auth.session?.user.id !== owner) throw Error();
      const { data, error } = await db.auth.updateUser({ data: { checkpoint_avatar: selected } });
      if (version !== revision) return;
      if (error || data.user?.id !== owner) throw Error();
      saved = selected;
      dialog.close();
    } catch {
      if (version === revision) notice.textContent = text('บันทึกรูปไม่สำเร็จ กรุณาลองอีกครั้ง', 'Could not save your picture. Please try again.');
    } finally {
      if (version === revision) { busy = false; get('avatar-cancel').disabled = false; render(); }
    }
  });
  return {
    refreshLanguage: render,
    setUser(person, key) {
      revision++;
      profile = person;
      saved = portraits.some(row => row[0] === key) ? key : null;
      draft = saved;
      busy = false;
      get('avatar-cancel').disabled = false;
      if (dialog.open) dialog.close();
      opener.hidden = !person;
      render();
    },
  };
}
