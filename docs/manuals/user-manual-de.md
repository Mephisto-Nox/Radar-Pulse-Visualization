# Radar Pulse Visualization - Benutzerhandbuch (Deutsch)

English version: [User Manual](user-manual-en.md).

## 1. Zweck und Umfang

Radar Pulse Visualization visualisiert empfangene Pulse Descriptor Words (PDWs) als Wasserfall, Polarbild der Einfallsrichtung (AoA) und Pulsdetaildiagramme. Die Anwendung ist ein Anzeige- und Analysewerkzeug. Sie steuert weder einen Radarsender noch ersetzt sie eine zertifizierte Betriebs-, Sicherheits- oder Bedrohungsbewertung.

Die verfügbaren Ansichten sind:

- **Start:** Überblick über den UDP-Empfang und den Kafka-Datenstrom.
- **Wasserfall:** Frequenzbelegung über die Zeit.
- **AoA-Richtung:** Polaransicht der Einfallsrichtung.
- **Pulsdetail:** Ausgewählte Pulse und deren Messwerte über die Ankunftszeit (TOA).

Eine eigene Emitterliste, eine Klassifikation oder ein Emitter-Tracking ist nicht Bestandteil dieser Bedienoberfläche. Die Emitter-Auswahl in den Pulsdetails filtert lediglich nach dem vom Sender gelieferten Feld `emitterRef`; sie identifiziert keine Emitter. Im Simulator ist dieses Feld Ground Truth, ein echter Empfänger muss es nicht liefern.

## 2. Anwendung öffnen

Öffnen Sie die von Ihrer Installation bereitgestellte Webadresse. Bei lokaler Ausführung mit Docker Compose ist die Standardadresse `http://localhost:8080`. Die Hauptnavigation befindet sich links.

| Navigation | Zweck |
|---|---|
| Start | Systemstatus und Einstieg in die Live-Ansichten |
| Wasserfall | Frequenz- und Zeitansicht sowie eingebettete Pulsdetails |
| AoA-Richtung | Polaransicht und Winkelbereichsauswahl |
| Pulsdetail | Eigenständige Detailansicht mit Auswahl- und Darstellungssteuerung |

Mit **DE** oder **EN** oben rechts wechseln Sie die Oberflächensprache. Die Auswahl wird im Browser gespeichert. Mit dem Design-Schalter wechseln Sie zwischen hellem und dunklem Design; ohne manuelle Auswahl folgt die Anwendung der Betriebssystemeinstellung. Die Designauswahl wird ebenfalls lokal im Browser gespeichert.

## 3. Startseite und Systemstatus

Die Startseite zeigt den Status des UDP-Empfängers und des Kafka-Datenstroms. `UP` bedeutet, dass der jeweilige Dienst im Backend als aktiv gemeldet wird. Es bedeutet nicht automatisch, dass gerade gültige PDWs eingehen oder dass alle Anzeigen aktuell sind.

