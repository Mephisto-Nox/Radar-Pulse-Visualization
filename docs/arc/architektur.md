# Architekturüberblick – Radar Pulse Visualization

Kompakte Architekturdokumentation nach arc42. Sie beschreibt den Stand des Quellcodes und der Deployment-Dateien; produktive Betriebswerte können davon abweichen.

## 1. Einführung und Ziele

Radar Pulse Visualization nimmt PDW-Datagramme entgegen und stellt daraus Wasserfall, Einfallswinkel (AOA) und pulsbezogene Detailansichten bereit.

| Ziel | Umsetzung |
|---|---|
| Hoher UDP-Eingang ohne Kafka-Wartezeit im Empfangsthread | Begrenzte Queue und separater Publisher-Thread |
| Live-Visualisierung mit begrenztem Speicher | Aggregation in 100-ms-Zeilen, 30 Sekunden Historie |
| Browser erhält kompakte Daten | Wasserfall-Histogramme, AOA-Kacheln und begrenzte Pulsdetails statt unbeschränkter Rohdaten |
| Fehler im Datenpfad erkennen | Health-Endpunkte, UI-Status, Lücken- und Verzögerungsanzeige |

## 2. Randbedingungen

- Monorepo mit Java 25 / Spring Boot Backend und Angular 22 Frontend.
- Kafka ist der Puffer und Verteilpunkt zwischen UDP-Eingang und den Projektionen.
- Ein beim Backendstart gewählter PDW-Decoder normalisiert das konfigurierte Datagrammformat auf den gemeinsamen Batch-Vertrag. Zusätzliche Decoder können als externe JARs geladen werden.
- Redis speichert Empfänger-/Multicast-Konfiguration und koordiniert aktive Stream-Lesevorgänge über Instanz-Leases.
- Der integrierte UDP-Datensatz ist das projektspezifische Simulator-/Testformat, kein festgelegter Herstellerstandard: [PDW-Format](../interfaces/pdw-format-description.md). Weitere Formate können über die [Decoder-Plugin-Schnittstelle](../interfaces/pdw-decoder-plugin.md) eingebunden werden.
- Die Receiver-ID wird statisch konfiguriert (`RECEIVER_ID`); sie steht nicht im Datagramm.
- Lokale Ausführung über Docker Compose; Kubernetes-Manifeste sind Beispiele mit zu ersetzenden Image- und Ingress-Werten.

## 3. Kontextabgrenzung

```mermaid
flowchart LR
  RX[PDW-Empfänger / Simulator] -->|UDP, Binärformat| API[Radar Pulse Visualization Backend]
  API -->|JSON-Batches| K[(Apache Kafka)]
  K --> WC[Waterfall-Aggregator]
  K --> AC[AOA-Aggregator]
  K --> DC[Pulse-Detail-Store]
  WC -->|/ws/waterfall, PVWF| UI[Angular-Weboberfläche]
  AC -->|/ws/aoa, PVAO| UI
  DC -->|/ws/pulse-detail, /api/pulses/detail| UI
  API -->|/v1/receivers| Redis[(Redis)]
  UI -->|HTTP| API
  U[Browser-Nutzer] --> UI
```

Das Backend verantwortet Validierung, Kafka-Publikation, Aggregation und Kachelbereitstellung. Die Oberfläche konfiguriert Ansichten, zeichnet Canvas-Darstellungen und zeigt Daten- sowie Verbindungsstatus. Kafka und der externe PDW-Sender liegen außerhalb der Systemgrenze.

## 4. Lösungsstrategie

- UDP-Empfang, Validierung und Kafka-Publikation sind voneinander entkoppelt; eine volle Publisher-Queue verwirft neue Batches und blockiert den UDP-Empfang nicht.
- Waterfall und AOA konsumieren denselben Kafka-Topic mit **eigenen Consumer-Gruppen**, damit beide Projektionen unabhängig arbeiten.
- Beide Aggregatoren verwenden Empfangszeit als Event-Zeit, tolerieren begrenzte Verspätung und markieren Sequenzlücken.
- Der Server verdichtet Daten vor dem Versand. Browser erhalten binäre WebSocket-Kacheln; Status und Konfiguration werden als JSON ausgetauscht.
- Frontend-Routen `/start`, `/waterfall`, `/aoa` und `/pulse-detail` stellen getrennte Arbeitsansichten bereit; `/dashboard` leitet auf `/waterfall` um.

## 5. Bausteinsicht

