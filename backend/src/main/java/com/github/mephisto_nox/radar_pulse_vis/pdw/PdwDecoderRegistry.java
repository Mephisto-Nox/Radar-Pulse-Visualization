package com.github.mephisto_nox.radar_pulse_vis.pdw;

import com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDatagramDecoder;
import com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDecoderProvider;
import com.github.mephisto_nox.radar_pulse_vis.pdw.spi.PdwDecoderSpiVersion;
import java.io.IOException;
import java.net.URLClassLoader;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.ServiceConfigurationError;
import java.util.ServiceLoader;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public final class PdwDecoderRegistry implements AutoCloseable {
    private static final Logger logger = LoggerFactory.getLogger(PdwDecoderRegistry.class);
    private static final Pattern DECODER_ID = Pattern.compile("[a-z0-9][a-z0-9._-]{0,63}");

    private final String selectedDecoderId;
    private final Path pluginDirectory;
    private URLClassLoader selectedPluginClassLoader;
    private boolean loaded;

    public PdwDecoderRegistry(String selectedDecoderId, Path pluginDirectory) {
        this.selectedDecoderId = selectedDecoderId;
        this.pluginDirectory = pluginDirectory;
    }

    public synchronized PdwDatagramDecoder loadSelectedDecoder() {
        if (loaded) {
            throw new IllegalStateException("PDW decoder registry has already been initialized");
        }
        loaded = true;
        validateDecoderId(selectedDecoderId);

        if (BuiltinPdwDecoderProvider.ID.equals(selectedDecoderId)) {
            logger.info("Using built-in PDW decoder {}", selectedDecoderId);
            return guardDecoder(selectedDecoderId, new BuiltinPdwDecoderProvider().createDecoder());
        }

        return loadExternalDecoder();
    }

    public String selectedDecoderId() {
        return selectedDecoderId;
    }

    @Override
    public synchronized void close() {
        if (selectedPluginClassLoader == null) {
            return;
        }
        try {
            selectedPluginClassLoader.close();
        } catch (IOException exception) {
            logger.warn("Could not close classloader for PDW decoder {}", selectedDecoderId, exception);
        } finally {
            selectedPluginClassLoader = null;
        }
    }

    private PdwDatagramDecoder loadExternalDecoder() {
        List<URLClassLoader> openedClassLoaders = new ArrayList<>();
        URLClassLoader chosenClassLoader = null;
        PdwDatagramDecoder chosenDecoder = null;
        try {
            if (!Files.isDirectory(pluginDirectory)) {
                throw new IllegalStateException("PDW decoder plugin directory does not exist: " + pluginDirectory);
            }

            List<Path> pluginJars;
            try (var entries = Files.list(pluginDirectory)) {
                pluginJars = entries
                        .filter(path -> path.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".jar"))
                        .filter(path -> Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS))
                        .sorted()
                        .toList();
            }

            Map<String, Path> discoveredIds = new HashMap<>();
            for (Path pluginJar : pluginJars) {
                URLClassLoader classLoader = new URLClassLoader(
                        new java.net.URL[] { pluginJar.toUri().toURL() },
                        PdwDecoderProvider.class.getClassLoader());
                openedClassLoaders.add(classLoader);
                PdwDecoderProvider provider = loadSingleProvider(pluginJar, classLoader);
                validateProvider(provider, pluginJar);

                Path previousJar = discoveredIds.putIfAbsent(provider.id(), pluginJar);
                if (previousJar != null) {
                    throw new IllegalStateException("Duplicate PDW decoder ID '" + provider.id()
                            + "' in " + previousJar.getFileName() + " and " + pluginJar.getFileName());
                }
                if (BuiltinPdwDecoderProvider.ID.equals(provider.id())) {
                    throw new IllegalStateException("PDW decoder ID '" + provider.id() + "' is reserved");
                }

                if (selectedDecoderId.equals(provider.id())) {
                    chosenDecoder = provider.createDecoder();
                    if (chosenDecoder == null) {
                        throw new IllegalStateException("PDW decoder provider '" + provider.id()
                                + "' returned no decoder");
                    }
                    chosenClassLoader = classLoader;
                }
            }

            if (chosenDecoder == null) {
                throw new IllegalStateException("No PDW decoder plugin with ID '" + selectedDecoderId
                        + "' was found in " + pluginDirectory);
            }

            selectedPluginClassLoader = chosenClassLoader;
            for (URLClassLoader classLoader : openedClassLoaders) {
                if (classLoader != chosenClassLoader) {
                    closeClassLoader(classLoader);
                }
            }
            logger.info("Loaded PDW decoder plugin {} using SPI API version {}",
                    selectedDecoderId, PdwDecoderSpiVersion.API_VERSION);
            return guardDecoder(selectedDecoderId, chosenDecoder);
        } catch (IOException | RuntimeException | ServiceConfigurationError | LinkageError exception) {
            openedClassLoaders.forEach(this::closeClassLoader);
            if (exception instanceof IllegalStateException stateException) {
                throw stateException;
            }
            throw new IllegalStateException("Could not load PDW decoder plugin '" + selectedDecoderId + "'", exception);
        }
    }

    private PdwDatagramDecoder guardDecoder(String decoderId, PdwDatagramDecoder decoder) {
        return (datagram, length, receiverId, receivedAt) -> {
            PdwPacketBatch batch;
            try {
                batch = decoder.decode(datagram, length, receiverId, receivedAt);
            } catch (InvalidPdwDatagramException exception) {
                throw exception;
            } catch (RuntimeException exception) {
                throw new PdwDecoderExecutionException(
                        decoderId, "PDW decoder threw an unexpected runtime exception", exception);
            }
            if (batch == null
                    || !receiverId.equals(batch.receiverId())
                    || !receivedAt.equals(batch.receivedAt())) {
                throw new PdwDecoderExecutionException(
                        decoderId, "PDW decoder returned a batch with inconsistent input context", null);
            }
            return batch;
        };
    }

    private PdwDecoderProvider loadSingleProvider(Path pluginJar, ClassLoader classLoader) {
        Iterator<PdwDecoderProvider> providers = ServiceLoader
                .load(PdwDecoderProvider.class, classLoader)
                .iterator();
        if (!providers.hasNext()) {
            throw new IllegalStateException("Plugin JAR has no PdwDecoderProvider: " + pluginJar.getFileName());
        }
        PdwDecoderProvider provider = providers.next();
        if (providers.hasNext()) {
            throw new IllegalStateException("Plugin JAR must declare exactly one PdwDecoderProvider: "
                    + pluginJar.getFileName());
        }
        return provider;
    }

    private void validateProvider(PdwDecoderProvider provider, Path pluginJar) {
        String providerId = provider.id();
        validateDecoderId(providerId);
        int apiVersion = provider.apiVersion();
        if (apiVersion != PdwDecoderSpiVersion.API_VERSION) {
            throw new IllegalStateException("PDW decoder plugin '" + providerId + "' in " + pluginJar.getFileName()
                    + " uses unsupported SPI API version " + apiVersion + "; expected "
                    + PdwDecoderSpiVersion.API_VERSION);
        }
    }

    private void validateDecoderId(String decoderId) {
        if (decoderId == null || !DECODER_ID.matcher(decoderId).matches()) {
            throw new IllegalStateException("Invalid PDW decoder ID: " + decoderId);
        }
    }

    private void closeClassLoader(URLClassLoader classLoader) {
        try {
            classLoader.close();
        } catch (IOException exception) {
            logger.warn("Could not close a PDW decoder plugin classloader", exception);
        }
    }
}
