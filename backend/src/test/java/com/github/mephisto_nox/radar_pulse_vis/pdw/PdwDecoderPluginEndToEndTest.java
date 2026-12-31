package com.github.mephisto_nox.radar_pulse_vis.pdw;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;

import com.github.mephisto_nox.radar_pulse_vis.detail.PulseDetailStore;
import com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDatagramDecoder;
import com.github.mephisto_nox.radar_pulse_vis.waterfall.WaterfallAggregator;
import java.io.IOException;
import java.io.InputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentCaptor;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class PdwDecoderPluginEndToEndTest {
    private static final String DECODER_ID = "pvd1-e2e-test-v1";
    private static final String RECEIVER_ID = "RX-E2E";
    private static final String PROVIDER_CLASS = "external.Pvd1DecoderProvider";

    @TempDir
    Path temporaryDirectory;

    @Test
    void loadsPluginReceivesAlternativeFormatAndProcessesPdws() throws Exception {
        Path pluginDirectory = Files.createDirectory(temporaryDirectory.resolve("plugins"));
        TestPdwDecoderPluginJar.create(pluginDirectory, PROVIDER_CLASS, PLUGIN_SOURCE);
        ObjectMapper objectMapper = new ObjectMapper();
        JsonNode testVector = readTestVector(objectMapper);
        assertThat(testVector.path("format_id").asText()).isEqualTo(DECODER_ID);
        JsonNode vector = testVector.path("test_vector");
        byte[] datagram = HexFormat.of().parseHex(vector.path("datagram_hex").asText());
        JsonNode expectedVector = vector.path("expected");
        List<Pdw> expectedPdws = readExpectedPdws(expectedVector.path("pdws"));
        PdwIngestMetrics ingestMetrics = new PdwIngestMetrics();
        PdwKafkaPublisher publisher = mock();

        try (PdwDecoderRegistry registry = new PdwDecoderRegistry(DECODER_ID, pluginDirectory)) {
            PdwDatagramDecoder decoder = registry.loadSelectedDecoder();
            int port = availableUdpPort();
            PdwUdpReceiver receiver = new PdwUdpReceiver(
                    decoder, publisher, ingestMetrics, "127.0.0.1", port, RECEIVER_ID, 65_507);

            publisher.start();
            receiver.start();
            try {
                sendDatagram(datagram, port);
                ArgumentCaptor<PdwPacketBatch> batchCaptor = ArgumentCaptor.forClass(PdwPacketBatch.class);
                verify(publisher, timeout(5_000)).publish(batchCaptor.capture());
                PdwPacketBatch publishedBatch = batchCaptor.getValue();
                PdwPacketBatch expectedBatch = new PdwPacketBatch(
                        RECEIVER_ID,
                        expectedVector.path("packet_sequence").asLong(),
                        expectedVector.path("first_toa_us").asLong(),
                        publishedBatch.receivedAt(),
                        expectedPdws);
                assertThat(registry.selectedDecoderId()).isEqualTo(DECODER_ID);
                assertThat(publishedBatch).isEqualTo(expectedBatch);
                assertThat(ingestMetrics.snapshot())
                        .containsEntry("receivedDatagrams", 1L)
                        .containsEntry("decodedPdws", (long) expectedPdws.size());

                WaterfallAggregator aggregator = new WaterfallAggregator();
                PulseDetailStore detailStore = new PulseDetailStore();
                aggregator.accept(publishedBatch);
                detailStore.accept(publishedBatch);
                assertThat(aggregator.receiverIds()).containsExactly(RECEIVER_ID);
                assertThat(aggregator.metrics()).containsEntry("ignoredPulses", 0L);
                assertThat(detailStore.latest(RECEIVER_ID, Long.MAX_VALUE, expectedPdws.size()))
                        .containsExactlyElementsOf(expectedPdws.stream()
                                .map(pdw -> new PulseDetailStore.PulsePoint(
                                        RECEIVER_ID,
                                        pdw.toaNs(),
                                        pdw.rfKHz(),
                                        pdw.pwNs(),
                                        pdw.powerTenthDbm(),
                                        pdw.aoaHundredthDegree(),
                                        pdw.emitterRef()))
                                .toList());
            } finally {
                receiver.stop();
            }
        }
    }

    @Test
    void documentedVectorMatchesTheClasspathFixtureWhenDocumentationIsAvailable() throws Exception {
        Path description = findFormatDescription();
        assumeTrue(description != null, "The backend-only Docker build context does not include docs/");

        ObjectMapper objectMapper = new ObjectMapper();
        JsonNode fixture = readTestVector(objectMapper);
        JsonNode documented = objectMapper.readTree(description.toFile());

        assertThat(documented.path("format").path("id").asText()).isEqualTo(fixture.path("format_id").asText());
        assertThat(documented.path("test_vector")).isEqualTo(fixture.path("test_vector"));
    }

    private JsonNode readTestVector(ObjectMapper objectMapper) throws IOException {
        try (InputStream input = getClass().getResourceAsStream("/pdw/pvd1-e2e-test-vector.json")) {
            if (input == null) {
                throw new IOException("Could not load the PVD1 E2E test vector resource");
            }
            return objectMapper.readTree(input);
        }
    }

    private Path findFormatDescription() {
        Path directory = Path.of("").toAbsolutePath();
        while (directory != null) {
            Path description = directory.resolve("docs/interfaces/pdw-format-description-plugin-e2e.json");
            if (Files.isRegularFile(description)) {
                return description;
            }
            directory = directory.getParent();
        }
        return null;
    }

    private List<Pdw> readExpectedPdws(JsonNode pdws) {
        List<Pdw> result = new ArrayList<>();
        for (JsonNode pdw : pdws) {
            result.add(new Pdw(
                    pdw.path("toa_ns").asLong(),
                    pdw.path("rf_khz").asLong(),
                    pdw.path("pw_ns").asLong(),
                    pdw.path("power_tenth_dbm").asInt(),
                    pdw.path("aoa_hundredth_degree").asInt(),
                    pdw.path("emitter_ref").asInt()));
        }
        return List.copyOf(result);
    }

    private int availableUdpPort() throws IOException {
        try (DatagramSocket socket = new DatagramSocket(0, InetAddress.getLoopbackAddress())) {
            return socket.getLocalPort();
        }
    }

    private void sendDatagram(byte[] bytes, int port) throws IOException {
        try (DatagramSocket socket = new DatagramSocket()) {
            socket.send(new DatagramPacket(bytes, bytes.length, InetAddress.getLoopbackAddress(), port));
        }
    }

    private static final String PLUGIN_SOURCE = """
            package external;

            import com.github.mephisto_nox.radar_pulse_vis.pdw.InvalidPdwDatagramException;
            import com.github.mephisto_nox.radar_pulse_vis.pdw.Pdw;
            import com.github.mephisto_nox.radar_pulse_vis.pdw.PdwPacketBatch;
            import com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDatagramDecoder;
            import com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDecoderProvider;
            import com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDecoderSpiVersion;
            import java.nio.ByteBuffer;
            import java.nio.ByteOrder;
            import java.time.Instant;
            import java.util.ArrayList;
            import java.util.List;

            public final class Pvd1DecoderProvider implements PdwDecoderProvider {
                public String id() { return "pvd1-e2e-test-v1"; }
                public int apiVersion() { return PdwDecoderSpiVersion.API_VERSION; }
                public PdwDatagramDecoder createDecoder() { return new Pvd1Decoder(); }
            }

            final class Pvd1Decoder implements PdwDatagramDecoder {
                private static final int HEADER_BYTES = 10;
                private static final int RECORD_BYTES = 22;

                public PdwPacketBatch decode(byte[] datagram, int length, String receiverId, Instant receivedAt)
                        throws InvalidPdwDatagramException {
                    if (datagram == null || length < HEADER_BYTES || length > datagram.length) {
                        throw new InvalidPdwDatagramException("Invalid PVD1 datagram length");
                    }
                    ByteBuffer header = ByteBuffer.wrap(datagram, 0, HEADER_BYTES).order(ByteOrder.LITTLE_ENDIAN);
                    if (header.get() != 'P' || header.get() != 'V' || header.get() != 'D' || header.get() != '1') {
                        throw new InvalidPdwDatagramException("PVD1 magic does not match");
                    }
                    int version = Byte.toUnsignedInt(header.get());
                    int count = Byte.toUnsignedInt(header.get());
                    long sequence = Integer.toUnsignedLong(header.getInt());
                    if (version != 1 || count == 0 || length != HEADER_BYTES + count * RECORD_BYTES) {
                        throw new InvalidPdwDatagramException("Unsupported version or invalid PVD1 length");
                    }

                    ByteBuffer records = ByteBuffer.wrap(datagram, HEADER_BYTES, length - HEADER_BYTES)
                            .order(ByteOrder.LITTLE_ENDIAN);
                    List<Pdw> pdws = new ArrayList<>(count);
                    long firstToaUs = 0;
                    for (int index = 0; index < count; index++) {
                        long toaNs = records.getLong();
                        long rfKHz = Integer.toUnsignedLong(records.getInt());
                        long pwNs = Integer.toUnsignedLong(records.getInt());
                        int powerTenthDbm = records.getShort();
                        int aoaHundredthDegree = Short.toUnsignedInt(records.getShort());
                        int emitterRef = Short.toUnsignedInt(records.getShort());
                        if (toaNs < 0) {
                            throw new InvalidPdwDatagramException("PVD1 TOA exceeds the supported range");
                        }
                        if (index == 0) {
                            firstToaUs = toaNs / 1000;
                        }
                        try {
                            pdws.add(new Pdw(toaNs, rfKHz, pwNs, powerTenthDbm, aoaHundredthDegree, emitterRef));
                        } catch (IllegalArgumentException exception) {
                            throw new InvalidPdwDatagramException("PVD1 PDW contains an invalid value");
                        }
                    }
                    return new PdwPacketBatch(receiverId, sequence, firstToaUs, receivedAt, pdws);
                }
            }
            """;
}
