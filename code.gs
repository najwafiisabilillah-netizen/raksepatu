// ======================================================
// SMART SHOE CARE - GOOGLE APPS SCRIPT
// ======================================================

const DEVICE_TOKEN = "SMARTSHOE2026";

const SPREADSHEET_ID =
  "1oEvtmeyTpakWnycJxR6cNo2KoIHlrbYUj_SxiFJgJWo";

const SHEET_NAME = "Monitoring";

const RACK_IDS = [
  "RAK-01",
  "RAK-02",
  "RAK-03"
];

const ONLINE_MS = 180000;
const COMMAND_MS = 180000;

// Pencatatan grafik setiap 1 menit
const LOG_EVERY_MS = 60000;

// ======================================================
// UTILITAS
// ======================================================

function props() {
  return PropertiesService.getScriptProperties();
}

function key(rackId, name) {
  return rackId + "_" + name;
}

function validRack(rackId) {
  return RACK_IDS.includes(
    String(rackId || "").toUpperCase()
  );
}

function getSpreadsheet() {
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

function getSheet() {
  const ss = getSpreadsheet();

  let sh = ss.getSheetByName(SHEET_NAME);

  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
  }

  const headers = [
    "Waktu",
    "ID Rak",
    "Suhu (°C)",
    "Kelembapan (%)",
    "Pintu",
    "Servo Kunci",
    "Mode",
    "Pengeringan",
    "UV-C",
    "Status Sepatu",
    "Durasi Pengeringan (detik)",
    "Durasi Heater (detik)"
  ];

  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length)
      .setValues([headers]);

    sh.setFrozenRows(1);
    sh.autoResizeColumns(1, headers.length);

  } else {
    // Menambahkan kolom baru pada spreadsheet lama.
    sh.getRange(1, 1, 1, headers.length)
      .setValues([headers]);
  }

  return sh;
}

function setupMonitoringSheet() {
  getSheet();
  return "Monitoring berhasil disiapkan.";
}

function testSpreadsheet() {
  const ss = getSpreadsheet();
  const sh = getSheet();

  return {
    success: true,
    spreadsheet: ss.getName(),
    sheet: sh.getName()
  };
}

