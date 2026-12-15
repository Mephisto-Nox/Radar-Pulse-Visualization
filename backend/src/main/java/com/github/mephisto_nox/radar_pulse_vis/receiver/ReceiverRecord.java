package com.github.mephisto_nox.radar_pulse_vis.receiver;

import java.time.Instant;

public record ReceiverRecord(
        String receiverId,
        ReceiverState state,
        ReceiverSourceType sourceType,
        boolean isDefault,
        MulticastStream stream,
        long revision,
        Instant createdAt,
        Instant updatedAt) {}
