const REMINDER_SENDER = 'satmathcheckpoint@gmail.com';
const REMINDER_TIMEZONE = 'Asia/Bangkok';
const REMINDER_LINK = 'https://satmathcheckpoint-ignite.github.io/student-care-web/#appointments';

function assertReminderSender() {
  if (Session.getEffectiveUser().getEmail().toLowerCase() !== REMINDER_SENDER) {
    throw new Error('Run this function as ' + REMINDER_SENDER);
  }
}

function bookingReminderMessage(booking, test) {
  const start = new Date(booking.starts_at);
  const end = new Date(booking.ends_at);
  const day = Utilities.formatDate(start, REMINDER_TIMEZONE, 'dd/MM/yyyy');
  const startTime = Utilities.formatDate(start, REMINDER_TIMEZONE, 'HH:mm');
  const endTime = Utilities.formatDate(end, REMINDER_TIMEZONE, 'HH:mm');
  const mode = { onsite: 'Onsite (เรียนที่ศูนย์)', online: 'Online (เรียนออนไลน์)' }[booking.attendance_mode]
    || 'ดูรายละเอียดใน Check Point';
  return {
    to: booking.email,
    name: 'SAT Checkpoint',
    subject: (test ? '[ทดสอบ] ' : '') + 'เตือนนัด Check Point วันนี้ · ' + booking.lesson_title,
    body: (test ? 'อีเมลทดสอบ ข้อมูลนัดด้านล่างเป็นตัวอย่าง\n\n' : '') +
      'สวัสดีครับ\n\nขอแจ้งเตือนนัดเรียน Check Point ของคุณ\n' +
      'รอบเรียน ' + booking.lesson_title + '\n' +
      'วันที่ ' + day + ' เวลา ' + startTime + '–' + endTime + ' น. (เวลาไทย)\n' +
      'รูปแบบ ' + mode + '\n\nดูนัดหมายใน Check Point\n' + REMINDER_LINK,
  };
}

function sendTestBookingReminder() {
  assertReminderSender();
  const recipient = PropertiesService.getScriptProperties().getProperty('BOOKING_REMINDER_TEST_RECIPIENT');
  if (!recipient) throw new Error('Set BOOKING_REMINDER_TEST_RECIPIENT in Script Properties.');
  const day = Utilities.formatDate(new Date(), REMINDER_TIMEZONE, 'yyyy-MM-dd');
  MailApp.sendEmail(bookingReminderMessage({
    email: recipient, lesson_title: 'Geometry · รอบตัวอย่าง', starts_at: day + 'T16:30:00+07:00',
    ends_at: day + 'T18:30:00+07:00', attendance_mode: 'online',
  }, true));
}

function bookingReminderRpc(name, parameters) {
  const key = PropertiesService.getScriptProperties().getProperty('SUPABASE_BACKEND_KEY');
  if (!key) throw new Error('Set SUPABASE_BACKEND_KEY in Script Properties.');
  const headers = { apikey: key };
  if (!key.startsWith('sb_secret_')) headers.Authorization = 'Bearer ' + key;
  const response = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/' + name, {
    method: 'post', headers, contentType: 'application/json',
    payload: JSON.stringify(parameters || {}), muteHttpExceptions: true,
  });
  if (response.getResponseCode() >= 300) throw new Error(name + ': HTTP ' + response.getResponseCode());
  const result = response.getContentText();
  return result ? JSON.parse(result) : null;
}

function sendBookingReminders() {
  assertReminderSender();
  if (PropertiesService.getScriptProperties().getProperty('BOOKING_REMINDERS_ENABLED') !== 'true') return;
  const queue = bookingReminderRpc('booking_reminder_queue');
  const remaining = MailApp.getRemainingDailyQuota();
  for (const entry of queue.slice(0, remaining)) {
    const params = { p_student: entry.student_id, p_day: entry.booking_day };
    const booking = bookingReminderRpc('claim_booking_reminder', params);
    if (!booking) continue;
    MailApp.sendEmail(bookingReminderMessage(booking, false));
    bookingReminderRpc('confirm_booking_reminder', params);
  }
  if (queue.length > remaining) throw new Error('Gmail quota was too low to remind everyone.');
}

function installBookingReminderTrigger() {
  assertReminderSender();
  if (PropertiesService.getScriptProperties().getProperty('BOOKING_REMINDERS_ENABLED') !== 'true') {
    throw new Error('The production switch is off.');
  }
  if (ScriptApp.getProjectTriggers().some(trigger => trigger.getHandlerFunction() === 'sendBookingReminders')) return;
  ScriptApp.newTrigger('sendBookingReminders').timeBased().atHour(8).everyDays(1)
    .inTimezone(REMINDER_TIMEZONE).create();
}
