
#include <WiFi.h>
#include <WiFiManager.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <DHT.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <ESP32Servo.h>
#include <math.h>

// ======================================================
// 1. GOOGLE APPS SCRIPT
// ======================================================

const char* SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbwmtSQsmuhP2GbMXrGKkatnDMgw-t26aQkqq9HoiYtE6LVjRbIGfeSLyUJQ5wuDp90/exec";

const char* TOKEN = "SMARTSHOE2026";
const char* RACK_ID = "RAK-01";

// ======================================================
// 2. WIFI MANAGER
// ======================================================

const char* AP_NAME = "SmartShoe-Setup";
const char* AP_PASS = "12345678";

WiFiManager wifiManager;

// ======================================================
// 3. PEMETAAN PIN ESP32
// ======================================================

#define DHTPIN 4
#define DHTTYPE DHT22

#define RELAY_UV 26
#define RELAY_FAN 25
#define RELAY_HEATER 33

#define SERVO_PIN 13
#define DOOR_PIN 32

#define LCD_SDA 21
#define LCD_SCL 22
#define LCD_ADDR 0x27

// ======================================================
// 4. KONFIGURASI SISTEM
// ======================================================

// TRUE = relay aktif ketika pin ESP32 LOW
// FALSE = relay aktif ketika pin ESP32 HIGH
const bool RELAY_ACTIVE_LOW = true;

const float HUM_KERING = 60.0;

const int SERVO_TUTUP = 0;
const int SERVO_BUKA = 90;

const unsigned long SENSOR_INTERVAL = 2000;
const unsigned long SEND_INTERVAL = 10000;
const unsigned long POLL_INTERVAL = 3000;
const unsigned long WIFI_RETRY = 15000;
const unsigned long SAMPLE_INTERVAL = 60000;
const unsigned long DEBOUNCE_MS = 200;
const unsigned long SERIAL_INTERVAL = 5000;
const unsigned long HTTP_TIMEOUT = 20000;

// ======================================================
// 5. OBJEK PERANGKAT
// ======================================================

DHT dht(DHTPIN, DHTTYPE);

LiquidCrystal_I2C lcd(
  LCD_ADDR,
  16,
  2
);

Servo pintuServo;

// ======================================================
// 6. VARIABEL STATUS
// ======================================================

bool pintuRapat = false;
bool terkunci = false;

bool modeKering = true;

bool statusUV = false;
bool statusFan = false;
bool statusHeater = false;

bool statusDry = false;

bool sesiAktif = false;
bool sepatuKering = false;

bool sensorOK = false;

float suhuTerakhir = NAN;
float humTerakhir = NAN;

unsigned long sesiMulai = 0;
unsigned long durasiKering = 0;

unsigned long lastSensor = 0;
unsigned long lastSend = 0;
unsigned long lastPoll = 0;
unsigned long lastWifiTry = 0;
unsigned long lastSample = 0;
unsigned long lastSerial = 0;

bool kirimSegera = false;

String lastCommandId = "";

float histHum[5];
int histN = 0;

int etaMenit = -1;

// ======================================================
// 7. FUNGSI DASAR RELAY
// ======================================================

bool aman() {
  return pintuRapat && terkunci;
}

void setRelay(int pin, bool aktif) {

  if (RELAY_ACTIVE_LOW) {
    digitalWrite(pin, aktif ? LOW : HIGH);
  } else {
    digitalWrite(pin, aktif ? HIGH : LOW);
  }
}

void ubahRelay(
  int pin,
  bool &status,
  bool kondisi,
  const char* nama
) {

  if (status == kondisi) {
    return;
  }

  status = kondisi;

  setRelay(pin, kondisi);

  Serial.printf(
    "%s: %s\n",
    nama,
    kondisi ? "ON" : "OFF"
  );
}

// ======================================================
// 8. KONTROL KIPAS DAN PEMANAS
// ======================================================

