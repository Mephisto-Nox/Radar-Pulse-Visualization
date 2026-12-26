# Anforderungsbeschreibung – Radar Pulse Visualization

## 1. Zweck und Status

Dieses Dokument leitet fachliche und technische Anforderungen aus dem [Architekturüberblick](../arc/architektur.md) und der integrierten Live-Ansicht (`/integrated`) ab. Es beschreibt den Sollumfang der Anwendung und die dafür maßgeblichen Abnahmekriterien. Es ist keine Zusicherung, dass jede Anforderung bereits in jedem Deployment verfügbar ist.

Die Architektur beschreibt die Backend-Pipeline und ihre Grenzen. Die Integrated-View-Anforderungen leiten sich aus der Implementierung im Branch `feature/integrated-live-view` ab und beschreiben deren vorgesehenes Verhalten; ihre Verfügbarkeit hängt von der Integration in das jeweilige Deployment ab. Die View ergänzt eine gemeinsame Bedienoberfläche für Wasserfall, AoA und Pulsdetails. Maßgeblich für konkrete Grenzwerte ist die eingesetzte Konfiguration; wo keine belastbare Kapazitätszahl dokumentiert ist, wird keine erfunden.

Die Schlüsselwörter **MUSS**, **SOLL** und **KANN** sind normativ zu verstehen:
>
- **MUSS:** Voraussetzung für Abnahme.
- **SOLL:** Erwartetes Verhalten, von dem nur mit begründeter Entscheidung abgewichen werden darf.
- **KANN:** Optionale Erweiterung.

## 2. Produktziel und Systemgrenze

Radar Pulse Visualization MUSS empfangene PDW-Daten in einer Browseranwendung als zeitliche Frequenz-/Leistungsbelegung, Einfallsrichtung und Pulsdetails darstellen. Die Anwendung dient der Beobachtung und Analyse; sie ist weder Radarsteuerung noch automatische Emitterklassifikation.

Der Systemdatenfluss lautet:

1. Ein externer Empfänger oder Simulator liefert PDW-Datagramme über einen konfigurierten UDP-Eingang.
2. Das Backend validiert und dekodiert Datagramme, versieht Batches mit Empfängerkennung und Empfangszeit und normalisiert die PDW-Messwerte.
3. Ein begrenzter Publisher-Pfad übergibt gültige Batches an Apache Kafka.
4. Waterfall- und AoA-Verarbeitung konsumieren den gemeinsamen Datenstrom unabhängig und erzeugen kompakte Live-Kacheln. Die Pulsdetailansicht erhält einen begrenzten, gefilterten Detaildatenstrom.
5. Die Angular-Oberfläche empfängt Kacheln und Detaildaten über WebSockets, wendet Ansichtsparameter an und rendert die Diagramme.

Kafka, Netzwerk und PDW-Sender sind externe Abhängigkeiten. Die Anwendung MUSS ihren Zustand und erkennbare Datenlücken darstellen, kann aber keine UDP-Zustellung garantieren.

## 3. Benutzer und Nutzungskontext

- **Bediener** wählen Empfänger, Zeit- und Wertebereiche und beobachten die Live-Ansichten.
- **Betrieb/Administration** prüft Empfang, Kafka-Verarbeitung, Verbindungen und Fehlerzähler und stellt Netzwerk, Sender und Deployment bereit.

Es sind keine Benutzerkonten, Rollenverwaltung oder Radarsteuerbefehle Bestandteil der beschriebenen Oberfläche. Betriebszugriff und Netzwerkschutz liegen in der Verantwortung des Deployments.

## 4. Funktionale Anforderungen

### 4.1 Eingang und Datenverarbeitung

