package ru.mephi.arch.tasktracker;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.slf4j.MDC;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.servlet.HandlerMapping;
import static org.junit.jupiter.api.Assertions.*;

@ExtendWith(OutputCaptureExtension.class)
class SecurityBoundaryTest {
    private static final String ISSUER = "https://id.example.test/realms/test";

    private Jwt.Builder claims() {
        return Jwt.withTokenValue("fixture").header("alg", "RS256").issuer(ISSUER)
            .audience(List.of("task-tracker")).subject("member").claim("typ", "Bearer")
            .expiresAt(Instant.now().plusSeconds(300));
    }

    @Test void accessTokenRequiresExpectedClaimsAfterSignatureVerification() {
        var validator = SecurityConfig.accessTokenValidator(ISSUER, "task-tracker");
        assertFalse(validator.validate(claims().build()).hasErrors());
        assertTrue(validator.validate(claims().issuer("https://other.example.test").build()).hasErrors());
        assertTrue(validator.validate(claims().audience(List.of("other")).build()).hasErrors());
        assertTrue(validator.validate(claims().expiresAt(Instant.now().minusSeconds(300)).build()).hasErrors());
        assertTrue(validator.validate(claims().claims(c -> c.remove("exp")).build()).hasErrors());
        assertTrue(validator.validate(claims().subject(" ").build()).hasErrors());
        assertTrue(validator.validate(claims().claim("typ", "ID").build()).hasErrors());
    }

    @ParameterizedTest
    @ValueSource(ints = {401, 403})
    void denialLogContainsCorrelationButNoCredentialsOrRawUrl(int status, CapturedOutput output) throws Exception {
        var request = new MockHttpServletRequest("GET", "/api/v1/work-items/private-record");
        request.setQueryString("search=private-query");
        request.addHeader("Authorization", "Bearer private-token");
        request.addHeader("X-Correlation-ID", "test-correlation");
        if (status == 403) request.setAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE, "/api/v1/work-items/{id}");
        var response = new MockHttpServletResponse();
        new CorrelationFilter().doFilter(request, response, (req, res) -> response.setStatus(status));
        assertEquals("test-correlation", response.getHeader("X-Correlation-ID"));
        assertNull(MDC.get("correlationId"));
        String expectedRoute = status == 403 ? "/api/v1/work-items/{id}" : "unmapped";
        assertTrue(output.getAll().contains("event=access_denied status=" + status
            + " route=" + expectedRoute + " correlationId=test-correlation"));
        assertFalse(output.getAll().contains("private-"));
    }

    @Test void internalErrorsUseSafeDetailsAndClearRequestContext(CapturedOutput output) throws Exception {
        var request = new MockHttpServletRequest();
        request.addHeader("X-Correlation-ID", "invalid value");
        var response = new MockHttpServletResponse();
        new CorrelationFilter().doFilter(request, response, (req, res) -> {
            var result = new ApiAdvice().unexpected(new IllegalStateException("private-detail"));
            assertEquals(500, result.getStatusCode().value());
            String id = response.getHeader("X-Correlation-ID");
            UUID.fromString(id);
            assertEquals(Map.of("correlationId", id, "errors",
                List.of(Map.of("field", "request", "reason", "internal_error"))), result.getBody());
            assertTrue(output.getAll().contains(id));
        });
        assertFalse(output.getAll().contains("private-detail"));
        assertNull(MDC.get("correlationId"));
    }

    @Test void missingParameterRemainsAClientError() {
        var result = new ApiAdvice().unexpected(new MissingServletRequestParameterException("version", "long"));
        assertEquals(400, result.getStatusCode().value());
        assertFalse(result.getBody().toString().contains("version"));
    }
}
