/**
 * VISSA Autoserviss — приём заявок с сайта.
 *
 * На каждую НОВУЮ заявку делает две вещи:
 *   1. добавляет строку в Google-таблицу (она и есть живой журнал заявок);
 *   2. отправляет письмо на MAIL_TO.
 * Выгрузка .xlsx вынесена в расписание (setup → scheduledXlsxSync), чтобы её сбой
 * НЕ задерживал приём клиентов.
 *
 * Возможности (версия 3):
 *   • принимает до 3 фото к заявке, кладёт их в ЗАКРЫТУЮ папку на Диске
 *     (доступ только у владельца скрипта и тех, кому он сам дал доступ);
 *   • проверяет заявку ДО записи: 4 обязательных поля, допустимая услуга,
 *     разумные длины, размер запроса, антиспам-ловушка и (опционально) антибот-токен;
 *   • защита от дублей и безопасный повтор письма (clientReqId) с серверной паузой 30 c;
 *   • устойчивая идемпотентность: статусы заявок продублированы в скрытом листе,
 *     поэтому очистка кэша не превращает старую заявку в новую;
 *   • публичный ответ ограничен безопасными полями (результат, номер, число фото,
 *     время до повтора) — без ссылок на закрытые файлы и без внутренних ошибок Google;
 *   • doGet сообщает сайту возможности сервера и codeVersion для сверки с репозиторием.
 *
 * Установка и обновление описаны в SETUP.md.
 */

// ─── настройки ────────────────────────────────────────────────────────────────

/** Безопасный идентификатор версии кода. Виден в doGet (codeVersion) — по нему
 *  можно сверить развёрнутый Apps Script с этим файлом в репозитории. Секрета нет. */
var CODE_VERSION = 'vissa-apps-script-2026-12-09-r3';

/** Куда слать письма. Несколько адресов — через запятую. */
var MAIL_TO = 'damirinator@gmail.com';

/** Имя листа внутри таблицы. Создастся сам, если его нет. */
var SHEET_NAME = 'Pieteikumi';

/** Скрытый лист с устойчивыми статусами заявок (идемпотентность поверх кэша). */
var IDEMP_SHEET = '_idemp';

/** Имя .xlsx файла (обновляется по расписанию, ссылка не меняется). */
var XLSX_NAME = 'VISSA — pieteikumi.xlsx';

/** Приём фото. false — скрипт работает как раньше, без вложений. */
var PHOTOS_ENABLED = true;

/** Имя закрытой папки на Диске, куда складываются фото заявок. */
var PHOTO_FOLDER_NAME = 'VISSA — pieteikumu foto';

/** Лимиты фото (должны совпадать с проверкой в браузере). */
var PHOTO_MAX_COUNT = 3;
var PHOTO_MAX_BYTES = 5 * 1024 * 1024;              // 5 МБ на файл
var PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Потолок размера всего запроса (с Base64) — проверяем ДО разбора и декодирования. */
var MAX_REQUEST_BYTES = 24 * 1024 * 1024;           // 3 фото × 5 МБ в Base64 + поля

/** Разумные максимальные длины текстовых полей. */
var MAX_LEN = { name: 120, phone: 40, car: 120, service: 160, msg: 2000, date: 40, lang: 8, source: 60 };

/** Допустимые услуги — по языконезависимым slug (совпадают с SERVICE_CATALOG на сайте).
 *  consult — «Не знаю, нужна консультация». */
var SERVICE_SLUGS = [
  'tehniceskoe-obsluzhivanie', 'remont-dvigatelya', 'remont-khodovoi-chasti',
  'remont-tormoznoi-sistemy', 'kuzovnoi-remont', 'remont-konditsionera',
  'polirovka-kuzova', 'khimchistka-salona', 'strakhovoi-remont',
  'shinomontazh-balansirovka', 'diagnostika', 'chistka-vpuska',
  'chiptuning', 'ustanovka-dop-oborudovaniya', 'consult'
];

/** Антиспам: одна НОВАЯ заявка с одного номера телефона в 5 минут (обе формы вместе).
 *  Повтор отправки письма по УЖЕ сохранённой заявке (тот же clientReqId) лимит обходит. */
var RATE_WINDOW_SEC = 300;
var RATE_WINDOW_MS = RATE_WINDOW_SEC * 1000;

/** Пауза между повторами письма по одной заявке — сервер держит её сам. */
var RETRY_MAIL_SEC = 30;