void kontrolPengering(bool aktif) {

  // Kipas tetap menyala selama sesi DRY aktif,
  // termasuk setelah RH mencapai 60% atau kurang.
  bool kondisiKipas =
    aktif &&
    aman() &&
    modeKering &&
    sesiAktif &&
    sensorOK &&
    !isnan(humTerakhir);

  // Pemanas hanya menyala jika RH di atas 60%.
  bool kondisiPemanas =
    kondisiKipas &&
    humTerakhir > HUM_KERING;

  ubahRelay(
    RELAY_FAN,
    statusFan,
    kondisiKipas,
    "KIPAS 12V"
  );

  ubahRelay(
    RELAY_HEATER,
    statusHeater,
    kondisiPemanas,
    "PEMANAS 5V"
  );

  // Status pengering mengikuti kipas.
  statusDry = statusFan || statusHeater;
}

// ======================================================
// 9. KONTROL UV-C
// ======================================================

void kontrolUV(bool aktif) {

  // UV-C hanya menyala jika RH di atas 60%
  // dan seluruh kondisi pengaman terpenuhi.
  bool kondisiUV =
    aktif &&
    aman() &&
    statusFan &&
    modeKering &&
    sesiAktif &&
    sensorOK &&
    !isnan(humTerakhir) &&
    humTerakhir > HUM_KERING;

  ubahRelay(
    RELAY_UV,
    statusUV,
    kondisiUV,
    "UV-C"
  );
}

// ======================================================
// 10. MATIKAN SEMUA BEBAN
// ======================================================

void matikanSemuaRelay() {

  ubahRelay(
    RELAY_UV,
    statusUV,
    false,
    "UV-C"
  );

  ubahRelay(
    RELAY_FAN,
    statusFan,
    false,
    "KIPAS 12V"
  );

  ubahRelay(
    RELAY_HEATER,
    statusHeater,
    false,
    "PEMANAS 5V"
  );

  statusDry = false;
}

// ======================================================
// 11. SESI PENGERINGAN
// ======================================================

void mulaiSesi() {

  if (
    !aman() ||
    !modeKering ||
    !sensorOK ||
    sesiAktif
  ) {
    return;
  }

  sesiAktif = true;
  sepatuKering = false;

  sesiMulai = millis();
  durasiKering = 0;

  histN = 0;
  etaMenit = -1;
  lastSample = 0;

  Serial.println();
  Serial.println("SESI PENGERINGAN DIMULAI");

  kirimSegera = true;
}

void akhiriSesi() {

  sesiAktif = false;
  sepatuKering = false;

  durasiKering = 0;

  histN = 0;
  etaMenit = -1;

  matikanSemuaRelay();

  Serial.println("SESI PENGERINGAN BERAKHIR");

  kirimSegera = true;
}

unsigned long elapsedDetik() {

  if (!sesiAktif && !sepatuKering) {
    return 0;
  }

  if (sepatuKering) {
    return durasiKering;
  }

  return (millis() - sesiMulai) / 1000;
}

// ======================================================
// 12. ESTIMASI WAKTU KERING
// ======================================================

void tambahSampel(float h) {

  if (histN < 5) {

    histHum[histN] = h;
    histN++;

  } else {

    for (int i = 0; i < 4; i++) {
      histHum[i] = histHum[i + 1];
    }

    histHum[4] = h;
  }

  if (histN >= 3) {

    float rate =
      (histHum[0] - histHum[histN - 1]) /
      (float)(histN - 1);

    if (rate > 0.05) {

      etaMenit = (int)ceil(
        (h - HUM_KERING) / rate
      );

      if (etaMenit < 1) {
        etaMenit = 1;
      }

    } else {

      etaMenit = -1;
    }
  }

  Serial.printf(
    "Estimasi sisa: %d menit\n",
    etaMenit
  );
}

// ======================================================
// 13. BUKA PINTU
// ======================================================

