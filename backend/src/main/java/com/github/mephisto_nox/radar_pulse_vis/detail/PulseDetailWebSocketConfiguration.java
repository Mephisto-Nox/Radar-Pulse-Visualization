package com.github.mephisto_nox.radar_pulse_vis.detail;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

@Configuration
public class PulseDetailWebSocketConfiguration implements WebSocketConfigurer {
    private final PulseDetailWebSocketHandler handler;
    public PulseDetailWebSocketConfiguration(PulseDetailWebSocketHandler handler) { this.handler = handler; }
    @Override public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(handler, "/ws/pulse-detail");
    }
}