/** Общий лимит нагрузки на обработчик (все номера вместе): не больше N новых заявок
 *  за окно. Защита сверх ограничения по телефону. Можно переопределить Script Property
 *  GLOBAL_RATE_MAX / GLOBAL_RATE_WINDOW_SEC. */
var GLOBAL_RATE_MAX = 40;
var GLOBAL_RATE_WINDOW_SEC = 60;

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
  // Размер запроса (с Base64) — самая дешёвая проверка, до разбора JSON.
  var rawLen = (e && e.postData && (e.postData.length || (e.postData.contents || '').length)) || 0;
  if (rawLen > MAX_REQUEST_BYTES) {
    return reply_({ ok: false, error: 'too-large' });
  }

  var data = {};
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    return reply_({ ok: false, error: 'bad-json' });
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return reply_({ ok: false, error: 'bad-json' });
  }

  // Антиспам-ловушка: бот заполняет скрытое поле website. Молча не обрабатываем,
  // но НЕ возвращаем ложный успех — клиент тоже успех не показывает.
  if (String(data.website || '').trim()) {
    return reply_({ ok: false, error: 'spam' });
  }

  // Структура и обязательные поля (имя, телефон, авто, услуга), типы, длины, услуга.
  var valid = validateRequest_(data);
  if (!valid.ok) {
    return reply_({ ok: false, error: valid.error, field: valid.field });
  }

  // Антибот-токен. Пока внешний провайдер не настроен (нет секрета) — проверка
  // пропускается, чтобы боевой сайт не ломался с пустым ключом. См. SETUP.md.
  var ab = verifyAntibot_(data);
  if (!ab.ok) {
    return reply_({ ok: false, error: 'antibot' });
  }

  // Проверяем фото ДО блокировки и записи: если что-то не так — клиент
  // исправит, строка не создаётся, поля и файлы у него сохраняются.
  var photos;
  try {
    photos = validatePhotos_(data.photos);
  } catch (err) {
    // err.message — наш собственный короткий код (not a Google internal), отдать можно.
    return reply_({ ok: false, error: 'photo-invalid', detail: String(err && err.message || 'photo') });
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

    // 1) Повтор той же заявки (тот же clientReqId) — безопасно, без новой строки.
    if (reqKey) {
      var seen = getProcessed_(reqKey);
      if (seen) {
        if (seen.mail) {
          // Первая попытка прошла полностью, но браузер потерял ответ:
          // возвращаем прежний номер, без второго письма и без новой строки.
          return reply_({ ok: true, saved: true, id: seen.id, photos: seen.photos || 0,
                          mail: true, duplicate: true });
        }
        // Строка сохранена, письмо не ушло. Сервер сам держит паузу RETRY_MAIL_SEC
        // между попытками письма — защита от спама повтором из двух вкладок.
        var now = Date.now();
        var lastTry = seen.mailTriedMs || seen.receivedMs || 0;
        var waitLeft = Math.ceil((RETRY_MAIL_SEC * 1000 - (now - lastTry)) / 1000);
        if (waitLeft > 0) {
          return reply_({ ok: true, saved: true, id: seen.id, photos: seen.photos || 0,
                          mail: false, duplicate: true, retryAfter: waitLeft });
        }
        // Письмо собираем ТОЛЬКО из сохранённой строки заявки (исходные поля, номер,
        // дата, ссылки на фото). Данные повторного запроса игнорируем — клиент мог
        // изменить поля, и письмо разошлось бы с таблицей при одном номере заявки.
        var savedRow = seen.row;
        if (!savedRow || !savedRow.length) {
          return reply_({ ok: false, error: 'retry-no-origin' });
        }
        var rReceived = new Date(seen.receivedMs || now);
        var rMail = sendMail_(savedRow, rReceived, seen.id);
        seen.mail = rMail;
        seen.mailTriedMs = Date.now();
        setProcessed_(reqKey, seen);
        var rres = { ok: true, saved: true, id: seen.id, photos: seen.photos || 0,
                     mail: rMail, duplicate: true, retried: true };
        if (!rMail) rres.retryAfter = RETRY_MAIL_SEC;
        return reply_(rres);
      }
    }

    // 2) Общий лимит нагрузки (все номера вместе) — дешёвая защита до записи.
    var gl = globalRateCheck_();
    if (!gl.ok) {
      return reply_({ ok: false, error: 'busy', retryAfter: gl.retryAfter || GLOBAL_RATE_WINDOW_SEC });
    }

    // 3) Лимит по номеру телефона — только для НОВЫХ заявок (обе формы вместе).
    var pkey = normPhone_(data.phone);
    if (pkey) {
      var left = rateLeft_(pkey);
      if (left > 0) {
        return reply_({ ok: false, error: 'rate', retryAfter: left });
      }
    }

    // 4) Сохраняем заявку.
    var received = new Date();
    var id = newId_(received);
    var photoLinks = [], photoCount = 0, photoError = null;
    if (photos.length) {
      try {
        var sv = savePhotos_(photos, id);
        photoLinks = sv.links;
        photoCount = sv.links.length;
      } catch (err) {
        photoError = true;                  // фото не критично, заявку принимаем
        logErr_('savePhotos', err);
      }
    }

    var row = buildRow_(data, received, id, photoLinks);
    try {
      getSheet_().appendRow(row);
    } catch (err) {
      // Строка не записана — успех показывать нельзя. Лимит не ставим, номер не «сгорает».
      logErr_('appendRow', err);
      return reply_({ ok: true, saved: false, error: 'sheet-failed' });
    }

    // Строка есть — теперь «зажигаем» пятиминутный лимит для этого номера.
    if (pkey) rateSet_(pkey);

    // Пробуем письмо. Это и есть второе подтверждение успеха для клиента.
    // ВНИМАНИЕ (ограничение): MailApp мог принять письмо, но скрипт прерваться
    // до записи статуса ниже. Тогда при повторе письмо уйдёт второй раз. Мы НЕ
    // делаем автоматическую фоновую пересылку, повтор всегда инициирует клиент
    // и сервер держит паузу 30 c. См. SETUP.md, раздел про повтор письма.
    var mail = sendMail_(row, received, id);

    // Запоминаем заявку (с флагом письма) для идемпотентности и mail-повтора —
    // и в кэш (быстро), и в скрытый лист (устойчиво к очистке кэша).
    if (reqKey) {
      setProcessed_(reqKey, { id: id, photos: photoCount, photoLinks: photoLinks,
                              mail: mail, receivedMs: received.getTime(),
                              mailTriedMs: Date.now(), row: row });
    }

    var result = { ok: true, saved: true, id: id, photos: photoCount, mail: mail };
    if (photoError) result.photoError = true;   // фото не сохранились — клиент предупредим
    if (!mail) result.retryAfter = RETRY_MAIL_SEC;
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
    apiVersion: 3,
    codeVersion: CODE_VERSION,
    features: { photos: !!PHOTOS_ENABLED, antibot: !!antibotSecret_() },
    photoLimits: { maxCount: PHOTO_MAX_COUNT, maxBytes: PHOTO_MAX_BYTES, types: PHOTO_TYPES }
  });
}

