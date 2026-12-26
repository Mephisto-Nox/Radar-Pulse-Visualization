# Anleitung: Ein weiteres PDW-Format implementieren

Diese Anleitung beschreibt, wie ein weiteres binäres PDW-Eingangsformat in Radar Pulse Visualization integriert werden kann, ohne die nachgelagerte Aggregation und Anzeige unnötig an das Herstellerformat zu koppeln.

> Diese Anleitung ist ein Implementierungsleitfaden, keine Aussage, dass das Format bereits unterstützt wird. Das derzeitige UDP-Format ist ein projektspezifisches Simulator-/Testformat und kein allgemeiner Herstellerstandard. Siehe [PDW-Format des Simulators](../interfaces/pdw-format-description.md).

## 1. Den aktuellen Datenfluss verstehen

Der Eingang wird in einem zentralen Decoder auf ein internes, formatunabhängiges Modell abgebildet:

1. [`PdwUdpReceiver`](../../backend/src/main/java/com/github/mephisto_nox/radar_pulse_vis/pdw/PdwUdpReceiver.java) empfängt UDP-Datagramme.
2. [`ReceiverStreamRuntime`](../../backend/src/main/java/com/github/mephisto_nox/radar_pulse_vis/receiver/ReceiverStreamRuntime.java) empfängt aktive Multicast-Datagramme.
3. Beide rufen derzeit [`PdwPacketDecoder`](../../backend/src/main/java/com/github/mephisto_nox/radar_pulse_vis/pdw/PdwPacketDecoder.java) auf.
4. Der Decoder liefert einen [`PdwPacketBatch`](../../backend/src/main/java/com/github/mephisto_nox/radar_pulse_vis/pdw/PdwPacketBatch.java) mit normalisierten [`Pdw`](../../backend/src/main/java/com/github/mephisto_nox/radar_pulse_vis/pdw/Pdw.java)-Werten.
5. [`PdwKafkaPublisher`](../../backend/src/main/java/com/github/mephisto_nox/radar_pulse_vis/pdw/PdwKafkaPublisher.java) serialisiert den Batch als JSON. Die Waterfall-, AoA- und Detailverarbeitung konsumieren dieses gemeinsame Modell.

Das Modell verwendet aktuell folgende Einheiten und Wertebereiche:

| Feld | Interne Darstellung | Einschränkungen |
|---|---|---|
| `toaNs` | Ankunftszeit in ns, nichtnegative `long` | Größere unsigned-64-Werte als `Long.MAX_VALUE` sind nicht darstellbar. |
| `rfKHz` | Frequenz in kHz, nichtnegative `long` | Für die Visualisierung wird daraus MHz berechnet. |
| `pwNs` | Pulsbreite in ns, nichtnegative `long` | Für die Visualisierung wird daraus µs berechnet. |
| `powerTenthDbm` | vorzeichenbehaftete Zehntel-dBm als `int` | Zum Beispiel `-359` = `-35,9 dBm`. |
| `aoaHundredthDegree` | Hundertstelgrad als `int` | 0 bis 35 999 für 0° bis 359,99°. |
| `emitterRef` | Empfänger-/Emitterreferenz als `int` | 0 bis 65 535; fehlende Werte müssen bewusst abgebildet werden. |

Der Batch führt außerdem `receiverId`, eine 32-Bit-Paketsequenz als nichtnegatives `long`, `firstToaUs` und die Empfangszeit `receivedAt` mit. Dieses Schema wird von Kafka-Nachrichten und den nachgelagerten Verbrauchern gemeinsam verwendet.

## 2. Das Quellformat verbindlich spezifizieren

Vor der Implementierung eine versionierte, eindeutige Formatspezifikation vom Gerätehersteller oder Sender beschaffen. Keine Annahmen allein aus Beispielpaketen ableiten.

Dokumentieren:

