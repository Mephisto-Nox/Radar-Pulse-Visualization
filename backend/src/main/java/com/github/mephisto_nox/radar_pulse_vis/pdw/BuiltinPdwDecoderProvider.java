package com.github.mephisto_nox.radar_pulse_vis.pdw;

import com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDatagramDecoder;
import com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDecoderProvider;
import com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDecoderSpiVersion;

public final class BuiltinPdwDecoderProvider implements PdwDecoderProvider {
    public static final String ID = "simulator-v1";

    @Override
    public String id() {
        return ID;
    }

    @Override
    public int apiVersion() {
        return PdwDecoderSpiVersion.API_VERSION;
    }

    @Override
    public PdwDatagramDecoder createDecoder() {
        return new PdwPacketDecoder();
    }
}
