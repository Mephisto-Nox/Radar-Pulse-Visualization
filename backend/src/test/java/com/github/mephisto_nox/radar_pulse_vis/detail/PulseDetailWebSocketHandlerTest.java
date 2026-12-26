package com.github.mephisto_nox.radar_pulse_vis.detail;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;

class PulseDetailWebSocketHandlerTest {
    @Test
    void frequencyFilterMatchesAnySelectedBandWithoutIncludingGaps() {
        List<PulseDetailWebSocketHandler.FrequencyRange> ranges = List.of(
                new PulseDetailWebSocketHandler.FrequencyRange(9_200.0, 9_400.0),
                new PulseDetailWebSocketHandler.FrequencyRange(9_800.0, 10_000.0));

        assertThat(PulseDetailWebSocketHandler.matchesFrequencyRanges(9_200, ranges)).isTrue();
        assertThat(PulseDetailWebSocketHandler.matchesFrequencyRanges(9_400, ranges)).isTrue();
        assertThat(PulseDetailWebSocketHandler.matchesFrequencyRanges(9_600, ranges)).isFalse();
        assertThat(PulseDetailWebSocketHandler.matchesFrequencyRanges(10_000, ranges)).isTrue();
    }
}
