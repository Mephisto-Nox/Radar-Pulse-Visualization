# Release Notes — Radar Pulse Visualization

## Unreleased (current development branch, backend `0.1.0-SNAPSHOT` / frontend `0.0.0`)

No tagged release has been published yet. These release notes summarize the complete functionality implemented in **Radar Pulse Visualization** to date.

### Data Ingestion & Kafka Pipeline (Backend)

- **UDP PDW reception (`PdwUdpReceiver`, `PdwPacketDecoder`)**:
  - Receives UDP datagrams on port `5005` (configurable via `UDP_BIND_ADDRESS`, `UDP_PORT`, `UDP_RECEIVE_BUFFER_BYTES`, default `4 MiB` socket buffer) with a static receiver ID (`RECEIVER_ID`, default `RX-01`).
  - Decodes the documented simulator wire format (`docs/interfaces/pdw-format-description.md`): 22-byte big-endian header (`sync = 0xA5A55A5A`, `seq`, `pdw_count`, `first_toa_us`, `crc32` over the PDW payload) followed by packed 24-byte little-endian PDWs (`toa_ns`, `freq_khz`, `pw_ns`, `amp_0p1dbm`, `aoa_0p01deg`, `emitter_id` mapped to `emitterRef`; `flags` is discarded).
  - Validates sync word, declared length, CRC-32, and value ranges (TOA/`first_toa_us` up to `Long.MAX_VALUE`, AOA `0–359.99°`, unsigned 16-bit `emitterRef`).
- **Multicast receiver management (`ReceiverStreamController`, Redis)**:
  - Manages receiver and multicast stream configuration (`GET/DELETE /v1/receivers/{receiverId}`, `PUT/DELETE /v1/receivers/{receiverId}/stream`, `GET /v1/receivers`) backed by Redis (`7.4.3-alpine`) with ETag/optimistic concurrency and instance leases (`PULSEVISION_INSTANCE_ID`).
- **Kafka publishing (`PdwKafkaPublisher`, `KafkaTopicConfiguration`)**:
  - Publishes one JSON `PdwPacketBatch` record per valid UDP datagram asynchronously via a bounded `ArrayBlockingQueue` (default capacity `4096`, configurable via `KAFKA_QUEUE_CAPACITY`), keyed by `receiverId`.
  - Uses producer `acks=all`, idempotence, and `lz4` compression.
  - Declares topic `pdw-waterfall-v1` (default `16` partitions, replication factor `1`, `300,000 ms` retention, `60,000 ms` segment time).
- **Ingest metrics (`PdwIngestMetrics`)**:
  - Tracks `receivedDatagrams`, `rejectedDatagrams`, `decodedPdws`, `droppedBatches`, `publishedBatches`, and `publishFailures`.

### Server-Side Aggregation & WebSocket Streams

- **Waterfall stream (`/ws/waterfall`)**:
  - Uses an instance-scoped Kafka consumer group (`pulse-vision-waterfall-v1-<instanceId>`) and aggregates at `10 Hz` (`100 ms` rows) over a `30 s` event-time window (`WaterfallAggregator`).
  - Builds overview rows with `600` frequency bins (`0–60 GHz`, `100 MHz` per bin) by `41` amplitude bins (`−80 to −40 dBm`, `1 dB` per bin), plus `2,000`-bin zoom tiles (`30 MHz` per bin) and optional AOA angular-sector filtering (`WaterfallTileEncoder`).
  - Recovers delayed batches within the 30-second window (`lateBatches`, `recoveredLateBatches`, `expiredBatches`, `ignoredPulses`) and flags UDP sequence gaps (`gap`).
  - Streams binary `PVWF` version-1 tiles (44-byte little-endian header, UTF-8 `receiverId`, 16-bit saturating counts) alongside JSON status and configuration messages.
- **AOA stream (`/ws/aoa`)**:
  - Uses an instance-scoped Kafka consumer group (`pulse-vision-aoa-v1-<instanceId>`) and aggregates over a `30 s` event-time window (`AoaAggregator`).
  - Streams binary `PVAO` version-1 polar tiles (`AoaTileEncoder`, 52-byte little-endian header) with `360` 1° angle bins, configurable radius modes (`amplitude`, `frequency`, `age`), density counts, and reservoir-sampled points (up to `3,000` points per visible window).
- **Pulse detail cache & stream (`/ws/pulse-detail`, `PulseDetailStore`)**:
  - Retains a bounded volatile ring buffer of up to `250,000` pulses per receiver, populated by `WaterfallKafkaConsumer`.
  - Streams on-demand filtered pulse blocks as binary Apache Arrow IPC SoA record batches (`PulseDetailArrowEncoder`, schema columns `toa_ns`, `frequency_khz`, `pulse_width_ns`, `power_tenth_dbm`, `aoa_hundredth_degree`, `emitter_ref`, `time_base = COMMON_TOA_NS`).
  - Sends an initial snapshot on `subscribe` followed by `50 ms` delta flushes (up to `50,000` queued pulses per client; capped at `5,000` displayed points per window via even TOA sampling).
  - Supports server-side filtering by receiver, window (`100`, `250`, `500`, `1000 ms`), selection mode (`emitter`, `range`, `frequencies`), frequency, AOA angle (including wrap-around), pulse width, and power, plus PRI statistics (`count`, `meanPriUs`, `stdPriUs`, `trend`).