- Transport: UDP-Unicast oder Multicast, Zielport, Sender/Empfänger, maximale Datagrammgröße und Paketierungsregeln.
- Paketaufbau: Header-Länge, Felder, Offsets, Byte-Reihenfolge, Versions-/Typkennungen, optionale Bereiche und Padding.
- PDW-Aufbau: Datensatzlänge, Feld-Offsets, signed/unsigned, Bitfelder, Skalierung, Einheiten, Wertebereiche und reservierte Bits.
- Integrität: Prüfsummenalgorithmus, Abdeckungsbereich, Byte-Reihenfolge des Prüfsummenfelds und Verhalten bei fehlender Prüfsumme.
- Paketsemantik: Sequenzüberlauf, PDW-Anzahl, TOA-Referenz und -Überlauf, Sortierreihenfolge sowie Umgang mit Fragmentierung.
- Kompatibilität: Formatversionen und Erkennung eines falschen oder nicht unterstützten Formats.

Eine Feldtabelle mit Byte-Offsets und mindestens einem echten, freigegebenen Golden-Testvektor anlegen. Herstellerdaten nicht in öffentliche Tests oder Logs übernehmen, wenn sie vertraulich sind.

## 3. Unterstützungsmodell festlegen

Der aktuelle Code hat einen konkreten `PdwPacketDecoder`, aber keine Formatregistrierung oder Formatkonfiguration. Vor dem Coding entscheiden:

- **Format ersetzt das bisherige Format:** Derselbe Decodervertrag bleibt bestehen; Senderkonfiguration und Formatdokumentation werden gemeinsam angepasst.
- **Ein Format pro Deployment, konfigurierbar:** Eine explizite Spring-Konfiguration wählt beim Start einen Decoder. Unbekannte oder nicht unterstützte Kennungen müssen den Start mit einer verständlichen Fehlermeldung verhindern.
- **Mehrere Formate gleichzeitig:** Das Format muss verlässlich pro Eingang bestimmbar sein, zum Beispiel über einen dokumentierten Header oder getrennte Listener. Nicht einfach alle Decoder nacheinander probieren: Das erschwert Diagnose und kann zufällige Fehlinterpretationen gültiger Daten verursachen.

Falls mehrere Decoder benötigt werden, einen kleinen gemeinsamen Decodervertrag einführen, der Datagrammbytes, tatsächliche Datagrammlänge, `receiverId` und Empfangszeit annimmt und einen normalisierten `PdwPacketBatch` zurückgibt. UDP- und Multicast-Aufrufer müssen denselben Auswahlmechanismus verwenden. Ein universeller, frei konfigurierbarer Binärparser ist nicht erforderlich, solange es nur wenige klar definierte Formate gibt.

## 4. Felder verlustfrei normalisieren

Eine explizite Zuordnung vom Quellfeld zum internen Feld erstellen. Die Umrechnung erfolgt im Decoder, nicht in Wasserfall-, AoA- oder Frontend-Code.

- Physikalische Größen in die internen Einheiten umrechnen: TOA und Pulsbreite in ns, Frequenz in kHz, Leistung in 0,1 dBm und AoA in 0,01°.
- Skalierung mit Integerarithmetik durchführen, soweit möglich. Vor Multiplikation auf Überlauf prüfen. Nicht stillschweigend sättigen oder ungültige Werte auf null setzen.
- Rundungsregeln, Auflösung und Informationsverlust dokumentieren. Eine höhere Quellauflösung darf nicht unbemerkt abgeschnitten werden.
- Unsigned-Felder vor der Konvertierung korrekt lesen. Für interne `long`-Werte gilt die Einschränkung `0..Long.MAX_VALUE`; Werte darüber ausdrücklich ablehnen oder das interne Modell in einer separaten, rückwärtskompatibel geplanten Änderung erweitern.
- Fehlende, reservierte oder nicht unterstützte Werte nicht als echte Messwerte ausgeben. Wenn das interne Modell das Feld nicht darstellen kann, die Abbildung oder den Verlust in der Formatspezifikation festhalten.
- `firstToaUs` muss zur tatsächlichen Bedeutung des Quellheaders passen. Wenn nur ein TOA in ns vorliegt, vor der Umrechnung die erlaubte Rundung und den Wertebereich festlegen.
- `receiverId` und `receivedAt` kommen weiterhin aus dem Eingangspfad, nicht aus ungeprüften PDW-Bytes.