| ID | Anforderung | Abnahmekriterium |
|---|---|---|
| FR-ING-01 | Das Backend MUSS PDW-Datagramme über den konfigurierten UDP-Eingang empfangen und auf das interne PDW-Modell abbilden. | Ein gültiges Datagramm ergibt einen Batch mit Empfängerkennung, Sequenz, Empfangszeit und dekodierten PDWs. |
| FR-ING-02 | Der Decoder MUSS Paketkennung, deklarierte Längen, Datensatzanzahl und die für das Eingabeformat definierte Integritätsprüfung validieren. | Ungültige oder abgeschnittene Datagramme werden verworfen, als abgelehnt gezählt und erzeugen keinen Teilbatch. |
| FR-ING-03 | Der Decoder MUSS Messwerte auf kanonische Einheiten abbilden: TOA und Pulsbreite in ns, Frequenz in kHz, Leistung in Zehntel-dBm und AoA in Hundertstelgrad. | Ein Golden-Testvektor ergibt für alle Felder exakt erwartete interne Werte; nicht darstellbare Werte werden explizit abgelehnt. |
| FR-ING-04 | Jeder Batch MUSS einer Empfängerkennung zugeordnet werden. Die Kennung stammt aus der konfigurierten Eingangsquelle, sofern das Quellformat keine geprüfte Kennung bereitstellt. | Daten und Kacheln bleiben Empfängern zugeordnet; der Empfänger kann in der Oberfläche ausgewählt werden. |
| FR-ING-05 | Gültige PDW-Batches MÜSSEN über einen begrenzten, vom UDP-Empfang entkoppelten Pfad zu Kafka veröffentlicht werden. | Ein voller Publisher-Puffer blockiert den Empfangsthread nicht; verworfene Batches sind in Zählern erkennbar. |
| FR-ING-06 | Waterfall und AoA MÜSSEN den Kafka-Datenstrom unabhängig konsumieren können. | Eine Verzögerung oder fehlerhafte Nachricht in einer Projektion verhindert nicht grundsätzlich den Betrieb der anderen; fehlerhafte Batches werden gezählt bzw. protokolliert. |
| FR-ING-07 | Der unterstützte UDP-Datensatz MUSS als projektspezifisches Simulator-/Testformat dokumentiert bleiben, solange kein konkretes Herstellerformat integriert und verifiziert ist. | Formatbeschreibung, Byte-Reihenfolge, Einheiten, Prüfsumme und Versionsannahmen stimmen mit Decoder und Testvektoren überein. |

Die derzeit dokumentierte Simulatorstruktur ist in der [PDW-Formatspezifikation](../interfaces/pdw-format-description.md) beschrieben. Die Unterstützung eines anderen Herstellerformats erfordert eine eigene Spezifikation, Decoderanpassung und passende Tests.

### 4.2 Waterfall- und AoA-Projektionen

| ID | Anforderung | Abnahmekriterium |
|---|---|---|
| FR-VIS-01 | Der Waterfall MUSS Frequenz horizontal und Zeit vertikal darstellen; die neueste Zeitzeile erscheint oben. | Frequenz- und Zeitachsen sind beschriftet bzw. über den Zeiger auslesbar; neue Zeilen erscheinen am aktuellen Ende. |
| FR-VIS-02 | Der Waterfall MUSS Pulsdichte als Frequenz-/Leistungsverteilung und mit logarithmischer Legende darstellen. | Eine höhere Anzahl Pulse im selben Bin führt zu einer entsprechend höheren Dichtedarstellung. |
| FR-VIS-03 | Die AoA-Ansicht MUSS Winkel auf einer Polardarstellung mit 0° im Norden anzeigen. | Der Winkelbezug ist sichtbar und Messwerte erscheinen im passenden Winkelbereich. |
| FR-VIS-04 | AoA MUSS verdichtete Richtungsdaten mit Winkelbins und begrenzter Punktdarstellung nutzen, nicht eine unbeschränkte Rohdatenmenge an den Browser senden. | Die Antwortgröße und sichtbare Punktzahl bleiben durch die implementierten Tile-/Sample-Grenzen beschränkt. |
| FR-VIS-05 | Beide Projektionen MÜSSEN konfigurierbare Empfänger-, Frequenz- und Zeitbereiche berücksichtigen; die AoA-Ansicht MUSS zusätzlich eine Amplitudenschwelle unterstützen. | Änderung eines Parameters aktualisiert die betroffene Ansicht ohne Änderung des PDW-Eingangsvertrags. |
| FR-VIS-06 | Die AoA-Ansicht MUSS den dargestellten Radius nach Amplitude, Frequenz oder Pulsalter konfigurieren können. | Die gewählte Radiusmetrik und deren Einheit sind nachvollziehbar angezeigt. |
| FR-VIS-07 | Die Ansichten MÜSSEN Latenz, Verbindungszustand und erkannte Datenlücken als verständlichen Status darstellen. Fehlende Zeilen DÜRFEN nicht als reale Messungen interpoliert werden. | Verzögerung und Lücke sind textlich erkennbar; eine Lücke bleibt als solche sichtbar. |
| FR-VIS-08 | Der Waterfall MUSS horizontales Zoomen in den Frequenzbereich erlauben und eine Rückkehr zum vollständigen Bereich anbieten. | Ein gezogener Frequenzbereich ändert den sichtbaren Frequenzbereich; „Zoom zurücksetzen“ stellt die Übersicht wieder her. |

