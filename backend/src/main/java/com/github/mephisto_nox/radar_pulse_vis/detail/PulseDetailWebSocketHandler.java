package com.github.mephisto_nox.radar_pulse_vis.detail;

import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.BinaryMessage;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.AbstractWebSocketHandler;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;
import tools.jackson.databind.ObjectMapper;

/** Per-client, on-demand detail subscription. Data frames are Arrow IPC SoA record batches. */
@Component
public class PulseDetailWebSocketHandler extends AbstractWebSocketHandler {
    private static final Logger logger = LoggerFactory.getLogger(PulseDetailWebSocketHandler.class);
    private static final int MAX_QUEUED_PULSES = 50_000;
    private static final int MAX_DISPLAY_PULSES = PulseDetailStore.MAX_RESPONSE_PULSES;
    private final PulseDetailStore store;
    private final PulseDetailArrowEncoder encoder;
    private final ObjectMapper mapper;
    private final ConcurrentMap<String, Client> clients = new ConcurrentHashMap<>();
    private final AutoCloseable subscription;

    public PulseDetailWebSocketHandler(PulseDetailStore store, PulseDetailArrowEncoder encoder, ObjectMapper mapper) {
        this.store = store;
        this.encoder = encoder;
        this.mapper = mapper;
        this.subscription = store.subscribe(this::publish);
    }

    @Override public void afterConnectionEstablished(WebSocketSession session) {
        clients.put(session.getId(), new Client(new ConcurrentWebSocketSessionDecorator(session, 500, 512 * 1024)));
        sendJson(session, Map.of("type", "status", "receivers", store.receiverIds()));
    }

