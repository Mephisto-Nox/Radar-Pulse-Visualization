package com.github.mephisto_nox.radar_pulse_vis.receiver;

public class ReceiverApiException extends RuntimeException {
    private final int status;
    private final String code;

    public ReceiverApiException(int status, String code, String message) {
        super(message);
        this.status = status;
        this.code = code;
    }

    public int status() { return status; }
    public String code() { return code; }
}
