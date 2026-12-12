# Prompt: Umsetzung Receiver-Stream-Service (Java)

Du bist ein erfahrener Java-Entwickler und Software-Architekt. Setze den unten beschriebenen Service um.
Die Schnittstelle ist in `receiver-stream-api.openapi.yaml` vollständig beschrieben. Diese Datei ist der verbindliche Vertrag (**Contract First**).

Halte dich zusätzlich an die Architekturrichtlinien des Projekts (`.docs/internal/002-Architecture-Guidelines.md`). Wenn dort etwas steht, das diesem Prompt widerspricht, gelten die Richtlinien. Weise mich in dem Fall auf den Widerspruch hin, bevor du weiterarbeitest.

## 1. Aufgabe

Baue einen Service, mit dem die Multicast-Adresse (Stream) von Receivern verwaltet wird:

- Stream eines Receivers **setzen** (Receiver wird dabei bei Bedarf angelegt und aktiviert).
- Stream eines Receivers **ersetzen**.
- Receiver **deaktivieren**: Der Receiver stoppt den Stream und bleibt als `INACTIVE` in der Liste.
- Receiver **vollstaendig loeschen**: Der Datensatz wird entfernt und ist danach weder einzeln abrufbar noch in Listen enthalten.
- Receiver **lesen und auflisten**.

## 2. Fachliche Regeln

1. Ein **aktiver** Receiver hat genau eine Multicast-Adresse (`multicastGroup` + `port`, optional `networkInterface`).
2. Eine Adresse (`multicastGroup` + `port`) darf zu jedem Zeitpunkt von **höchstens einem aktiven Receiver** belegt sein. Verstöße führen zu `409 STREAM_ADDRESS_IN_USE` mit `conflictingReceiverId`.
3. Ein `INACTIVE`-Receiver hat `stream = null` und belegt keine Adresse. Seine Adresse ist sofort für andere frei.
4. `PUT .../stream` bewirkt:
   - Receiver unbekannt: anlegen, aktivieren, `201` mit `Location`.
   - Receiver `INACTIVE`: aktivieren, `200`.
   - Receiver `ACTIVE`, andere Adresse: ersetzen, `200`.
   - Receiver `ACTIVE`, gleiche Adresse: nichts tun, `revision` bleibt, `200`.
5. `DELETE .../stream` deaktiviert den Receiver. Ein bereits inaktiver Receiver bleibt unveraendert (`200`); ein unbekannter Receiver liefert `404`.
6. `DELETE /v1/receivers/{receiverId}` loescht den Datensatz dauerhaft (`204`, leerer Body). Danach liefern Einzelabruf und Listen keinen Receiver. Unbekannte IDs liefern `404`; ein unpassendes `If-Match` liefert `412`. Bei aktiven Receivern muss `leave` erfolgreich sein, bevor der Datensatz entfernt wird. Bei Leave-Fehler bleibt der Datensatz erhalten und die API liefert `502 LEAVE_FAILED`.
7. **Ersetzen erfolgt make-before-break:** Zuerst die neue Gruppe betreten, dann die alte verlassen. Schlägt das Betreten fehl, bleibt der bisherige Zustand vollständig erhalten (Rollback) und die Antwort ist `502 JOIN_FAILED`.
8. Gültige Adressen: IPv4 `224.0.0.0`–`239.255.255.255`, IPv6 `ff00::/8`. Port 1–65535. Alles andere liefert `400` mit `INVALID_MULTICAST_ADDRESS` bzw. `INVALID_PORT`. Es darf keine DNS-Auflösung stattfinden. Es werden nur IP-Literale akzeptiert.
9. **Optimistische Sperre:** `revision` wird nur bei tatsächlichen Änderungen erhöht. Sie wird als `ETag` (in Anführungszeichen) geliefert. Ein gesetzter `If-Match`-Header, der nicht passt, führt zu `412 REVISION_MISMATCH`.
10. Die Eindeutigkeit der Adresse muss auch bei **parallelen Anfragen** und bei **mehreren Service-Instanzen** gelten. Eine reine Prüfung im Code reicht nicht (siehe Abschnitt 5).

## 3. Technische Vorgaben