- **Legacy demo stream (`/ws/packets`)**:
  - Preserves the decoupled `PacketReceiver` demo pipeline (`DemoPacketReceiver`, `InMemoryPacketChannel`, `PacketPipeline`) for packet-metadata demonstration.

### REST & Diagnostics Endpoints

- `GET /api/health` — application and `PacketPipeline` lifecycle status (`pulse-vision-api`)
- `GET /api/pdw/health` — UDP receiver and Kafka publisher worker lifecycle, ingest metrics, and waterfall consumer/aggregation counters
- `GET /api/pulses/detail` — JSON query endpoint for stored pulses (`receiverId`, `windowNs` clamped to `1..10,000,000,000`, `limit` clamped to `1..5,000`)
- `/v1/receivers` — receiver and multicast stream configuration API (`docs/interfaces/receiver-stream-api.openapi.yaml`)
- `GET /actuator/health/readiness` (includes `readinessState` and `redis`), `GET /actuator/health/liveness`, and `GET /actuator/info` — Spring Boot Actuator probes

### Frontend Application (Angular 22)

- **Navigation & pages**:
  - `/start`: Welcome screen with links to Waterfall and AOA views plus live UDP and Kafka pipeline status.
  - `/waterfall` (`/dashboard` redirects to `/waterfall`): Live waterfall display with receiver selector, time window (`5 / 10 / 30 s`), frequency-band inputs and drag-zoom, amplitude threshold (`−80 to −40 dBm`), pause, gap/staleness warnings, pipeline diagnostics, and an expandable embedded pulse detail panel.
  - `/aoa`: Polar AOA display with multi-receiver selection, radius modes (`amplitude`, `frequency`, `age`), configurable amplitude display range, time window, frequency/amplitude filters, pause, and drag-to-select angular sector filtering for Waterfall and Pulse Detail.
  - `/pulse-detail`: Dedicated pulse-detail view over TOA with selection modes (`emitter`, `range`, `frequencies`), data filters (automatically synced from Waterfall/AOA via `PulseDetailFiltersService`), Y-axis metric switching (`power`, `width`, `frequency`) with manual or smoothed auto-scaling, color encoding and palettes (`spectrum`, `colorblind`), ΔTOA plot, PRI statistics, hover tooltip, pause-mode wheel zoom and drag pan, and a local mock Arrow stream (`?mock=1`).
- **Cross-cutting UI features**:
  - German/English language toggle (`LanguageService`, German default, persisted in `localStorage`).
  - Light/dark theme toggle (`ThemeService`, follows OS preference until changed manually).

### Infrastructure, Deployment, CI & Tests

- **Documentation**:
  - Architecture overview (`docs/arc/architektur.md`), requirements (`docs/spec/application-requirements.md`), user manuals (`docs/manuals/user-manual-de.md`, `docs/manuals/user-manual-en.md`, `docs/manuals/implementing-another-pdw-format.md`), and interface specs (`docs/interfaces/`).
- **Containers & orchestration**:
  - Multi-stage Dockerfiles for backend (`maven:3.10.0-eclipse-temurin-25` → `eclipse-temurin:25.0.5_8-jre` with Arrow Unsafe JVM flags) and frontend (`node:26.13.0-alpine` → `nginxinc/nginx-unprivileged:1.29.3-alpine` proxying `/api/`, `/ws/`, and `/actuator/`).
  - Local (`deployment/docker-compose.yml` with Apache Kafka `4.1.1` and Redis `7.4.3-alpine`) and production (`deployment/docker-compose.prod.yml`) Compose setups.
  - Example Kubernetes manifests (`deployment/kubernetes/backend.yaml`, `frontend.yaml`, `ingress.yaml`) and Compose validation script (`scripts/validate-deployment.ps1`).
- **CI/CD (`.github/workflows/`)**:
  - Independent workflows for backend (`backend.yml`), frontend (`frontend.yml`, including Vitest unit tests and Playwright E2E tests), and deployment validation (`deployment.yml`, validating both Compose files and Kubernetes YAML via `kubeconform v0.6.7`).
  - Publishes container images to GHCR on pushes to `main` and GitHub Releases.
- **Automated tests**:
  - Backend JUnit/Spring/Testcontainers tests covering decoding, Kafka publishing/consumption, aggregation, tile encoding, `PulseDetailStore`, receiver API, and health endpoints.
  - Frontend Vitest unit tests and Playwright E2E test (`frontend/e2e/pulse-detail.spec.ts` against `/pulse-detail?mock=1`).

### Known Limitations

- `RECEIVER_ID` is configured statically for default UDP reception; the UDP wire format does not carry a receiver identifier.
- SASL/TLS authentication and trust configuration for production Kafka are not wired yet.
- The Pulse Detail view (`/pulse-detail`) currently uses hardcoded German labels and still needs to be wired to `LanguageService` for DE/EN switching.
- Kubernetes manifests contain placeholder image tags and ingress host values that must be replaced before cluster deployment.