    @Override protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        try {
            Command command = mapper.readValue(message.getPayload(), Command.class);
            if (!"subscribe".equals(command.type())) return;
            Client client = clients.get(session.getId());
            if (client == null) return;
            client.configure(command);
            sendSnapshot(client);
        } catch (RuntimeException exception) {
            logger.debug("Ignored invalid pulse detail subscription", exception);
        }
    }

    @Override public void afterConnectionClosed(WebSocketSession session, CloseStatus status) { clients.remove(session.getId()); }
    @Override public void handleTransportError(WebSocketSession session, Throwable exception) { clients.remove(session.getId()); }

    @Scheduled(fixedRate = 50)
    public void flushDeltas() {
        clients.forEach((id, client) -> {
            DeltaBatch batch = client.drain();
            if (batch.receivedCount() > 0) {
                List<PulseDetailStore.PulsePoint> delta = sampleForWindow(batch.pulses(), client.windowMs);
                if (!delta.isEmpty()) sendBlock(client, delta, false);
                sendDetailLoad(client, batch.receivedCount(), batch.filteredCount(), delta.size(), batch.droppedCount(),
                        store.newestToaNs(client.receiverId), false);
                List<PulseDetailStore.PulsePoint> window = store.latest(client.receiverId, client.windowMs * 1_000_000L,
                        PulseDetailStore.MAX_RESPONSE_PULSES);
                sendStatistics(client, window.stream().filter(client::matchesFilters).filter(client::matchesSelection).toList());
            }
        });
    }

    @PreDestroy void closeSubscription() {
        try { subscription.close(); } catch (Exception exception) { logger.debug("Could not close detail subscription", exception); }
    }

    private void publish(List<PulseDetailStore.PulsePoint> delta) {
        clients.values().forEach(client -> client.enqueue(delta));
    }

    private void sendSnapshot(Client client) {
        List<PulseDetailStore.PulsePoint> window = store.withinWindow(client.receiverId, client.windowMs * 1_000_000L);
        List<PulseDetailStore.PulsePoint> filtered = window.stream().filter(client::matchesFilters).toList();
        List<PulseDetailStore.PulsePoint> snapshot = sampleEvenly(filtered, MAX_DISPLAY_PULSES);
        sendBlock(client, snapshot, true);
        sendDetailLoad(client, window.size(), filtered.size(), snapshot.size(), 0, store.newestToaNs(client.receiverId), true);
        sendStatistics(client, snapshot.stream().filter(client::matchesSelection).toList());
    }

    private void sendDetailLoad(Client client, int received, int filtered, int displayed, int dropped,
                                Long latestToaNs, boolean snapshot) {
        sendJson(client.session, Map.of("type", "detail-load", "receivedCount", received,
                "filteredCount", filtered, "displayedCount", displayed, "droppedCount", dropped,
                "maxPoints", MAX_DISPLAY_PULSES, "windowMs", client.windowMs,
                "latestToaNs", latestToaNs == null ? "" : latestToaNs.toString(),
                "snapshot", snapshot,
                "reduced", filtered > displayed || dropped > 0));
    }

    private List<PulseDetailStore.PulsePoint> sampleForWindow(List<PulseDetailStore.PulsePoint> pulses, int windowMs) {
        if (pulses.size() <= 1) return pulses;
        List<PulseDetailStore.PulsePoint> ordered = orderedByToa(pulses);
        long spanNs = Math.max(1, ordered.get(ordered.size() - 1).toaNs() - ordered.get(0).toaNs());
        long windowNs = windowMs * 1_000_000L;
        int budget = (int) Math.max(1, Math.min(MAX_DISPLAY_PULSES,
                Math.ceil(MAX_DISPLAY_PULSES * (double) spanNs / windowNs)));
        return sampleEvenly(ordered, budget);
    }

    private static List<PulseDetailStore.PulsePoint> sampleEvenly(List<PulseDetailStore.PulsePoint> pulses, int limit) {
        if (pulses.size() <= limit) return pulses;
        List<PulseDetailStore.PulsePoint> ordered = orderedByToa(pulses);
        List<PulseDetailStore.PulsePoint> result = new ArrayList<>(limit);
        if (limit == 1) return List.of(ordered.get(ordered.size() / 2));
        long firstToa = ordered.get(0).toaNs(), lastToa = ordered.get(ordered.size() - 1).toaNs();
        if (firstToa == lastToa) {
            for (int i = 0; i < limit; i++) result.add(ordered.get((int) ((long) i * (ordered.size() - 1) / (limit - 1))));
            return List.copyOf(result);
        }
        int cursor = 0;
        for (int i = 0; i < limit; i++) {
            long targetToa = firstToa + (long) ((lastToa - firstToa) * ((double) i / (limit - 1)));
            while (cursor < ordered.size() - 1 && ordered.get(cursor).toaNs() < targetToa) cursor++;
            result.add(ordered.get(cursor));
        }
        return List.copyOf(result);
    }

    private static List<PulseDetailStore.PulsePoint> orderedByToa(List<PulseDetailStore.PulsePoint> pulses) {
        for (int i = 1; i < pulses.size(); i++) {
            if (pulses.get(i).toaNs() < pulses.get(i - 1).toaNs()) {
                List<PulseDetailStore.PulsePoint> ordered = new ArrayList<>(pulses);
                ordered.sort(java.util.Comparator.comparingLong(PulseDetailStore.PulsePoint::toaNs));
                return ordered;
            }
        }
        return pulses;
    }

    private void sendStatistics(Client client, List<PulseDetailStore.PulsePoint> pulses) {
        List<Long> intervals = new ArrayList<>();
        for (int i = 1; i < pulses.size(); i++) {
            long interval = pulses.get(i).toaNs() - pulses.get(i - 1).toaNs();
            if (interval > 0) intervals.add(interval / 1_000L);
        }
        double mean = intervals.stream().mapToLong(Long::longValue).average().orElse(0);
        double variance = intervals.stream().mapToDouble(value -> (value - mean) * (value - mean)).average().orElse(0);
        double deviation = Math.sqrt(variance);
        String trend = intervals.size() < 5 ? "insufficient" : deviation / Math.max(1, mean) < .03 ? "constant" : "jitter-or-mixed";
        sendJson(client.session, Map.of("type", "statistics", "count", pulses.size(), "meanPriUs", mean,
                "stdPriUs", deviation, "trend", trend));
    }

    private void sendBlock(Client client, List<PulseDetailStore.PulsePoint> pulses, boolean snapshot) {
        if (!client.session.isOpen() || client.receiverId == null) return;
        try { client.session.sendMessage(new BinaryMessage(encoder.encode(client.receiverId, pulses, snapshot))); }
        catch (IOException | RuntimeException exception) {
            logger.warn("Pulse detail Arrow delivery failed for receiver {} (snapshot={})", client.receiverId, snapshot, exception);
            clients.remove(client.session.getId(), client);
            try { client.session.close(CloseStatus.SERVER_ERROR); }
            catch (IOException closeException) { logger.debug("Could not close failed pulse detail session", closeException); }
        }
    }

    private void sendJson(WebSocketSession session, Object value) {
        try { session.sendMessage(new TextMessage(mapper.writeValueAsString(value))); }
        catch (IOException | RuntimeException exception) { clients.remove(session.getId()); }
    }

    private record Command(String type, String receiverId, Integer windowMs, String selectionMode,
                           Integer emitterRef, Double frequencyFromMHz, Double frequencyToMHz,
                           List<Double> frequenciesMHz, Double toleranceMHz, Double filterFrequencyFromMHz,
                           Double filterFrequencyToMHz, List<FrequencyRange> filterFrequencyRangesMHz,
                           Double angleFromDegrees,
                           Double angleToDegrees, Double pulseWidthFromUs, Double pulseWidthToUs,
                           Double powerFromDbm, Double powerToDbm, Boolean paused) {}

    record FrequencyRange(Double fromMHz, Double toMHz) {}

    private record DeltaBatch(List<PulseDetailStore.PulsePoint> pulses, int receivedCount,
                              int filteredCount, int droppedCount) {}

    private static final class Client {
        private final WebSocketSession session;
        private final ArrayDeque<PulseDetailStore.PulsePoint> queue = new ArrayDeque<>();
        private String receiverId;
        private int windowMs = 250;
        private String selectionMode = "emitter";
        private int emitterRef = 1;
        private double frequencyFromMHz = 0, frequencyToMHz = 60_000;
        private List<Double> frequenciesMHz = List.of();
        private double toleranceMHz = 0;
        private double filterFrequencyFromMHz = 0, filterFrequencyToMHz = 60_000;
        private List<FrequencyRange> filterFrequencyRangesMHz = List.of(new FrequencyRange(0.0, 60_000.0));
        private double angleFromDegrees = 0, angleToDegrees = 360;
        private double pulseWidthFromUs = 0, pulseWidthToUs = 4_294.967;
        private double powerFromDbm = -3_276.8, powerToDbm = 3_276.7;
        private boolean paused;
        private int receivedSinceDrain, filteredSinceDrain, droppedSinceDrain;
        private Client(WebSocketSession session) { this.session = session; }
        private synchronized void configure(Command c) {
            if (c.receiverId() == null || c.receiverId().isBlank()) return;
            receiverId = c.receiverId();
            windowMs = c.windowMs() == null ? 250 : Math.clamp(c.windowMs(), 100, 1_000);
            if (windowMs != 100 && windowMs != 250 && windowMs != 500 && windowMs != 1_000) windowMs = 250;
            selectionMode = c.selectionMode() == null ? "emitter" : c.selectionMode();
            emitterRef = c.emitterRef() == null ? 0 : Math.clamp(c.emitterRef(), 0, 65_535);
            frequencyFromMHz = finiteOr(c.frequencyFromMHz(), 0);
            frequencyToMHz = finiteOr(c.frequencyToMHz(), 60_000);
            frequenciesMHz = c.frequenciesMHz() == null ? List.of() : c.frequenciesMHz().stream().filter(Double::isFinite).limit(32).toList();
            toleranceMHz = Math.clamp(finiteOr(c.toleranceMHz(), 0), 0, 100);
            filterFrequencyFromMHz = Math.clamp(finiteOr(c.filterFrequencyFromMHz(), 0), 0, 60_000);
            filterFrequencyToMHz = Math.clamp(finiteOr(c.filterFrequencyToMHz(), 60_000), 0, 60_000);
            filterFrequencyRangesMHz = normalizeFrequencyRanges(c.filterFrequencyRangesMHz(),
                    filterFrequencyFromMHz, filterFrequencyToMHz);
            angleFromDegrees = Math.clamp(finiteOr(c.angleFromDegrees(), 0), 0, 360);
            angleToDegrees = Math.clamp(finiteOr(c.angleToDegrees(), 360), 0, 360);
            pulseWidthFromUs = Math.clamp(finiteOr(c.pulseWidthFromUs(), 0), 0, 4_294.967);
            pulseWidthToUs = Math.clamp(finiteOr(c.pulseWidthToUs(), 4_294.967), 0, 4_294.967);
            powerFromDbm = Math.clamp(finiteOr(c.powerFromDbm(), -3_276.8), -3_276.8, 3_276.7);
            powerToDbm = Math.clamp(finiteOr(c.powerToDbm(), 3_276.7), -3_276.8, 3_276.7);
            paused = Boolean.TRUE.equals(c.paused());
            queue.clear();
            receivedSinceDrain = filteredSinceDrain = droppedSinceDrain = 0;
        }
        private synchronized void enqueue(List<PulseDetailStore.PulsePoint> pulses) {
            if (paused || receiverId == null) return;
            for (var pulse : pulses) if (pulse.receiverId().equals(receiverId)) {
                receivedSinceDrain++;
                if (!matchesFilters(pulse)) continue;
                filteredSinceDrain++;
                if (queue.size() == MAX_QUEUED_PULSES) { queue.removeFirst(); droppedSinceDrain++; }
                queue.addLast(pulse);
            }
        }
        private synchronized DeltaBatch drain() {
            List<PulseDetailStore.PulsePoint> result = new ArrayList<>(queue);
            DeltaBatch batch = new DeltaBatch(List.copyOf(result), receivedSinceDrain, filteredSinceDrain, droppedSinceDrain);
            queue.clear(); receivedSinceDrain = filteredSinceDrain = droppedSinceDrain = 0;
            return batch;
        }
        private synchronized boolean matchesFilters(PulseDetailStore.PulsePoint pulse) {
            if (!pulse.receiverId().equals(receiverId)) return false;
            double frequency = pulse.frequencyKHz() / 1_000.0;
            double width = pulse.pulseWidthNs() / 1_000.0;
            double power = pulse.powerTenthDbm() / 10.0;
            double angle = pulse.aoaHundredthDegree() / 100.0;
            boolean angleMatches = angleFromDegrees <= angleToDegrees
                    ? angle >= angleFromDegrees && angle <= angleToDegrees
                    : angle >= angleFromDegrees || angle <= angleToDegrees;
            return angleMatches && matchesFrequencyRanges(frequency, filterFrequencyRangesMHz)
                    && width >= pulseWidthFromUs && width <= pulseWidthToUs
                    && power >= powerFromDbm && power <= powerToDbm;
        }
        private synchronized boolean matchesSelection(PulseDetailStore.PulsePoint pulse) {
            if (!pulse.receiverId().equals(receiverId)) return false;
            double frequency = pulse.frequencyKHz() / 1_000.0;
            return switch (selectionMode) {
                case "range" -> frequency >= frequencyFromMHz && frequency <= frequencyToMHz;
                case "frequencies" -> frequenciesMHz.stream().anyMatch(target -> Math.abs(frequency - target) <= toleranceMHz);
                default -> pulse.emitterRef() == emitterRef;
            };
        }
        private static double finiteOr(Double value, double fallback) { return value == null || !Double.isFinite(value) ? fallback : value; }
    }

    static boolean matchesFrequencyRanges(double frequencyMHz, List<FrequencyRange> ranges) {
        return ranges.stream().anyMatch(range -> frequencyMHz >= range.fromMHz() && frequencyMHz <= range.toMHz());
    }

    private static List<FrequencyRange> normalizeFrequencyRanges(List<FrequencyRange> ranges,
                                                                  double fallbackFromMHz, double fallbackToMHz) {
        if (ranges == null) return List.of(new FrequencyRange(fallbackFromMHz, fallbackToMHz));
        List<FrequencyRange> normalized = ranges.stream()
                .filter(range -> range != null && range.fromMHz() != null && range.toMHz() != null
                        && Double.isFinite(range.fromMHz()) && Double.isFinite(range.toMHz()))
                .limit(32)
                .map(range -> new FrequencyRange(Math.clamp(range.fromMHz(), 0, 60_000),
                        Math.clamp(range.toMHz(), 0, 60_000)))
                .filter(range -> range.fromMHz() < range.toMHz())
                .toList();
        return normalized.isEmpty()
                ? List.of(new FrequencyRange(fallbackFromMHz, fallbackToMHz))
                : normalized;
    }
}
