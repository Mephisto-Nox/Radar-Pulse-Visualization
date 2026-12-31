package com.github.mephisto_nox.radar_pulse_vis.pdw.spi;

import com.github.mephisto_nox.radar_pulse_vis.pdw.InvalidPdwDatagramException;
import com.github.mephisto_nox.radar_pulse_vis.pdw.PdwPacketBatch;
import java.time.Instant;

/**
 * Decodes one UDP datagram into the shared normalized PDW model.
 *
 * <p>Implementations are called concurrently by unicast and multicast receive threads. They must
 * be thread-safe, validate the supplied length, and must not retain the reusable datagram buffer
 * after this method returns.
 */
public interface PdwDatagramDecoder {
    PdwPacketBatch decode(byte[] datagram, int length, String receiverId, Instant receivedAt)
            throws InvalidPdwDatagramException;
}