Ändert das neue Format die Bedeutung eines kanonischen Felds oder benötigt es neue fachliche Felder, zuerst Auswirkungen auf [`Pdw`](../../backend/src/main/java/com/github/mephisto_nox/radar_pulse_vis/pdw/Pdw.java), `PdwPacketBatch`, Kafka-JSON, `PulseDetailStore`, Aggregatoren und WebSocket-Encoder klären. Die Konsumenten erwarten das aktuelle normalisierte Schema; eine bloße Änderung am Decoder reicht dann nicht.

## 5. Decoder implementieren

Den passenden Decoder im Backend-Paket `pdw` implementieren und die Abhängigkeit sowohl im Unicast- als auch im Multicast-Eingang konsistent verdrahten.

Der Decoder muss:

1. `null`, eine ungültige tatsächliche Datagrammlänge und zu kurze Header ablehnen.
2. Magic/Sync, Formatkennung und unterstützte Version prüfen.
3. Zähler und Feldlängen ohne vorzeichenbehaftete oder arithmetische Überläufe auswerten.
4. Sicherstellen, dass der deklarierte PDW-Block vollständig innerhalb der empfangenen Datagrammlänge liegt.
5. Integritätsprüfung vor der Veröffentlichung durchführen, wenn das Format sie definiert.
6. Nur spezifikationsgemäßes Padding beziehungsweise Trailer akzeptieren; nicht deklarierte Zusatzdaten nicht versehentlich als PDWs interpretieren.
7. Jedes PDW mit korrekter Byte-Reihenfolge lesen, validieren und auf das interne Modell abbilden.
8. Für fehlerhafte Datagramme eine `InvalidPdwDatagramException` mit einer nützlichen, nicht sensitiven Ursache auslösen. Keine ungültigen Teilbatches weitergeben.
9. Einen vollständigen Batch mit `receiverId`, Sequenz, erster TOA, Empfangszeit und mindestens einem PDW liefern.

Das bestehende Format nutzt einen Big-Endian-Header, Little-Endian-PDWs, CRC-32 über den PDW-Block und ignoriert nach dem vollständig deklarierten Payload liegende Filler-Bytes. Diese Details gelten nur für dieses Format; nicht unverändert auf ein neues Format übertragen.

## 6. Tests ergänzen

Die vorhandenen Tests in [`PdwPacketDecoderTest`](../../backend/src/test/java/com/github/mephisto_nox/radar_pulse_vis/pdw/PdwPacketDecoderTest.java) sind ein Muster für direkte Decoder-Tests. Für jedes neue Format einen eigenen Test mit unabhängig aus der Spezifikation erstellten Bytes ergänzen.

Mindestens prüfen:

- Golden-Testvektor: Header, Sequenz, Zeit und alle normalisierten PDW-Felder stimmen exakt.
- Beide Byte-Reihenfolgen und signed/unsigned Grenzwerte.
- Jede erlaubte Formatversion und Ablehnung unbekannter Versionen.
- Zu kurzer Header, abgeschnittenes PDW, falsche deklarierte Länge und ungültige PDW-Anzahl.
- Falsche Integritätsprüfung sowie korrekte Prüfsummenabdeckung.
- Grenzwerte, Skalierung, Überlauf und nicht darstellbare unsigned-64-Werte.
- Padding oder Trailer nur dann, wenn die Spezifikation es erlaubt.
- Mehrere PDWs und Sequenz-/TOA-Überläufe, falls sie zum Format gehören.
- Keine Teilveröffentlichung bei Fehlern.

