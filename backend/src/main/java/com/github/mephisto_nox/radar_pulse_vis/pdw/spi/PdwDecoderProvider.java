package com.github.mephisto_nox.radar_pulse_vis.pdw.spi;

public interface PdwDecoderProvider {
    String id();

    int apiVersion();

    PdwDatagramDecoder createDecoder();
}
