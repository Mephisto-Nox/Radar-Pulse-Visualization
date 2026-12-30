package com.github.mephisto_nox.radar_pulse_vis.pdw;

public class PdwDecoderExecutionException extends RuntimeException {
    private final String decoderId;

    public PdwDecoderExecutionException(String decoderId, String message, Throwable cause) {
        super(message, cause);
        this.decoderId = decoderId;
    }

    public String decoderId() {
        return decoderId;
    }
}
