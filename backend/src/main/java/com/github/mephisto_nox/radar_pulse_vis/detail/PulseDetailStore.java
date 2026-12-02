package com.github.mephisto_nox.radar_pulse_vis.detail;

import com.github.mephisto_nox.radar_pulse_vis.pdw.Pdw;
import com.github.mephisto_nox.radar_pulse_vis.pdw.PdwPacketBatch;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Consumer;
import org.springframework.stereotype.Component;

/** Bounded, volatile cache used only for explicitly requested pulse detail. */
@Component
public class PulseDetailStore {
    public static final int MAX_PULSES_PER_RECEIVER = 250_000;
    public static final int MAX_RESPONSE_PULSES = 5_000;
    private final Map<String, Deque<PulsePoint>> byReceiver = new HashMap<>();
    private final CopyOnWriteArrayList<Consumer<List<PulsePoint>>> listeners = new CopyOnWriteArrayList<>();

    public void accept(PdwPacketBatch batch) {
        List<PulsePoint> added = new ArrayList<>(batch.pdws().size());
        synchronized (this) {
        Deque<PulsePoint> pulses = byReceiver.computeIfAbsent(batch.receiverId(), ignored -> new ArrayDeque<>());
        for (Pdw pdw : batch.pdws()) {
            PulsePoint point = new PulsePoint(batch.receiverId(), pdw.toaNs(), pdw.rfKHz(), pdw.pwNs(),
                    pdw.powerTenthDbm(), pdw.aoaHundredthDegree(), pdw.emitterRef());
            pulses.addLast(point);
            added.add(point);
            while (pulses.size() > MAX_PULSES_PER_RECEIVER) pulses.removeFirst();
        }
        }
        List<PulsePoint> delta = List.copyOf(added);
        listeners.forEach(listener -> listener.accept(delta));
    }

    public AutoCloseable subscribe(Consumer<List<PulsePoint>> listener) {
        listeners.add(listener);
        return () -> listeners.remove(listener);
    }

    public synchronized List<String> receiverIds() { return List.copyOf(byReceiver.keySet()); }

    public synchronized Long newestToaNs(String receiverId) {
        Deque<PulsePoint> pulses = byReceiver.get(receiverId);
        return pulses == null || pulses.isEmpty() ? null : pulses.peekLast().toaNs();
    }

    public synchronized List<PulsePoint> latest(String receiverId, long windowNs, int limit) {
        Deque<PulsePoint> pulses = byReceiver.get(receiverId);
        if (pulses == null || pulses.isEmpty()) return List.of();
        long start = Math.max(0, pulses.peekLast().toaNs() - windowNs);
        int boundedLimit = Math.clamp(limit, 1, MAX_RESPONSE_PULSES);
        List<PulsePoint> result = new ArrayList<>(Math.min(boundedLimit, pulses.size()));
        for (var iterator = pulses.descendingIterator(); iterator.hasNext() && result.size() < boundedLimit;) {
            PulsePoint pulse = iterator.next();
            if (pulse.toaNs() < start) break;
            result.add(pulse);
        }
        java.util.Collections.reverse(result);
        return List.copyOf(result);
    }

    /** Returns the complete retained time window; callers can filter before applying a display cap. */
    public synchronized List<PulsePoint> withinWindow(String receiverId, long windowNs) {
        Deque<PulsePoint> pulses = byReceiver.get(receiverId);
        if (pulses == null || pulses.isEmpty()) return List.of();
        long newestToa = pulses.peekLast().toaNs();
        long start = Math.max(0, newestToa - windowNs);
        List<PulsePoint> result = new ArrayList<>();
        for (var iterator = pulses.descendingIterator(); iterator.hasNext();) {
            PulsePoint pulse = iterator.next();
            if (pulse.toaNs() < start) break;
            result.add(pulse);
        }
        java.util.Collections.reverse(result);
        return List.copyOf(result);
    }

    public record PulsePoint(String receiverId, long toaNs, long frequencyKHz, long pulseWidthNs,
                             int powerTenthDbm, int aoaHundredthDegree, int emitterRef) {}
}
