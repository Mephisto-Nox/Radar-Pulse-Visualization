# PDW-Decoder-Plugins

Dieses Dokument beschreibt den Vertrag für externe UDP-PDW-Decoder. Das Backend lädt beim Start genau einen ausgewählten Decoder und verwendet ihn für den Unicast-Eingang und alle aktiven Multicast-Eingänge. Eine Paketformat-Erkennung durch Ausprobieren mehrerer Decoder findet nicht statt.

## Laufzeitmodell

Der integrierte Decoder `simulator-v1` bleibt der Standard. Ein externes Plugin wird als JAR in ein konfiguriertes Plugin-Verzeichnis eingebunden und über `UDP_DECODER_ID` ausgewählt. Das generische Backend-Image muss einmalig Plugin-Laden unterstützen; für weitere Formate ist danach kein Image-Neubau erforderlich. Die Bereitstellung und Auswahl des JARs bleibt eine Deployment-Konfiguration.

Die Registry lädt JARs nur beim Start. Jedes Plugin-JAR muss genau einen `PdwDecoderProvider` über Java `ServiceLoader` bereitstellen. Provider-IDs müssen eindeutig sein, und die SPI-Version muss unterstützt werden. Ein unbekannter Decoder, ein fehlerhaftes Plugin-JAR, eine doppelte ID oder eine inkompatible API-Version verhindert den Start mit einer Diagnose. Wenn `UDP_DECODER_ID` auf `simulator-v1` steht, wird das Plugin-Verzeichnis nicht durchsucht.

Plugins laufen synchron im Backend-Prozess und werden nicht sandboxed. Sie müssen als vertrauenswürdiger Backend-Code behandelt werden. Die Provider-JARs und ihre Abhängigkeiten müssen zu einem selbstständigen Plugin-JAR gebündelt werden; die SPI selbst wird vom Backend bereitgestellt.

## SPI-Version und Artefakt

Die SPI-Version ist über `PdwDecoderSpiVersion.API_VERSION` festgelegt. Für API-Version 1 stellt der Backend-Build ein separates Maven-Artefakt mit Classifier `decoder-spi` bereit:

```text
backend/target/pulse-vision-api-decoder-spi.jar
```

Für lokale Plugin-Entwicklung kann es in das Maven-Repository installiert werden:

```powershell
cd backend
.\mvnw.cmd -B install
```

Ein Plugin-Projekt bindet die passende Version als `provided`-Abhängigkeit ein:

```xml
<dependency>
  <groupId>com.github.mephisto_nox.radar_pulse_vis</groupId>
  <artifactId>pulse-vision-api</artifactId>
  <version>0.1.0-SNAPSHOT</version>
  <classifier>decoder-spi</classifier>
  <scope>provided</scope>
</dependency>
```

Für gebaute Images muss die Plugin-Entwicklung die SPI-Version verwenden, gegen die das Backend-Image gebaut wurde. Nicht rückwärtskompatible Vertragsänderungen erfordern eine neue SPI-Version und passende Backend-Unterstützung.

## Provider implementieren

Der Provider benennt das Format und erzeugt beim Start eine Decoder-Instanz:

```java
public final class VendorV1Provider implements PdwDecoderProvider {
    @Override
    public String id() {
        return "vendor-v1";
    }

    @Override
    public int apiVersion() {
        return PdwDecoderSpiVersion.API_VERSION;
    }

    @Override
    public PdwDatagramDecoder createDecoder() {
        return new VendorV1Decoder();
    }
}
```

Der Provider wird in der Service-Descriptor-Datei registriert:

```text
META-INF/services/com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDecoderProvider
```

Der Inhalt der Datei ist der vollqualifizierte Klassenname:

```text
com.example.radar.VendorV1Provider
```

Der Decoder implementiert:

```java
PdwPacketBatch decode(byte[] datagram, int length, String receiverId, Instant receivedAt)
        throws InvalidPdwDatagramException;
```

Der Decoder muss Header, deklarierte Längen, Wertebereiche und die formatdefinierte Integritätsprüfung validieren. Er muss PDWs auf das kanonische Modell abbilden: TOA und Pulsbreite in ns, Frequenz in kHz, Leistung in Zehntel-dBm und AoA in Hundertstelgrad. Der Batch muss die übergebenen `receiverId` und `receivedAt` unverändert übernehmen sowie Sequenz und erste TOA passend zum Quellformat liefern. Nachgelagerte Kafka-, Waterfall-, AoA- und Pulsdetailverarbeitung erwartet dieses Modell.

## Threading, Puffer und Fehler

