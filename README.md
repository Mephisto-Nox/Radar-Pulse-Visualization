# Radar Pulse Visualization

Monorepo for the **Radar Pulse Visualization** application, including its radar receiver UI and Java API (`pulse-vision-api`). The backend accepts the documented UDP datagram format (as well as Redis-backed multicast receiver stream configuration), validates and decodes PDWs, publishes JSON batches to Apache Kafka, caches a bounded window of recent pulses for on-demand detail inspection, and serves server-aggregated waterfall tiles, AOA tiles, and Apache Arrow IPC pulse-detail streams to the browser.

See [docs/release-notes.md](docs/release-notes.md) for the full feature summary.

## Repository layout

- `backend/` — Java 25 / Spring Boot REST and WebSocket service and tests
- `frontend/` — Angular 22 application, Playwright E2E tests (`e2e/`), and Nginx runtime image
- `deployment/` — local and production Docker Compose plus Kubernetes manifests
- `scripts/` — shared build and validation helpers (`validate-deployment.ps1`)
- `.github/workflows/` — component CI (`backend.yml`, `frontend.yml`) and deployment validation (`deployment.yml`)
- `docs/` — release notes, architecture, interface specifications, manuals, and requirements

## Toolchain

Pinned versions in the repository:

- **Backend**: Temurin JDK `25.0.5+8` (`eclipse-temurin:25.0.5_8-jre`), Maven `3.10.0` via wrapper (`mvnw` / `mvnw.cmd`), Spring Boot `4.0.0`, Apache Arrow Java `20.0.0` (`arrow-vector`, `arrow-memory-unsafe`)
- **Frontend**: Node.js `26.13.0`, npm `12.2.2`, Angular `22.2.5`, TypeScript `~6.0.2`, `apache-arrow` `^21.2.0`, Vitest `^5.0.0`, Playwright `^1.65.1`
- **Runtime & infrastructure**: Apache Kafka `4.1.1`, Redis `7.4.3-alpine`, Nginx unprivileged `1.29.3-alpine`

Backend execution with Apache Arrow requires `-Darrow.allocation.manager.type=Unsafe --add-opens=java.base/java.nio=ALL-UNNAMED` (configured in `backend/Dockerfile` and Maven Surefire in `backend/pom.xml`). Dockerfiles and Compose images use versioned tags. CI builds each component independently.

## Run locally

Requirements: Docker with the Compose plugin. From the repository root:

```powershell
docker compose -f deployment/docker-compose.yml up --build
```

Open `http://localhost:8080`. German is the default UI language; use the DE/EN control in the top bar to switch language (note: `/pulse-detail` currently still uses hardcoded German labels and will be wired to `LanguageService` separately). The light/dark theme follows the operating-system preference until changed manually; the choice is stored in browser local storage. The frontend is served by Nginx; `/api/`, `/ws/`, and `/actuator/` are proxied to the backend (`backend:8080`). Kafka is available on `localhost:9092`; the backend uses its internal Compose address `kafka:9092` and Redis at `redis:6379`. Send simulator datagrams to `127.0.0.1:5005` (UDP).

The root URL (`/`) opens the integrated live view (`/integrated`), combining the waterfall, AOA, and pulse detail charts. The start page is available at `/start`; the standalone waterfall (`/waterfall`) and AOA (`/aoa`) pages remain available for independent diagnosis. The legacy `/dashboard` route redirects to `/waterfall`. Waterfall overview rows use 600 frequency bins by 41 amplitude bins; a selected band requests 2,000-bin zoom tiles. The AOA page consumes an independent Kafka group and streams polar rows with 1° angle bins, a bounded point sample, and density counts. The standalone pages retain their own receiver, time-window, frequency, amplitude-threshold, and pause controls.

The backend selects one PDW decoder per container at startup. Existing deployments use `simulator-v1`; see the [decoder plugin guide](docs/interfaces/pdw-decoder-plugin.md) to build and mount a trusted external decoder JAR without rebuilding the backend image.

