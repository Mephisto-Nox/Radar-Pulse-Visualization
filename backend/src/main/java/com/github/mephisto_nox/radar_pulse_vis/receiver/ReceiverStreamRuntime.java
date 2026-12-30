package com.github.mephisto_nox.radar_pulse_vis.receiver;

import com.github.mephisto_nox.radar_pulse_vis.pdw.InvalidPdwDatagramException;
import com.github.mephisto_nox.radar_pulse_vis.pdw.PdwIngestMetrics;
import com.github.mephisto_nox.radar_pulse_vis.pdw.PdwKafkaPublisher;
import com.github.mephisto_nox.radar_pulse_vis.pdw.PdwDecoderExecutionException;
import com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDatagramDecoder;
import java.io.IOException;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.SocketAddress;
import java.net.StandardProtocolFamily;
import java.net.SocketException;
import java.nio.ByteBuffer;
import java.nio.channels.DatagramChannel;
import java.nio.channels.MembershipKey;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.UUID;
import java.util.concurrent.atomic.LongAdder;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class ReceiverStreamRuntime {
    private static final Logger logger = LoggerFactory.getLogger(ReceiverStreamRuntime.class);
    private static final String LEADER_KEY = "pulsevision:receiver-runtime:leader";
    private static final String STATUS_KEY = "pulsevision:receiver-runtime:status";
    private static final Duration LEASE = Duration.ofSeconds(4);
    private static final DefaultRedisScript<Long> RENEW = new DefaultRedisScript<>(
            "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end", Long.class);
    private static final DefaultRedisScript<Long> RELEASE = new DefaultRedisScript<>(
            "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", Long.class);

    private final StringRedisTemplate redis;
    private final ReceiverStreamStore store;
    private final PdwDatagramDecoder decoder;
    private final PdwKafkaPublisher publisher;
    private final PdwIngestMetrics metrics;
    private final String instanceId;
    private final int receiveBufferBytes;
    private final Map<String, ActiveSocket> sockets = new ConcurrentHashMap<>();
    private final Map<String, ActiveSocket> cleanupPending = new ConcurrentHashMap<>();
    private final LongAdder joinFailures = new LongAdder();
    private final LongAdder leaveFailures = new LongAdder();
    private final LongAdder joinDurationNanos = new LongAdder();
    private final LongAdder leaveDurationNanos = new LongAdder();
    private volatile boolean leader;

    public ReceiverStreamRuntime(
            StringRedisTemplate redis,
            ReceiverStreamStore store,
            PdwDatagramDecoder decoder,
            PdwKafkaPublisher publisher,
            PdwIngestMetrics metrics,
            @Value("${pulsevision.instance-id:local}") String instanceId,
            @Value("${pulsevision.receiver.multicast-buffer-bytes:4194304}") int receiveBufferBytes) {
        this.redis = redis;
        this.store = store;
        this.decoder = decoder;
        this.publisher = publisher;
        this.metrics = metrics;
        this.instanceId = instanceId + "-" + UUID.randomUUID();
        this.receiveBufferBytes = receiveBufferBytes;
    }

    @Scheduled(fixedDelay = 300)
    public synchronized void reconcile() {
        try {
            boolean ownsLease = Boolean.TRUE.equals(redis.opsForValue().setIfAbsent(LEADER_KEY, instanceId, LEASE))
                    || Long.valueOf(1).equals(redis.execute(RENEW, List.of(LEADER_KEY), instanceId,
                            Long.toString(LEASE.toMillis())));
            if (!ownsLease) {
                if (leader) relinquish();
                return;
            }
            leader = true;
            retryCleanup();
            Map<String, ReceiverRecord> all = new HashMap<>();
            store.all().forEach(receiver -> all.put(receiver.receiverId(), receiver));
            Map<String, ReceiverRecord> desired = new HashMap<>();
            all.values().stream().filter(receiver -> receiver.state() == ReceiverState.ACTIVE)
                    .forEach(receiver -> desired.put(receiver.receiverId(), receiver));
            for (ReceiverRecord receiver : desired.values()) reconcileReceiver(receiver);
            for (String id : new ArrayList<>(sockets.keySet())) {
                if (!desired.containsKey(id)) stopReceiver(id, "INACTIVE",
                        all.containsKey(id) ? all.get(id).revision() : 0);
            }
        } catch (RuntimeException exception) {
            logger.error("Receiver runtime coordination failed; stopping local multicast inputs", exception);
            relinquish();
        }
    }

    public String status(String receiverId, long revision) {
        Object stored = redis.opsForHash().get(STATUS_KEY, receiverId);
        String value = stored == null ? null : stored.toString();
        return value != null && value.endsWith(":" + revision) ? value.substring(0, value.lastIndexOf(':')) : null;
    }

    public Map<String, Long> metrics() {
        return Map.of("activeStreams", (long) sockets.size(), "pendingCleanup", (long) cleanupPending.size(),
                "joinFailures", joinFailures.sum(), "leaveFailures", leaveFailures.sum(),
                "joinDurationMillis", joinDurationNanos.sum() / 1_000_000L,
                "leaveDurationMillis", leaveDurationNanos.sum() / 1_000_000L);
    }

    public boolean awaitStatus(String receiverId, long revision, String expected, Duration timeout) {
        long deadline = System.nanoTime() + timeout.toNanos();
        while (System.nanoTime() < deadline) {
            String status = status(receiverId, revision);
            if (expected.equals(status)) return true;
            if (status != null && status.startsWith("FAILED:")) return false;
            try { Thread.sleep(25); }
            catch (InterruptedException exception) { Thread.currentThread().interrupt(); return false; }
        }
        return false;
    }

    private void reconcileReceiver(ReceiverRecord desired) {
        ActiveSocket current = sockets.get(desired.receiverId());
        if (current != null && current.revision == desired.revision()) return;
        ActiveSocket replacement;
        try {
            long started = System.nanoTime();
            replacement = open(desired);
            joinDurationNanos.add(System.nanoTime() - started);
        } catch (IOException | RuntimeException exception) {
            joinFailures.increment();
            setStatus(desired.receiverId(), "FAILED:" + safeMessage(exception), desired.revision());
            logger.warn("Could not join multicast stream for receiver {}", desired.receiverId(), exception);
            return;
        }
        ActiveSocket previous = sockets.put(desired.receiverId(), replacement);
        startReader(desired.receiverId(), replacement);
        if (previous != null && !close(previous)) {
            cleanupPending.put(desired.receiverId(), previous);
            leaveFailures.increment();
        }
        setStatus(desired.receiverId(), "ACTIVE", desired.revision());
    }

    private ActiveSocket open(ReceiverRecord receiver) throws IOException {
        MulticastStream stream = receiver.stream();
        InetAddress group = InetAddress.getByName(stream.multicastGroup());
        NetworkInterface network = resolveInterface(stream.networkInterface());
        DatagramChannel channel = DatagramChannel.open(group instanceof Inet6Address
                ? StandardProtocolFamily.INET6 : StandardProtocolFamily.INET);
        try {
            channel.setOption(java.net.StandardSocketOptions.SO_REUSEADDR, true);
            channel.setOption(java.net.StandardSocketOptions.SO_RCVBUF, receiveBufferBytes);
            SocketAddress bind = new java.net.InetSocketAddress(stream.port());
            channel.bind(bind);
            MembershipKey membership = channel.join(group, network);
            return new ActiveSocket(channel, membership, receiver.revision());
        } catch (IOException | RuntimeException exception) {
            channel.close();
            throw exception;
        }
    }

    private NetworkInterface resolveInterface(String requested) throws IOException {
        if (requested != null) {
            NetworkInterface byName = NetworkInterface.getByName(requested);
            if (byName != null) return byName;
            try {
                InetAddress address = InetAddress.getByName(requested);
                NetworkInterface byAddress = NetworkInterface.getByInetAddress(address);
                if (byAddress != null) return byAddress;
            } catch (RuntimeException ignored) {
                // Fall through to the explicit interface error below.
            }
            throw new SocketException("Network interface not found: " + requested);
        }
        Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
        while (interfaces.hasMoreElements()) {
            NetworkInterface candidate = interfaces.nextElement();
            if (candidate.isUp() && !candidate.isLoopback() && candidate.supportsMulticast()) return candidate;
        }
        throw new SocketException("No multicast-capable network interface is available");
    }

    private void startReader(String receiverId, ActiveSocket active) {
        Thread thread = new Thread(() -> read(receiverId, active), "multicast-pdw-" + receiverId);
        thread.setDaemon(true);
        thread.start();
    }

    private void read(String receiverId, ActiveSocket active) {
        ByteBuffer buffer = ByteBuffer.allocate(65_507);
        while (leader && active.channel.isOpen()) {
            try {
                buffer.clear();
                active.channel.receive(buffer);
                if (!leader || sockets.get(receiverId) != active) return;
                ReceiverRecord current = store.get(receiverId);
                if (current == null || current.state() != ReceiverState.ACTIVE) continue;
                int length = buffer.position();
                metrics.datagramReceived();
                var batch = decoder.decode(buffer.array(), length, receiverId, Instant.now());
                metrics.pdwsDecoded(batch.pdws().size());
                publisher.publish(batch);
            } catch (InvalidPdwDatagramException exception) {
                metrics.datagramRejected();
            } catch (PdwDecoderExecutionException exception) {
                metrics.decoderFailed();
                logger.error("PDW decoder {} failed for multicast receiver {}; stopping this stream",
                        exception.decoderId(), receiverId, exception);
                sockets.remove(receiverId, active);
                if (!close(active)) cleanupPending.put(receiverId, active);
                setStatus(receiverId, "FAILED:decoder failure", active.revision);
                return;
            } catch (IOException exception) {
                if (active.channel.isOpen()) {
                    logger.warn("Multicast receive failed for receiver {}", receiverId, exception);
                    sockets.remove(receiverId, active);
                    if (!close(active)) cleanupPending.put(receiverId, active);
                    setStatus(receiverId, "FAILED:" + safeMessage(exception), active.revision);
                }
                return;
            } catch (RuntimeException exception) {
                logger.warn("Could not process multicast datagram for receiver {}", receiverId, exception);
            }
        }
    }

    private void stopReceiver(String id, String state, long revision) {
        ActiveSocket active = sockets.remove(id);
        if (active != null && !close(active)) {
            cleanupPending.put(id, active);
            leaveFailures.increment();
            setStatus(id, "FAILED:leave cleanup failed", revision);
            return;
        }
        setStatus(id, state, revision);
    }

    private void retryCleanup() {
        cleanupPending.forEach((id, active) -> {
            if (close(active)) {
                cleanupPending.remove(id, active);
                ReceiverRecord record = store.get(id);
                if (record == null || record.state() == ReceiverState.INACTIVE) {
                    setStatus(id, "INACTIVE", record == null ? 0 : record.revision());
                }
            } else {
                leaveFailures.increment();
            }
        });
    }

    private boolean close(ActiveSocket active) {
        long started = System.nanoTime();
        active.membership.drop();
        try { active.channel.close(); return true; }
        catch (IOException exception) { logger.warn("Could not close multicast channel", exception); return false; }
        finally { leaveDurationNanos.add(System.nanoTime() - started); }
    }

    private synchronized void relinquish() {
        leader = false;
        sockets.forEach((id, active) -> close(active));
        sockets.clear();
        cleanupPending.forEach((id, active) -> close(active));
        cleanupPending.clear();
        try { redis.execute(RELEASE, List.of(LEADER_KEY), instanceId); }
        catch (RuntimeException exception) { logger.debug("Could not release multicast leader lease", exception); }
    }

    private void setStatus(String id, String value, long revision) {
        redis.opsForHash().put(STATUS_KEY, id, value + ":" + revision);
    }

    private String safeMessage(Throwable exception) {
        String message = exception.getMessage();
        return message == null ? exception.getClass().getSimpleName() : message.replace(':', ' ');
    }

    private static final class ActiveSocket {
        private final DatagramChannel channel;
        private final MembershipKey membership;
        private final long revision;
        private ActiveSocket(DatagramChannel channel, MembershipKey membership, long revision) {
            this.channel = channel;
            this.membership = membership;
            this.revision = revision;
        }
    }
}
