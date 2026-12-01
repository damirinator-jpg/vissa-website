/**
 * VISSA Autoserviss — приём заявок с сайта.
 *
 * На каждую заявку делает три вещи:
 *   1. добавляет строку в Google-таблицу (она и есть живой журнал заявок);
 *   2. отправляет письмо на MAIL_TO;
 *   3. обновляет файл .xlsx рядом с таблицей на Google Диске.
 *
 * Дополнительно (версия 2):
 *   • принимает до 3 фото к заявке, кладёт их в ЗАКРЫТУЮ папку на Диске
 *     (доступ только у владельца скрипта и тех, кому он сам дал доступ),
 *     а ссылки пишет в строку заявки и в письмо;
 *   • защищает от дублей при повторной отправке (clientReqId);
 *   • doGet сообщает сайту, что сервер умеет принимать фото (features.photos),
 *     поэтому поле загрузки показывается только после подтверждения сервера.
 *
 * Установка и обновление описаны в SETUP.md.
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

/** Приём фото. false — скрипт работает как раньше, без вложений. */
var PHOTOS_ENABLED = true;

/** Имя закрытой папки на Диске, куда складываются фото заявок. */
var PHOTO_FOLDER_NAME = 'VISSA — pieteikumu foto';

/** Лимиты фото (должны совпадать с проверкой в браузере). */
var PHOTO_MAX_COUNT = 3;
var PHOTO_MAX_BYTES = 5 * 1024 * 1024;              // 5 МБ на файл
var PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

// ─────────────────────────────────────────────────────────────────────────────

var MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

var HEADERS = [
  'Saņemts',         // когда пришла заявка
  'Vārds',           // имя
  'Tālrunis',        // телефон
  'Auto',            // марка и год
  'Pakalpojums',     // услуга
  'Vēlamais datums', // желаемая дата (пожелание клиента)
  'Komentārs',       // комментарий
  'Valoda',          // язык сайта
  'Avots',           // нижняя форма или панель услуги
  'Nr.',             // номер заявки (уникальный, его же видит клиент)
  'Foto'             // ссылки на фото в закрытой папке (может быть пусто)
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

  // Проверяем фото ДО блокировки и записи: если что-то не так — клиент
  // исправит, строка не создаётся, поля и файлы у него сохраняются.
  var photos;
  try {
    photos = validatePhotos_(data.photos);
  } catch (err) {
    return reply_({ ok: false, error: 'photo-invalid', detail: String(err && err.message || err) });
  }

  // Две заявки в одну секунду иначе могут наложиться друг на друга.
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (err) {
    return reply_({ ok: false, error: 'busy' });
  }

  try {
    // Идемпотентность: повторная отправка той же заявки (тот же clientReqId,
    // например после тайм-аута) не создаёт второй строки — возвращаем прежний номер.
    var reqKey = cleanReqId_(data.clientReqId);
    if (reqKey) {
      var seen = getProcessed_(reqKey);
      if (seen) {
        return reply_({ ok: true, saved: true, id: seen.id, photos: seen.photos || 0,
                        photoLinks: seen.photoLinks || [], duplicate: true });
      }
    }

    var received = new Date();
    var id = newId_(received);
    var result = { ok: true, saved: false, id: id, photos: 0, photoLinks: [], mail: false, xlsx: false };

    // Сохраняем фото в закрытую папку (до записи строки, чтобы ссылки попали в неё).
    if (photos.length) {
      try {
        var saved = savePhotos_(photos, id);
        result.photoLinks = saved.links;
        result.photos = saved.links.length;
      } catch (err) {
        // Фото не удалось сохранить — заявку всё равно принимаем без вложений.
        result.photoError = String(err && err.message || err);
      }
    }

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
      id,
      result.photoLinks.join('\n')
    ];

    getSheet_().appendRow(row);
    result.saved = true;                 // строка в таблице есть — это и есть «успешно сохранено»

    if (reqKey) {
      setProcessed_(reqKey, { id: id, photos: result.photos, photoLinks: result.photoLinks });
    }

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

    return reply_(result);
  } finally {
    lock.releaseLock();
  }
}

/** Открыть адрес скрипта в браузере — и сообщить сайту о возможностях сервера. */
function doGet() {
  return reply_({
    ok: true,
    service: 'vissa-requests',
    apiVersion: 2,
    features: { photos: !!PHOTOS_ENABLED },
    photoLimits: { maxCount: PHOTO_MAX_COUNT, maxBytes: PHOTO_MAX_BYTES, types: PHOTO_TYPES }
  });
}

/** Прогон вручную из редактора: пишет тестовую строку, шлёт письмо, делает .xlsx. */
function testRequest() {
  var out = doPost({ postData: { contents: JSON.stringify({
    name: 'Tests', phone: '+371 20000000', car: 'BMW 320d, 2017',
    service: 'Tehniskā apkope', date: '', msg: 'Pārbaudes pieteikums',
    lang: 'lv', source: 'manual-test', clientReqId: 'manual-' + Date.now()
  }) } });
  Logger.log(out.getContent());
}

