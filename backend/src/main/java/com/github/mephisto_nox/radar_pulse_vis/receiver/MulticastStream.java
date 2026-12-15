package com.github.mephisto_nox.radar_pulse_vis.receiver;

import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Locale;

public record MulticastStream(String multicastGroup, int port, String networkInterface) {
    public MulticastStream {
        if (port < 1 || port > 65_535) throw new IllegalArgumentException("INVALID_PORT");
        multicastGroup = normalize(multicastGroup);
        if (networkInterface != null && (networkInterface.isBlank() || networkInterface.length() > 64)) {
            throw new IllegalArgumentException("INVALID_REQUEST");
        }
    }

    public static String normalize(String value) {
        if (value == null || value.isBlank()) throw new IllegalArgumentException("INVALID_MULTICAST_ADDRESS");
        try {
            if (value.indexOf(':') >= 0) {
                InetAddress address = InetAddress.getByName(value);
                if (!(address instanceof Inet6Address) || !address.isMulticastAddress()) throw new IllegalArgumentException("INVALID_MULTICAST_ADDRESS");
                return address.getHostAddress().toLowerCase(Locale.ROOT).replaceAll("%.*$", "");
            }
            if (!value.matches("(?:[0-9]{1,3}\\.){3}[0-9]{1,3}")) {
                throw new IllegalArgumentException("INVALID_MULTICAST_ADDRESS");
            }
            String[] octets = value.split("\\.");
            String normalized = java.util.Arrays.stream(octets).map(octet -> {
                int number;
                try { number = Integer.parseInt(octet); }
                catch (NumberFormatException exception) { throw new IllegalArgumentException("INVALID_MULTICAST_ADDRESS", exception); }
                if (number < 0 || number > 255) throw new IllegalArgumentException("INVALID_MULTICAST_ADDRESS");
                return Integer.toString(number);
            }).collect(java.util.stream.Collectors.joining("."));
            InetAddress address = InetAddress.getByName(normalized);
            if (!address.isMulticastAddress()) throw new IllegalArgumentException("INVALID_MULTICAST_ADDRESS");
            return address.getHostAddress();
        } catch (UnknownHostException exception) {
            throw new IllegalArgumentException("INVALID_MULTICAST_ADDRESS", exception);
        }
    }
}
