/**
 * VISSA Autoserviss — приём заявок с сайта.
 *
 * На каждую заявку делает три вещи:
 *   1. добавляет строку в Google-таблицу (она и есть живой журнал заявок);
 *   2. отправляет письмо на MAIL_TO;
 *   3. обновляет файл .xlsx рядом с таблицей на Google Диске.
 *
 * Установка описана в SETUP.md.
 */

// ─── настройки ────────────────────────────────────────────────────────────────

/** Куда слать письма. Несколько адресов — через запятую. */
var MAIL_TO = 'damirinator@gmail.com';

/** Имя листа внутри таблицы. Создастся сам, если его нет. */
var SHEET_NAME = 'Pieteikumi';

/** Обновлять .xlsx на Диске после каждой заявки. */
var XLSX_SYNC = true;

/** Имя этого .xlsx файла. */
var XLSX_NAME = 'VISSA — pieteikumi.xlsx';

// ─────────────────────────────────────────────────────────────────────────────

var MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

var HEADERS = [
  'Saņemts',         // когда пришла заявка
  'Vārds',           // имя
  'Tālrunis',        // телефон
  'Auto',            // марка и год
  'Pakalpojums',     // услуга
  'Vēlamais datums', // желаемая дата
  'Komentārs',       // комментарий
  'Valoda',          // язык сайта
  'Avots',           // нижняя форма или панель услуги
  'Nr.'              // номер заявки (уникальный, его же видит клиент)
];

/** Уникальный номер заявки: VISSA-ГГГГММДД-XXXX. Его возвращаем на сайт и пишем в таблицу. */
function newId_(received) {
  var tz = Session.getScriptTimeZone() || 'Europe/Riga';
  var d = Utilities.formatDate(received, tz, 'yyyyMMdd');
  var rnd = Math.random().toString(36).slice(2, 6).toUpperCase();
  return 'VISSA-' + d + '-' + rnd;
}

function doPost(e) {
  var data = {};
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    return reply_({ ok: false, error: 'bad-json' });
  }

  // Без имени и телефона заявка бесполезна — не пишем.
  if (!String(data.name || '').trim() && !String(data.phone || '').trim()) {
    return reply_({ ok: false, error: 'empty' });
  }

  // Две заявки в одну секунду иначе могут наложиться друг на друга.
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return reply_({ ok: false, error: 'busy' });
  }

  var received = new Date();
  var id = newId_(received);
  var result = { ok: true, id: id, mail: false, xlsx: false };
  try {
    var row = [
      received,
      clean_(data.name),
      clean_(data.phone),
      clean_(data.car),
      clean_(data.service),
      clean_(data.date),
      clean_(data.msg),
      clean_(data.lang),
      clean_(data.source),
      id
    ];

    getSheet_().appendRow(row);

    // Дальше всё необязательное: строка уже сохранена, падать нельзя.
    try {
      MailApp.sendEmail({
        to: MAIL_TO,
        subject: 'Jauns pieteikums no vissa.lv — ' + (clean_(data.name) || 'bez vārda') + ' [' + id + ']',
        body: plainBody_(row, received),
        htmlBody: htmlBody_(row, received)
      });
      result.mail = true;
    } catch (err) {
      result.mailError = String(err);
    }

    if (XLSX_SYNC) {
      try {
        syncXlsx_();
        result.xlsx = true;
      } catch (err) {
        result.xlsxError = String(err);
      }
    }
  } finally {
    lock.releaseLock();
  }

  return reply_(result);
}

/** Открыть адрес скрипта в браузере, чтобы проверить, что он жив. */
function doGet() {
  return reply_({ ok: true, service: 'vissa-requests' });
}

/** Прогон вручную из редактора: пишет тестовую строку, шлёт письмо, делает .xlsx. */
function testRequest() {
  var out = doPost({ postData: { contents: JSON.stringify({
    name: 'Tests', phone: '+371 20000000', car: 'BMW 320d, 2017',
    service: 'Tehniskā apkope', date: '', msg: 'Pārbaudes pieteikums',
    lang: 'lv', source: 'manual-test'
  }) } });
  Logger.log(out.getContent());
}

// ─── таблица ─────────────────────────────────────────────────────────────────

function getSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1, 150);
    sheet.setColumnWidth(7, 320);
  }
  return sheet;
}

/**
 * Выгружает таблицу в .xlsx и кладёт рядом с ней на Диске.
 * Файл всегда один и тот же — обновляется его содержимое, ссылка не меняется.
 */
function syncXlsx_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var token = ScriptApp.getOAuthToken();

  var exported = UrlFetchApp.fetch(
    'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=xlsx',
    { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true }
  );
  if (exported.getResponseCode() !== 200) {
    throw new Error('export failed: ' + exported.getResponseCode());
  }
  var blob = exported.getBlob();

  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('XLSX_ID');

  if (id) {
    var alive = true;
    try {
      // Заодно это обращение даёт скрипту доступ к Диску.
      alive = !DriveApp.getFileById(id).isTrashed();
    } catch (err) {
      alive = false;
    }
    if (alive) {
      var patched = UrlFetchApp.fetch(
        'https://www.googleapis.com/upload/drive/v3/files/' + id + '?uploadType=media',
        {
          method: 'patch',
          contentType: MIME_XLSX,
          payload: blob.getBytes(),
          headers: { Authorization: 'Bearer ' + token },
          muteHttpExceptions: true
        }
      );
      if (patched.getResponseCode() < 300) return;
    }
  }

  // Файла ещё нет (или его удалили) — создаём и запоминаем.
  var file = parentFolder_(ss).createFile(blob.setName(XLSX_NAME));
  props.setProperty('XLSX_ID', file.getId());
}

function parentFolder_(ss) {
  var parents = DriveApp.getFileById(ss.getId()).getParents();
  return parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
}

/** Ссылка на .xlsx — вызвать из редактора, чтобы получить адрес файла. */
function xlsxLink() {
  var id = PropertiesService.getScriptProperties().getProperty('XLSX_ID');
  Logger.log(id ? DriveApp.getFileById(id).getUrl() : 'Файла ещё нет — запустите testRequest.');
}

// ─── вспомогательное ─────────────────────────────────────────────────────────

/** Обрезает и глушит формулы: строка, начинающаяся с =, в таблице исполнится. */
function clean_(v) {
  var s = String(v == null ? '' : v).trim().slice(0, 2000);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function plainBody_(row, received) {
  var out = [];
  for (var i = 0; i < HEADERS.length; i++) {
    if (i === 0 || row[i]) out.push(HEADERS[i] + ': ' + (i === 0 ? received : row[i]));
  }
  return out.join('\n');
}

function htmlBody_(row, received) {
  var cells = '';
  for (var i = 0; i < HEADERS.length; i++) {
    if (i !== 0 && !row[i]) continue;
    cells +=
      '<tr>' +
      '<td style="padding:6px 14px 6px 0;color:#888;white-space:nowrap">' + HEADERS[i] + '</td>' +
      '<td style="padding:6px 0;font-weight:600">' + escapeHtml_(i === 0 ? received : row[i]) + '</td>' +
      '</tr>';
  }
  return '<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif">' +
    '<p style="margin:0 0 12px;font-size:17px"><b>Jauns pieteikums no vissa.lv</b></p>' +
    '<table style="border-collapse:collapse">' + cells + '</table>' +
    '</div>';
}

function escapeHtml_(v) {
  return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function reply_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