### 4.3 Integrierte Live-Ansicht

| ID | Anforderung | Abnahmekriterium |
|---|---|---|
| FR-INT-01 | Die Route `/integrated` MUSS Wasserfall, AoA und Pulsdetail-Arbeitsbereich auf einer gemeinsamen Bedienseite verbinden. | Alle drei Bereiche sind gleichzeitig erreichbar und verwenden denselben ausgewählten Empfänger. |
| FR-INT-02 | Die gemeinsame Steuerleiste MUSS Empfänger, Frequenzbereich, Amplitudenschwelle und globale Pause steuern. | Änderung einer Steuerung wird an die dazugehörigen integrierten Ansichten weitergereicht. |
| FR-INT-03 | Die integrierte Ansicht MUSS Frequenzselektionen und AoA-Sektoren als sichtbare, entfernbar beschriftete Chips in der Steuerleiste anzeigen. | Eine Auswahl ist nach dem Ziehen weiterhin erkennbar; Entfernen setzt die jeweilige Auswahl zurück. |
| FR-INT-04 | Die integrierte Ansicht MUSS ein Zeitfenster von 5, 10 oder 30 Sekunden anbieten und die AoA-Radiusmetrik aus Amplitude, Frequenz oder Pulsalter konfigurierbar machen. | Einstellungen werden erst nach Übernehmen aktiv; Abbrechen verwirft Entwurfswerte. |
| FR-INT-05 | Das globale Pause-Steuerelement MUSS die angezeigten Wasserfall-, AoA- und Detaildatenansichten synchron anhalten und fortsetzen. | Während Pause bleiben die dargestellten Werte eingefroren; Fortsetzen zeigt wieder Live-Daten. Die Pause beendet nicht den UDP-Empfang oder die Backend-Verarbeitung. |
| FR-INT-06 | Die integrierte Ansicht MUSS numerische Latenz für die Wasserfall- und AoA-Karte anzeigen, statt allein eine allgemeine „Daten verzögert“-Meldung zu verwenden. | Bei vorhandenen Messungen ist die Latenz in Millisekunden ablesbar; Verbindungsfehler bleiben separat sichtbar. |
| FR-INT-07 | Die Einstellungen MÜSSEN als zugänglicher modaler Dialog bedienbar sein. | Fokus wechselt beim Öffnen in den Dialog, bleibt bei Tab-Navigation darin, Escape schließt ihn und der Fokus kehrt zur auslösenden Schaltfläche zurück. |

### 4.4 Pulsdetail-Arbeitsbereich und kaskadierende Filter