- `/` redirects to `/integrated`; `/start` displays the welcome overview, links to the integrated live view and AOA, and shows live UDP/Kafka status from `/api/pdw/health`.
- `/waterfall` (the legacy `/dashboard` route redirects here): streams `600`-bin overview rows (`0–60 GHz`, `100 MHz` per bin) by `41` amplitude bins (`−80 to −40 dBm`), requests `2,000`-bin zoom tiles (`30 MHz` per bin) when a frequency band is selected, and includes an expandable embedded pulse-detail panel.
- `/aoa`: consumes an independent Kafka consumer group and streams polar rows with 1° angle bins, density counts, and a bounded point sample (up to `3,000` points per visible window). Supports multi-receiver selection, radius modes (`amplitude`, `frequency`, `age`), and drag-to-select angular sector filtering for the waterfall and pulse-detail views.
- `/pulse-detail`: subscribes on demand to filtered pulse streams over `/ws/pulse-detail` (Apache Arrow IPC), inherits frequency, power, and AOA sector filters from Waterfall/AOA, and adds pulse-width filters, selection modes (`emitter`, `range`, `frequencies`), PRI statistics, ΔTOA plotting, and pause-mode zoom/pan. Append `?mock=1` to run against the built-in browser mock Arrow stream.

Additional documentation is available in [`docs/`](docs/):

- [Release notes](docs/release-notes.md)
- [Architecture overview](docs/arc/architektur.md)
- [Application requirements](docs/spec/application-requirements.md)
- [Simulator PDW format](docs/interfaces/pdw-format-description.md)
- [PDW decoder plugin guide](docs/interfaces/pdw-decoder-plugin.md)
- [Receiver stream API](docs/interfaces/receiver-stream-api.openapi.yaml)
- [German user manual](docs/manuals/user-manual-de.md)
- [English user manual](docs/manuals/user-manual-en.md)
- [Implementing another PDW format](docs/manuals/implementing-another-pdw-format.md)

The Kubernetes backend manifest (`deployment/kubernetes/backend.yaml`) requests `1536Mi` memory and sets a `3Gi` limit with `JAVA_TOOL_OPTIONS=-XX:MaxRAMPercentage=50.0` to accommodate the bounded 30-second waterfall and AOA buffers, the volatile `PulseDetailStore` (`250,000` pulses per receiver), and Apache Arrow off-heap direct memory (`256 MiB` `RootAllocator`). Recheck these values against receiver count and pulse rate when changing the retention window.

Stop the services with `docker compose -f deployment/docker-compose.yml down`.

## Build and test without Docker

Backend, from `backend/`:

```powershell
.\mvnw.cmd -B verify
```

On Linux/macOS:

```bash
./mvnw -B verify
```

Frontend, from `frontend/`:

```powershell
npm ci
npm test -- --watch=false
npm run build
npm run test:e2e
```

### Local development without Docker

Start the local Kafka broker and Redis from the repository root in one terminal:

```powershell
docker compose -f deployment/docker-compose.yml up kafka redis
```

Start the backend from `backend/` in another terminal. It binds UDP port `5005` and connects to the local broker and Redis:

```powershell
$env:KAFKA_BOOTSTRAP_SERVERS = "localhost:9092"
.\mvnw.cmd spring-boot:run
```

Start the Angular development server from `frontend/` in a third terminal:

```powershell
npm ci
npm start
```

Open the URL printed by Angular CLI (normally `http://localhost:4200`). The development proxy (`frontend/proxy.conf.json`) forwards `/api`, `/actuator`, and `/ws` requests to `http://localhost:8080`.

### Packet-flow design

