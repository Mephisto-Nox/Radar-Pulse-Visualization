package com.github.mephisto_nox.radar_pulse_vis.receiver;

import java.time.Duration;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Component;

@Component
public class ReceiverStreamStore {
    private static final String ENTRIES = "pulsevision:receivers";
    private static final String LOCK = "pulsevision:receivers:write-lock";
    private static final DefaultRedisScript<Long> RELEASE_LOCK = new DefaultRedisScript<>(
            "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", Long.class);

    private final StringRedisTemplate redis;
    private final tools.jackson.databind.ObjectMapper mapper;

    public ReceiverStreamStore(StringRedisTemplate redis, tools.jackson.databind.ObjectMapper mapper) {
        this.redis = redis;
        this.mapper = mapper;
    }

    public <T> T withWriteLock(Function<ReceiverStreamStore, T> operation) {
        String token = UUID.randomUUID().toString();
        long deadline = System.nanoTime() + Duration.ofSeconds(5).toNanos();
        while (System.nanoTime() < deadline) {
            if (Boolean.TRUE.equals(redis.opsForValue().setIfAbsent(LOCK, token, Duration.ofSeconds(15)))) {
                try { return operation.apply(this); }
                finally { redis.execute(RELEASE_LOCK, List.of(LOCK), token); }
            }
            try { Thread.sleep(20); }
            catch (InterruptedException exception) { Thread.currentThread().interrupt(); throw new IllegalStateException("Receiver operation interrupted", exception); }
        }
        throw new IllegalStateException("Receiver registry is busy");
    }

    public ReceiverRecord get(String id) {
        Object stored = redis.opsForHash().get(ENTRIES, id);
        String raw = stored == null ? null : stored.toString();
        if (raw == null) return null;
        try { return mapper.readValue(raw, ReceiverRecord.class); }
        catch (RuntimeException exception) { throw new IllegalStateException("Invalid receiver data in Redis for " + id, exception); }
    }

    public List<ReceiverRecord> all() {
        Collection<Object> values = redis.opsForHash().values(ENTRIES);
        return values.stream().map(value -> {
            try { return mapper.readValue((String) value, ReceiverRecord.class); }
            catch (RuntimeException exception) { throw new IllegalStateException("Invalid receiver data in Redis", exception); }
        }).toList();
    }

    public void save(ReceiverRecord record) {
        for (ReceiverRecord other : all()) {
            if (!other.receiverId().equals(record.receiverId()) && other.state() == ReceiverState.ACTIVE
                    && record.state() == ReceiverState.ACTIVE
                    && other.stream().multicastGroup().equals(record.stream().multicastGroup())
                    && other.stream().port() == record.stream().port()) {
                throw new ReceiverConflictException("STREAM_ADDRESS_IN_USE", other.receiverId());
            }
        }
        try { redis.opsForHash().put(ENTRIES, record.receiverId(), mapper.writeValueAsString(record)); }
        catch (RuntimeException exception) { throw new IllegalStateException("Could not save receiver " + record.receiverId(), exception); }
    }

    public void delete(String id) { redis.opsForHash().delete(ENTRIES, id); }

    public static final class ReceiverConflictException extends RuntimeException {
        private final String code;
        private final String conflictingReceiverId;
        public ReceiverConflictException(String code, String conflictingReceiverId) {
            super(code);
            this.code = code;
            this.conflictingReceiverId = conflictingReceiverId;
        }
        public String code() { return code; }
        public String conflictingReceiverId() { return conflictingReceiverId; }
    }
}