| ID | Anforderung | Abnahmekriterium |
|---|---|---|
| FR-DET-01 | Die integrierte Ansicht MUSS mit zwei Detailkarten starten und höchstens vier Detailkarten gleichzeitig anzeigen. Die letzte verbleibende Karte darf nicht entfernt werden. | Karten können bis zur Obergrenze hinzugefügt und bis auf eine entfernt werden; eine fünfte Karte lässt sich nicht hinzufügen. |
| FR-DET-02 | Jede Detailkarte MUSS eine unabhängig auswählbare Darstellung anbieten: Power über TOA, ΔTOA/PRI, Frequenz über TOA, AoA über TOA oder Pulsbreite über TOA. Auch doppelte Darstellungen MÜSSEN zulässig sein. | Jede Karte bietet alle fünf Typen an; derselbe Typ kann in mehreren Karten gleichzeitig aktiv sein. |
| FR-DET-03 | Die Karten MÜSSEN die Messwerte mit passender Einheit darstellen: Power in dBm, Frequenz in MHz, AoA in Grad, ΔTOA in µs und Pulsbreite in ns. | Achsenbeschriftung, Auswahlbereich und Filterchip verwenden für denselben Messwert konsistente Einheiten. |
| FR-DET-04 | Die ersten drei Karten MÜSSEN einen Filter durch vertikales Ziehen eines Wertebereichs in der aktuellen Y-Achse setzen können. Die vierte Karte DARF keinen Filter setzen. | Der gezogene Bereich wird in den korrekten Messwertbereich umgerechnet; Karte vier ignoriert Filtereingaben. |
| FR-DET-05 | Ein Filter aus Karte 1 MUSS auf Karten 2–4 wirken; ein Filter aus Karte 2 auf Karten 3–4; ein Filter aus Karte 3 nur auf Karte 4. Alle wirksamen Filter MÜSSEN kumulativ angewendet werden. | Pulse, die einen vorhergehenden Filter nicht erfüllen, erscheinen nicht in der nachgelagerten Karte. |
| FR-DET-06 | Jede nachgelagerte Karte MUSS für jeden auf sie wirkenden Filter einen beschrifteten Filterchip mit Wertebereich und Einheit anzeigen. Ein Chip MUSS den zugehörigen Quellfilter entfernen können. | Wird ein Chip entfernt, aktualisieren sich die Pulse und Chips in allen betroffenen nachfolgenden Karten; andere Filter bleiben erhalten. |
| FR-DET-07 | Der ausgewählte Wertebereich MUSS nach dem Loslassen des Zeigers in der Quellkarte als Markierung sichtbar bleiben, solange der Filter aktiv und im sichtbaren Achsenbereich darstellbar ist. | Die Markierung bleibt nach dem Ziehen bestehen und verschwindet erst nach Entfernen, Ersetzen oder dem Wechsel des Diagrammtyps, der den Filter zurücksetzt. |
| FR-DET-08 | ΔTOA MUSS aus aufeinanderfolgenden Pulsen der nach früheren Filtern verbleibenden Sequenz berechnet werden. Der erste Puls ohne Vorgänger erhält keinen ΔTOA-Wert. | Ein Test mit entferntem Zwischenpuls berechnet den Abstand zum nächsten verbleibenden Puls, nicht zum ursprünglichen Nachbarpuls. |
| FR-DET-09 | Die ΔTOA-Achse MUSS Extremwerte sofort aufnehmen, diese über das gewählte Waterfall-Zeitfenster erinnern und nach Verlassen dieses Fensters geglättet zurückskalieren. | Ein neuer Spitzenwert erweitert die Achse sofort; nach Ablauf des Speicherfensters verkleinert sie sich schrittweise statt sprunghaft. |
| FR-DET-10 | Beim Wechsel des Diagrammtyps MUSS ein inkompatibler eigener Filter der Karte gelöscht werden. | Ein Filterwert in MHz wird nach Wechsel der Karte zu einem anderen Messwert nicht irrtümlich weiter angewendet. |

### 4.5 Anwendung und Diagnose