| Baustein | Verantwortung |
|---|---|
| `pdw` | UDP-Socket, versionierte Decoder-SPI, eingebauter Decoder, Startzeit-Plugin-Registry, PDW-Datentypen, begrenzte Publish-Queue, Kafka-Publisher |
| `waterfall` | Kafka-Consumer, 100-ms-Histogrammzeilen, Historie, Zoom-/Übersichtskacheln und `/ws/waterfall` |
| `aoa` | Eigenständiger Kafka-Consumer, kompakte AOA-Zeilen, clientkonfigurierte Kacheln und `/ws/aoa` |
| `detail` | Begrenzter, flüchtiger Pulsdetail-Cache sowie REST- und WebSocket-Zugriff |
| `receiver` | Empfänger-, Stream- und Multicast-Konfiguration; Redis-Leases für aktive Instanzen |
| `api` | Receiver-, Health- und Ingest-Status-Endpunkte |
| Angular `app` | Routing, Sprache/Theme, Seitensteuerung, WebSocket-Clients und Canvas-Rendering |
| `deployment` | Lokales Compose, produktionsorientiertes Compose und Kubernetes-Beispiele |

Wasserfallzeilen enthalten 600 Frequenz- und 41 Amplitudenbins; Zoomkacheln verwenden 2.000 Frequenzbins. AOA nutzt 360 Winkelbins und je nach Darstellungsmodus radiale Bins sowie eine begrenzte Punktauswahl.

## 6. Laufzeitsicht

1. Beim Start wählt die Plugin-Registry genau einen Decoder anhand von `UDP_DECODER_ID`. Externe Provider-JARs werden aus dem konfigurierten read-only Plugin-Verzeichnis geladen; fehlende oder inkompatible Auswahlen verhindern den Start.
2. `PdwUdpReceiver` und alle Multicast-Reader rufen dieselbe thread-sichere Decoderinstanz mit Datagrammbytes, tatsächlicher Länge, Receiver-ID und Empfangszeit auf.
3. Der integrierte `simulator-v1`-Decoder prüft Header, Sync-Wort, deklarierte Länge und CRC-32 über die PDW-Nutzdaten. Ungültige Datagramme werden verworfen und gezählt; Plugin-Decoder müssen dieselbe Validierungs- und Normalisierungsverantwortung erfüllen.
4. `PdwKafkaPublisher` serialisiert gültige normalisierte Batches als JSON und sendet sie mit Receiver-ID als Schlüssel an den konfigurierten Topic.
5. Waterfall- und AOA-Consumer aggregieren unabhängig. Verspätete Batches können Zeilen innerhalb der Retention korrigieren; ältere Batches werden verworfen.
6. Pulse-Detail-Daten werden in einem begrenzten, empfängerspezifischen Cache gehalten und nur für abonnierte Detailansichten über das WebSocket oder REST bereitgestellt.
7. WebSocket-Clients senden ihre Ansichtsparameter. Das Backend liefert geänderte Kacheln beziehungsweise Detaildaten; die Browser aktualisieren ihre Anzeige.

## 7. Verteilungssicht

- **Lokal:** Kafka, Backend und Nginx-Frontend laufen als Compose-Services. UDP ist standardmäßig auf Host-Port 5005, die UI auf 8080 erreichbar; Nginx proxyt HTTP/API- und WebSocket-Anfragen zum Backend.
- **Produktion:** `docker-compose.prod.yml` erwartet veröffentlichte Images und einen externen Kafka-Broker.
- **Kubernetes:** Backend, Frontend und Ingress sind separat beschrieben. Image-Tags und Ingress-Host müssen vor Einsatz angepasst werden; das Backend-Manifest setzt Ressourcenanforderungen und -limits.
- Die Backend-Anwendung bindet UDP standardmäßig an `0.0.0.0`; Netzwerkzugriff und Kafka-Zugang sind daher Deployment-Aufgaben.

## 8. Querschnittliche Konzepte

- **Zeit und Retention:** Waterfall- und AOA-Zeilen verwenden 100-ms-Intervalle und bis zu 30 Sekunden Empfangszeit-Historie. Pulsdetails werden zusätzlich in einem begrenzten, volatilem Cache gehalten.
- **Überlast:** Publisher-Queue und Detaildatenpuffer sind begrenzt; bei Sättigung werden neue Batches beziehungsweise Detailpunkte verworfen. Kafka-Lag und Paketverluste müssen über Metriken/Betriebsbeobachtung bewertet werden.
- **Decoder-Plugin:** Provider werden einmal beim Start geladen. Decoder laufen synchron im Empfangsthread, müssen thread-sicher sein und dürfen den wiederverwendeten Datagrammpuffer nach `decode` nicht behalten.
- **Integrität:** Datagramm-CRC und Sequenznummern; Sequenzlücken werden in den Kacheln sichtbar gemacht.
- **WebSocket:** JSON für Status/Konfiguration, binäre Version-1-Formate (`PVWF`, `PVAO`) für Kacheln und Apache-Arrow-IPC-Daten für Pulsdetails. Langsame Clients werden begrenzt gepuffert.
- **Diagnose:** `/api/health`, `/api/pdw/health`, `/api/pulses/detail` und Actuator Readiness/Liveness; Empfänger werden über `/v1/receivers` verwaltet. Die UI zeigt Verbindung, Datenankunft, Verzögerung und Lücken.
- **Bedienung:** Deutsche und englische Oberfläche; helles/dunkles Theme folgt standardmäßig dem Betriebssystem und kann lokal überschrieben werden.

