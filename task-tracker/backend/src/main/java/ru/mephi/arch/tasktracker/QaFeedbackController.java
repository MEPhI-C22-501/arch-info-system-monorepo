package ru.mephi.arch.tasktracker;

import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.Collections;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import ru.mephi.arch.tasktracker.application.port.EventPublisherPort;
import ru.mephi.arch.tasktracker.application.port.WorkItemRepository;
import ru.mephi.arch.tasktracker.domain.event.CommentChanged;
import ru.mephi.arch.tasktracker.domain.event.WorkItemFieldsChanged;

@RestController
@RequestMapping("/api/v1/bugs/{externalSource}/{externalDefectId}")
public class QaFeedbackController {
    private final JdbcTemplate db;
    private final AccessService access;
    private final WorkItemRepository items;
    private final EventPublisherPort events;

    public QaFeedbackController(JdbcTemplate db, AccessService access, WorkItemRepository items, EventPublisherPort events) {
        this.db = db;
        this.access = access;
        this.items = items;
        this.events = events;
    }

    private record LinkedBug(UUID id, String status, OffsetDateTime updatedAt) {}

    private LinkedBug lockBug(String source, String defect) {
        access.testing();
        var bugs = db.query("""
            SELECT id, qa_status, qa_status_updated_at FROM work_item
            WHERE type='BUG' AND external_source=? AND external_defect_id=? FOR UPDATE
            """, (rs, i) -> new LinkedBug(rs.getObject(1, UUID.class), rs.getString(2),
                rs.getObject(3, OffsetDateTime.class)), source, defect);
        if (bugs.isEmpty()) throw ApiException.missing("externalDefectId");
        return bugs.getFirst();
    }

    public record StatusInput(String qaStatus, OffsetDateTime updatedAt) {}
    public record StatusResult(String qaStatus, OffsetDateTime updatedAt) {}

    @PutMapping("/status")
    @Transactional
    public StatusResult status(@PathVariable String externalSource, @PathVariable String externalDefectId,
                               @RequestBody StatusInput input) {
        var bug = lockBug(externalSource, externalDefectId);
        if (input.qaStatus == null || !Set.of("NEW", "READY_FOR_TEST", "CLOSED", "REOPENED").contains(input.qaStatus))
            throw ApiException.invalid("qaStatus", "invalid_testing_status");
        if (input.updatedAt == null) throw ApiException.invalid("updatedAt", "required");
        var timestamp = input.updatedAt.truncatedTo(ChronoUnit.MICROS);
        if (bug.updatedAt != null && !timestamp.isAfter(bug.updatedAt)) {
            if (timestamp.isEqual(bug.updatedAt) && !input.qaStatus.equals(bug.status))
                throw ApiException.conflict("updatedAt", "conflicting_status");
            return new StatusResult(bug.status, bug.updatedAt);
        }
        db.update("UPDATE work_item SET qa_status=?, qa_status_updated_at=? WHERE id=?", input.qaStatus, timestamp, bug.id);
        if (!input.qaStatus.equals(bug.status)) {
            items.touch(bug.id);
            events.publish(new WorkItemFieldsChanged(bug.id, access.subject(), externalSource,
                Collections.singletonMap("qaStatus", bug.status), Map.of("qaStatus", input.qaStatus)));
        }
        return new StatusResult(input.qaStatus, timestamp);
    }

    public record CommentInput(String body, String authorId) {}
    public record CommentReceipt(UUID id) {}

    @PutMapping("/comments/{externalCommentId}")
    @Transactional
    public CommentReceipt comment(@PathVariable String externalSource, @PathVariable String externalDefectId,
                                  @PathVariable String externalCommentId, @RequestBody CommentInput input) {
        var bug = lockBug(externalSource, externalDefectId);
        if (input.body == null || input.body.isBlank()) throw ApiException.invalid("body", "required");
        Values.checkLength("body", input.body);
        if (input.authorId == null || input.authorId.isBlank()) throw ApiException.invalid("authorId", "required");
        var existing = db.queryForList("""
            SELECT id, body, author_external_id FROM comment WHERE work_item_id=? AND external_comment_id=?
            """, bug.id, externalCommentId);
        if (!existing.isEmpty()) {
            var saved = existing.getFirst();
            if (!input.body.equals(saved.get("body")) || !input.authorId.equals(saved.get("author_external_id")))
                throw ApiException.conflict("externalCommentId", "conflicting_comment");
            return new CommentReceipt((UUID) saved.get("id"));
        }
        UUID id = UUID.randomUUID();
        db.update("""
            INSERT INTO comment(id,work_item_id,external_comment_id,author_external_id,body,created_at)
            VALUES(?,?,?,?,?,clock_timestamp())
            """, id, bug.id, externalCommentId, input.authorId, input.body);
        items.touch(bug.id);
        events.publish(new CommentChanged(bug.id, access.subject(), externalSource, Map.of(),
            Map.of("commentAdded", id.toString()), "Добавлен комментарий из QA"));
        return new CommentReceipt(id);
    }
}