| ID | Anforderung | Abnahmekriterium |
|---|---|---|
| FR-APP-01 | Die Anwendung MUSS deutsche und englische Oberfläche sowie helles und dunkles Design unterstützen. | Sprachwechsel aktualisiert übersetzte Texte; das Design folgt zunächst dem Betriebssystem und kann manuell umgeschaltet werden. |
| FR-APP-02 | Statusmeldungen MÜSSEN zwischen „verbunden“, „verbindet“, „getrennt“ und „Fehler“ unterscheiden. | Status ist nicht ausschließlich über Farbe erkennbar und wird bei Verbindungsänderung aktualisiert. |
| FR-APP-03 | Die Oberfläche MUSS bei fehlenden Daten einen hilfreichen nächsten Prüfschritt anzeigen. | Keine Datagramme, abgelehnte Datagramme und dekodierte, aber nicht konsumierte Batches sind diagnostisch unterscheidbar. |
| FR-APP-04 | Health- und Ingest-Endpunkte MÜSSEN Betriebszustand und verfügbare Zähler für Empfang, Ablehnung, Dekodierung, Veröffentlichung und Konsum bereitstellen. | Administration kann anhand von `/api/health` und `/api/pdw/health` den Fehlerbereich im Datenpfad eingrenzen. |

## 5. Daten- und Schnittstellenanforderungen

| ID | Anforderung |
|---|---|
| IF-01 | Der interne PDW-Vertrag MUSS von den Eigenschaften des konkreten Drahtformats getrennt bleiben. Ein Formatwechsel darf nicht ohne fachliche Notwendigkeit Einheiten oder Feldbedeutungen in Aggregatoren und UI ändern. |
| IF-02 | Kafka-Nachrichten MÜSSEN gültige Batches enthalten und nach Empfängerkennung partitionierbar sein. Waterfall und AoA verwenden unabhängige Consumer-Gruppen. |
| IF-03 | Waterfall- und AoA-Kacheln MÜSSEN ein versioniertes Binärformat besitzen; Konfiguration und Status werden über JSON ausgetauscht. |
| IF-04 | Die Detailansicht MUSS nur begrenzte, angeforderte Detaildaten übertragen. Wasserfall- und AoA-Hauptansichten erhalten verdichtete Tiles, keine unbegrenzte PDW-Rohdatenmenge. |
| IF-05 | Wasserfall- und AoA-Zeitfenster MÜSSEN auf Empfangszeit basieren. Die Detailzeitachse verwendet TOA aus PDWs; diese Zeitbasen sind in Status und Diagnose nicht gleichzusetzen. |

## 6. Qualitätsanforderungen und Betriebsrandbedingungen

| ID | Anforderung | Abnahmekriterium / Randbedingung |
|---|---|---|
| NFR-PERF-01 | Die Anwendung SOLL Live-Daten zeitnah darstellen und Latenz messbar machen. | Die Architektur verdichtet Waterfall-Daten in 100-ms-Zeilen; bei mehr als etwa 2 Sekunden Rückstand wird ein Warnstatus angezeigt. Daraus folgt keine harte Echtzeitgarantie. |
| NFR-RES-01 | Historie, Warteschlangen, Clientpuffer, Punktdarstellung und Anzahl Detailkarten MÜSSEN begrenzt sein. | Dokumentierte Grenzen werden eingehalten; bei Überlast werden Verwerfungen gezählt oder als Datenlücke sichtbar gemacht. |
| NFR-REL-01 | Fehlerhafte Datagramme oder Kafka-Nachrichten DÜRFEN gültige nachfolgende Daten nicht dauerhaft blockieren. | Fehler werden verworfen und gezählt/protokolliert; der Empfangs- und Aggregationspfad kann weiterarbeiten. |
| NFR-REL-02 | Erkannte Sequenzlücken MÜSSEN als Lücke dargestellt werden; fehlende Werte DÜRFEN nicht erfunden oder interpoliert werden. | Eine Datenlücke bleibt optisch und textlich von Messdaten unterscheidbar. |
| NFR-STORE-01 | Die in-memory Live-Historie MUSS zeitlich begrenzt sein und DARF nicht als dauerhafte Aufzeichnung zugesichert werden. | Nach Backend-Neustart ist die Live-Historie leer; dauerhafte Speicherung ist ein separates, nicht vorausgesetztes Produktmerkmal. |
| NFR-UX-01 | Interaktive Bedienelemente MÜSSEN semantische Beschriftung, sichtbaren Tastaturfokus und bedienbare Tastaturnavigation bieten. | Steuerungen und modale Einstellungen sind per Tastatur bedienbar; Status ist nicht nur durch Farbe codiert. |
| NFR-OPS-01 | UDP, Kafka und Multicast sind Netzwerk- bzw. Deployment-Randbedingungen. | Ports, Schnittstellen und Broker-Zugriff werden passend zum Deployment konfiguriert; die Anwendung garantiert keine UDP-Zustellung. |
| NFR-SEC-01 | Die Betriebsumgebung MUSS den Zugriff auf UDP-Eingang und Kafka entsprechend der Vertrauensgrenze beschränken. | Die lokale PLAINTEXT-Kafka-Konfiguration und ein an `0.0.0.0` gebundener UDP-Eingang dürfen nicht ungeprüft in ein nicht vertrauenswürdiges Netz exponiert werden. |
| NFR-CAP-01 | Kapazitätsgrenzen MÜSSEN mit realer Pulsrate, Empfängerzahl, Kafka-Partitionierung und Clientzahl verifiziert werden. | Die 30-Sekunden-Historie und Standardwerte gelten nicht als allgemeiner Lastnachweis. |