Öffnen Sie **Live-Übersicht öffnen** für den Wasserfall oder **AoA-Richtung** für das Polarbild. Bei fehlenden Daten prüfen Sie zunächst die Hinweise auf der jeweiligen Ansicht und anschließend die Diagnosehinweise in [Fehlersuche](#7-fehlersuche).

## 4. Wasserfall

Im Wasserfall steht die Frequenz auf der horizontalen Achse und die Zeit auf der vertikalen Achse. Die neueste Zeile erscheint oben. Die logarithmische Farbskala zeigt die Pulsdichte; die Legende ordnet Farben dem dargestellten Dichtebereich zu.

### Steuerung

- **Empfänger:** Wählen Sie den gewünschten Empfänger. `RX-01` ist die vorkonfigurierte UDP-Standardquelle; weitere Empfänger erscheinen, wenn sie von der Installation bereitgestellt werden.
- **Zeitfenster:** Wählen Sie 5, 10 oder 30 Sekunden. Das Fenster bestimmt den dargestellten Zeitbereich.
- **Frequenzband:** Geben Sie unter **Von (GHz)** und **Bis (GHz)** die Frequenzgrenzen ein.
- **Zoom mit der Maus:** Ziehen Sie horizontal im Diagramm, um einen Frequenzbereich auszuwählen. Der Wasserfall zeigt danach den vergrößerten Frequenzausschnitt. **Zoom zurücksetzen** stellt den vollen Frequenzbereich wieder her.
- **Amplitudenschwelle:** Mit dem Schieberegler legen Sie die untere Leistungsgrenze für die Darstellung fest.
- **Pause / Fortsetzen:** Friert die dargestellten Wasserfallzeilen ein beziehungsweise setzt die Live-Anzeige fort. Dies stoppt nicht den Radar- oder UDP-Empfang.

Bewegen Sie den Mauszeiger über das Diagramm, um Frequenz, Zeit und geschätzte Pulsdichte an der Position anzuzeigen. Die Kennzahlen im Kopf zeigen Reduktion und Latenz.

### Hinweise und Einschränkungen

- **Datenstrom verzögert:** Die zuletzt eingegangenen Daten liegen mehr als etwa zwei Sekunden zurück. Prüfen Sie Sender, Netzwerk und Backend-/Kafka-Status.
- **Datenlücke erkannt:** Für einen Abschnitt fehlen Daten. Die Anzeige interpoliert fehlende Zeilen nicht.
- Die Reduktion beschreibt, welcher Anteil der eingegangenen Pulse außerhalb der derzeit dargestellten Frequenz- oder Amplitudenbereiche liegt. Sie ist kein Maß für die Netzwerk-Verlustrate.

Über **Pulsdetail öffnen** können Sie die Detailansicht direkt unter dem Wasserfall einblenden.

## 5. AoA-Richtung

Die AoA-Ansicht zeigt Einfallswinkel auf einer Polardarstellung. **0° liegt im Norden**. Die Ansicht zeigt verdichtete Richtungsdaten; einzelne sichtbare Pulse sind keine vollständige Liste aller empfangenen PDWs.

### Steuerung

- **Zeitfenster:** 5, 10 oder 30 Sekunden.
- **Frequenzband:** Grenzen in GHz setzen.
- **Amplitudenschwelle:** Niedrigere Leistungen aus der Darstellung ausschließen.
- **Empfänger:** Wählen Sie im Auswahlfeld einen oder mehrere Empfänger. Für eine Mehrfachauswahl halten Sie je nach Betriebssystem **Strg** oder **Umschalt** gedrückt.
- **Radius zeigt:** Wählen Sie, ob der Abstand vom Mittelpunkt Amplitude, Frequenz oder Pulsalter darstellt.
- **Amplitudenbereich:** Wenn der Radius Amplitude darstellt, setzen Sie die angezeigten Minimal- und Maximalwerte in dBm.
- **Pause / Fortsetzen:** Hält die aktuelle AoA-Darstellung an oder setzt die Aktualisierung fort. Der Backend-Empfang läuft weiter.

### Winkelsektor auswählen

Ziehen Sie mit der Maus vom Start- bis zum Endwinkel über das Polarbild. Der gewählte Sektor wird an den Wasserfall weitergegeben und filtert dort die angezeigte Pulsdichte. Er beeinflusst außerdem den Winkelbereich, der in den Pulsdetails verwendet wird. **Sektor aufheben** entfernt die Auswahl.

Der Zeiger-Lesehinweis zeigt, soweit Daten vorhanden sind, Informationen zur Position an. Eine fehlende oder verspätete Datenmeldung bedeutet nicht, dass die Winkelsteuerung fehlerhaft ist; prüfen Sie zusätzlich den Verbindungsstatus.

## 6. Pulsdetail

Die Pulsdetailseite können Sie über die Navigation **Pulsdetail** öffnen. In der Wasserfallansicht öffnet **Pulsdetail öffnen** dieselbe Ansicht eingebettet.

### Pulse auswählen

- **Emitter:** Zeigt Pulse mit der ausgewählten `emitterRef`.
- **Frequenzbereich:** Zeigt Pulse zwischen den eingegebenen Frequenzen in MHz.
- **Einzelfrequenz:** Geben Sie eine oder mehrere kommagetrennte Frequenzen in MHz und eine Toleranz ein. Zum Beispiel `9400, 9620` mit einer Toleranz von `6 MHz`.

**Übrige Pulse als Kontext** zeigt nicht ausgewählte Pulse blasser im Diagramm, sofern sie nicht bereits durch gemeinsame Datenfilter ausgeschlossen sind.

### Filter und gemeinsame Bereiche

Unter **Datenfilter** können Sie Grenzen für Frequenz (MHz), AoA (Grad), Pulsdauer (µs) und Power (dBm) setzen. Frequenz- und Leistungsbereiche aus dem Wasserfall sowie Frequenz-, Leistungs- und Winkelbereiche aus der AoA-Ansicht werden ebenfalls berücksichtigt. Ein ausgewählter AoA-Sektor wirkt daher auf die Pulsdetails.

Die Filter werden auf den empfangenen Detaildatenstrom angewendet; zu enge Grenzen können ein leeres Diagramm ergeben. Prüfen Sie in diesem Fall die Grenzwerte und den aktiven Empfänger.

### Diagramm und Zeitnavigation

- **Y-Achse:** Wählen Sie Power (dBm), Pulsbreite (µs) oder Frequenz (MHz).
- **Farbcodierung:** Färben Sie die Pulse nach Frequenz, Power, Pulsbreite oder Emitter.
- **Farbpalette:** Wählen Sie Spektrum oder eine farbenblind-taugliche Palette.
- **Y-Minimum / Y-Maximum:** Legen Sie den angezeigten Wertebereich fest. **Auto-Skalierung** passt ihn geglättet an die Messwerte an.
- **Zeitfenster:** Wählen Sie 100, 250, 500 oder 1000 ms.
- **Pause:** Hält den Detaildatenstrom für die Ansicht an. Während der Pause können Sie mit dem Mausrad zoomen und das Diagramm horizontal ziehen, um entlang der TOA-Zeitachse zu navigieren. **Live fortsetzen** kehrt zum aktuellen Bereich zurück.

Die Pause betrifft nur die Detailansicht, nicht den laufenden PDW-Empfang oder die Backend-Verarbeitung.

Die rechte Seite des Diagramms entspricht dem neuesten TOA. Bewegen Sie den Mauszeiger über einen Punkt, um dessen TOA, Frequenz, Power, Pulsbreite, Winkel und Emitterreferenz zu sehen. Das zusätzliche **ΔTOA**-Diagramm zeigt die Abstände aufeinanderfolgender ausgewählter Pulse in Mikrosekunden. Die Statistik zeigt unter anderem Anzahl, mittleren PRI, PRI-Streuung und einen Trendhinweis.

Die Statusmeldung zur Datenreduktion zeigt, wie viele Pulse im letzten Aktualisierungsintervall dargestellt oder wegen der begrenzten Detaildatenmenge verworfen wurden. Vergrößern Sie bei Bedarf den Zeitraum nicht über die verfügbaren Fensteroptionen hinaus; reduzieren Sie stattdessen Filter oder Auswahl.

## 7. Fehlersuche

1. **Keine Daten auf der Startseite:** Prüfen Sie, ob UDP-Empfänger und Kafka-Datenstrom `UP` melden.
2. **Keine Datagramme empfangen:** Prüfen Sie Sender-Zieladresse, UDP-Port und Netzwerkpfad. Der lokale Standardport ist 5005, sofern die Installation ihn nicht geändert hat.
3. **Datagramme kommen an, aber PDWs werden abgelehnt:** Das Paketformat, die Sync-Kennung, deklarierte Längen oder Prüfsumme passen möglicherweise nicht zur unterstützten Eingabe. Das vorhandene UDP-Format ist ein Simulator-/Testformat und kein universeller Herstellerstandard.
4. **PDWs dekodiert, aber keine Wasserfallzeilen:** Prüfen Sie Kafka, Consumer-Status und Backend-Protokolle.
5. **Datenstrom getrennt oder gestört:** Prüfen Sie die Netzwerkverbindung zum Backend und laden Sie die Seite nach Möglichkeit erneut. Die WebSocket-Verbindungen versuchen, sich wieder zu verbinden.
6. **Diagramm bleibt leer:** Prüfen Sie Empfänger, Frequenz-/Leistungsgrenzen, Auswahlmodus und Zeitfenster. Eine zu enge Kombination kann alle Pulse herausfiltern.
7. **Latenz oder Datenlücke:** Dies weist auf verspätete Verarbeitung oder fehlende Pakete hin. Pause friert nur die Ansicht ein und behebt keine Lücke.

Administratoren können zusätzlich `GET /api/health` und `GET /api/pdw/health` prüfen. Diese Endpunkte zeigen Backend-/Ingest-Status und Zähler; sie ersetzen keine Prüfung von Sender, Netzwerk und Kafka.

## 8. Systemhintergrund

Der Datenweg besteht aus diesen Stufen:

1. Ein externer Empfänger oder Simulator sendet PDW-Datagramme per UDP an das Backend.
2. Das Backend prüft Paketstruktur, deklarierte Länge und Integrität, dekodiert die PDWs und normalisiert ihre Einheiten.
3. Gültige Batches werden über eine begrenzte Warteschlange an Apache Kafka übergeben. Bei Überlast können Batches verworfen werden; UDP garantiert keine Zustellung.
4. Waterfall- und AoA-Verarbeitung konsumieren den Datenstrom unabhängig und berechnen kompakte, zeitbasierte Kacheln. Ihre Zeitfenster basieren auf dem UDP-Empfangszeitpunkt; die Pulsdetail-Zeitachse verwendet die TOA-Werte der PDWs. Die Live-Historie ist begrenzt und liegt im Backend-Speicher.
5. Der Browser erhält Wasserfall- und AoA-Kacheln über WebSockets und zeichnet sie. Die Pulsdetailansicht erhält einen gefilterten und begrenzten Detailstrom über eine eigene WebSocket-Verbindung.

Die Anzeige ist daher eine Visualisierung und keine bitgenaue Rohdatenaufzeichnung. Ein Neustart des Backends löscht die dort gehaltene Live-Historie. UDP-Paketverluste, volle Warteschlangen, Kafka-Verzögerungen oder ungeeignete Filter können sichtbare Datenlücken oder Verzögerungen verursachen.

Die aktuell dokumentierte UDP-Eingabe ist das projektspezifische Simulatorformat mit Big-Endian-Paketkopf, Little-Endian-PDWs und CRC-32. Prüfen Sie vor dem Anschluss eines echten Empfängers dessen Format mit dem Systemadministrator. Details stehen in der [PDW-Formatspezifikation](../interfaces/pdw-format-description.md). Weitere Installations- und Betriebsinformationen sind in der [Projektübersicht](../../README.md) dokumentiert.