## 9. Architekturentscheidungen

| Entscheidung | Grund / Folge |
|---|---|
| Kafka zwischen UDP-Eingang und Projektionen | Entkoppelt Empfang und Verarbeitung; erfordert Broker-Betrieb und Lag-Beobachtung. |
| Eigene Consumer-Gruppe für jede Projektion | Waterfall und AOA konsumieren denselben Topic unabhängig. |
| Serverseitige Aggregation | Begrenzt Datenmenge und Browserarbeit; Ansichtsparameter müssen pro Client ausgewertet werden. |
| Binäre WebSocket-Kacheln | Kompakter Transport; Formatversion und Header müssen zwischen Backend und Frontend synchron bleiben. |
| In-Memory-Historie statt Datenbank | Geringe Latenz und einfache Retention; Neustart löscht die Aggregationshistorie. |
| Redis für Empfänger- und Streamzustand | Ermöglicht Instanzkoordinierung und persistiert Streamkonfiguration außerhalb der Backendprozessspeicher; Redis-Ausfälle müssen in der Betriebsdiagnose sichtbar sein. |
| Separater begrenzter Pulsdetailpfad | Detailabfragen erhalten einen selektiven, begrenzten Datenstrom statt PDW-Rohdaten über die Hauptprojektionskacheln. |
| Ein Decoder pro Backend-Container | Verhindert Paket-Probeerkennung und ermöglicht einfache Startkonfiguration; alle UDP- und Multicast-Eingänge dieser Instanz verwenden dasselbe Format. |
| In-Process-Decoder-Plugins | Vermeidet IPC und zusätzliche Paketkopien; Plugins sind vertrauenswürdiger Backend-Code und werden nicht sandboxed. |

## 10. Qualitätsanforderungen

| Merkmal | Erwartung / Mechanismus |
|---|---|
| Latenz | Live-Anzeige in kurzen Intervallen; Aggregation erfolgt in 100-ms-Zeilen. |
| Robustheit | Ungültige Datagramme und fehlerhafte Kafka-Nachrichten beeinträchtigen gültige Folgedaten nicht. |
| Begrenzter Ressourcenbedarf | Begrenzte Queue, begrenzte Historie, begrenzte AOA-Punktauswahl und Client-Puffer. |
| Diagnosefähigkeit | Ingest-Zähler, Verbindungsstatus, Verzögerungs- und Lückenindikatoren. |
| Wartbarkeit | getrennte Eingangs-, Projektion-, Transport- und UI-Bausteine sowie versionierte Kachelformate. |

Konkrete Lastgrenzen sind abhängig von PDW-Rate, Receiver-Anzahl, Kafka-Partitionierung und Clientzahl; sie sind nicht als allgemeiner Kapazitätsnachweis festgelegt.

## 11. Risiken und technische Schulden

- UDP liefert keine Zustellgarantie; Queue-Verwerfungen und Sequenzlücken bedeuten Datenverlust.
- Standardmäßig ist die Receiver-ID statisch konfiguriert. Zusätzlich verwaltet Redis Empfänger- und Multicast-Konfiguration; Kafka-Nachrichten werden weiterhin nach Receiver-ID partitioniert. Hohe Last eines einzelnen Receivers kann einen einzelnen Partition-Consumer begrenzen.
- Aggregationsspeicher wächst mit Receiver-Anzahl und Eingangsrate; vorhandene Kubernetes-Ressourcenwerte müssen mit realen Lastprofilen validiert werden.
- Der PDW-Decoder unterstützt TOA-Werte nur bis `Long.MAX_VALUE`; größere unsigned-64-Werte werden abgelehnt.
- TLS/SASL für externe Kafka-Verbindungen ist in der Anwendungskonfiguration nicht eingerichtet. Die lokale PLAINTEXT-Konfiguration ist nicht für nicht vertrauenswürdige Netze geeignet.
- Historie und Receiver-Status sind flüchtig und nach Backend-Neustart leer.

## 12. Glossar

| Begriff | Bedeutung |
|---|---|
| PDW | Pulse Descriptor Word: Messdatensatz eines empfangenen Radarimpulses. |
| TOA | Time of Arrival: Zeitstempel eines Impulses. |
| AOA | Angle of Arrival: geschätzte Einfallsrichtung eines Impulses. |
| Kachel / Tile | Zeitfensterbezogene, binäre Aggregation für eine Visualisierung. |
| Event-Zeit | Hier: Empfangszeit des UDP-Datagramms im Backend, verwendet für die Zeilenzuordnung. |