## 7. Abnahmeszenarien

1. **Gültiger Eingang:** Ein gültiger PDW-Batch wird gezählt, publiziert und erscheint nach Aggregation in Wasserfall und AoA.
2. **Ungültiger Eingang:** Ein Datagramm mit ungültiger Kennung, Länge oder Prüfsumme wird gezählt und verworfen; ein folgendes gültiges Datagramm wird weiterhin verarbeitet.
3. **Gemeinsame Integrated-Steuerung:** Empfänger, Frequenzbereich, Amplitudenschwelle und Pause wirken auf die relevanten Ansichten derselben Integrated View.
4. **Gemeinsame Filterchips:** Eine Frequenz- oder Winkelselektion wird in der Steuerleiste angezeigt und lässt sich dort zurücksetzen.
5. **Kaskadierende Detailfilter:** Filter auf Karte 1 begrenzen Karten 2–4; Filter von Karte 2 begrenzen 3–4; Filter von Karte 3 begrenzen 4. Karte 4 bleibt ungefiltert als Filterquelle.
6. **Filterherkunft und Persistenz:** Die Quellkarte zeigt ihren aktiven Bereich weiterhin als Markierung; nachgelagerte Karten zeigen entfernbar beschriftete Chips.
7. **Diagrammvielfalt und Obergrenze:** Jede Karte kann jeden unterstützten Diagrammtyp wählen, auch wenn dieser bereits in einer anderen Karte verwendet wird; die Gesamtzahl bleibt höchstens vier.
8. **Datenlücke/Verzögerung:** Latenz und erkannte Sequenzlücken werden klar ausgewiesen, ohne fehlende Messungen zu interpolieren.
9. **Pause und Fortsetzen:** Die Integrated-Ansicht zeigt bei Pause eingefrorene Ansichten; die Backend-Ingestion läuft weiter. Beim Fortsetzen kehrt sie zu aktuellen Daten zurück.

## 8. Nicht im Umfang enthalten

- Steuerung oder Konfiguration eines Radarsenders.
- Automatische Emittererkennung, Klassifikation, Trackbildung oder dedizierte Emitterliste.
- Unterstützung beliebiger oder herstellerspezifischer PDW-Formate ohne deren explizite Spezifikation und Decoderimplementierung.
- Dauerhafte Rohdaten- oder Messwertspeicherung beziehungsweise Datenbankhistorie.
- Harte Echtzeitgarantie oder garantierte Zustellung über UDP.
- Automatisches Deployment in einen Cluster.

## 9. Quellen und Traceability

- [Architekturüberblick](../arc/architektur.md): Systemgrenze, Komponenten, Datenfluss, Betriebs- und Qualitätsanforderungen.
- [PDW-Format des Simulators](../interfaces/pdw-format-description.md): aktueller dokumentierter Test-Datensatz.
- Integrated View (`feature/integrated-live-view`): gemeinsame Steuerleiste, Wasserfall-/AoA-Komposition, modale Einstellungen und Detailkarten; Route `/integrated`.
- Detailkarten: unterstützte Darstellungen, vertikale Bereichsselektion, Einheiten, Filterkaskade und Statusanzeige.