Die Testdaten so erzeugen oder dokumentieren, dass die erwarteten Byte-Offsets und die Prüfsumme unabhängig vom Decoder nachvollziehbar sind. Ein Test-Helper, der dieselbe fehlerhafte Offsetlogik wie der Decoder wiederholt, ist kein unabhängiger Nachweis.

Wenn Decoder ausgewählt oder Eingänge angepasst werden, zusätzlich sicherstellen, dass UDP und Multicast den richtigen Decoder verwenden und ungültige Pakete weiterhin als verworfen gezählt werden. Bestehende Tests dürfen nicht durch pauschale Änderungen an ihren Erwartungen „repariert“ werden.

## 7. Integration und Betriebsaspekte prüfen

- Verifizieren, dass beide Empfangspfade dieselbe Formatkonfiguration und normalisierte Semantik verwenden.
- Sicherstellen, dass Decoder-Ausnahmen weiterhin in `PdwUdpReceiver` beziehungsweise `ReceiverStreamRuntime` behandelt werden und `PdwIngestMetrics` Empfang, Ablehnung und dekodierte PDWs korrekt zählt.
- Prüfen, dass der Publisher weiterhin vollständige `PdwPacketBatch`-Objekte mit Receiver-ID als Kafka-Schlüssel serialisiert. Bei Schemaänderungen Kafka-Kompatibilität und Consumer-Rollout explizit planen.
- Prüfen, ob Beispielsender, Simulatoren und [PDW-Formatspezifikation](../interfaces/pdw-format-description.md) aktualisiert werden müssen.
- Keine Rohdatagramme oder vollständigen vertraulichen Nutzdaten loggen. Für Diagnosen genügen Zähler, Formatkennung und begrenzte Fehlerursachen.
- Netzwerktopologie, Portfreigaben, Multicast-Gruppe und Interface-Einstellungen in den passenden Deployment-Konfigurationen dokumentieren. UDP-Zustellung ist nicht garantiert; Queue-Verwerfungen und Sequenzlücken bleiben möglich.

## 8. Verifikation vor dem Merge

Vom Verzeichnis `backend/` aus:

```powershell
mvnw.cmd -B -Dtest=PdwPacketDecoderTest test
mvnw.cmd -B verify
```

Außerdem:

- Bei Änderungen an Sender oder Testvektoren die passenden Simulator-/Integrationschecks ausführen.
- Bei Änderungen am kanonischen Modell Frontend-Build und betroffene Backend- sowie Frontend-Tests ausführen.
- Prüfen, dass ungültige Datagramme abgelehnt werden, gültige Daten im Wasserfall und AoA ankommen und im Ingest-Status korrekt gezählt werden.
- Dokumentation, Formatversion und Beispielvektoren gemeinsam mit der Implementierung reviewen.

## Änderungspunkte im Überblick

| Änderung | Typische Stellen |
|---|---|
| Neues Paket-/PDW-Layout | Decoder im Backend-Paket `pdw` |
| Auswahl eines von mehreren Formaten | Spring-Konfiguration und gemeinsame Decoder-Injektion in UDP- und Multicast-Eingang |
| Neue oder anders skalierte Messfelder | `Pdw`, `PdwPacketBatch`, Detail-Store, Aggregatoren und gegebenenfalls WebSocket-Schema |
| Geänderte Quelle/Transportparameter | Receiver-Konfiguration, `application.properties`, Deployment und Senderdokumentation |
| Formatbeispiele und Byte-Referenz | `docs/interfaces/pdw-format-description.md` oder separates versionsbezogenes Formatdokument |
| Regression und Grenzfälle | Backend-Tests unter `backend/src/test/java/.../pdw/` sowie Integrations- und Consumer-Tests |
