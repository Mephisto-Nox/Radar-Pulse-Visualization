package com.github.mephisto_nox.radar_pulse_vis.detail;

import static org.assertj.core.api.Assertions.assertThat;

import com.github.mephisto_nox.radar_pulse_vis.pdw.Pdw;
import com.github.mephisto_nox.radar_pulse_vis.pdw.PdwPacketBatch;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;

class PulseDetailStoreTest {
    @Test
    void returnsOnlyRequestedReceiverAndTimeWindowInToaOrder() {
        PulseDetailStore store = new PulseDetailStore();
        store.accept(batch("RX-A", 1, 2_000));
        store.accept(batch("RX-B", 2, 2_500));
        store.accept(batch("RX-A", 3, 3_000));
        assertThat(store.latest("RX-A", 1_000, 10)).extracting(PulseDetailStore.PulsePoint::toaNs)
                .containsExactly(2_000L, 3_000L);
    }

    @Test
    void responseLimitIsClampedAndNewestPulsesAreReturned() {
        PulseDetailStore store = new PulseDetailStore();
        store.accept(new PdwPacketBatch("RX-A", 1, 0, Instant.EPOCH,
                java.util.stream.LongStream.range(0, 5_100).mapToObj(toa -> new Pdw(toa, 1, 1, -500, 0)).toList()));
        assertThat(store.latest("RX-A", Long.MAX_VALUE, 3)).extracting(PulseDetailStore.PulsePoint::toaNs)
                .containsExactly(5_097L, 5_098L, 5_099L);
        assertThat(store.latest("RX-A", Long.MAX_VALUE, Integer.MAX_VALUE)).hasSize(PulseDetailStore.MAX_RESPONSE_PULSES)
                .extracting(PulseDetailStore.PulsePoint::toaNs).first().isEqualTo(100L);
    }

    private static PdwPacketBatch batch(String receiver, long sequence, long toa) {
        return new PdwPacketBatch(receiver, sequence, toa, Instant.EPOCH,
                List.of(new Pdw(toa, 1_000, 2_000, -500, 900)));
    }
}
