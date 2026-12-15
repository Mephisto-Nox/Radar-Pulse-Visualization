package com.github.mephisto_nox.radar_pulse_vis.receiver;

import java.net.URI;
import java.util.List;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class ReceiverStreamController {
    private final ReceiverStreamService service;

    public ReceiverStreamController(ReceiverStreamService service) { this.service = service; }

    @GetMapping("/v1/receivers")
    public ReceiverPage list(
            @RequestParam(required = false) ReceiverState state,
            @RequestParam(required = false) String multicastGroup,
            @RequestParam(required = false) Integer port,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        if (page < 0 || size < 1 || size > 200) throw new ReceiverApiException(400, "INVALID_REQUEST", "Invalid page or size");
        if (port != null && (port < 1 || port > 65_535)) throw new ReceiverApiException(400, "INVALID_PORT", "Port must be between 1 and 65535");
        String normalized;
        try { normalized = multicastGroup == null ? null : MulticastStream.normalize(multicastGroup); }
        catch (IllegalArgumentException exception) { throw new ReceiverApiException(400, exception.getMessage(), "Invalid multicast group filter"); }
        List<ReceiverRecord> all = service.all().stream()
                .filter(receiver -> state == null || receiver.state() == state)
                .filter(receiver -> normalized == null || receiver.stream() != null && normalized.equals(receiver.stream().multicastGroup()))
                .filter(receiver -> port == null || receiver.stream() != null && port.equals(receiver.stream().port()))
                .toList();
        int from = (int) Math.min((long) page * size, all.size());
        int to = Math.min(from + size, all.size());
        return new ReceiverPage(all.subList(from, to), page, size, all.size(), (int) Math.ceil((double) all.size() / size));
    }

    @GetMapping("/v1/receivers/{receiverId}")
    public ResponseEntity<ReceiverRecord> get(@PathVariable String receiverId) {
        ReceiverRecord receiver = service.get(receiverId);
        return ResponseEntity.ok().eTag(etag(receiver)).body(receiver);
    }

    @PutMapping("/v1/receivers/{receiverId}/stream")
    public ResponseEntity<ReceiverRecord> setStream(
            @PathVariable String receiverId,
            @RequestBody MulticastStreamRequest request,
            @RequestHeader(value = HttpHeaders.IF_MATCH, required = false) String ifMatch) {
        if (request == null) throw new ReceiverApiException(400, "INVALID_REQUEST", "Request body is required");
        MulticastStream stream;
        try { stream = new MulticastStream(request.multicastGroup(), request.port() == null ? 0 : request.port(), request.networkInterface()); }
        catch (IllegalArgumentException exception) { throw new ReceiverApiException(400, exception.getMessage(), "Invalid multicast stream"); }
        ReceiverStreamService.SetStreamResult result = service.setStream(receiverId, stream, parseIfMatch(ifMatch));
        ReceiverRecord receiver = result.receiver();
        ResponseEntity.BodyBuilder response = ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK)
                .eTag(etag(receiver));
        if (result.created()) response.location(URI.create("/v1/receivers/" + receiverId));
        return response.body(receiver);
    }

    @DeleteMapping("/v1/receivers/{receiverId}/stream")
    public ResponseEntity<ReceiverRecord> deactivate(
            @PathVariable String receiverId,
            @RequestHeader(value = HttpHeaders.IF_MATCH, required = false) String ifMatch) {
        ReceiverRecord receiver = service.deactivate(receiverId, parseIfMatch(ifMatch));
        return ResponseEntity.ok().eTag(etag(receiver)).body(receiver);
    }

    @DeleteMapping("/v1/receivers/{receiverId}")
    public ResponseEntity<Void> delete(
            @PathVariable String receiverId,
            @RequestHeader(value = HttpHeaders.IF_MATCH, required = false) String ifMatch) {
        service.delete(receiverId, parseIfMatch(ifMatch));
        return ResponseEntity.noContent().build();
    }

    private Long parseIfMatch(String value) {
        if (value == null) return null;
        try { return Long.parseLong(value.replace("\"", "").trim()); }
        catch (NumberFormatException exception) { throw new ReceiverApiException(400, "INVALID_REQUEST", "If-Match must contain a receiver revision"); }
    }

    private String etag(ReceiverRecord receiver) { return "\"" + receiver.revision() + "\""; }

    public record MulticastStreamRequest(String multicastGroup, Integer port, String networkInterface) {}
    public record ReceiverPage(List<ReceiverRecord> items, int page, int size, long totalElements, int totalPages) {}
}
