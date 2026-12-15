package com.github.mephisto_nox.radar_pulse_vis.receiver;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;
import org.testcontainers.containers.GenericContainer;

@Testcontainers(disabledWithoutDocker = true)
class ReceiverStreamRedisStoreTest {
    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>(DockerImageName.parse("redis:7.4.3-alpine"))
            .withExposedPorts(6379);

    @Test
    void serializesConcurrentAddressReservationsAcrossStoreInstances() throws Exception {
        StringRedisTemplate firstTemplate = template();
        StringRedisTemplate secondTemplate = template();
        ReceiverStreamStore first = new ReceiverStreamStore(firstTemplate, new tools.jackson.databind.ObjectMapper());
        ReceiverStreamStore second = new ReceiverStreamStore(secondTemplate, new tools.jackson.databind.ObjectMapper());
        MulticastStream stream = new MulticastStream("239.10.1.5", 5004, null);
        Instant now = Instant.now();
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger created = new AtomicInteger();
        AtomicInteger conflicts = new AtomicInteger();

        try (var pool = Executors.newFixedThreadPool(2)) {
            pool.submit(() -> reserve(first, "RX-A", stream, now, start, created, conflicts));
            pool.submit(() -> reserve(second, "RX-B", stream, now, start, created, conflicts));
            start.countDown();
            pool.shutdown();
            while (!pool.isTerminated()) Thread.sleep(10);
        } finally {
            firstTemplate.getConnectionFactory().getConnection().serverCommands().flushDb();
            ((LettuceConnectionFactory) firstTemplate.getConnectionFactory()).destroy();
            ((LettuceConnectionFactory) secondTemplate.getConnectionFactory()).destroy();
        }

        assertThat(created.get()).isEqualTo(1);
        assertThat(conflicts.get()).isEqualTo(1);
    }

    private void reserve(ReceiverStreamStore store, String id, MulticastStream stream, Instant now,
            CountDownLatch start, AtomicInteger created, AtomicInteger conflicts) {
        try {
            start.await();
            store.withWriteLock(repository -> {
                repository.save(new ReceiverRecord(id, ReceiverState.ACTIVE, ReceiverSourceType.MULTICAST,
                        false, stream, 1, now, now));
                created.incrementAndGet();
                return null;
            });
        } catch (ReceiverStreamStore.ReceiverConflictException exception) {
            conflicts.incrementAndGet();
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(exception);
        }
    }

    private StringRedisTemplate template() {
        RedisStandaloneConfiguration configuration = new RedisStandaloneConfiguration(REDIS.getHost(), REDIS.getMappedPort(6379));
        LettuceConnectionFactory factory = new LettuceConnectionFactory(configuration);
        factory.afterPropertiesSet();
        StringRedisTemplate template = new StringRedisTemplate(factory);
        template.afterPropertiesSet();
        return template;
    }
}