void bukaPintu() {

  matikanSemuaRelay();

  pintuServo.write(SERVO_BUKA);

  terkunci = false;

  akhiriSesi();

  kirimSegera = true;

  Serial.println("PINTU DIBUKA");
}

// ======================================================
// 14. KUNCI PINTU
// ======================================================

void kunciPintu() {

  if (
    !pintuRapat ||
    digitalRead(DOOR_PIN) != LOW
  ) {

    Serial.println(
      "GAGAL KUNCI: PINTU BELUM TERTUTUP"
    );

    return;
  }

  matikanSemuaRelay();

  pintuServo.write(SERVO_TUTUP);

  terkunci = true;

  Serial.println("PINTU TERKUNCI");

  if (modeKering) {

    // Sesi tetap dimulai meskipun RH sudah <= 60%,
    // supaya kipas tetap dapat berjalan.
    if (sensorOK) {
      mulaiSesi();
    }

  } else {

    akhiriSesi();
  }

  kirimSegera = true;
}

// ======================================================
// 15. GANTI MODE DRY / STORE
// ======================================================

void setModeKering(bool aktif) {

  modeKering = aktif;

  matikanSemuaRelay();

  Serial.println(
    aktif ? "MODE: DRY" : "MODE: STORE"
  );

  if (!aktif) {

    akhiriSesi();

  } else if (aman() && sensorOK) {

    // Mulai sesi pada RH berapa pun.
    // Kipas tetap berjalan setelah RH mencapai target.
    mulaiSesi();
  }

  kirimSegera = true;
}

// ======================================================
// 16. SENSOR PINTU MC-38
// ======================================================

void cekSensorPintu(unsigned long now) {

  static bool rawLast = false;
  static unsigned long rawChange = 0;
  static bool initialized = false;

  // LOW = pintu tertutup.
  bool raw = (digitalRead(DOOR_PIN) == LOW);

  if (!initialized) {

    initialized = true;
    rawLast = raw;
    rawChange = now;
    pintuRapat = raw;

    return;
  }

  if (raw != rawLast) {

    rawLast = raw;
    rawChange = now;
  }

  if (now - rawChange < DEBOUNCE_MS) {
    return;
  }

  if (raw != pintuRapat) {

    pintuRapat = raw;

    if (pintuRapat) {

      Serial.println(
        "MC-38: PINTU TERTUTUP - SIAP DIKUNCI"
      );

    } else {

      Serial.println("MC-38: PINTU TERBUKA");

      terkunci = false;

      matikanSemuaRelay();
      akhiriSesi();
    }

    kirimSegera = true;
  }
}

// ======================================================
// 17. LCD
// ======================================================

void tampilLCD(
  const char* baris1,
  const char* baris2
) {

  char b1[17];
  char b2[17];

  snprintf(b1, sizeof(b1), "%-16s", baris1);
  snprintf(b2, sizeof(b2), "%-16s", baris2);

  lcd.setCursor(0, 0);
  lcd.print(b1);

  lcd.setCursor(0, 1);
  lcd.print(b2);
}

void updateLCD() {

  char l1[24];
  char l2[24];

  if (sensorOK) {

    snprintf(
      l1,
      sizeof(l1),
      "T:%.1fC H:%.0f%%",
      suhuTerakhir,
      humTerakhir
    );

  } else {

    snprintf(l1, sizeof(l1), "Sensor ERROR");
  }

  if (!pintuRapat) {

    snprintf(l2, sizeof(l2), "PINTU TERBUKA");

  } else if (!terkunci) {

    snprintf(l2, sizeof(l2), "SERVO TERBUKA");

  } else if (!modeKering) {

    snprintf(l2, sizeof(l2), "MODE SIMPAN");

  } else if (sepatuKering) {

    snprintf(l2, sizeof(l2), "SEPATU KERING");

  } else {

    snprintf(
      l2,
      sizeof(l2),
      "F:%s UV:%s",
      statusFan ? "ON" : "OFF",
      statusUV ? "ON" : "OFF"
    );
  }

  tampilLCD(l1, l2);
}