// ─── проверка заявки ───────────────────────────────────────────────────────────

/**
 * Валидирует структуру и поля заявки. Строки из пробелов считаются пустыми.
 * Возвращает { ok:true } или { ok:false, error, field }.
 */
function validateRequest_(data) {
  var req = ['name', 'phone', 'car', 'service'];
  for (var i = 0; i < req.length; i++) {
    var f = req[i];
    var v = data[f];
    if (typeof v !== 'string' && typeof v !== 'number') {
      return { ok: false, error: 'required', field: f };
    }
    if (!String(v).trim()) {
      return { ok: false, error: 'required', field: f };
    }
  }
  // Длины
  for (var k in MAX_LEN) {
    if (data[k] != null && String(data[k]).length > MAX_LEN[k]) {
      return { ok: false, error: 'too-long', field: k };
    }
  }
  // Услуга: если прислан slug — он должен быть из согласованного списка (3 языка).
  // Старые клиенты slug не шлют — тогда достаточно непустого текста услуги (проверен выше).
  var slug = String(data.serviceSlug || '').trim();
  if (slug && SERVICE_SLUGS.indexOf(slug) < 0) {
    return { ok: false, error: 'service-invalid', field: 'service' };
  }
  return { ok: true };
}

/** Секрет антибот-провайдера (Cloudflare Turnstile) из Script Properties, если задан. */
function antibotSecret_() {
  try { return PropertiesService.getScriptProperties().getProperty('TURNSTILE_SECRET') || ''; }
  catch (err) { return ''; }
}

/**
 * Проверка антибот-токена. Пока секрет не задан — пропускаем (чтобы боевой сайт
 * не ломался с пустым ключом). Когда в Script Properties появится TURNSTILE_SECRET,
 * клиент должен прислать data.abToken, и он проверяется у провайдера. См. SETUP.md.
 */
