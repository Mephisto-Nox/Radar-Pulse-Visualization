package com.github.mephisto_nox.radar_pulse_vis.pdw;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDatagramDecoder;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;
import java.util.stream.Stream;
import javax.tools.ToolProvider;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class PdwDecoderRegistryTest {
    private static final Instant RECEIVED_AT = Instant.parse("2026-12-26T10:00:00Z");

    @TempDir
    Path temporaryDirectory;

    @Test
    void selectsTheBuiltInDecoderByDefault() {
        try (var registry = new PdwDecoderRegistry(BuiltinPdwDecoderProvider.ID, temporaryDirectory)) {
            PdwDatagramDecoder decoder = registry.loadSelectedDecoder();

            assertThat(registry.selectedDecoderId()).isEqualTo(BuiltinPdwDecoderProvider.ID);
            assertThatThrownBy(() -> decoder.decode(new byte[0], 0, "RX-01", RECEIVED_AT))
                    .isInstanceOf(InvalidPdwDatagramException.class);
        }
    }

    @Test
    void loadsAnExternalDecoderFromAPluginJar() throws Exception {
        createPluginJar(temporaryDirectory, "FixtureProvider", "fixture-v1", 1);

        try (var registry = new PdwDecoderRegistry("fixture-v1", temporaryDirectory)) {
            PdwDatagramDecoder decoder = registry.loadSelectedDecoder();

            PdwPacketBatch batch = decoder.decode(new byte[] { 1 }, 1, "RX-PLUGIN", RECEIVED_AT);

            assertThat(batch).isEqualTo(new PdwPacketBatch(
                    "RX-PLUGIN", 7, 10, RECEIVED_AT, java.util.List.of(new Pdw(11, 22, 33, -44, 55, 66))));
        }
    }

    @Test
    void wrapsUnexpectedPluginExceptions() throws Exception {
        createPluginJar(
                temporaryDirectory,
                "ThrowingProvider",
                "throwing-v1",
                1,
                "(datagram, length, receiverId, receivedAt) -> { "
                        + "throw new IllegalArgumentException(\"fixture failure\"); }");

        try (var registry = new PdwDecoderRegistry("throwing-v1", temporaryDirectory)) {
            PdwDatagramDecoder decoder = registry.loadSelectedDecoder();

            assertThatThrownBy(() -> decoder.decode(new byte[] { 1 }, 1, "RX-01", RECEIVED_AT))
                    .isInstanceOf(PdwDecoderExecutionException.class)
                    .hasMessageContaining("unexpected runtime exception")
                    .hasRootCauseInstanceOf(IllegalArgumentException.class);
        }
    }

    @Test
    void rejectsPluginBatchesWithInconsistentInputContext() throws Exception {
        createPluginJar(
                temporaryDirectory,
                "MismatchedContextProvider",
                "mismatched-v1",
                1,
                "(datagram, length, receiverId, receivedAt) -> "
                        + "new PdwPacketBatch(\"OTHER\", 7, 10, receivedAt, "
                        + "List.of(new Pdw(11, 22, 33, -44, 55, 66)))");

        try (var registry = new PdwDecoderRegistry("mismatched-v1", temporaryDirectory)) {
            PdwDatagramDecoder decoder = registry.loadSelectedDecoder();

            assertThatThrownBy(() -> decoder.decode(new byte[] { 1 }, 1, "RX-01", RECEIVED_AT))
                    .isInstanceOf(PdwDecoderExecutionException.class)
                    .hasMessageContaining("inconsistent input context");
        }
    }

    @Test
    void rejectsAnUnknownDecoderId() throws Exception {
        createPluginJar(temporaryDirectory, "FixtureProvider", "fixture-v1", 1);

        try (var registry = new PdwDecoderRegistry("not-installed", temporaryDirectory)) {
            assertThatThrownBy(registry::loadSelectedDecoder)
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("No PDW decoder plugin with ID 'not-installed'");
        }
    }

    @Test
    void rejectsAnIncompatibleSpiVersion() throws Exception {
        createPluginJar(temporaryDirectory, "IncompatibleProvider", "fixture-v1", 2);

        try (var registry = new PdwDecoderRegistry("fixture-v1", temporaryDirectory)) {
            assertThatThrownBy(registry::loadSelectedDecoder)
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("unsupported SPI API version 2");
        }
    }

    @Test
    void rejectsDuplicateDecoderIds() throws Exception {
        createPluginJar(temporaryDirectory, "FirstProvider", "duplicate-v1", 1);
        createPluginJar(temporaryDirectory, "SecondProvider", "duplicate-v1", 1);

        try (var registry = new PdwDecoderRegistry("duplicate-v1", temporaryDirectory)) {
            assertThatThrownBy(registry::loadSelectedDecoder)
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("Duplicate PDW decoder ID 'duplicate-v1'");
        }
    }

    @Test
    void rejectsPluginJarsWithoutAServiceProvider() throws IOException {
        Path pluginJar = temporaryDirectory.resolve("empty.jar");
        try (OutputStream output = Files.newOutputStream(pluginJar);
             JarOutputStream jar = new JarOutputStream(output)) {
            jar.putNextEntry(new JarEntry("unrelated.txt"));
            jar.write("not a decoder".getBytes(java.nio.charset.StandardCharsets.UTF_8));
            jar.closeEntry();
        }

        try (var registry = new PdwDecoderRegistry("fixture-v1", temporaryDirectory)) {
            assertThatThrownBy(registry::loadSelectedDecoder)
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("has no PdwDecoderProvider");
        }
    }

    private void createPluginJar(Path pluginDirectory, String providerClass, String decoderId, int apiVersion)
            throws Exception {
        createPluginJar(
                pluginDirectory,
                providerClass,
                decoderId,
                apiVersion,
                "(datagram, length, receiverId, receivedAt) -> "
                        + "new PdwPacketBatch(receiverId, 7, 10, receivedAt, "
                        + "List.of(new Pdw(11, 22, 33, -44, 55, 66)))");
    }

    private void createPluginJar(
            Path pluginDirectory,
            String providerClass,
            String decoderId,
            int apiVersion,
            String decoderExpression) throws Exception {
        Path sourceDirectory = Files.createDirectories(temporaryDirectory.resolve(providerClass + "-src"));
        Path classesDirectory = Files.createDirectories(temporaryDirectory.resolve(providerClass + "-classes"));
        Path sourceFile = sourceDirectory.resolve(providerClass + ".java");
        String source = """
                package external;

                import com.github.mephisto_nox.radar_pulse_vis.pdw.Pdw;
                import com.github.mephisto_nox.radar_pulse_vis.pdw.PdwPacketBatch;
                import com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDatagramDecoder;
                import com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDecoderProvider;
                import java.util.List;

                public final class %s implements PdwDecoderProvider {
                    public String id() { return "%s"; }
                    public int apiVersion() { return %d; }
                    public PdwDatagramDecoder createDecoder() {
                        return %s;
                    }
                }
                """.formatted(providerClass, decoderId, apiVersion, decoderExpression);
        Files.writeString(sourceFile, source);

        var compiler = ToolProvider.getSystemJavaCompiler();
        assertThat(compiler).as("JDK compiler is available to build external plugin fixture").isNotNull();
        Path spiClasses = Path.of(PdwDatagramDecoder.class.getProtectionDomain().getCodeSource().getLocation().toURI());
        int compilerResult = compiler.run(null, null, null,
                "-classpath", spiClasses.toString(),
                "-d", classesDirectory.toString(),
                sourceFile.toString());
        assertThat(compilerResult).as("external plugin fixture compiles").isZero();

        Path pluginJar = pluginDirectory.resolve(providerClass + ".jar");
        try (OutputStream output = Files.newOutputStream(pluginJar);
             JarOutputStream jar = new JarOutputStream(output);
             Stream<Path> classFiles = Files.walk(classesDirectory)) {
            for (Path classFile : classFiles.filter(Files::isRegularFile).toList()) {
                String entryName = classesDirectory.relativize(classFile).toString().replace('\\', '/');
                jar.putNextEntry(new JarEntry(entryName));
                Files.copy(classFile, jar);
                jar.closeEntry();
            }
            jar.putNextEntry(new JarEntry("META-INF/services/"
                    + "com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDecoderProvider"));
            jar.write(("external." + providerClass).getBytes(java.nio.charset.StandardCharsets.UTF_8));
            jar.closeEntry();
        }
    }
}