// ======================================================
// 18. WIFI MANAGER
// ======================================================

void apModeCallback(WiFiManager* wm) {

  Serial.println();
  Serial.println("================================");
  Serial.println("PORTAL KONFIGURASI WIFI");
  Serial.println("================================");

  Serial.print("Hotspot: ");
  Serial.println(AP_NAME);

  Serial.println("Alamat: 192.168.4.1");

  tampilLCD("Hubungkan HP ke", AP_NAME);
}

bool connectWiFi() {

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);

  wifiManager.setAPCallback(apModeCallback);
  wifiManager.setConfigPortalTimeout(180);
  wifiManager.setConnectTimeout(20);

  Serial.println("MENGHUBUNGKAN WIFI...");

  // Jika WiFi tersimpan gagal dihubungkan,
  // portal konfigurasi akan dibuka.
  bool ok = wifiManager.autoConnect(
    AP_NAME,
    AP_PASS
  );

  if (
    ok &&
    WiFi.status() == WL_CONNECTED
  ) {

    Serial.println("WIFI TERHUBUNG");

    Serial.print("SSID: ");
    Serial.println(WiFi.SSID());

    Serial.print("IP: ");
    Serial.println(WiFi.localIP());

    tampilLCD("WIFI TERHUBUNG", "SMART SHOE CARE");

    return true;
  }

  Serial.println("WIFI BELUM TERHUBUNG");

  tampilLCD("WIFI OFFLINE", "Coba reconnect");

  return false;
}

// Portal manual untuk mengganti WiFi
// walaupun WiFi lama masih tersambung.
void bukaPortalWiFi() {

  matikanSemuaRelay();

  Serial.println();
  Serial.println("MEMBUKA PORTAL WIFI MANUAL");

  tampilLCD("PORTAL WIFI", AP_NAME);

  wifiManager.setConfigPortalTimeout(180);

  bool ok = wifiManager.startConfigPortal(
    AP_NAME,
    AP_PASS
  );

  if (
    ok &&
    WiFi.status() == WL_CONNECTED
  ) {

    Serial.println("WIFI BARU BERHASIL TERHUBUNG");

    Serial.print("SSID: ");
    Serial.println(WiFi.SSID());

    Serial.print("IP: ");
    Serial.println(WiFi.localIP());

  } else {

    Serial.println("PORTAL WIFI SELESAI / TIMEOUT");
  }

  kirimSegera = true;
  updateLCD();
}

// ======================================================
// 19. RECONNECT WIFI DAN PERINTAH SERIAL
// ======================================================

void cekWiFi(unsigned long now) {

  if (WiFi.status() == WL_CONNECTED) {
    return;
  }

  if (now - lastWifiTry < WIFI_RETRY) {
    return;
  }

  lastWifiTry = now;

  Serial.println("WIFI TERPUTUS - RECONNECT");

  WiFi.reconnect();
}

void cekSerialWiFi() {

  if (!Serial.available()) {
    return;
  }

  String perintah = Serial.readStringUntil('\n');

  perintah.trim();
  perintah.toUpperCase();

  if (perintah == "WIFI") {
    bukaPortalWiFi();
  }
}

// ======================================================
// 20. HTTP GET
// ======================================================

String httpGet(const String& url) {

  WiFiClientSecure client;
  client.setInsecure();

  HTTPClient http;

  http.setTimeout(HTTP_TIMEOUT);

  http.setFollowRedirects(
    HTTPC_FORCE_FOLLOW_REDIRECTS
  );

  if (!http.begin(client, url)) {

    Serial.println("HTTP GET: GAGAL MEMULAI");

    return "";
  }

  int code = http.GET();

  String body = "";

  Serial.printf("HTTP GET CODE: %d\n", code);

  if (code > 0) {

    body = http.getString();

    Serial.println("RESPONS GET:");
    Serial.println(body);

  } else {

    Serial.printf(
      "HTTP GET ERROR: %s\n",
      http.errorToString(code).c_str()
    );
  }

  http.end();

  return body;
}