- `PacketReceiver` is the replaceable input boundary; the synthetic demo receiver (`DemoPacketReceiver`) and UDP PDW receiver (`PdwUdpReceiver`) remain separate flows.
- UDP PDWs are published to Kafka by `PdwKafkaPublisher`; `WaterfallKafkaConsumer` and `AoaKafkaConsumer` use independent consumer groups (scoped by `PULSEVISION_INSTANCE_ID`) and pass decoded batches to `WaterfallAggregator` and `AoaAggregator` respectively. `WaterfallKafkaConsumer` also feeds `PulseDetailStore`.
- `AoaAggregator` retains only compact angle, amplitude, frequency, and row-time data in the bounded live window so clients can apply different frequency filters without receiving raw PDWs.
- `PulseDetailStore` keeps a bounded volatile ring buffer of up to `250,000` pulses per receiver for explicit `/api/pulses/detail` queries and `/ws/pulse-detail` subscriptions.
- Aggregation runs in server memory at `10 Hz` using UDP receive event-time. The most recent `30` event-time seconds are kept per discovered receiver. Waterfall and AOA clients receive histogram tiles/samples rather than raw PDW streams; `/ws/pulse-detail` streams filtered, evenly sampled Arrow IPC batches capped at `5,000` displayed points per window. If Kafka falls behind, the newest processed interval remains visible and the UI latency warning reflects the lag rather than silently dropping all rows as late.
- Redis stores receiver multicast stream configuration and coordinates active stream instances via `/v1/receivers`.
- The legacy `/ws/packets` endpoint remains a demo metadata stream and is not used by the live signal views.
- `GET /api/health` reports API status and the packet-pipeline lifecycle state. Actuator readiness (`readinessState` and `redis`), liveness, and info endpoints remain available.

### UDP-to-Kafka PDW flow

- UDP bind address, port, receiver ID, Kafka bootstrap servers, topic, partition/replication settings, consumer groups, Redis host/port, and bounded publish-queue capacity are configurable through environment variables; defaults are listed in `backend/src/main/resources/application.properties`.
- The receiver (`PdwPacketDecoder`) accepts the format in [`docs/interfaces/pdw-format-description.md`](docs/interfaces/pdw-format-description.md): a 22-byte big-endian header, packed 24-byte little-endian PDWs, then optional filler. It checks sync word (`0xA5A55A5A`), declared PDW length, and CRC-32 over only the PDWs; filler is ignored.
- This documented wire format is the supplied simulator/test format, not a standardized real receiver protocol; adapt the decoder when the production receiver format is confirmed.
- One Kafka JSON record (`PdwPacketBatch`) is published per valid UDP datagram, keyed by receiver ID. Each PDW carries `toaNs`, `rfKHz`, `pwNs`, `powerTenthDbm`, `aoaHundredthDegree`, and `emitterRef` (decoded from the 16-bit `emitter_id` field); units remain the raw documented units. The reserved `flags` field is not forwarded.
- The waterfall consumer creates one waterfall row per `100 ms` UDP receive-time window. The row contains `600` frequency bins (`100 MHz` each, `0–60 GHz`) by `41` amplitude bins (`1 dB` each, `−80 to −40 dBm`), plus input count. Zoom tiles use up to `2,000` frequency bins (`30 MHz` each) for the selected range. Out-of-band frequencies (`< 0` or `>= 60 GHz`) and powers below `−80 dBm` or above `−40 dBm` are excluded from the histogram and counted as ignored.
- `/ws/waterfall` exchanges JSON status/configuration messages, then sends binary `PVWF` version-1 tiles (supporting frequency zoom and AOA angular-sector filtering). AOA uses `/ws/aoa` and binary `PVAO` version-1 tiles with density counts and a bounded sample of points. Both tile streams mark packet-sequence gaps. Clients choose receivers and time window; frequency and amplitude filters are applied while creating per-client AOA tiles.
- `/ws/pulse-detail` exchanges JSON `status`, `subscribe`, `detail-load`, and `statistics` messages and streams binary Apache Arrow IPC record batches (`COMMON_TOA_NS`, SoA columns `toa_ns`, `frequency_khz`, `pulse_width_ns`, `power_tenth_dbm`, `aoa_hundredth_degree`, `emitter_ref`). After the initial snapshot, delta batches flush every `50 ms` (client queue capacity `50,000`; display capped at `5,000` points via even TOA sampling).
- The default UDP receiver ID is configured statically (`RECEIVER_ID`, default `RX-01`) because the datagram format does not contain one; multicast receiver streams can be configured via `/v1/receivers/{receiverId}/stream`.
- Invalid datagrams are discarded and counted. Kafka submission uses a bounded queue and asynchronous producer; when the queue is full, the newest batch is discarded and counted rather than blocking UDP reception. Queue drops, decode rejects, decoded PDWs, publisher results, consumer batches, and recovered/expired late batches are reported by `GET /api/pdw/health`. Its Kafka status reports publisher-worker lifecycle, not an active broker probe.
- The Kafka listener consumes poll results in batches (default maximum `1,000` records) and uses a 10-minute poll interval. Sustained rates may still exceed a single keyed receiver partition's throughput; monitor `consumedBatches` against `publishedBatches` and broker consumer-group lag. `KAFKA_AUTO_OFFSET_RESET` defaults to `latest` so a new group does not replay expired history; set it to `earliest` only when intentionally replaying retained data. Rows are revised while retained when delayed consumer batches arrive; batches older than the 30-second event-time window are counted as expired.
- The wire format uses unsigned 64-bit TOA fields. This Java implementation accepts only values through `Long.MAX_VALUE`; larger TOA values are rejected. The simulator's elapsed-time values are expected to remain within that range.
- The topic `pdw-waterfall-v1` has `16` partitions, one replica for local development, and a five-minute retention setting (`300,000 ms`). Production Compose expects an externally managed Kafka cluster through `KAFKA_BOOTSTRAP_SERVERS`; the backend requests explicit topic creation/configuration, so either grant that permission or pre-provision `pdw-waterfall-v1` with matching settings. Broker-side implicit topic auto-creation is disabled locally. SASL/TLS credentials and trust configuration for production Kafka are not wired yet; do not expose the local `PLAINTEXT` configuration to an untrusted network.