function verifyAntibot_(data) {
  var secret = antibotSecret_();
  if (!secret) return { ok: true, skipped: true };
  var token = String((data && data.abToken) || '').trim();
  if (!token) return { ok: false };
  try {
    var res = UrlFetchApp.fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'post',
      payload: { secret: secret, response: token },
      muteHttpExceptions: true
    });
    var body = JSON.parse(res.getContentText() || '{}');
    return { ok: body.success === true };
  } catch (err) {
    logErr_('antibot', err);
    return { ok: false };
  }
}

/** Общий лимит нагрузки: скользящее окно по всем новым заявкам. Под Lock — безопасно. */
function globalRateCheck_() {
  var props = PropertiesService.getScriptProperties();
  var max = parseInt(props.getProperty('GLOBAL_RATE_MAX') || GLOBAL_RATE_MAX, 10) || GLOBAL_RATE_MAX;
  var winSec = parseInt(props.getProperty('GLOBAL_RATE_WINDOW_SEC') || GLOBAL_RATE_WINDOW_SEC, 10) || GLOBAL_RATE_WINDOW_SEC;
  var winMs = winSec * 1000;
  try {
    var c = CacheService.getScriptCache();
    var now = Date.now();
    var arr = [];
    try { arr = JSON.parse(c.get('gl_hits') || '[]') || []; } catch (e) { arr = []; }
    arr = arr.filter(function (t) { return (now - t) < winMs; });
    if (arr.length >= max) {
      return { ok: false, retryAfter: Math.ceil((winMs - (now - arr[0])) / 1000) };
    }
    arr.push(now);
    c.put('gl_hits', JSON.stringify(arr), winSec + 5);
    return { ok: true };
  } catch (err) {
    return { ok: true };   // кеш недоступен — не блокируем приём
  }
}

// ─── фото ────────────────────────────────────────────────────────────────────

/**
 * Проверяет массив фото из заявки. Возвращает нормализованный список
 * {name, type, bytes} или бросает ошибку с коротким понятным кодом.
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
    if (PHOTO_TYPES.indexOf(type) < 0) throw new Error('unsupported type');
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
    if (!sniffImage_(bytes, type)) throw new Error('not an image');
    out.push({ name: safeName_(p.name, type, i), type: type, bytes: bytes });
  }
  return out;
}

/** Проверяет фактическую сигнатуру файла (не доверяем MIME/расширению из браузера). */
function sniffImage_(b, type) {
  if (!b || b.length < 12) return false;
  var u = function (i) { return b[i] & 0xFF; };
  // JPEG: FF D8 FF
  if (u(0) === 0xFF && u(1) === 0xD8 && u(2) === 0xFF) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (u(0) === 0x89 && u(1) === 0x50 && u(2) === 0x4E && u(3) === 0x47 &&
      u(4) === 0x0D && u(5) === 0x0A && u(6) === 0x1A && u(7) === 0x0A) return true;
  // WebP: 'RIFF' .... 'WEBP'
  if (u(0) === 0x52 && u(1) === 0x49 && u(2) === 0x46 && u(3) === 0x46 &&
      u(8) === 0x57 && u(9) === 0x45 && u(10) === 0x42 && u(11) === 0x50) return true;
  return false;
}

function safeName_(name, type, i) {
  var ext = type === 'image/png' ? 'png' : (type === 'image/webp' ? 'webp' : 'jpg');
  var base = String(name || '').replace(/[^\w.\- ]+/g, '').slice(-60).trim();
  if (!base || base.indexOf('.') < 0) base = 'foto-' + (i + 1) + '.' + ext;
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
    logErr_('sendMail', err);
    return false;
  }
}

// ─── идемпотентность (кэш + устойчивый скрытый лист) ───────────────────────────

function cleanReqId_(v) {
  var s = String(v == null ? '' : v).replace(/[^\w.\-]/g, '').slice(0, 80);
  return s || '';
}

/** Запоминаем обработанный clientReqId: в кэш (быстро, 6 ч) и в скрытый лист (устойчиво). */
function setProcessed_(key, info) {
  try {
    CacheService.getScriptCache().put('req_' + key, JSON.stringify(info), 21600);
  } catch (err) { /* не критично */ }
  try {
    idempPut_(key, info);
  } catch (err) { logErr_('idempPut', err); }
}

function getProcessed_(key) {
  try {
    var raw = CacheService.getScriptCache().get('req_' + key);
    if (raw) return JSON.parse(raw);
  } catch (err) { /* упадём на устойчивый лист */ }
  try {
    return idempGet_(key);
  } catch (err) {
    return null;
  }
}