// ======================================================
// 21. HTTP POST GOOGLE APPS SCRIPT
// ======================================================

String postJson(const String& json) {

  WiFiClientSecure client;
  client.setInsecure();

  HTTPClient http;

  http.setTimeout(HTTP_TIMEOUT);

  http.setFollowRedirects(
    HTTPC_DISABLE_FOLLOW_REDIRECTS
  );

  const char* headerKeys[] = {
    "Location"
  };

  http.collectHeaders(headerKeys, 1);

  if (!http.begin(client, SCRIPT_URL)) {

    Serial.println("HTTP POST: GAGAL MEMULAI");

    return "";
  }

  http.addHeader(
    "Content-Type",
    "application/json"
  );

  http.addHeader(
    "Accept",
    "application/json"
  );

  Serial.println();
  Serial.println("MENGIRIM POST KE GOOGLE APPS SCRIPT");
  Serial.println(json);

  int code = http.POST(json);

  String body = http.getString();
  String redirectUrl = http.header("Location");

  Serial.printf("HTTP POST CODE: %d\n", code);

  if (redirectUrl.length() > 0) {

    Serial.println("URL REDIRECT:");
    Serial.println(redirectUrl);
  }

  if (code <= 0) {

    Serial.printf(
      "HTTP POST ERROR: %s\n",
      http.errorToString(code).c_str()
    );
  }

  http.end();

  // Menangani redirect Google secara manual.
  if (
    (code == 301 ||
     code == 302 ||
     code == 303 ||
     code == 307 ||
     code == 308) &&
    redirectUrl.length() > 0
  ) {

    Serial.println("MENGAMBIL RESPONS REDIRECT");

    body = httpGet(redirectUrl);
  }

  Serial.println("RESPONS AKHIR:");
  Serial.println(body);

  return body;
}

// ======================================================
// 22. KIRIM STATUS KE GOOGLE SHEETS
// ======================================================

bool sendStatus() {

  if (WiFi.status() != WL_CONNECTED) {

    Serial.println("STATUS TIDAK DIKIRIM: WIFI OFF");

    return false;
  }

  if (!sensorOK) {

    Serial.println("STATUS TIDAK DIKIRIM: SENSOR ERROR");

    return false;
  }

  // Status pengering adalah gabungan kipas/pemanas.
  statusDry = statusFan || statusHeater;

  String json = "{";

  json += "\"token\":\"" + String(TOKEN) + "\",";
  json += "\"type\":\"status\",";
  json += "\"rackId\":\"" + String(RACK_ID) + "\",";

  json += "\"temperature\":" + String(suhuTerakhir, 2) + ",";
  json += "\"humidity\":" + String(humTerakhir, 2) + ",";

  json += "\"doorClosed\":";
  json += (pintuRapat ? "true" : "false");
  json += ",";

  json += "\"locked\":";
  json += (terkunci ? "true" : "false");
  json += ",";

  json += "\"drying\":";
  json += (statusDry ? "true" : "false");
  json += ",";

  json += "\"uv\":";
  json += (statusUV ? "true" : "false");
  json += ",";

  json += "\"uvInterlockReady\":";
  json += (aman() ? "true" : "false");
  json += ",";

  json += "\"shoeDry\":";
  json += (sepatuKering ? "true" : "false");
  json += ",";

  json += "\"dryElapsed\":" + String(elapsedDetik()) + ",";
  json += "\"dryEta\":" + String(etaMenit) + ",";

  json += "\"mode\":\"";
  json += (modeKering ? "DRY" : "STORE");
  json += "\"";

  json += "}";

  String response = postJson(json);

  bool berhasil =
    response.indexOf("\"success\":true") >= 0;

  Serial.println(
    berhasil
      ? "DATA BERHASIL DISIMPAN"
      : "DATA GAGAL DISIMPAN"
  );

  return berhasil;
}

