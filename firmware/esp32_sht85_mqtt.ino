/*
 * =======================================================================
 *  IIoT Environmental Monitoring — ESP32 + SHT85 MQTT Node
 * =======================================================================
 *
 *  Hardware : ESP32 DevKit v1 + Sensirion SHT85 (I2C)
 *  Protocol : MQTT over Wi-Fi
 *  Interval : Publish every 5 seconds
 *
 *  This sketch:
 *    1. Connects to a Wi-Fi network.
 *    2. Connects to an MQTT broker with a Last Will & Testament (LWT).
 *    3. Reads temperature & humidity from SHT85 via I2C.
 *    4. Publishes a JSON payload to topic  "factory/env/<ROOM_ID>"
 *       e.g.  {"room":"Room_1","temp":24.50,"hum":45.20,"status":"online"}
 *    5. On unexpected disconnect the broker auto-publishes the LWT:
 *       {"room":"Room_1","status":"offline"}
 *
 *  Libraries required (install via Arduino Library Manager):
 *    - PubSubClient   (Nick O'Leary)
 *    - ArduinoJson    (Benoît Blanchon, v7+)
 *    - arduino-sht    (Sensirion)  — provides SHTSensor
 *
 *  Author : IIoT Dashboard Project
 *  License: MIT
 * =======================================================================
 */

#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <SHTSensor.h>

// ─── CONFIGURATION ────────────────────────────────────────────────────
// Wi-Fi credentials
static const char* WIFI_SSID     = "YOUR_WIFI_SSID";
static const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

// MQTT broker settings
static const char* MQTT_BROKER   = "192.168.1.100";   // Broker IP / hostname
static const int   MQTT_PORT     = 1883;
static const char* MQTT_USER     = "";                 // leave blank if unused
static const char* MQTT_PASS     = "";

// Room identity — change per node (Room_1 … Room_20)
static const char* ROOM_ID       = "Room_1";

// Publishing interval (ms)
static const unsigned long PUBLISH_INTERVAL_MS = 5000;

// I2C pins (ESP32 defaults: SDA = 21, SCL = 22)
static const int I2C_SDA = 21;
static const int I2C_SCL = 22;

// ─── DERIVED CONSTANTS ────────────────────────────────────────────────
// MQTT topic:  factory/env/Room_X
static char MQTT_TOPIC[64];
// MQTT client ID:  ESP32_Room_X
static char MQTT_CLIENT_ID[32];
// LWT payload (offline message)
static char LWT_PAYLOAD[128];

// ─── GLOBAL OBJECTS ───────────────────────────────────────────────────
WiFiClient   wifiClient;
PubSubClient mqttClient(wifiClient);
SHTSensor    sht(SHTSensor::SHT85);

unsigned long lastPublishTime = 0;

// ─── SETUP DERIVED STRINGS ───────────────────────────────────────────
/**
 * @brief Build topic, client-id and LWT payload from ROOM_ID.
 */
void buildMqttStrings() {
  snprintf(MQTT_TOPIC,     sizeof(MQTT_TOPIC),     "factory/env/%s", ROOM_ID);
  snprintf(MQTT_CLIENT_ID, sizeof(MQTT_CLIENT_ID), "ESP32_%s",      ROOM_ID);

  // LWT payload — sent automatically by the broker when this client
  // disconnects unexpectedly (e.g. power loss, network failure).
  StaticJsonDocument<128> doc;
  doc["room"]   = ROOM_ID;
  doc["status"] = "offline";
  serializeJson(doc, LWT_PAYLOAD, sizeof(LWT_PAYLOAD));
}

// ─── WI-FI ────────────────────────────────────────────────────────────
/**
 * @brief Connects to the configured Wi-Fi network.
 *        Blocks until connected, with serial status updates.
 */
void connectToWiFi() {
  Serial.printf("\n[WiFi] Connecting to %s ", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }

  Serial.printf("\n[WiFi] Connected — IP: %s\n", WiFi.localIP().toString().c_str());
}