/** Скрытый лист идемпотентности. Колонки: reqKey | infoJSON | updated. */
function idempSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(IDEMP_SHEET);
  if (!sh) {
    sh = ss.insertSheet(IDEMP_SHEET);
    sh.appendRow(['reqKey', 'infoJSON', 'updated']);
    sh.setFrozenRows(1);
    try { sh.hideSheet(); } catch (e) { /* ок, если скрыть нельзя */ }
  }
  return sh;
}

function idempFindRow_(sh, key) {
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var keys = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = keys.length - 1; i >= 0; i--) {   // с конца — свежие записи ближе
    if (String(keys[i][0]) === key) return i + 2;
  }
  return 0;
}

function idempGet_(key) {
  var sh = idempSheet_();
  var r = idempFindRow_(sh, key);
  if (!r) return null;
  var json = sh.getRange(r, 2).getValue();
  try { return JSON.parse(json); } catch (e) { return null; }
}

function idempPut_(key, info) {
  var sh = idempSheet_();
  var r = idempFindRow_(sh, key);
  var payload = JSON.stringify(info);
  if (r) {
    sh.getRange(r, 2, 1, 2).setValues([[payload, new Date()]]);
  } else {
    sh.appendRow([key, payload, new Date()]);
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

// ─── выгрузка .xlsx по расписанию ──────────────────────────────────────────────

/**
 * Установка/переустановка планового триггера выгрузки .xlsx. Запускается владельцем
 * из редактора ОДИН раз. Идемпотентна: сперва удаляет прежние триггеры этого
 * обработчика, поэтому дубликатов триггера не возникает.
 */
function setup() {
  var all = ScriptApp.getProjectTriggers();
  for (var i = 0; i < all.length; i++) {
    if (all[i].getHandlerFunction() === 'scheduledXlsxSync') {
      ScriptApp.deleteTrigger(all[i]);
    }
  }
  ScriptApp.newTrigger('scheduledXlsxSync').timeBased().everyHours(1).create();
  Logger.log('Готово: .xlsx будет обновляться по расписанию (раз в час). Дубликатов триггера нет.');
}

/** Плановая выгрузка .xlsx. Сбой логируется, но ничего не ломает (приём заявок независим). */
function scheduledXlsxSync() {
  try { syncXlsx_(); }
  catch (err) { logErr_('scheduledXlsxSync', err); }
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
  Logger.log(id ? DriveApp.getFileById(id).getUrl() : 'Файла ещё нет — запустите scheduledXlsxSync.');
}

// ─── ручные проверки из редактора ──────────────────────────────────────────────

/** Проверка нормализации телефона — запускается из редактора, писем НЕ шлёт. */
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

/** Проверка валидации заявки — из редактора, писем НЕ шлёт, таблицу не трогает. */
function selfTestValidate() {
  var base = { name: 'Tests', phone: '20000000', car: 'BMW', service: 'Dzinēja remonts', serviceSlug: 'remont-dvigatelya' };
  function v(mut) { var d = {}; for (var k in base) d[k] = base[k]; for (var k2 in mut) d[k2] = mut[k2]; return validateRequest_(d); }
  var checks = [
    ['полная заявка', v({}).ok === true],
    ['пустое имя', v({ name: '   ' }).ok === false],
    ['нет телефона', v({ phone: '' }).ok === false],
    ['нет авто', v({ car: '' }).ok === false],
    ['нет услуги', v({ service: '' }).ok === false],
    ['чужой slug', v({ serviceSlug: 'hacker' }).ok === false],
    ['consult допустим', v({ service: 'Konsultācija', serviceSlug: 'consult' }).ok === true],
    ['слишком длинное имя', v({ name: new Array(200).join('x') }).ok === false]
  ];
  var all = true;
  for (var i = 0; i < checks.length; i++) { all = all && checks[i][1]; Logger.log((checks[i][1] ? 'OK  ' : 'FAIL') + '  ' + checks[i][0]); }
  Logger.log(all ? 'Валидация: все проверки пройдены.' : 'Валидация: ЕСТЬ ОШИБКИ.');
}

// ─── вспомогательное ─────────────────────────────────────────────────────────

/** В журнал пишем только код операции и класс ошибки — без телефонов, текста и фото. */
function logErr_(where, err) {
  try { Logger.log('[err] ' + where + ': ' + (err && err.name ? err.name : 'Error')); }
  catch (e) { /* молча */ }
}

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