// ======================================================
// 23. ACK PERINTAH DASHBOARD
// ======================================================

void sendAck(const String& commandId) {

  if (WiFi.status() != WL_CONNECTED) {
    return;
  }

  String json = "{";

  json += "\"token\":\"" + String(TOKEN) + "\",";
  json += "\"type\":\"ack\",";
  json += "\"rackId\":\"" + String(RACK_ID) + "\",";
  json += "\"commandId\":\"" + commandId + "\"";

  json += "}";

  String response = postJson(json);

  if (
    response.indexOf("\"success\":true") >= 0
  ) {

    Serial.println("ACK BERHASIL DIKIRIM");

  } else {

    Serial.println("ACK GAGAL DIKIRIM");
  }
}

// ======================================================
// 24. PEMBACA JSON
// ======================================================

int posisiNilaiJSON(
  const String& body,
  const String& field
) {

  String target = "\"" + field + "\"";

  int p = body.indexOf(target);

  if (p < 0) {
    return -1;
  }

  p += target.length();

  while (
    p < body.length() &&
    isspace(body[p])
  ) {
    p++;
  }

  if (
    p >= body.length() ||
    body[p] != ':'
  ) {
    return -1;
  }

  p++;

  while (
    p < body.length() &&
    isspace(body[p])
  ) {
    p++;
  }

  return p;
}

bool jsonBool(
  const String& body,
  const String& field
) {

  int p = posisiNilaiJSON(body, field);

  if (p < 0) {
    return false;
  }

  return body.substring(p, p + 4) == "true";
}

String jsonString(
  const String& body,
  const String& field
) {

  int p = posisiNilaiJSON(body, field);

  if (p < 0 || p >= body.length()) {
    return "";
  }

  if (body[p] != '"') {
    return "";
  }

  p++;

  int e = body.indexOf('"', p);

  if (e < 0) {
    return "";
  }

  return body.substring(p, e);
}

// ======================================================
// 25. CEK PERINTAH DASHBOARD
// ======================================================

void cekPerintah() {

  if (WiFi.status() != WL_CONNECTED) {
    return;
  }

  String url =
    String(SCRIPT_URL) +
    "?action=state&token=" + TOKEN +
    "&rackId=" + RACK_ID;

  String body = httpGet(url);

  if (body.length() == 0) {
    return;
  }

  if (
    body.indexOf("\"success\":true") < 0
  ) {

    Serial.println("RESPONS DASHBOARD TIDAK VALID");
    Serial.println(body);

    return;
  }

  bool buka = jsonBool(body, "unlockRequested");
  bool tutup = jsonBool(body, "lockRequested");
  bool gantiMode = jsonBool(body, "modeRequested");

  if (!buka && !tutup && !gantiMode) {
    return;
  }

  String commandId = jsonString(
    body,
    "commandId"
  );

  if (commandId.length() == 0) {
    return;
  }

  if (commandId == lastCommandId) {
    return;
  }

  Serial.println();
  Serial.println("PERINTAH BARU DARI DASHBOARD");
  Serial.println(commandId);

  bool berhasil = false;

  if (buka) {

    bukaPintu();

    berhasil = true;

  } else if (tutup) {

    if (pintuRapat) {

      kunciPintu();

      berhasil = terkunci;

    } else {

      Serial.println("PINTU MASIH TERBUKA");
    }

  } else if (gantiMode) {

    String setMode = jsonString(
      body,
      "setMode"
    );

    if (setMode == "DRY") {

      setModeKering(true);

      berhasil = true;

    } else if (setMode == "STORE") {

      setModeKering(false);

      berhasil = true;
    }
  }

  if (berhasil) {

    lastCommandId = commandId;

    sendAck(commandId);

  } else {

    Serial.println("PERINTAH GAGAL DIPROSES");
  }

  kirimSegera = true;
}

