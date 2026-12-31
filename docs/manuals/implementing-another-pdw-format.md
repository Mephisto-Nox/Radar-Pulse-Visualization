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

Das Backend bietet eine versionierte [Decoder-Plugin-Schnittstelle](../interfaces/pdw-decoder-plugin.md). Der vorhandene `PdwPacketDecoder` bleibt als `simulator-v1` der Standard. Ein externes Plugin-JAR wird beim Start über `UDP_DECODER_ID` ausgewählt und muss gegen die SPI-Version des Backend-Images gebaut sein.

- **Ein Format pro Container:** Unicast- und alle Multicast-Eingänge einer Backend-Instanz verwenden denselben beim Start gewählten Decoder. Für parallel unterschiedliche Formate werden getrennte Instanzen/Deployments benötigt.
- **Kein Autodetect:** Nicht mehrere Decoder nacheinander auf dasselbe Datagramm anwenden. Das erschwert Diagnose und kann zufällige Fehlinterpretationen gültiger Daten verursachen.
- **Kein Image je Format:** Das generische Backend-Image lädt JARs aus einem extern gemounteten Plugin-Verzeichnis. JAR und Decoder-ID werden über Deployment-Konfiguration gesetzt; bei Änderungen wird der Container neu gestartet.

Die SPI erwartet einen Decoder, der Datagrammbytes, tatsächliche Datagrammlänge, `receiverId` und Empfangszeit annimmt und einen normalisierten `PdwPacketBatch` zurückgibt. Provider müssen eine eindeutige ID und API-Version angeben. Startfehler bei fehlender oder inkompatibler Auswahl werden nicht durch stillen Rückfall auf ein anderes Format verdeckt. Details zu Service-Descriptor, Packaging, Mount und Trust Boundary stehen im Plugin-Leitfaden.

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

Den Decoder als Plugin-Implementierung erstellen und über einen `PdwDecoderProvider` registrieren. Der Plugin-Provider erzeugt den Decoder einmal beim Start. Einmaliges Plugin-Laden und die gemeinsame Auswahl für Unicast und Multicast übernimmt die Backend-Registry; Eingangs-Code muss für ein neues Format nicht angepasst werden.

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

Die vorhandenen Tests in [`PdwPacketDecoderTest`](../../backend/src/test/java/com/github/mephisto_nox/radar_pulse_vis/pdw/PdwPacketDecoderTest.java) sind ein Muster für direkte Decoder-Tests. Für jedes neue Format einen eigenen Test mit unabhängig aus der Spezifikation erstellten Bytes ergänzen. Die Plugin-Auswahl und das Laden eines externen JARs werden zusätzlich in [`PdwDecoderRegistryTest`](../../backend/src/test/java/com/github/mephisto_nox/radar_pulse_vis/pdw/PdwDecoderRegistryTest.java) abgedeckt.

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

Zusätzlich sicherstellen, dass der ausgewählte Decoder in UDP und Multicast denselben normalisierten Batch-Vertrag liefert und ungültige Pakete weiterhin als verworfen gezählt werden. Bestehende Tests dürfen nicht durch pauschale Änderungen an ihren Erwartungen „repariert“ werden.

## 7. Integration und Betriebsaspekte prüfen

- Verifizieren, dass beide Empfangspfade dieselbe Formatkonfiguration und normalisierte Semantik verwenden.
- Sicherstellen, dass fehlerhafte Nutzdaten als Ablehnungen zählen und unerwartete Pluginfehler den betroffenen Eingang explizit stoppen/als fehlgeschlagen markieren. `PdwIngestMetrics` muss Empfang, Ablehnung, Decoderfehler und dekodierte PDWs korrekt zählen.
- Den Plugin-Code als vertrauenswürdigen Backend-Code behandeln; JARs nur aus kontrollierter Quelle und read-only mounten.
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
- Bei Änderungen am kanonischen Modell Frontend-Build und betroffene Backend- sowie Frontend-Tests ausführen. Der Backend-Build erzeugt außerdem das `decoder-spi`-Classifier-JAR.
- Decoder-Durchsatz, p50/p99-Latenz, CPU/Allokationen und Queue-Verwerfungen bei repräsentativer Last mit demselben Datenstrom gegen den eingebauten Decoder vergleichen. Das Deployment muss einen konkreten Zielwert festlegen; es gibt keine universelle PDW-Rate.
- Prüfen, dass ungültige Datagramme abgelehnt werden, gültige Daten im Wasserfall und AoA ankommen und im Ingest-Status korrekt gezählt werden.
- Dokumentation, Formatversion und Beispielvektoren gemeinsam mit der Implementierung reviewen.

## Änderungspunkte im Überblick

| Änderung | Typische Stellen |
|---|---|
| Neues Paket-/PDW-Layout | Decoder im Backend-Paket `pdw` |
| Decoder-Plugin-Auswahl und -Packaging | `pdw.spi`, `PdwDecoderRegistry`, `UDP_DECODER_ID`, Plugin-Verzeichnis und `decoder-spi`-Classifier |
| Neue oder anders skalierte Messfelder | `Pdw`, `PdwPacketBatch`, Detail-Store, Aggregatoren und gegebenenfalls WebSocket-Schema |
| Geänderte Quelle/Transportparameter | Receiver-Konfiguration, `application.properties`, Deployment und Senderdokumentation |
| Formatbeispiele und Byte-Referenz | `docs/interfaces/pdw-format-description.md` oder separates versionsbezogenes Formatdokument |
| Regression und Grenzfälle | Backend-Tests unter `backend/src/test/java/.../pdw/` sowie Integrations- und Consumer-Tests |