- **Java 21**, **Spring Boot 3.x**, Build mit **Maven** (oder Gradle, falls im Projekt schon üblich).
- **Contract First:** Erzeuge Interfaces und DTOs mit dem `openapi-generator-maven-plugin` (Generator `spring`, `interfaceOnly=true`, `useSpringBoot3=true`, `delegatePattern=false`, `useTags=true`). Die Controller implementieren die generierten Interfaces. Schreibe die API-DTOs **nicht** von Hand.
- Die OpenAPI-Datei liegt unter `src/main/resources/api/receiver-stream-api.openapi.yaml`. Der Build soll fehlschlagen, wenn die Implementierung vom Vertrag abweicht (generiertes Interface wird implementiert).
- **Persistenz:** Spring Data JPA mit PostgreSQL, Schema-Migration mit **Flyway**. Wenn die Richtlinien etwas anderes vorgeben, nimm das.
- **Fehler:** `application/problem+json` nach RFC 9457 über einen zentralen `@RestControllerAdvice`. Setze `code` und bei Konflikten `conflictingReceiverId` genau wie im Vertrag.
- **Logging:** SLF4J, strukturierte Meldungen mit `receiverId`. Keine sensiblen Daten.
- **Observability:** Spring Actuator (health, metrics). Ein Zähler für aktive und inaktive Receiver sowie die Dauer der Join- und Leave-Operationen.

## 4. Architektur

Nutze eine hexagonale Architektur (Ports and Adapters) mit diesen Paketen unterhalb von `<basePackage>`:

```
api/            Controller (implementieren generierte Interfaces), Mapper, Exception-Handler
application/    ReceiverStreamService (Use Cases), Commands, Ergebnisobjekte
domain/         Receiver, MulticastStream (Value Object), ReceiverState, Domänenexceptions
port/
  ReceiverRepository          (out)
  MulticastTransport          (out)
adapter/
  persistence/                JPA-Entity, Spring-Data-Repository, Mapper
  multicast/                  Implementierung von MulticastTransport
```

**Domäne**
- `Receiver` ist ein Aggregat mit `receiverId`, `state`, `stream` (nullable), `revision`, `createdAt`, `updatedAt`.
- Die Zustandsübergänge (`activate(stream)`, `replaceStream(stream)`, `deactivate()`) liegen als Methoden im Aggregat und halten die Invarianten ein: `ACTIVE` genau dann, wenn `stream != null`.
- `MulticastStream` ist ein unveränderliches Value Object (Java `record`) mit Validierung im Konstruktor (Multicast-Bereich, Port) und korrektem `equals`/`hashCode`.

**Ports**
```java
public interface ReceiverRepository {
    Optional<Receiver> findById(ReceiverId id);
    Page<Receiver> search(ReceiverQuery query, PageRequest page);
    Receiver save(Receiver receiver);                 // wirft AddressInUse / OptimisticLock
    void delete(ReceiverId id);                       // removes the record permanently
}

public interface MulticastTransport {
    JoinHandle join(ReceiverId id, MulticastStream stream);   // wirft JoinFailedException
    void leave(JoinHandle handle);
}
```

**Application Service**
- `setStream(receiverId, MulticastStream, Optional<Long> expectedRevision)`: liefert ein Ergebnis mit `Receiver` und `outcome` (`CREATED`, `UPDATED`, `UNCHANGED`).
- `deactivate(receiverId, Optional<Long> expectedRevision)`.
- `delete(receiverId, Optional<Long> expectedRevision)`: permanently removes the record; if active, leave the membership first and retain the record if leave fails.
- `get(receiverId)`, `list(ReceiverQuery, PageRequest)`.
- Alle Schreiboperationen laufen **pro `receiverId` serialisiert** und transaktional.

**Ablauf `setStream` bei Ersetzen (make-before-break)**
1. Receiver laden, `If-Match` prüfen.
2. Ist der Stream identisch: `UNCHANGED` zurückgeben, nichts ändern.
3. Neue Gruppe über `MulticastTransport.join` betreten. Bei Fehler: `JoinFailedException`, nichts speichern.
4. Domänenzustand ändern und mit `save` persistieren. Schlägt das fehl (zum Beispiel Adresskonflikt), das neue Join per `leave` zurücknehmen und den Fehler weitergeben.
5. Erst nach erfolgreichem Speichern die alte Gruppe verlassen. Fehler beim Verlassen nur loggen und als Metrik zählen, sie dürfen die Antwort nicht kippen.

## 5. Persistenz und Eindeutigkeit

Tabelle `receiver`:

| Spalte | Typ | Hinweis |
|---|---|---|
| `receiver_id` | varchar(64) | Primärschlüssel |
| `state` | varchar(16) | `ACTIVE` oder `INACTIVE` |
| `multicast_group` | varchar(45) | null bei `INACTIVE`, normalisierte Schreibweise (IPv6 kanonisch) |
| `port` | integer | null bei `INACTIVE` |
| `network_interface` | varchar(64) | optional |
| `revision` | bigint | `@Version` |
| `created_at`, `updated_at` | timestamptz | |