function jsonResponse(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

// ======================================================
// STATUS KONEKSI ESP32
// ======================================================

function touchSeen(rackId) {
  try {
    CacheService.getScriptCache().put(
      key(rackId, "SEEN"),
      String(Date.now()),
      21600
    );
  } catch (e) {}
}

function getLastSeen(rackId, updatedAt) {
  let seen = 0;

  try {
    const cached = CacheService
      .getScriptCache()
      .get(key(rackId, "SEEN"));

    if (cached) {
      seen = Number(cached) || 0;
    }
  } catch (e) {}

  const updated = updatedAt
    ? new Date(updatedAt).getTime()
    : 0;

  return Math.max(seen, updated);
}

// ======================================================
// WEB APP
// ======================================================

function doGet(e) {
  const p = e && e.parameter
    ? e.parameter
    : {};

  if (p.action === "state") {
    if (p.token !== DEVICE_TOKEN) {
      return jsonResponse({
        success: false,
        message: "Device token tidak valid"
      });
    }

    const rackId = String(
      p.rackId || "RAK-01"
    ).toUpperCase();

    if (!validRack(rackId)) {
      return jsonResponse({
        success: false,
        message: "ID rak tidak dikenal"
      });
    }

    return jsonResponse(getDeviceState(rackId));
  }

  return HtmlService
    .createHtmlOutputFromFile("Index")
    .setTitle("Smart Shoe Care")
    .setXFrameOptionsMode(
      HtmlService.XFrameOptionsMode.ALLOWALL
    );
}

// ======================================================
// DATA DARI ESP32
// ======================================================

function doPost(e) {
  const lock = LockService.getScriptLock();

  try {
    if (!e || !e.postData) {
      throw new Error("POST kosong");
    }

    let data;

    if (e.parameter && e.parameter.payload) {
      data = JSON.parse(e.parameter.payload);

    } else if (e.postData.contents) {
      data = JSON.parse(e.postData.contents);

    } else {
      throw new Error("Payload tidak ditemukan");
    }

    if (data.token !== DEVICE_TOKEN) {
      throw new Error("Device token tidak valid");
    }

    const rackId = String(
      data.rackId || ""
    ).toUpperCase();

    if (!validRack(rackId)) {
      throw new Error("ID rak tidak dikenal");
    }

    lock.waitLock(10000);

    try {
      if (data.type === "status") {
        const temperature = Number(data.temperature);
        const humidity = Number(data.humidity);

        if (
          !Number.isFinite(temperature) ||
          !Number.isFinite(humidity) ||
          humidity < 0 ||
          humidity > 100 ||
          temperature < -40 ||
          temperature > 80
        ) {
          throw new Error("Data sensor tidak valid");
        }

        const oldRaw = props().getProperty(
          key(rackId, "STATUS")
        );

        const old = oldRaw
          ? JSON.parse(oldRaw)
          : null;

        const status = {
          rackId: rackId,
          online: true,
          temperature: temperature,
          humidity: humidity,

          doorClosed: data.doorClosed === true,
          locked: data.locked === true,
          drying: data.drying === true,
          uv: data.uv === true,

          uvInterlockReady:
            data.uvInterlockReady === true,

          shoeDry: data.shoeDry === true,

          dryElapsed:
            Number(data.dryElapsed) || 0,

          heaterElapsed:
            Number(data.heaterElapsed) || 0,

          dryEta:
            data.dryEta === undefined ||
            data.dryEta === null
              ? -1
              : Number(data.dryEta),

          mode:
            data.mode === "STORE"
              ? "STORE"
              : "DRY",

          updatedAt: new Date().toISOString()
        };

        props().setProperty(
          key(rackId, "STATUS"),
          JSON.stringify(status)
        );

        touchSeen(rackId);

        // Buat token baru ketika pintu berubah
        // dari terbuka menjadi tertutup.
        const doorJustClosed =
          old &&
          old.doorClosed === false &&
          status.doorClosed === true;

        if (doorJustClosed) {
          issueTokenInternal(
            rackId,
            "AKSES BERIKUTNYA"
          );
        }

        // Catat data jika status berubah atau
        // sudah melewati interval pencatatan.
        const sig = [
          status.doorClosed,
          status.locked,
          status.drying,
          status.uv,
          status.uvInterlockReady,
          status.shoeDry,
          status.mode
        ].join("|");

        const lastLogRaw = props().getProperty(
          key(rackId, "LASTLOG")
        );

        const lastLog = lastLogRaw
          ? JSON.parse(lastLogRaw)
          : { sig: "", t: 0 };

        if (
          sig !== lastLog.sig ||
          Date.now() - lastLog.t >= LOG_EVERY_MS
        ) {
          let statusSepatu = "-";

          if (status.doorClosed && status.locked) {
            if (status.mode === "STORE") {
              statusSepatu = "DISIMPAN";
            } else {
              statusSepatu = status.shoeDry
                ? "KERING"
                : "BELUM";
            }
          }

          getSheet().appendRow([
            new Date(),
            rackId,
            temperature,
            humidity,

            status.doorClosed
              ? "TERTUTUP"
              : "TERBUKA",

            status.locked
              ? "TERKUNCI"
              : "TERBUKA",

            status.mode === "STORE"
              ? "SIMPAN"
              : "PENGERINGAN",

            status.drying
              ? "AKTIF"
              : "NONAKTIF",

            status.uv ? "ON" : "OFF",

            statusSepatu,
            status.dryElapsed,
            status.heaterElapsed
          ]);

          props().setProperty(
            key(rackId, "LASTLOG"),
            JSON.stringify({
              sig: sig,
              t: Date.now()
            })
          );
        }

        return jsonResponse({
          success: true,
          message: "Status berhasil disimpan"
        });
      }

      // ------------------------------------------
      // ACK PERINTAH DARI ESP32
      // ------------------------------------------

      if (data.type === "ack") {
        const raw = props().getProperty(
          key(rackId, "COMMAND")
        );

        const command = raw
          ? JSON.parse(raw)
          : {};

        if (command.commandId === data.commandId) {
          command.unlockRequested = false;
          command.lockRequested = false;
          command.modeRequested = false;
          command.acknowledged = true;

          props().setProperty(
            key(rackId, "COMMAND"),
            JSON.stringify(command)
          );
        }

        return jsonResponse({
          success: true,
          message: "Perintah dikonfirmasi"
        });
      }

      throw new Error("Jenis data tidak dikenal");

    } finally {
      lock.releaseLock();
    }

  } catch (err) {
    return jsonResponse({
      success: false,
      message: err.message
    });
  }
}

// ======================================================
// TOKEN AKSES
// ======================================================

function issueTokenInternal(rackId, purpose) {
  const token = Utilities.getUuid()
    .replace(/-/g, "")
    .substring(0, 8)
    .toUpperCase();

  props().setProperty(
    key(rackId, "ACTIVE_TOKEN"),
    token
  );

  props().setProperty(
    key(rackId, "TOKEN_PURPOSE"),
    purpose
  );

  return token;
}

function initializeDashboard(rackId) {
  rackId = String(
    rackId || "RAK-01"
  ).toUpperCase();

  if (!validRack(rackId)) {
    throw new Error("ID rak tidak dikenal");
  }

  let token = props().getProperty(
    key(rackId, "ACTIVE_TOKEN")
  );

  if (!token) {
    token = issueTokenInternal(
      rackId,
      "PENGGUNAAN"
    );
  }

  return getDashboardData(rackId);
}

function generateNewToken(rackId) {
  rackId = String(
    rackId || "RAK-01"
  ).toUpperCase();

  if (!validRack(rackId)) {
    throw new Error("ID rak tidak dikenal");
  }

  const status = getStatus(rackId);

  if (status.online && !status.doorClosed) {
    throw new Error(
      "Tutup pintu terlebih dahulu."
    );
  }

  const token = issueTokenInternal(
    rackId,
    "MANUAL"
  );

  return {
    success: true,
    token: token,
    purpose: "MANUAL"
  };
}

// ======================================================
// BUKA PINTU DENGAN TOKEN
// ======================================================

function submitDoorToken(rackId, inputToken) {
  rackId = String(
    rackId || ""
  ).toUpperCase();

  if (!validRack(rackId)) {
    throw new Error("ID rak tidak dikenal");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(5000);

  try {
    const savedToken = props().getProperty(
      key(rackId, "ACTIVE_TOKEN")
    );

    const submitted = String(
      inputToken || ""
    ).trim().toUpperCase();

    if (!savedToken) {
      throw new Error(
        "Tidak ada token aktif. Buat token baru."
      );
    }

    if (submitted !== savedToken) {
      throw new Error("Token salah.");
    }

    const status = getStatus(rackId);

    if (status.online && !status.locked) {
      throw new Error("Servo sudah terbuka.");
    }

    props().deleteProperty(
      key(rackId, "ACTIVE_TOKEN")
    );

    props().deleteProperty(
      key(rackId, "TOKEN_PURPOSE")
    );

    const command = {
      commandId: Utilities.getUuid(),
      unlockRequested: true,
      lockRequested: false,
      modeRequested: false,
      setMode: "",
      acknowledged: false,
      createdAt: new Date().toISOString()
    };

    props().setProperty(
      key(rackId, "COMMAND"),
      JSON.stringify(command)
    );

    return {
      success: true,
      message: status.online
        ? "Token valid. Perintah membuka pintu dikirim."
        : "Token valid. Perintah diantrekan, menunggu ESP32."
    };

  } finally {
    lock.releaseLock();
  }
}

// ======================================================
// TUTUP DAN KUNCI PINTU
// ======================================================

function requestCloseDoor(rackId) {
  rackId = String(
    rackId || ""
  ).toUpperCase();

  if (!validRack(rackId)) {
    throw new Error("ID rak tidak dikenal");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(5000);

  try {
    const status = getStatus(rackId);

    if (status.online && status.locked) {
      throw new Error("Servo sudah terkunci.");
    }

    const command = {
      commandId: Utilities.getUuid(),
      unlockRequested: false,
      lockRequested: true,
      modeRequested: false,
      setMode: "",
      acknowledged: false,
      createdAt: new Date().toISOString()
    };

    props().setProperty(
      key(rackId, "COMMAND"),
      JSON.stringify(command)
    );

    return {
      success: true,
      message: status.online
        ? "Perintah tutup dan kunci dikirim."
        : "Perintah diantrekan, menunggu ESP32."
    };

  } finally {
    lock.releaseLock();
  }
}

// ======================================================
// GANTI MODE DRY / STORE
// ======================================================

function requestSetMode(rackId, mode) {
  rackId = String(
    rackId || ""
  ).toUpperCase();

  mode = String(
    mode || ""
  ).toUpperCase();

  if (!validRack(rackId)) {
    throw new Error("ID rak tidak dikenal");
  }

  if (mode !== "DRY" && mode !== "STORE") {
    throw new Error("Mode tidak valid.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(5000);

  try {
    const status = getStatus(rackId);

    const command = {
      commandId: Utilities.getUuid(),
      unlockRequested: false,
      lockRequested: false,
      modeRequested: true,
      setMode: mode,
      acknowledged: false,
      createdAt: new Date().toISOString()
    };

    props().setProperty(
      key(rackId, "COMMAND"),
      JSON.stringify(command)
    );

    const label = mode === "STORE"
      ? "SIMPAN SAJA"
      : "PENGERINGAN";

    return {
      success: true,
      commandId: command.commandId,
      message: status.online
        ? "Perintah mode " + label +
          " berhasil dimasukkan ke antrean ESP32."
        : "Perintah mode " + label +
          " disimpan. Menunggu ESP32 online."
    };

  } finally {
    lock.releaseLock();
  }
}

// ======================================================
// MEMBACA STATUS RAK
// ======================================================

function getStatus(rackId) {
  const raw = props().getProperty(
    key(rackId, "STATUS")
  );

  if (!raw) {
    return {
      rackId: rackId,
      online: false,
      temperature: null,
      humidity: null,
      doorClosed: false,
      locked: false,
      drying: false,
      uv: false,
      uvInterlockReady: false,
      shoeDry: false,
      dryElapsed: 0,
      heaterElapsed: 0,
      dryEta: -1,
      mode: "DRY",
      updatedAt: null
    };
  }

  const status = JSON.parse(raw);

  const lastSeen = getLastSeen(
    rackId,
    status.updatedAt
  );

  status.online =
    Date.now() - lastSeen < ONLINE_MS;

  // Menjaga kompatibilitas status lama.
  if (status.heaterElapsed === undefined) {
    status.heaterElapsed = 0;
  }

  return status;
}

// ======================================================
// STATUS DAN PERINTAH UNTUK ESP32
// ======================================================

function getDeviceState(rackId) {
  const raw = props().getProperty(
    key(rackId, "COMMAND")
  );

  let command = raw
    ? JSON.parse(raw)
    : {
        commandId: "",
        unlockRequested: false,
        lockRequested: false,
        modeRequested: false,
        setMode: ""
      };

  if (
    command.createdAt &&
    Date.now() -
    new Date(command.createdAt).getTime() >
    COMMAND_MS
  ) {
    command = {
      commandId: "",
      unlockRequested: false,
      lockRequested: false,
      modeRequested: false,
      setMode: "",
      acknowledged: true
    };
  }

  return {
    success: true,
    rackId: rackId,
    status: getStatus(rackId),
    command: command,
    commandId: command.commandId || "",
    unlockRequested:
      command.unlockRequested === true,
    lockRequested:
      command.lockRequested === true,
    modeRequested:
      command.modeRequested === true,
    setMode: command.setMode || ""
  };
}

// ======================================================
// RIWAYAT KELEMBAPAN UNTUK GRAFIK
// ======================================================

function getHumidityHistory(rackId) {
  rackId = String(
    rackId || "RAK-01"
  ).toUpperCase();

  if (!validRack(rackId)) {
    throw new Error("ID rak tidak dikenal");
  }

  const sh = getSheet();
  const lastRow = sh.getLastRow();

  if (lastRow < 2) {
    return [];
  }

  const startRow = Math.max(2, lastRow - 119);
  const jumlah = lastRow - startRow + 1;

  const values = sh.getRange(
    startRow,
    1,
    jumlah,
    12
  ).getValues();

  const history = [];

  values.forEach(function(row) {
    if (
      String(row[1]).toUpperCase() !== rackId
    ) {
      return;
    }

    const humidity = Number(row[3]);

    if (
      !Number.isFinite(humidity) ||
      humidity < 0 ||
      humidity > 100
    ) {
      return;
    }

    history.push({
      waktu: new Date(row[0]).getTime(),
      kelembapan: humidity,
      mode: row[6],
      durasiPengeringan: Number(row[10]) || 0,
      durasiHeater: Number(row[11]) || 0
    });
  });

  return history;
}

// ======================================================
// DATA DASHBOARD
// ======================================================

function getDashboardData(rackId) {
  rackId = String(
    rackId || "RAK-01"
  ).toUpperCase();

  if (!validRack(rackId)) {
    throw new Error("ID rak tidak dikenal");
  }

  return {
    success: true,
    rackId: rackId,

    racks: RACK_IDS.map(function(id) {
      return {
        id: id,
        status: getStatus(id),
        active: id === rackId
      };
    }),

    status: getStatus(rackId),

    token: props().getProperty(
      key(rackId, "ACTIVE_TOKEN")
    ) || "",

    tokenPurpose: props().getProperty(
      key(rackId, "TOKEN_PURPOSE")
    ) || "",

    humidityHistory: getHumidityHistory(rackId)
  };
}

// ======================================================
// AUDIO SAMBUTAN SMART SHOE CARE
// ======================================================

function getAudioSambutan() {
  const FILE_ID =
    "1u476KTQNv_Yvyc-Vq0GkTzXqBl7CLVHv";

  try {
    const file = DriveApp.getFileById(FILE_ID);
    const blob = file.getBlob();
    const mimeType = blob.getContentType();

    if (
      mimeType !== "audio/wav" &&
      mimeType !== "audio/x-wav" &&
      mimeType !== "application/octet-stream"
    ) {
      throw new Error(
        "Format audio tidak didukung: " + mimeType
      );
    }

    return Utilities.base64Encode(
      blob.getBytes()
    );

  } catch (error) {
    throw new Error(
      "Gagal mengambil audio sambutan: " +
      error.message
    );
  }
}

// ======================================================
// PENGUJIAN GOOGLE SHEETS
// ======================================================

function testPostManual() {
  const data = {
    token: DEVICE_TOKEN,
    type: "status",
    rackId: "RAK-01",
    temperature: 28.5,
    humidity: 65.2,
    doorClosed: true,
    locked: true,
    drying: false,
    uv: false,
    uvInterlockReady: false,
    shoeDry: false,
    dryElapsed: 0,
    heaterElapsed: 0,
    dryEta: -1,
    mode: "DRY"
  };

  const fakeEvent = {
    postData: {
      contents: JSON.stringify(data),
      type: "application/json"
    }
  };

  const result = doPost(fakeEvent);

  Logger.log(result.getContent());
}