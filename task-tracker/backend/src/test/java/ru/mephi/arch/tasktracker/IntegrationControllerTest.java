package ru.mephi.arch.tasktracker;

import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.core.io.ClassPathResource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.*;
import ru.mephi.arch.tasktracker.application.workitem.CreateWorkItem;
import ru.mephi.arch.tasktracker.application.collaboration.LogTime;
import ru.mephi.arch.tasktracker.application.collaboration.ListTimeLogs;
import ru.mephi.arch.tasktracker.domain.event.TimeLogged;
import ru.mephi.arch.tasktracker.infrastructure.event.AuditEventListener;
import ru.mephi.arch.tasktracker.application.workitem.ViewWorkItem;
import ru.mephi.arch.tasktracker.infrastructure.persistence.*;
import ru.mephi.arch.tasktracker.infrastructure.security.PermissionPortAdapter;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

/** Reports' live-ETL run against our own openapi.yaml (issue #159) found that
 * /api/v1/reports/* disagreed with our own contract, and that POST /bugs never
 * published a domain event at all. These tests pin down both fixes. */
@Testcontainers
class IntegrationControllerTest {
    @Container static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:18-alpine");
    static JdbcTemplate db;

    @BeforeAll static void migrate() throws Exception {
        var source = new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        db = new JdbcTemplate(source);
        try (var connection = source.getConnection(); var statement = connection.createStatement()) {
            for (String file : List.of("001-initial.sql", "002-review.sql", "003-planning.sql", "004-review.sql", "005-qa-feedback.sql", "009-time-log-author.sql"))
                statement.execute(new ClassPathResource("db/changelog/" + file).getContentAsString(StandardCharsets.UTF_8));
        }
    }

    @BeforeEach void clean() {
        db.update("DELETE FROM notification"); db.update("DELETE FROM audit_entry");
        db.update("DELETE FROM time_log_entry"); db.update("DELETE FROM work_item_iteration");
        db.update("DELETE FROM work_item"); db.update("DELETE FROM event_outbox");
    }
    @AfterEach void clearAuthentication() { SecurityContextHolder.clearContext(); }