Inspect published records in a second terminal:

```powershell
docker compose -f deployment/docker-compose.yml exec kafka /opt/kafka/bin/kafka-console-consumer.sh --bootstrap-server kafka:9092 --topic pdw-waterfall-v1 --from-beginning
```

The Maven Wrapper distribution URL is pinned to Maven `3.10.0`, and the wrapper runtime is checked in. Backend verification requires a configured Java 25 environment; Docker can also build the backend image when available.

## CI and image publishing

Pull requests run component tests (backend JUnit/Spring/Testcontainers tests, frontend Vitest unit tests, production build, and Playwright E2E tests) and build container images without publishing them. Pushes to `main` and GitHub Releases publish backend and frontend images to GHCR. No cluster deployment is triggered. GitHub Actions uses the built-in `GITHUB_TOKEN` with package write permission.

The deployment workflow validates both `deployment/docker-compose.yml` and `deployment/docker-compose.prod.yml` syntax as well as Kubernetes YAML structure (`kubeconform`). Kubernetes manifests contain placeholder image references and ingress host; replace those values with the target registry and cluster domain before applying them. These manifests are examples, not an automatically deployed environment.

## Endpoints

- `GET /api/health` — application and packet-pipeline status
- `GET /api/pdw/health` — UDP receiver/Kafka publisher lifecycle and ingest counters
- `GET /api/pulses/detail` — bounded pulse-detail snapshot for a receiver and TOA window (`receiverId`, `windowNs`, `limit`)
- `/v1/receivers` — receiver multicast stream management API (Redis-backed, ETag/optimistic concurrency)
- `/ws/waterfall` — per-receiver server-aggregated binary waterfall tiles (`PVWF` v1)
- `/ws/aoa` — per-receiver polar tiles (`PVAO` v1) with bounded point samples and density counts
- `/ws/pulse-detail` — per-client filtered pulse-detail stream (Apache Arrow IPC SoA batches + JSON status/statistics)
- `GET /actuator/health/readiness`, `GET /actuator/health/liveness`, and `GET /actuator/info` — runtime probes and app info
- `ws://<host>/ws/packets` — legacy demo packet-metadata stream
- `udp://<host>:5005` — documented PDW datagram input (configurable)
- Kafka topic `pdw-waterfall-v1` — JSON batches, one record per valid UDP datagram
