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

/** Антиспам: одна НОВАЯ заявка с одного номера телефона в 5 минут (обе формы вместе).
 *  Повтор отправки письма по УЖЕ сохранённой заявке (тот же clientReqId) лимит обходит. */
var RATE_WINDOW_SEC = 300;
var RATE_WINDOW_MS = RATE_WINDOW_SEC * 1000;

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

  // Антиспам-ловушка: бот заполняет скрытое поле website. Молча не обрабатываем,
  // но НЕ возвращаем ложный успех — клиент тоже успех не показывает.
  if (String(data.website || '').trim()) {
    return reply_({ ok: false, error: 'spam' });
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

  // Сериализуем все заявки: одновременные нажатия и две вкладки не наложатся,
  // лимит по номеру и идемпотентность проверяются атомарно.
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (err) {
    return reply_({ ok: false, error: 'busy' });
  }

  try {
    var reqKey = cleanReqId_(data.clientReqId);

    // 1) Повтор той же заявки (тот же clientReqId).
    if (reqKey) {
      var seen = getProcessed_(reqKey);
      if (seen) {
        if (seen.mail) {
          // Первая попытка прошла полностью, но браузер потерял ответ:
          // возвращаем прежний номер, без второго письма и без новой строки.
          return reply_({ ok: true, saved: true, id: seen.id, photos: seen.photos || 0,
                          photoLinks: seen.photoLinks || [], mail: true, duplicate: true });
        }
        // Строка сохранена, а письмо не ушло — пробуем отправить письмо
        // по уже сохранённой заявке. Новой строки нет, лимит по номеру не трогаем.
        var rReceived = new Date(seen.receivedMs || Date.now());
        // Письмо собираем ТОЛЬКО из сохранённой строки заявки: исходные поля,
        // номер, дата и ссылки на фото. Данные повторного запроса игнорируем —
        // клиент мог изменить поля, и письмо разошлось бы с таблицей при одном
        // и том же номере заявки.
        var savedRow = seen.row;
        if (!savedRow || !savedRow.length) {
          // Исходную строку восстановить нельзя (например, старый кэш без неё) —
          // письмо из текущих полей формы не шлём, отдаём понятную ошибку.
          return reply_({ ok: false, error: 'retry-no-origin',
                          detail: 'Сохранённая заявка недоступна для повтора письма.' });
        }
        var rMail = sendMail_(savedRow, rReceived, seen.id);
        seen.mail = rMail;
        setProcessed_(reqKey, seen);
        return reply_({ ok: true, saved: true, id: seen.id, photos: seen.photos || 0,
                        photoLinks: seen.photoLinks || [], mail: rMail, duplicate: true, retried: true });
      }
    }

    // 2) Лимит по номеру телефона — только для НОВЫХ заявок (обе формы вместе).
    var pkey = normPhone_(data.phone);
    if (pkey) {
      var left = rateLeft_(pkey);
      if (left > 0) {
        return reply_({ ok: false, error: 'rate', retryAfter: left });
      }
    }

    // 3) Сохраняем заявку.
    var received = new Date();
    var id = newId_(received);
    var photoLinks = [], photoCount = 0, photoError = null;
    if (photos.length) {
      try {
        var sv = savePhotos_(photos, id);
        photoLinks = sv.links;
        photoCount = sv.links.length;
      } catch (err) {
        photoError = String(err && err.message || err);   // фото не критично, заявку принимаем
      }
    }

    var row = buildRow_(data, received, id, photoLinks);
    try {
      getSheet_().appendRow(row);
    } catch (err) {
      // Строка не записана — успех показывать нельзя. Лимит не ставим, номер не «сгорает».
      return reply_({ ok: true, saved: false, error: 'sheet-failed',
                      detail: String(err && err.message || err) });
    }

    // Строка есть — теперь «зажигаем» пятиминутный лимит для этого номера.
    if (pkey) rateSet_(pkey);

    // Пробуем письмо. Это и есть второе подтверждение успеха для клиента.
    var mail = sendMail_(row, received, id);

    // Запоминаем заявку (с флагом письма) для идемпотентности и mail-повтора.
    if (reqKey) {
      // row сохраняем целиком: нужен для mail-повтора, чтобы письмо уходило
      // из исходной строки заявки, а не из полей возможного повторного запроса.
      setProcessed_(reqKey, { id: id, photos: photoCount, photoLinks: photoLinks,
                              mail: mail, receivedMs: received.getTime(), row: row });
    }

    var result = { ok: true, saved: true, id: id, photos: photoCount,
                   photoLinks: photoLinks, mail: mail };
    if (photoError) result.photoError = photoError;

    if (XLSX_SYNC) {
      try { syncXlsx_(); result.xlsx = true; }
      catch (err) { result.xlsxError = String(err); }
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

/** Проверка нормализации телефона — запускается из редактора, писем не шлёт. */
function selfTestPhone() {
  var cases = [
    ['20444844', '20444844'],
    ['+371 20 444 844', '20444844'],
    ['00371 20444844', '20444844'],
    ['(+371) 20-444-844', '20444844'],
    ['371204448 44', '20444844'],
    ['', '']
  ];
  var ok = true;
  for (var i = 0; i < cases.length; i++) {
    var got = normPhone_(cases[i][0]);
    var pass = got === cases[i][1];
    ok = ok && pass;
    Logger.log((pass ? 'OK  ' : 'FAIL') + '  "' + cases[i][0] + '" -> "' + got + '" (ждали "' + cases[i][1] + '")');
  }
  Logger.log(ok ? 'Все проверки телефона пройдены.' : 'ЕСТЬ ОШИБКИ нормализации.');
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

// ─── телефон и лимит по номеру ─────────────────────────────────────────────────

/** Нормализует телефон к сравнимому виду: один и тот же латвийский номер в форматах
 *  8 цифр, +371… и 00371… даёт одинаковый ключ. Возвращает '' если цифр нет. */
function normPhone_(v) {
  var d = String(v == null ? '' : v).replace(/\D/g, '');   // только цифры
  if (d.indexOf('00371') === 0) d = d.slice(5);             // 00371XXXXXXXX
  else if (d.indexOf('371') === 0 && d.length > 8) d = d.slice(3); // 371XXXXXXXX
  if (d.length > 8) d = d.slice(-8);                        // латвийский — 8 цифр
  return d;
}

/** Сколько секунд осталось до разрешения новой заявки с этого номера (0 — можно). */
function rateLeft_(pkey) {
  try {
    var raw = CacheService.getScriptCache().get('ph_' + pkey);
    if (!raw) return 0;
    var startMs = parseInt(raw, 10);
    if (!startMs) return 0;
    var left = Math.ceil((RATE_WINDOW_MS - (Date.now() - startMs)) / 1000);
    return left > 0 ? left : 0;
  } catch (err) {
    return 0;   // кеш недоступен — не блокируем приём заявок
  }
}

/** Отмечает номер: следующие RATE_WINDOW_SEC секунд новые заявки с него отклоняются. */
function rateSet_(pkey) {
  try {
    CacheService.getScriptCache().put('ph_' + pkey, String(Date.now()), RATE_WINDOW_SEC);
  } catch (err) { /* не критично */ }
}

/** Строка заявки для таблицы и письма. */
function buildRow_(data, received, id, photoLinks) {
  return [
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
    (photoLinks || []).join('\n')
  ];
}

/** Отправляет письмо о заявке. Возвращает true только если MailApp не бросил ошибку
 *  (это подтверждение ОТПРАВКИ, а не попадания письма во входящие). */
function sendMail_(row, received, id) {
  try {
    MailApp.sendEmail({
      to: MAIL_TO,
      subject: 'Jauns pieteikums no vissa.lv — ' + (row[1] || 'bez vārda') + ' [' + id + ']',
      body: plainBody_(row, received),
      htmlBody: htmlBody_(row, received)
    });
    return true;
  } catch (err) {
    return false;
  }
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
