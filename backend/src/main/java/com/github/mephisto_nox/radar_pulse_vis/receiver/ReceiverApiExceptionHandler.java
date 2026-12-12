package com.github.mephisto_nox.radar_pulse_vis.receiver;

import java.util.Map;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice
public class ReceiverApiExceptionHandler {
    @ExceptionHandler(ReceiverApiException.class)
    public ResponseEntity<Map<String, Object>> handle(ReceiverApiException exception, jakarta.servlet.http.HttpServletRequest request) {
        return ResponseEntity.status(HttpStatusCode.valueOf(exception.status()))
                .contentType(MediaType.valueOf("application/problem+json"))
                .body(Map.of("type", "about:blank", "title", exception.getMessage(), "status", exception.status(),
                        "code", exception.code(), "detail", exception.getMessage(), "instance", request.getRequestURI()));
    }

    @ExceptionHandler(ReceiverStreamStore.ReceiverConflictException.class)
    public ResponseEntity<Map<String, Object>> conflict(ReceiverStreamStore.ReceiverConflictException exception,
            jakarta.servlet.http.HttpServletRequest request) {
        return ResponseEntity.status(409).contentType(MediaType.valueOf("application/problem+json"))
                .body(Map.of("type", "about:blank", "title", "Multicast address already in use", "status", 409,
                        "code", exception.code(), "detail", "Address is used by " + exception.conflictingReceiverId(),
                        "instance", request.getRequestURI(), "conflictingReceiverId", exception.conflictingReceiverId()));
    }

    @ExceptionHandler(org.springframework.dao.DataAccessException.class)
    public ResponseEntity<Map<String, Object>> registryUnavailable(
            org.springframework.dao.DataAccessException exception, jakarta.servlet.http.HttpServletRequest request) {
        return ResponseEntity.status(503).contentType(MediaType.valueOf("application/problem+json"))
                .body(Map.of("type", "about:blank", "title", "Receiver registry unavailable", "status", 503,
                        "code", "REGISTRY_UNAVAILABLE", "detail", "Receiver configuration is temporarily unavailable",
                        "instance", request.getRequestURI()));
    }

    @ExceptionHandler(IllegalStateException.class)
    public ResponseEntity<Map<String, Object>> registryBusy(
            IllegalStateException exception, jakarta.servlet.http.HttpServletRequest request) {
        return ResponseEntity.status(503).contentType(MediaType.valueOf("application/problem+json"))
                .body(Map.of("type", "about:blank", "title", "Receiver registry unavailable", "status", 503,
                        "code", "REGISTRY_UNAVAILABLE", "detail", "Receiver configuration is temporarily unavailable",
                        "instance", request.getRequestURI()));
    }

    @ExceptionHandler({org.springframework.web.method.annotation.MethodArgumentTypeMismatchException.class,
            org.springframework.http.converter.HttpMessageNotReadableException.class})
    public ResponseEntity<Map<String, Object>> invalidRequest(Exception exception,
            jakarta.servlet.http.HttpServletRequest request) {
        return ResponseEntity.badRequest().contentType(MediaType.valueOf("application/problem+json"))
                .body(Map.of("type", "about:blank", "title", "Invalid request", "status", 400,
                        "code", "INVALID_REQUEST", "detail", "A query parameter or request body is invalid",
                        "instance", request.getRequestURI()));
    }
}
