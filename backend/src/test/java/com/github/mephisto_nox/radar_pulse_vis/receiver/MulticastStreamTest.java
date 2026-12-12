package com.github.mephisto_nox.radar_pulse_vis.receiver;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

import org.junit.jupiter.api.Test;

class MulticastStreamTest {
    @Test
    void normalizesIpv4MulticastLiteral() {
        assertThat(new MulticastStream("239.010.001.005", 5004, null).multicastGroup()).isEqualTo("239.10.1.5");
    }

    @Test
    void normalizesIpv6MulticastLiteral() {
        assertThat(new MulticastStream("FF02:0:0:0:0:0:0:1", 5004, null).multicastGroup())
                .isEqualTo("ff02:0:0:0:0:0:0:1");
    }

    @Test
    void rejectsUnicastAndHostNamesWithoutDnsLookup() {
        assertThatIllegalArgumentException().isThrownBy(() -> new MulticastStream("192.168.1.5", 5004, null));
        assertThatIllegalArgumentException().isThrownBy(() -> new MulticastStream("example.invalid", 5004, null));
    }

    @Test
    void rejectsInvalidPorts() {
        assertThatIllegalArgumentException().isThrownBy(() -> new MulticastStream("239.10.1.5", 0, null));
        assertThatIllegalArgumentException().isThrownBy(() -> new MulticastStream("239.10.1.5", 65_536, null));
    }
}