// ─── фото ────────────────────────────────────────────────────────────────────

/**
 * Проверяет массив фото из заявки. Возвращает нормализованный список
 * {name, type, bytes} или бросает ошибку с понятным текстом.
 */
function validatePhotos_(list) {
  if (!list) return [];
  if (!PHOTOS_ENABLED) return [];                 // сервер без фото — молча игнорируем
  if (!Array.isArray(list)) throw new Error('photos must be a list');
  if (list.length > PHOTO_MAX_COUNT) throw new Error('too many photos');
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var p = list[i] || {};
    var type = String(p.type || '').toLowerCase();
    if (PHOTO_TYPES.indexOf(type) < 0) throw new Error('unsupported type: ' + type);
    var b64 = String(p.dataBase64 || '');
    // срезаем возможный префикс data:...;base64,
    var comma = b64.indexOf(',');
    if (b64.slice(0, 5) === 'data:' && comma >= 0) b64 = b64.slice(comma + 1);
    var bytes;
    try {
      bytes = Utilities.base64Decode(b64);
    } catch (err) {
      throw new Error('bad base64');
    }
    if (!bytes.length) throw new Error('empty file');
    if (bytes.length > PHOTO_MAX_BYTES) throw new Error('file too large');
    out.push({ name: safeName_(p.name, type, i), type: type, bytes: bytes });
  }
  return out;
}

function safeName_(name, type, i) {
  var ext = type === 'image/png' ? 'png' : (type === 'image/webp' ? 'webp' : 'jpg');
  var base = String(name || '').replace(/[^\w.\- ]+/g, '').slice(-60).trim();
  if (!base) base = 'foto-' + (i + 1) + '.' + ext;
  return base;
}

/** Складывает фото в ЗАКРЫТУЮ папку (id в ScriptProperties), возвращает ссылки. */
function savePhotos_(photos, id) {
  var folder = photoFolder_();
  var links = [];
  for (var i = 0; i < photos.length; i++) {
    var p = photos[i];
    var blob = Utilities.newBlob(p.bytes, p.type, id + '__' + (i + 1) + '__' + p.name);
    var file = folder.createFile(blob);
    // Явно НЕ открываем доступ: файл виден только владельцу скрипта и тем,
    // кому папка расшарена вручную. Публичного доступа нет.
    links.push(file.getUrl());
  }
  return { links: links };
}

/** Закрытая папка для фото. Берётся из ScriptProperties, иначе создаётся один раз. */
function photoFolder_() {
  var props = PropertiesService.getScriptProperties();
  var fid = props.getProperty('PHOTO_FOLDER_ID');
  if (fid) {
    try {
      var f = DriveApp.getFolderById(fid);
      if (!f.isTrashed()) return f;
    } catch (err) { /* создадим заново ниже */ }
  }
  var created = DriveApp.createFolder(PHOTO_FOLDER_NAME);
  props.setProperty('PHOTO_FOLDER_ID', created.getId());
  return created;
}

/** Ссылка на папку с фото — вызвать из редактора. */
function photoFolderLink() {
  var fid = PropertiesService.getScriptProperties().getProperty('PHOTO_FOLDER_ID');
  Logger.log(fid ? DriveApp.getFolderById(fid).getUrl() : 'Папки ещё нет — придёт первая заявка с фото.');
}

// ─── идемпотентность ─────────────────────────────────────────────────────────

function cleanReqId_(v) {
  var s = String(v == null ? '' : v).replace(/[^\w.\-]/g, '').slice(0, 80);
  return s || '';
}

/** Запоминаем обработанный clientReqId на 6 часов (хватает на повтор после тайм-аута). */
function setProcessed_(key, info) {
  try {
    CacheService.getScriptCache().put('req_' + key, JSON.stringify(info), 21600);
  } catch (err) { /* не критично */ }
}

function getProcessed_(key) {
  try {
    var raw = CacheService.getScriptCache().get('req_' + key);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    return null;
  }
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
    sheet.setColumnWidth(HEADERS.length, 320);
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
    var val;
    if (i === 0) {
      val = escapeHtml_(received);
    } else if (HEADERS[i] === 'Foto') {
      // ссылки на фото делаем кликабельными
      val = String(row[i]).split('\n').filter(String).map(function (u, n) {
        return '<a href="' + escapeHtml_(u) + '">foto ' + (n + 1) + '</a>';
      }).join(' · ');
    } else {
      val = escapeHtml_(row[i]);
    }
    cells +=
      '<tr>' +
      '<td style="padding:6px 14px 6px 0;color:#888;white-space:nowrap">' + HEADERS[i] + '</td>' +
      '<td style="padding:6px 0;font-weight:600">' + val + '</td>' +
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
