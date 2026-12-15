package com.github.mephisto_nox.radar_pulse_vis.receiver;

import com.github.mephisto_nox.radar_pulse_vis.pdw.PdwUdpReceiver;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

@Service
public class ReceiverStreamService {
    private static final Duration JOIN_TIMEOUT = Duration.ofSeconds(5);
    private final ReceiverStreamStore store;
    private final ReceiverStreamRuntime runtime;
    private final PdwUdpReceiver udpReceiver;
    private final String defaultReceiverId;
    private final Instant startedAt = Instant.now();

    public ReceiverStreamService(
            ReceiverStreamStore store,
            ReceiverStreamRuntime runtime,
            PdwUdpReceiver udpReceiver,
            @Value("${pulsevision.udp.receiver-id:RX-01}") String defaultReceiverId) {
        this.store = store;
        this.runtime = runtime;
        this.udpReceiver = udpReceiver;
        this.defaultReceiverId = defaultReceiverId;
    }

    public ReceiverRecord get(String receiverId) {
        validateId(receiverId);
        ReceiverRecord record = store.get(receiverId);
        if (record != null) return record;
        if (defaultReceiverId.equals(receiverId)) return defaultReceiver();
        throw new ReceiverApiException(404, "RECEIVER_NOT_FOUND", "Receiver does not exist");
    }

    public List<ReceiverRecord> all() {
        List<ReceiverRecord> records = new ArrayList<>(store.all());
        records.add(defaultReceiver());
        return records.stream().sorted(Comparator.comparing(ReceiverRecord::receiverId)).toList();
    }

    public List<String> selectableReceiverIds() {
        return all().stream().filter(receiver -> receiver.isDefault() || receiver.state() == ReceiverState.ACTIVE)
                .map(ReceiverRecord::receiverId).toList();
    }

    public SetStreamResult setStream(String id, MulticastStream stream, Long expectedRevision) {
        validateId(id);
        if (defaultReceiverId.equals(id)) throw new ReceiverApiException(409, "DEFAULT_RECEIVER_IMMUTABLE", "The default UDP receiver is read-only");
        return store.withWriteLock(repository -> {
            ReceiverRecord previous = repository.get(id);
            checkRevision(previous, expectedRevision);
            if (previous != null && previous.state() == ReceiverState.ACTIVE && stream.equals(previous.stream())) {
                return new SetStreamResult(previous, false);
            }
            Instant now = Instant.now();
            ReceiverRecord updated = previous == null
                    ? new ReceiverRecord(id, ReceiverState.ACTIVE, ReceiverSourceType.MULTICAST, false, stream, 1, now, now)
                    : new ReceiverRecord(id, ReceiverState.ACTIVE, ReceiverSourceType.MULTICAST, false, stream,
                            previous.revision() + 1, previous.createdAt(), now);
            repository.save(updated);
            if (!runtime.awaitStatus(id, updated.revision(), "ACTIVE", JOIN_TIMEOUT)) {
                if (previous == null) repository.delete(id); else repository.save(previous);
                throw new ReceiverApiException(502, "JOIN_FAILED", "Could not join the requested multicast stream");
            }
            return new SetStreamResult(updated, previous == null);
        });
    }

    public ReceiverRecord deactivate(String id, Long expectedRevision) {
        validateId(id);
        if (defaultReceiverId.equals(id)) throw new ReceiverApiException(409, "DEFAULT_RECEIVER_IMMUTABLE", "The default UDP receiver is read-only");
        return store.withWriteLock(repository -> {
            ReceiverRecord current = repository.get(id);
            if (current == null) throw new ReceiverApiException(404, "RECEIVER_NOT_FOUND", "Receiver does not exist");
            checkRevision(current, expectedRevision);
            if (current.state() == ReceiverState.INACTIVE) return current;
            ReceiverRecord inactive = new ReceiverRecord(id, ReceiverState.INACTIVE, ReceiverSourceType.MULTICAST, false,
                    null, current.revision() + 1, current.createdAt(), Instant.now());
            repository.save(inactive);
            return inactive;
        });
    }

    public void delete(String id, Long expectedRevision) {
        validateId(id);
        if (defaultReceiverId.equals(id)) throw new ReceiverApiException(409, "DEFAULT_RECEIVER_IMMUTABLE", "The default UDP receiver is read-only");
        store.withWriteLock(repository -> {
            ReceiverRecord current = repository.get(id);
            if (current == null) throw new ReceiverApiException(404, "RECEIVER_NOT_FOUND", "Receiver does not exist");
            checkRevision(current, expectedRevision);
            if (current.state() == ReceiverState.ACTIVE) {
                ReceiverRecord inactive = new ReceiverRecord(id, ReceiverState.INACTIVE, ReceiverSourceType.MULTICAST, false,
                        null, current.revision() + 1, current.createdAt(), Instant.now());
                repository.save(inactive);
                if (!runtime.awaitStatus(id, inactive.revision(), "INACTIVE", JOIN_TIMEOUT)) {
                    repository.save(current);
                    throw new ReceiverApiException(502, "LEAVE_FAILED", "Could not leave the multicast stream");
                }
            }
            repository.delete(id);
            return null;
        });
    }

    public String defaultReceiverId() { return defaultReceiverId; }

    public record SetStreamResult(ReceiverRecord receiver, boolean created) {}

    private ReceiverRecord defaultReceiver() {
        ReceiverState state = udpReceiver.isRunning() ? ReceiverState.ACTIVE : ReceiverState.INACTIVE;
        return new ReceiverRecord(defaultReceiverId, state, ReceiverSourceType.UDP, true, null, 1, startedAt, startedAt);
    }

    private void checkRevision(ReceiverRecord current, Long expectedRevision) {
        if (expectedRevision != null && (current == null || current.revision() != expectedRevision)) {
            throw new ReceiverApiException(412, "REVISION_MISMATCH", "Receiver revision does not match If-Match");
        }
    }

    private void validateId(String id) {
        if (id == null || !id.matches("[A-Za-z0-9][A-Za-z0-9._-]{0,63}")) {
            throw new ReceiverApiException(400, "INVALID_RECEIVER_ID", "Invalid receiverId");
        }
    }
}