// ======================================================
// 26. PEMBACAAN SENSOR DHT22
// ======================================================

void bacaSensor() {

  float h = dht.readHumidity();
  float t = dht.readTemperature();

  // Validasi pembacaan DHT22.
  if (
    isnan(h) ||
    isnan(t) ||
    h < 0 ||
    h > 100
  ) {

    sensorOK = false;

    Serial.println("ERROR: DHT22 GAGAL DIBACA");

    matikanSemuaRelay();

    updateLCD();

    kirimSegera = true;

    return;
  }

  sensorOK = true;

  suhuTerakhir = t;
  humTerakhir = h;

  // Jika pintu tidak aman, mode STORE,
  // atau sesi belum aktif, matikan semua beban.
  if (
    !aman() ||
    !modeKering ||
    !sesiAktif
  ) {

    matikanSemuaRelay();

    updateLCD();

    return;
  }

  // Tandai target kelembapan tercapai.
  // Sesi tidak dihentikan agar kipas tetap ON.
  if (humTerakhir <= HUM_KERING) {

    if (!sepatuKering) {

      sepatuKering = true;

      durasiKering =
        (millis() - sesiMulai) / 1000;

      etaMenit = 0;

      Serial.println();
      Serial.println("================================");
      Serial.println("TARGET KELEMBAPAN TERCAPAI");
      Serial.println("RH SUDAH 60% ATAU KURANG");
      Serial.println("KIPAS TETAP MENYALA");
      Serial.println("PEMANAS OFF - UV-C OFF");

      Serial.printf(
        "Durasi: %lu detik\n",
        durasiKering
      );

      Serial.println("================================");

      kirimSegera = true;
    }

  } else {

    // Jika RH naik lagi di atas 60%,
    // pemanas dan UV-C dapat aktif kembali.
    sepatuKering = false;
  }

  // Kipas tetap ON selama sesi DRY aktif.
  // Pemanas hanya ON jika RH > 60%.
  kontrolPengering(true);

  // UV-C hanya ON jika RH > 60%.
  kontrolUV(true);

  // Estimasi hanya dihitung sebelum target tercapai.
  if (!sepatuKering) {

    if (
      histN == 0 ||
      millis() - lastSample >= SAMPLE_INTERVAL
    ) {

      lastSample = millis();

      tambahSampel(humTerakhir);
    }
  }

  updateLCD();
}

// ======================================================
// 27. STATUS SERIAL MONITOR
// ======================================================

void tampilStatusSerial(unsigned long now) {

  if (now - lastSerial < SERIAL_INTERVAL) {
    return;
  }

  lastSerial = now;

  statusDry = statusFan || statusHeater;

  Serial.println();
  Serial.println("========== STATUS SMART SHOE ==========");

  if (sensorOK) {

    Serial.printf(
      "Suhu       : %.1f C\n",
      suhuTerakhir
    );

    Serial.printf(
      "Kelembapan : %.1f %%\n",
      humTerakhir
    );

  } else {

    Serial.println("DHT22      : ERROR");
  }

  Serial.printf(
    "Pintu      : %s\n",
    pintuRapat ? "TERTUTUP" : "TERBUKA"
  );

  Serial.printf(
    "Servo      : %s\n",
    terkunci ? "TERKUNCI" : "TERBUKA"
  );

  Serial.printf(
    "Mode       : %s\n",
    modeKering ? "DRY" : "STORE"
  );

  Serial.printf(
    "Pengering  : %s\n",
    statusDry ? "ON" : "OFF"
  );

  Serial.printf(
    "Kipas 12V  : %s\n",
    statusFan ? "ON" : "OFF"
  );

  Serial.printf(
    "UV-C 12V   : %s\n",
    statusUV ? "ON" : "OFF"
  );

  Serial.printf(
    "Pemanas 5V : %s\n",
    statusHeater ? "ON" : "OFF"
  );

  Serial.printf(
    "WiFi       : %s\n",
    WiFi.status() == WL_CONNECTED
      ? "TERHUBUNG"
      : "TERPUTUS"
  );

  Serial.printf(
    "Sesi       : %s\n",
    sesiAktif ? "AKTIF" : "TIDAK AKTIF"
  );

  Serial.printf(
    "Estimasi   : %d menit\n",
    etaMenit
  );

  Serial.println("=======================================");
}

