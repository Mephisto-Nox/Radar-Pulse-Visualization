package com.github.mephisto_nox.radar_pulse_vis.detail;

import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class PulseDetailController {
    private final PulseDetailStore store;

    public PulseDetailController(PulseDetailStore store) { this.store = store; }

    @GetMapping("/api/pulses/detail")
    public List<PulseDetailStore.PulsePoint> detail(
            @RequestParam(defaultValue = "RX-01") String receiverId,
            @RequestParam(defaultValue = "2000000000") long windowNs,
            @RequestParam(defaultValue = "5000") int limit) {
        if (receiverId.isBlank()) throw new IllegalArgumentException("receiverId must not be blank");
        return store.latest(receiverId, Math.clamp(windowNs, 1, 10_000_000_000L), limit);
    }
}
