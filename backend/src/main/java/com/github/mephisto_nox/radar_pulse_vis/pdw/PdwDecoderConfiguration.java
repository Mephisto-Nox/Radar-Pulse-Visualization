package com.github.mephisto_nox.radar_pulse_vis.pdw;

import com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDatagramDecoder;
import java.nio.file.Path;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
public class PdwDecoderConfiguration {
    @Bean(destroyMethod = "close")
    PdwDecoderRegistry pdwDecoderRegistry(
            @Value("${pulsevision.udp.decoder-id:simulator-v1}") String decoderId,
            @Value("${pulsevision.udp.decoder-plugin-dir:/opt/pulse-vision/plugins}") String pluginDirectory) {
        return new PdwDecoderRegistry(decoderId, Path.of(pluginDirectory));
    }

    @Bean
    PdwDatagramDecoder pdwDatagramDecoder(PdwDecoderRegistry registry) {
        return registry.loadSelectedDecoder();
    }
}
