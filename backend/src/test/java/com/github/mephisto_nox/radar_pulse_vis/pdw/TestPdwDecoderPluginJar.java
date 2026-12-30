package com.github.mephisto_nox.radar_pulse_vis.pdw;

import static org.assertj.core.api.Assertions.assertThat;

import com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDatagramDecoder;
import java.io.File;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;
import java.util.stream.Stream;
import javax.tools.ToolProvider;

final class TestPdwDecoderPluginJar {
    private TestPdwDecoderPluginJar() {}

    static Path create(Path pluginDirectory, String providerClassName, String source) throws Exception {
        String simpleClassName = providerClassName.substring(providerClassName.lastIndexOf('.') + 1);
        Path sourceDirectory = Files.createTempDirectory(pluginDirectory, "provider-src-");
        Path classesDirectory = Files.createTempDirectory(pluginDirectory, "provider-classes-");
        Path sourceFile = sourceDirectory.resolve(
                Path.of(providerClassName.replace('.', File.separatorChar) + ".java"));
        Files.createDirectories(sourceFile.getParent());
        Files.writeString(sourceFile, source);

        var compiler = ToolProvider.getSystemJavaCompiler();
        assertThat(compiler).as("JDK compiler is available to build external plugin fixture").isNotNull();
        Path spiClasses = Path.of(PdwDatagramDecoder.class.getProtectionDomain().getCodeSource().getLocation().toURI());
        int compilerResult = compiler.run(null, null, null,
                "-classpath", spiClasses.toString(),
                "-d", classesDirectory.toString(),
                sourceFile.toString());
        assertThat(compilerResult).as("external plugin fixture compiles").isZero();

        Path pluginJar = pluginDirectory.resolve(simpleClassName + ".jar");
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
            jar.write(providerClassName.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            jar.closeEntry();
        }
        return pluginJar;
    }
}