    private void authAs(String subject, String... clientRoles) {
        var builder = Jwt.withTokenValue("test").header("alg", "none").subject(subject);
        if (clientRoles.length > 0) builder.claim("resource_access", Map.of("task-tracker", Map.of("roles", List.of(clientRoles))));
        SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(builder.build()));
    }

    private IntegrationController controller() {
        AccessService access = new AccessService(db);
        ChangeRecorder changes = new ChangeRecorder(db);
        WorkItemService items = new WorkItemService(db, access, changes);
        var workItems = new JdbcWorkItemRepository(db);
        var view = new ViewWorkItem(workItems);
        var outbox = new Outbox(db, "", "PLAINTEXT", "", "", "");
        CreateWorkItem create = new CreateWorkItem(workItems, new JdbcStatusRepository(db), new JdbcPriorityRepository(db),
            new JdbcTypeSettingRepository(db), new JdbcUserDirectoryRepository(db), new PermissionPortAdapter(access), outbox::record, view);
        return new IntegrationController(db, access, items, changes, create);
    }

    private UUID seedWorkItem(String title) {
        UUID id = UUID.randomUUID();
        db.update("INSERT INTO work_item(id,type,title,description,status_id,priority_id,created_at,updated_at) VALUES(?,'TASK',?,'',"
            + "'00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000201',now(),now())", id, title);
        return id;
    }

    private UUID seedEpic() {
        var epic = seedWorkItem("Epic");
        var project = seedWorkItem("Project");
        db.update("UPDATE work_item SET type='PROJECT' WHERE id=?",project);
        db.update("UPDATE work_item SET type='EPIC', parent_id=? WHERE id=?",project,epic);
        return epic;
    }

    @Test void singleTaskExcelCanBeEditedAndImportedWithoutChangingOtherTasks() throws Exception {
        UUID selected = seedWorkItem("Selected task"), other = seedWorkItem("Other task");
        db.update("UPDATE work_item SET parent_id=? WHERE id=?",seedEpic(),selected);
        authAs("lead", "LEAD");
        var access = new AccessService(db);
        var changes = new ChangeRecorder(db);
        var items = new WorkItemService(db, access, changes);
        var excel = new ExcelService(db, access, items, new IterationService(db, access, items, changes));
        byte[] exported = excel.export(Map.of("ids", List.of(selected.toString())));
        byte[] edited;
        try (var book = new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(exported));
             var bytes = new java.io.ByteArrayOutputStream()) {
            var sheet = book.getSheet("WorkItems");
            assertEquals(1, sheet.getLastRowNum());
            assertEquals(selected.toString(), sheet.getRow(1).getCell(0).getStringCellValue());
            sheet.getRow(1).getCell(3).setCellValue("Updated from Excel");
            book.write(bytes);
            edited = bytes.toByteArray();
        }
        var report = excel.importFile(new org.springframework.mock.web.MockMultipartFile("file", "task.xlsx", "application/octet-stream", edited));
        assertEquals(1, report.get("updated"));
        assertEquals(0, report.get("created"));
        assertEquals(0, report.get("rejected"));
        assertEquals("Updated from Excel", items.raw(selected).get("title"));
        assertEquals("Other task", items.raw(other).get("title"));
        authAs("member", "MEMBER");
        db.update("INSERT INTO role_permission(role,permission,allowed) VALUES('MEMBER','excel.import',true) ON CONFLICT(role,permission) DO UPDATE SET allowed=true");
        try {
            var upload = new org.springframework.mock.web.MockMultipartFile("file", edited);
            assertEquals(403, assertThrows(ApiException.class, () -> excel.importFile(upload)).status);
        } finally {
            db.update("DELETE FROM role_permission WHERE role='MEMBER' AND permission='excel.import'");
            authAs("lead", "LEAD");
        }
        assertThrows(ApiException.class, () -> excel.export(Map.of("ids", List.of())));
        assertThrows(ApiException.class, () -> excel.export(Map.of("ids", "invalid")));
        assertEquals(404, assertThrows(ApiException.class, () -> excel.export(Map.of("ids", List.of(UUID.randomUUID())))).status);
    }

    @Test void qaFeedbackIsOrderedAndConcurrentCommentReplaysShareOneReceipt() throws Exception {
        var tx = new org.springframework.transaction.support.TransactionTemplate(
            new org.springframework.jdbc.datasource.DataSourceTransactionManager(db.getDataSource()));
        var repo = new JdbcWorkItemRepository(db);
        var access = new AccessService(db);
        var feedback = new QaFeedbackController(db, access, repo, event -> {});
        authAs("testing", "testing-service");
        var received = controller().bug(Map.of("parentId",seedEpic(),"externalSource", "qa-system", "externalDefectId", "DEF-1",
            "title", "QA defect", "description", "Expected and actual", "severity", "critical",
            "environment", "demo", "testCaseUrl", "https://qa/test-cases/1"));
        UUID id = (UUID) ((Map<?,?>) received.getBody()).get("id");
        var before = repo.getById(id);
        assertNull(before.qaStatus);
        var timestamp = java.time.OffsetDateTime.parse("2026-11-30T08:00:00Z");
        var closed = new QaFeedbackController.StatusInput("CLOSED", timestamp);
        tx.execute(s -> feedback.status("qa-system", "DEF-1", closed));
        var stale = new QaFeedbackController.StatusInput("NEW", timestamp.minusMinutes(1));
        assertEquals("CLOSED", tx.execute(s -> feedback.status("qa-system", "DEF-1", stale)).qaStatus());
        assertEquals("CLOSED", tx.execute(s -> feedback.status("qa-system", "DEF-1", closed)).qaStatus());
        assertEquals(409, assertThrows(ApiException.class, () -> tx.execute(s -> feedback.status("qa-system", "DEF-1",
            new QaFeedbackController.StatusInput("REOPENED", timestamp)))).status);
        assertEquals(before.statusId, repo.getById(id).statusId);
        var pollBeforeComment = repo.getById(id);
        var input = new QaFeedbackController.CommentInput("Проверено", "tester");
        var start = new java.util.concurrent.CyclicBarrier(2);
        java.util.concurrent.Callable<UUID> deliver = () -> {
            authAs("testing", "testing-service");
            try {
                start.await(5, java.util.concurrent.TimeUnit.SECONDS);
                return tx.execute(s -> feedback.comment("qa-system", "DEF-1", "comment-1", input)).id();
            } finally { clearAuthentication(); }
        };
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var results = pool.invokeAll(List.of(deliver, deliver));
            assertEquals(results.getFirst().get(), results.getLast().get());
        }
        assertEquals(409, assertThrows(ApiException.class, () -> tx.execute(s -> feedback.comment("qa-system",
            "DEF-1", "comment-1", new QaFeedbackController.CommentInput("Other", "tester")))).status);
        var after = repo.getById(id);
        assertTrue(after.updatedAt.isAfter(pollBeforeComment.updatedAt));
        assertEquals(pollBeforeComment.version + 1, after.version);
        var permissions = new PermissionPortAdapter(access);
        var get = new ru.mephi.arch.tasktracker.application.workitem.GetWorkItem(repo, permissions, new ViewWorkItem(repo));
        var comments = new ru.mephi.arch.tasktracker.application.collaboration.ListComments(repo, permissions, new JdbcCommentRepository(db));
        authAs("reader", "qa-tracker-reader");
        assertEquals("CLOSED", get.execute(id).get("qaStatus"));
        assertEquals(List.of("QA"), comments.execute(id).stream().map(row -> row.get("source")).toList());
        UUID unrelated = seedWorkItem("Local task");
        assertEquals(403, assertThrows(ApiException.class, () -> get.execute(unrelated)).status);
        assertEquals(403, assertThrows(ApiException.class, () -> comments.execute(unrelated)).status);
        assertEquals(403, assertThrows(ApiException.class, () -> feedback.comment("qa-system", "DEF-1", "other", input)).status);
        assertEquals(403, assertThrows(ApiException.class, () -> feedback.status("qa-system", "DEF-1", closed)).status);
    }

    @Test void attachmentChecksRunBeforeStorageAndFiltersKeepOwnership() throws Exception {
        UUID id = seedWorkItem("Quoted ' title");
        var repo = new JdbcWorkItemRepository(db);
        var permissions = new PermissionPortAdapter(new AccessService(db));
        var attachments = org.mockito.Mockito.mock(ru.mephi.arch.tasktracker.application.port.AttachmentRepository.class);
        var upload = new ru.mephi.arch.tasktracker.application.collaboration.UploadAttachment(repo, permissions,
            attachments, event -> {}, 3);
        var download = new ru.mephi.arch.tasktracker.application.collaboration.DownloadAttachment(repo, permissions, attachments);
        var oversized = new org.springframework.mock.web.MockMultipartFile("file", new byte[4]);
        authAs("member", "MEMBER");
        assertEquals(403, assertThrows(ApiException.class, () -> download.execute(id, UUID.randomUUID())).status);
        assertEquals(403, assertThrows(ApiException.class, () -> upload.execute(id, oversized)).status);
        var list = new ru.mephi.arch.tasktracker.application.workitem.ListWorkItems(repo, permissions, new ViewWorkItem(repo));
        assertEquals(0L, list.execute(Map.of("search", "Quoted", "sort", "unknown")).get("total"));
        db.update("UPDATE work_item SET assignee_external_id='member' WHERE id=?", id);
        assertEquals(1L, list.execute(Map.of("search", "' title")).get("total"));
        assertEquals(422, assertThrows(ApiException.class, () -> upload.execute(id, oversized)).status);
        org.mockito.Mockito.verifyNoInteractions(attachments);
    }

    @Test void allDatedReportsRejectReversedPeriods() {
        authAs("reports-account", "reports-service");
        var filters = Map.of("periodFrom", "2026-11-20", "periodTo", "2026-11-01");
        assertThrows(ApiException.class, () -> controller().reportItems(filters));
        assertThrows(ApiException.class, () -> controller().reportIterations(filters));
        assertThrows(ApiException.class, () -> controller().reportTimeLogs(filters));
        assertThrows(ApiException.class, () -> controller().reportHistory(filters));
    }

    @Test void aVeryLargePageIsEmptyRatherThanOverflowing() {
        seedWorkItem("Task");
        authAs("reports-account", "reports-service");
        var result = (Map<?, ?>) controller().reportItems(Map.of("page", "2147483647", "pageSize", "500"));
        assertEquals(List.of(), result.get("items"));
        assertEquals(1L, ((Number) result.get("total")).longValue());
    }

    @Test void reportPagesIncludeTheirRealTotalNotJustTheSlicePage() {
        for (int i = 0; i < 3; i++) seedWorkItem("Item " + i);
        authAs("reports-account", "reports-service");
        @SuppressWarnings("unchecked") Map<String,Object> items = (Map<String,Object>) controller().reportItems(Map.of("pageSize", "2"));
        assertEquals(3L, ((Number) items.get("total")).longValue());
        assertEquals(2, ((List<?>) items.get("items")).size());

        UUID itemId = seedWorkItem("With time log");
        db.update("INSERT INTO time_log_entry(id,work_item_id,external_user_id,logged_date,hours,created_at) VALUES(?,?,?,?,1,now())",
            UUID.randomUUID(), itemId, "member", java.sql.Date.valueOf("2026-11-04"));
        db.update("INSERT INTO time_log_entry(id,work_item_id,external_user_id,logged_date,hours,created_at) VALUES(?,?,?,?,1,now())",
            UUID.randomUUID(), itemId, "member", java.sql.Date.valueOf("2026-11-05"));
        @SuppressWarnings("unchecked") Map<String,Object> logs = (Map<String,Object>) controller().reportTimeLogs(Map.of("pageSize", "1"));
        assertEquals(2L, ((Number) logs.get("total")).longValue());

        db.update("INSERT INTO audit_entry(id,work_item_id,actor_external_id,occurred_at,changed_fields,old_values,new_values) VALUES"
            + "(?,?,?,now(),'[]','{}','{}')", UUID.randomUUID(), itemId, "lead");
        db.update("INSERT INTO audit_entry(id,work_item_id,actor_external_id,occurred_at,changed_fields,old_values,new_values) VALUES"
            + "(?,?,?,now(),'[]','{}','{}')", UUID.randomUUID(), itemId, "lead");
        @SuppressWarnings("unchecked") Map<String,Object> history = (Map<String,Object>) controller().reportHistory(Map.of("pageSize", "1"));
        assertEquals(2L, ((Number) history.get("total")).longValue());
    }

    @Test void reportWorkItemsCarriesEveryFieldOpenapiRequires() {
        UUID parentId = seedWorkItem("Parent");
        db.update("UPDATE work_item SET due_date=DATE '2026-11-30' WHERE id=?", parentId);
        UUID childId = UUID.randomUUID();
        db.update("INSERT INTO work_item(id,type,title,description,status_id,priority_id,parent_id,created_at,updated_at) VALUES(?,'SUBTASK',?,'',"
            + "'00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000201',?,now(),now())", childId, "Child", parentId);
        authAs("reports-account", "reports-service");
        @SuppressWarnings("unchecked") Map<String,Object> page = (Map<String,Object>) controller().reportItems(Map.of());
        @SuppressWarnings("unchecked") List<Map<String,Object>> rows = (List<Map<String,Object>>) page.get("items");
        var parentRow = rows.stream().filter(r -> parentId.equals(r.get("id"))).findFirst().orElseThrow();
        assertEquals("Parent", parentRow.get("title"));
        assertEquals("2026-11-30", parentRow.get("dueDate"));
        assertNull(rows.stream().filter(r -> childId.equals(r.get("id"))).findFirst().orElseThrow().get("dueDate"));
        assertEquals("", parentRow.get("description"));
        assertNotNull(parentRow.get("statusId"));
        assertEquals(0L, ((Number) parentRow.get("version")).longValue());
        assertEquals(1, ((List<?>) parentRow.get("children")).size());
    }

    private LogTime timeWriter() {
        var access = new PermissionPortAdapter(new AccessService(db));
        var outbox = new Outbox(db, "", "PLAINTEXT", "", "", "");
        var audit = new AuditEventListener(new JdbcAuditRepository(db));
        return new LogTime(new JdbcWorkItemRepository(db), access, new JdbcTimeLogRepository(db), event -> {
            audit.on((TimeLogged) event);
            outbox.record(event);
        }, new JdbcUserDirectoryRepository(db));
    }

    @Test void leadCreditsAssigneeAndPreservesAuthorAcrossReportsAndReassignment() {
        UUID id = seedWorkItem("Time");
        db.update("UPDATE directory_meta SET last_success_at=now()");
        db.update("INSERT INTO user_cache(external_user_id,display_name,active,synced_at) VALUES " +
            "('worker','Worker',true,now()),('second','Second',true,now()),('inactive','Inactive',false,now())");
        db.update("UPDATE work_item SET assignee_external_id='worker' WHERE id=?", id);
        authAs("lead", "LEAD");
        var writer = timeWriter();
        var result = writer.execute(id, Map.of("hours", 2, "loggedDate", "2026-12-20", "authorId", "spoofed"));
        assertEquals("worker", result.get("userId"));
        assertEquals("lead", result.get("authorId"));
        assertEquals("lead", db.queryForObject("SELECT actor_external_id FROM audit_entry", String.class));
        assertEquals("lead", db.queryForObject("SELECT payload::jsonb->>'actor' FROM event_outbox", String.class));
        assertEquals("worker", db.queryForObject("SELECT payload::jsonb->'payload'->>'userId' FROM event_outbox", String.class));
        for (String invalid : List.of("inactive", "unknown", "")) {
            assertEquals(422, assertThrows(ApiException.class, () -> writer.execute(id,
                Map.of("hours", 3, "loggedDate", "2026-12-21", "userId", invalid))).status);
        }
        writer.execute(id, Map.of("hours", 3, "loggedDate", "2026-12-21", "userId", "second"));
        db.update("UPDATE work_item SET assignee_external_id='second' WHERE id=?", id);
        var logs = new ListTimeLogs(new JdbcWorkItemRepository(db), new PermissionPortAdapter(new AccessService(db)),
            new JdbcTimeLogRepository(db)).execute(id);
        assertEquals(List.of("worker", "second"), logs.stream().map(l -> l.get("userId")).toList());
        assertTrue(logs.stream().allMatch(l -> "lead".equals(l.get("authorId"))));
        authAs("reports-account", "reports-service");
        var page = (Map<?, ?>) controller().reportTimeLogs(Map.of("assigneeId", "worker"));
        var rows = (List<?>) page.get("items");
        assertEquals(1, rows.size());
        assertEquals(result.get("id"), ((Map<?, ?>) rows.getFirst()).get("id"));
    }

    @Test void membersCannotDelegateAndLegacyEntriesRetainTheirOriginalOwner() {
        UUID id = seedWorkItem("Own time");
        var writer = timeWriter();
        authAs("lead", "LEAD");
        assertEquals("lead", writer.execute(id, Map.of("hours", 1, "loggedDate", "2026-12-20")).get("userId"));
        db.update("UPDATE work_item SET assignee_external_id='member' WHERE id=?", id);
        authAs("member", "MEMBER");
        assertEquals(403, assertThrows(ApiException.class, () -> writer.execute(id,
            Map.of("hours", 1, "loggedDate", "2026-12-20", "userId", "lead"))).status);
        assertEquals("member", writer.execute(id, Map.of("hours", 1, "loggedDate", "2026-12-21")).get("userId"));
        db.update("INSERT INTO time_log_entry(id,work_item_id,external_user_id,logged_date,hours,created_at) " +
            "VALUES(?,?,'legacy','2026-12-19',1,now())", UUID.randomUUID(), id);
        var entries = new JdbcTimeLogRepository(db).findByWorkItem(id);
        assertEquals(3, entries.size());
        assertEquals("legacy", entries.getFirst().externalUserId);
        assertEquals("legacy", entries.getFirst().authorId);
    }

    @Test void reportTimeLogsLoggedDateIsABareDateNotATimestamp() {
        UUID itemId = seedWorkItem("Has time");
        db.update("INSERT INTO time_log_entry(id,work_item_id,external_user_id,logged_date,hours,created_at) VALUES(?,?,?,?,2.5,now())",
            UUID.randomUUID(), itemId, "member", java.sql.Date.valueOf("2026-11-04"));
        authAs("reports-account", "reports-service");
        @SuppressWarnings("unchecked") Map<String,Object> page = (Map<String,Object>) controller().reportTimeLogs(Map.of());
        @SuppressWarnings("unchecked") List<Map<String,Object>> rows = (List<Map<String,Object>>) page.get("items");
        assertEquals("2026-11-04", rows.getFirst().get("loggedDate"));
    }

    @Test void bugCreationPublishesAWorkItemCreatedEventAndDedupSkipsTheSecondCall() {
        authAs("service-account-testing-client", "testing-service");
        Map<String,Object> body = Map.of("parentId",seedEpic(),"externalSource", "qa-system", "externalDefectId", "DEF-1",
            "title", "Login broken", "description", "Cannot log in", "severity", "high",
            "environment", "staging", "build", "demo-1", "testCaseUrl", "https://qa/test-cases/1");
        var response = controller().bug(body);
        assertEquals(201, response.getStatusCode().value());
        assertEquals(1, db.queryForObject("SELECT count(*) FROM event_outbox WHERE payload LIKE '%WorkItemCreated%'", Integer.class));
        UUID workItemId = (UUID) ((Map<?,?>) response.getBody()).get("id");
        var outboxRow = db.queryForMap("SELECT aggregate_id,payload FROM event_outbox WHERE payload LIKE '%WorkItemCreated%'");
        assertEquals(workItemId.toString(), outboxRow.get("aggregate_id"));
        assertTrue(outboxRow.get("payload").toString().contains("\"eventType\":\"WorkItemCreated\""));
        assertTrue(outboxRow.get("payload").toString().contains("\"externalSource\":\"qa-system\""));
        assertTrue(outboxRow.get("payload").toString().contains("\"externalDefectId\":\"DEF-1\""));

        var repeat = controller().bug(body);
        assertEquals(200, repeat.getStatusCode().value());
        assertEquals("already-exists", ((Map<?,?>) repeat.getBody()).get("status"));
        assertEquals(1, db.queryForObject("SELECT count(*) FROM event_outbox WHERE payload LIKE '%WorkItemCreated%'", Integer.class));
    }
}