// ─── MQTT ─────────────────────────────────────────────────────────────
/**
 * @brief Connects (or reconnects) to the MQTT broker.
 *        Registers the Last Will and Testament so the broker can
 *        notify subscribers if this node goes offline unexpectedly.
 *
 *  LWT parameters:
 *    - Topic   : same as publish topic  (factory/env/Room_X)
 *    - Payload : {"room":"Room_X","status":"offline"}
 *    - QoS     : 1  (at-least-once delivery)
 *    - Retain  : true  (so new subscribers immediately see the offline status)
 */
void connectToMQTT() {
  mqttClient.setServer(MQTT_BROKER, MQTT_PORT);

  while (!mqttClient.connected()) {
    Serial.printf("[MQTT] Connecting as %s …\n", MQTT_CLIENT_ID);

    bool connected = mqttClient.connect(
      MQTT_CLIENT_ID,
      MQTT_USER,
      MQTT_PASS,
      MQTT_TOPIC,        // LWT topic
      1,                 // LWT QoS
      true,              // LWT retain
      LWT_PAYLOAD        // LWT payload
    );

    if (connected) {
      Serial.println("[MQTT] Connected ✓");

      // Publish an initial "online" message (retained) so dashboard
      // immediately knows this node is alive.
      publishSensorData(0.0, 0.0, true);
    } else {
      Serial.printf("[MQTT] Connection failed (rc=%d). Retrying in 5 s…\n",
                     mqttClient.state());
      delay(5000);
    }
  }
}

// ─── SENSOR ───────────────────────────────────────────────────────────
/**
 * @brief Initialises the SHT85 sensor over I2C.
 */
void initSensor() {
  Wire.begin(I2C_SDA, I2C_SCL);

  if (sht.init()) {
    Serial.println("[SHT85] Sensor initialised ✓");
    sht.setAccuracy(SHTSensor::SHT_ACCURACY_HIGH);
  } else {
    Serial.println("[SHT85] ✗ Sensor init failed — check wiring!");
  }
}

// ─── PUBLISH ──────────────────────────────────────────────────────────
/**
 * @brief Build and publish a JSON payload with sensor data.
 *
 * @param temperature  Temperature in °C.
 * @param humidity     Relative humidity in %.
 * @param isBootstrap  If true, skip real sensor values (used on first connect).
 */
void publishSensorData(float temperature, float humidity, bool isBootstrap) {
  StaticJsonDocument<256> doc;
  doc["room"]   = ROOM_ID;
  doc["temp"]   = serialized(String(temperature, 2));
  doc["hum"]    = serialized(String(humidity, 2));
  doc["status"] = "online";

  char payload[256];
  serializeJson(doc, payload, sizeof(payload));

  if (mqttClient.publish(MQTT_TOPIC, payload, true)) {  // retained
    if (!isBootstrap) {
      Serial.printf("[PUB] %s  →  %s\n", MQTT_TOPIC, payload);
    }
  } else {
    Serial.println("[PUB] ✗ Publish failed");
  }
}

// ─── ARDUINO ENTRY POINTS ─────────────────────────────────────────────
void setup() {
  Serial.begin(115200);
  Serial.println("\n========================================");
  Serial.println("  IIoT Env Monitor — ESP32 + SHT85");
  Serial.printf("  Room: %s\n", ROOM_ID);
  Serial.println("========================================\n");

  buildMqttStrings();
  connectToWiFi();
  initSensor();
  connectToMQTT();
}

void loop() {
  // Maintain MQTT connection
  if (!mqttClient.connected()) {
    connectToMQTT();
  }
  mqttClient.loop();

  // Publish sensor data every PUBLISH_INTERVAL_MS
  unsigned long now = millis();
  if (now - lastPublishTime >= PUBLISH_INTERVAL_MS) {
    lastPublishTime = now;

    if (sht.readSample()) {
      float temp = sht.getTemperature();
      float hum  = sht.getHumidity();
      publishSensorData(temp, hum, false);
    } else {
      Serial.println("[SHT85] ✗ Read failed — retrying next cycle");
    }
  }
}