- Dieselbe Decoder-Instanz kann gleichzeitig vom Unicast-Thread und mehreren Multicast-Readern aufgerufen werden. Provider und Decoder müssen daher thread-sicher sein; gemeinsam veränderlicher Zustand benötigt eine bewusste Synchronisierung.
- Der UDP-Eingabepuffer wird wiederverwendet. Der Decoder darf das `byte[]` nach der Rückkehr nicht behalten. Nur die ersten `length` Bytes gehören zum Datagramm.
- Decoder laufen im Empfangsthread. Keine Datei-/Netzwerkzugriffe, Warteoperationen oder Paketformat-Erkennung im `decode`-Pfad. Wiederverwendbare Tabellen und ByteBuffer-Views sind Allokationen pro Paket vorzuziehen.
- Fehlerhafte Nutzdaten müssen `InvalidPdwDatagramException` auslösen. Sie werden als abgelehnte Datagramme gezählt und nicht teilweise publiziert.
- Unerwartete Laufzeitfehler oder ein Batch mit abweichender Empfängerkennung/Empfangszeit gelten als Pluginfehler. Der betroffene Unicast-Eingang wird gestoppt oder der Multicast-Stream als fehlgeschlagen markiert; Fehler werden gezählt und protokolliert. Rohdatagramme dürfen nicht geloggt werden.

## Containerkonfiguration

Die konfigurierbaren Eigenschaften sind:

| Variable | Standard | Bedeutung |
|---|---|---|
| `UDP_DECODER_ID` | `simulator-v1` | Auszuwählende Provider-ID |
| `UDP_DECODER_PLUGIN_DIR` | `/opt/pulse-vision/plugins` | JAR-Verzeichnis im Container |

Für Docker Compose wird das Host-Verzeichnis über `DECODER_PLUGIN_DIR` auf `/opt/pulse-vision/plugins` gemountet. Der Mount ist read-only. Zum Beispiel:

```powershell
$env:DECODER_PLUGIN_DIR = "C:\radar\decoder-plugins"
$env:UDP_DECODER_ID = "vendor-v1"
docker compose -f deployment/docker-compose.yml up
```

Das allgemeine Backend-Image mit Plugin-Ladefunktion muss bereits gebaut oder veröffentlicht sein. Nur beim ersten Erstellen/Aktualisieren dieses Images ist `--build` erforderlich; ein neues Decoder-JAR benötigt keinen Image-Neubau.

`vendor-v1.jar` liegt in diesem Verzeichnis und enthält den Service-Descriptor. Im Kubernetes-Beispiel ist `/var/lib/pulse-vision/decoder-plugins` auf dem Node als read-only `hostPath` eingebunden. Der JAR muss auf jedem möglichen Backend-Node bereitgestellt werden. Für produktive Cluster kann der HostPath durch ein kontrolliert bereitgestelltes read-only Volume ersetzt werden.

Beim Wechsel des Formats werden JAR und `UDP_DECODER_ID` gemeinsam geändert und der Container neu gestartet. Die aktive Decoder-ID ist unter `/api/pdw/health` sichtbar. Ein Rollback erfolgt durch Rücksetzen auf die vorherige JAR-/ID-Kombination oder auf `simulator-v1`.

## Leistung und Verifikation

Der SPI-Aufruf erfolgt einmal pro Datagramm und enthält keine Suche oder Reflexion im Paketpfad. Vor einem produktiven Einsatz die eingebaute und externe Implementierung mit denselben generierten Datagrammen und denselben Laufzeitbedingungen vergleichen:

- Datagramme/s und dekodierte PDWs/s bei repräsentativer Zielrate.
- Decode-Latenz (mindestens Median und p99), CPU und Allokationen.
- Queue-Drops, abgelehnte Datagramme und Datenlücken unter Last.
- Verhalten bei abgeschnittenen Paketen, ungültigen Längen, Prüfsummenfehlern und Grenzwerten.

Das Projekt legt keine universelle maximale Eingangsrate fest. Das konkrete Deployment muss einen realistischen Zielwert festlegen und nachweisen, dass der Plugin-Decoder ihn ohne relevante Verschlechterung gegenüber `simulator-v1` und ohne unbounded Ressourcenverbrauch erfüllt.

Der Backend-E2E-Test baut ein separates Plugin-JAR, lädt den Provider, sendet das dokumentierte alternative [PVD1-Testformat](pdw-format-description-plugin-e2e.json) per UDP und prüft die normalisierten Daten am Publisher sowie in Waterfall-Aggregation und Pulsdetail-Store. Das Format ist ausschließlich ein synthetischer Testvektor und kein Herstellerprotokoll.