// ======================================================
// 28. SETUP
// ======================================================

void setup() {

  Serial.begin(115200);

  delay(500);

  Serial.println();
  Serial.println("=======================================");
  Serial.println("       SMART SHOE CARE SYSTEM");
  Serial.println(" ESP32 + DHT22 + MC-38 + 3 RELAY");
  Serial.println("=======================================");

  // Sensor pintu.
  pinMode(DOOR_PIN, INPUT_PULLUP);

  // Inisialisasi output relay.
  pinMode(RELAY_UV, OUTPUT);
  pinMode(RELAY_FAN, OUTPUT);
  pinMode(RELAY_HEATER, OUTPUT);

  // Pastikan semua relay OFF saat startup.
  setRelay(RELAY_UV, false);
  setRelay(RELAY_FAN, false);
  setRelay(RELAY_HEATER, false);

  statusUV = false;
  statusFan = false;
  statusHeater = false;
  statusDry = false;

  // LCD.
  Wire.begin(LCD_SDA, LCD_SCL);

  lcd.init();
  lcd.backlight();

  tampilLCD("SMART SHOE CARE", "Memulai...");

  // DHT22.
  dht.begin();

  // Servo.
  pintuServo.setPeriodHertz(50);

  pintuServo.attach(
    SERVO_PIN,
    500,
    2400
  );

  delay(100);

  // Baca kondisi awal pintu.
  pintuRapat = (digitalRead(DOOR_PIN) == LOW);

  // Servo tidak mengunci otomatis saat startup.
  pintuServo.write(SERVO_BUKA);

  terkunci = false;

  Serial.println(
    pintuRapat
      ? "STARTUP: PINTU TERTUTUP"
      : "STARTUP: PINTU TERBUKA"
  );

  Serial.println("SERVO: MENUNGGU PERINTAH KUNCI");

  // Hubungkan WiFi.
  tampilLCD("Menghubungkan", "WiFi...");

  connectWiFi();

  delay(500);

  // Pembacaan sensor pertama.
  bacaSensor();

  kirimSegera = true;

  lastSensor = millis();
  lastPoll = millis();
  lastSend = millis();
  lastSerial = millis();
}

// ======================================================
// 29. LOOP UTAMA
// ======================================================

void loop() {

  unsigned long now = millis();

  // 1. Perintah manual membuka portal WiFi.
  cekSerialWiFi();

  // 2. Membaca kondisi pintu.
  cekSensorPintu(now);

  // 3. Pengaman utama.
  if (!aman()) {
    matikanSemuaRelay();
  }

  // 4. Memeriksa koneksi WiFi.
  cekWiFi(now);

  // 5. Membaca DHT22 setiap 2 detik.
  if (now - lastSensor >= SENSOR_INTERVAL) {

    lastSensor = now;

    bacaSensor();
  }

  // 6. Memeriksa perintah dashboard.
  if (now - lastPoll >= POLL_INTERVAL) {

    lastPoll = now;

    cekPerintah();
  }

  // 7. Mengirim status ke Google Sheets.
  if (
    kirimSegera ||
    now - lastSend >= SEND_INTERVAL
  ) {

    lastSend = now;
    kirimSegera = false;

    sendStatus();
  }

  // 8. Status berkala Serial Monitor.
  tampilStatusSerial(now);

  delay(10);
}