Constraints:
- `CHECK`: `state = 'ACTIVE'` genau dann, wenn `multicast_group` und `port` nicht null sind.
- **Eindeutigkeit der aktiven Adresse:** `UNIQUE (multicast_group, port)`. Da `NULL` bei inaktiven Receivern in PostgreSQL nicht kollidiert, genügt der normale Unique-Index. Die Datenbank ist die letzte Instanz. Übersetze eine Verletzung dieses Constraints in `AddressInUseException` und ermittle dabei den belegenden Receiver für `conflictingReceiverId`.
- Optimistische Sperre über `@Version`. Eine `OptimisticLockingFailureException` wird auf `412 REVISION_MISMATCH` abgebildet.

Normalisiere `multicastGroup` vor dem Speichern und Vergleichen (zum Beispiel IPv6 in Kurzform und Kleinbuchstaben), damit `FF02:0:0::1` und `ff02::1` als dieselbe Adresse gelten.

## 6. Multicast-Adapter

- Implementiere `MulticastTransport` mit `java.nio.channels.DatagramChannel` und `MembershipKey` (`join(group, networkInterface)`).
- Der Adapter hält pro Receiver den `MembershipKey` bzw. Channel und schließt ihn bei `leave`.
- Liefere zusätzlich eine **Fake-Implementierung** (`InMemoryMulticastTransport`) für Tests und das Profil `local`, die ohne Netzwerk auskommt und gezielt Fehler simulieren kann.
- Beim Start des Service werden alle `ACTIVE`-Receiver aus der Datenbank neu betreten (Reconciliation). Schlägt ein Join fehl, wird das geloggt und gezählt, der Service startet trotzdem.

## 7. Tests

- **Unit-Tests** (JUnit 5, AssertJ, Mockito): Domäne (Übergänge, Validierung der Adresse), Application Service inklusive aller Pfade aus Abschnitt 2, insbesondere Rollback bei `JOIN_FAILED` und `UNCHANGED`-Fälle.
- **Integrationstests** (Spring Boot Test, **Testcontainers** mit PostgreSQL, `InMemoryMulticastTransport`):
  - Ein Test je Antwortcode aus der OpenAPI-Datei: `200`, `201`, `204`, `400`, `404`, `409`, `412`, `502`.
  - Zwei Receiver wollen parallel dieselbe Adresse: genau einer gewinnt, der andere erhält `409`.
  - Deaktivieren gibt die Adresse frei, danach kann ein anderer Receiver sie nutzen.
  - Repeated `DELETE .../stream` leaves the revision unchanged. A successful permanent delete removes the record; a repeated permanent delete returns `404`.
  - Permanent deletion removes active and inactive receivers from storage and listing; a leave failure returns `502 LEAVE_FAILED` and retains the record.
  - `PUT` mit identischem Stream ändert die `revision` nicht.
- **Vertragstest:** Prüfe, dass die Antworten dem OpenAPI-Schema entsprechen (zum Beispiel mit `swagger-request-validator` für MockMvc).

## 8. Lieferumfang

1. Vollständiges Maven-Projekt, das mit `mvn verify` baut und alle Tests ausführt.
2. Flyway-Migration `V1__create_receiver.sql`.
3. `application.yml` mit Profilen `local` (Fake-Transport, Testcontainers oder lokale DB) und `prod`.
4. `README.md` mit: Aufgabe, Architektur-Überblick, Start des Services, Beispiel-`curl`-Aufrufen für alle Operationen und Beschreibung der Fehlercodes.
5. Swagger UI unter `/swagger-ui.html` (springdoc), die auf die vorhandene OpenAPI-Datei verweist.

## 9. Arbeitsweise

- Gehe schrittweise vor: Zuerst Projektgerüst und Code-Generierung, dann Domäne, Persistenz, Application Service, Controller, Multicast-Adapter, Tests.
- Triff bei Unklarheiten eine nachvollziehbare Annahme, schreibe sie in die `README.md` unter "Annahmen" und frage nur nach, wenn eine Entscheidung den Vertrag ändern würde.
- Ändere die OpenAPI-Datei nicht eigenmächtig. Falls eine Änderung nötig scheint, schlage sie vor und begründe sie.
- Halte den Code einfach: keine Frameworks und Abstraktionen, die diese Aufgabe nicht braucht.
