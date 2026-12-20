package ru.mephi.arch.tasktracker;

import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.core.io.ClassPathResource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.*;
import ru.mephi.arch.tasktracker.application.workitem.*;
import ru.mephi.arch.tasktracker.application.port.*;
import ru.mephi.arch.tasktracker.infrastructure.persistence.*;
import ru.mephi.arch.tasktracker.domain.event.RecordableChange;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@Testcontainers
class PlanningControllerTest {
    @Container static final PostgreSQLContainer<?> POSTGRES=new PostgreSQLContainer<>("postgres:18-alpine");
    static JdbcTemplate db;
    static TransactionTemplate tx;
    PlanningController controller;
    AccessService access;
    WorkItemService items;
    UpdateWorkItem update;
    @BeforeAll static void schema() throws Exception {
        var source=new DriverManagerDataSource(POSTGRES.getJdbcUrl(),POSTGRES.getUsername(),POSTGRES.getPassword());
        db=new JdbcTemplate(source);tx=new TransactionTemplate(new DataSourceTransactionManager(source));
        try(var connection=source.getConnection();var statement=connection.createStatement()) {
            for(String file:List.of("001-initial.sql","002-review.sql","003-planning.sql", "004-review.sql", "005-qa-feedback.sql", "006-iteration-projection.sql", "007-planning-binding-retirement.sql", "008-planning-fields.sql")) statement.execute(new ClassPathResource("db/changelog/"+file).getContentAsString(StandardCharsets.UTF_8));
        }
    }
    @BeforeEach void setup() {
        db.execute("TRUNCATE planning_binding,planning_publication,work_item CASCADE");
        access=mock(AccessService.class);when(access.subject()).thenReturn("planning-account");
        when(access.clientRole("planning-service")).thenReturn(true);
        var changes=new ChangeRecorder(db);items=new WorkItemService(db,access,changes);
        var repo=new JdbcWorkItemRepository(db);var view=new ViewWorkItem(repo);
        var permissions=mock(PermissionPort.class);
        var outbox=new Outbox(db,"","PLAINTEXT","","","");
        EventPublisherPort events=event->{
            if(event instanceof RecordableChange change) changes.record(change.workItemId(),change.actorId(),change.source(),change.oldValues(),change.newValues(),change.message());
            outbox.record(event);
        };
        var create=new CreateWorkItem(repo,new JdbcStatusRepository(db),new JdbcPriorityRepository(db),new JdbcTypeSettingRepository(db),new JdbcUserDirectoryRepository(db),permissions,events,view);
        update=new UpdateWorkItem(repo,new JdbcStatusRepository(db),new JdbcPriorityRepository(db),new JdbcUserDirectoryRepository(db),permissions,events,view);
        controller=new PlanningController(db,access,items,create,update,changes,new IntegrationController(db,access,items,changes,create));
    }
    Map<String,Object> plan(long version) {
        return new LinkedHashMap<>(Map.of("version",version,"title","Published project","epics",List.of(Map.of("externalId","epic-1","title","Epic","tasks",List.of(Map.of("externalId","task-1","title","Task","plannedHours",8))))));
    }
    Map<?,?> publish(Map<String,Object> body) {return (Map<?,?>)tx.execute(s->controller.publish("external-project",body));}
    @Test void onlyPlanningCreatesProjectsAndRetriesAreIdempotent() {
        assertThrows(ApiException.class, () -> items.create(Map.of("type","PROJECT","title","Local project")));
        var first=publish(plan(1));
        assertEquals("applied",first.get("status"));
        assertEquals("already-applied",publish(plan(1)).get("status"));
        assertEquals(3,db.queryForObject("SELECT count(*) FROM work_item",Integer.class));
        assertThrows(ApiException.class,()->publish(plan(0)));
        var conflict=plan(1);conflict.put("title","Conflicting");
        assertThrows(ApiException.class,()->publish(conflict));
        var next=plan(2);next.put("title","New title");publish(next);
        assertEquals("New title",items.raw((UUID)first.get("id")).get("title"));
        assertTrue(db.queryForObject("SELECT count(*)>0 FROM event_outbox",Boolean.class));
    }
    @Test void invalidPackagesRollbackAndRetirementPreservesHistoryAndFacts() {
        var invalid=plan(1);invalid.put("epics",List.of(Map.of("externalId","e","title","Epic","tasks",List.of(Map.of("externalId","t","title","Bad","plannedHours",-1)))));
        assertThrows(ApiException.class,()->publish(invalid));
        assertEquals(0,db.queryForObject("SELECT count(*) FROM work_item",Integer.class));
        var receipt=publish(plan(1));
        UUID task=db.queryForObject("SELECT work_item_id FROM planning_binding WHERE external_id='task-1'",UUID.class);
        db.update("INSERT INTO time_log_entry(id,work_item_id,external_user_id,logged_date,hours,created_at) VALUES(?,?,'member',current_date,2,now())",UUID.randomUUID(),task);
        assertThrows(org.springframework.dao.DataIntegrityViolationException.class,()->tx.execute(s->db.update("UPDATE work_item SET title='Forbidden' WHERE id=?",task)));
        assertThrows(org.springframework.dao.DataIntegrityViolationException.class,()->tx.execute(s->db.update("DELETE FROM work_item WHERE id=?",task)));
        tx.executeWithoutResult(s->db.update("UPDATE work_item SET description='Operational description' WHERE id=?",task));
        tx.execute(s->controller.retire("external-project",2));
        assertEquals(3,db.queryForObject("SELECT count(*) FROM work_item",Integer.class));
        assertEquals(1,db.queryForObject("SELECT count(*) FROM time_log_entry",Integer.class));
        assertEquals(receipt.get("id"),db.queryForObject("SELECT work_item_id FROM planning_publication",UUID.class));
        var facts=(Map<?,?>)controller.facts("external-project",Map.of());
        var rows = (List<?>) facts.get("items");
        assertEquals(3, rows.size());
        var reportedTask = rows.stream().map(row -> (Map<?,?>) row)
            .filter(row -> "task-1".equals(row.get("externalId"))).findFirst().orElseThrow();
        assertEquals(task, reportedTask.get("id"));
        assertEquals(true, reportedTask.get("planningRetired"));
        assertEquals(0, new java.math.BigDecimal("2").compareTo((java.math.BigDecimal) reportedTask.get("actualHours")));
    }
    @Test void factsReturnPublicationIdsForBoundItemsAndNullForLocalItems() {
        publish(plan(1));
        UUID epic = db.queryForObject("SELECT work_item_id FROM planning_binding WHERE external_id='epic-1'", UUID.class);
        var local = tx.execute(s -> items.createAs(Map.of("type", "TASK", "title", "Task", "parentId", epic), "lead", null));
        var facts = (Map<?,?>)controller.facts("external-project", Map.of("type", "TASK"));
        var rows = (List<?>)facts.get("items");
        assertEquals(2, rows.size());
        for (var entry : rows) {
            var row = (Map<?,?>)entry;
            assertTrue(row.containsKey("externalId"));
            assertEquals(local.get("id").equals(row.get("id")) ? null : "task-1", row.get("externalId"));
        }
    }
    @Test void renameUsesCardVersionAndPreservesOperationalFieldsAndPublication() {
        var project = (UUID)publish(plan(1)).get("id");
        tx.executeWithoutResult(s -> update.execute(project, Map.of("plannedHours", "4.50"), "lead", null));
        var version = ((Number)items.raw(project).get("version")).longValue();
        var rename = Map.<String,Object>of("title", "Project 555", "version", version);
        tx.executeWithoutResult(s -> controller.renameProject("external-project", rename));
        assertThrows(ApiException.class, () -> tx.executeWithoutResult(s -> controller.renameProject("external-project", rename)));
        assertEquals("already-applied", publish(plan(1)).get("status"));
        assertEquals("Project 555", items.view(project).get("title"));
        assertEquals(new java.math.BigDecimal("4.50"), items.view(project).get("plannedHours"));
        assertThrows(ApiException.class, () -> controller.renameProject("external-project",
                Map.of("title","Other","version",version+1,"assigneeId","other")));
        tx.execute(s -> controller.retire("external-project", 2));
        assertThrows(ApiException.class, () -> controller.renameProject("external-project", rename));
    }
    @Test void onlyPlanningServiceCanPublishOrRetire() {
        when(access.clientRole("planning-service")).thenReturn(false);
        assertThrows(ApiException.class,()->controller.renameProject("external-project",Map.of("title","New","version",1)));
        assertThrows(ApiException.class,()->publish(plan(1)));
        assertThrows(ApiException.class,()->controller.retire("external-project",2));
        assertThrows(ApiException.class,()->controller.facts("external-project",Map.of()));
        assertThrows(ApiException.class,()->controller.snapshot("external-project"));
        assertThrows(ApiException.class,()->controller.iterations("external-project"));
    }

    @Test void projectedIterationsBelongToThePublishedProjectAndKeepSourceRevision() {
        publish(plan(1));
        tx.execute(s -> controller.publish("other-project", plan(1)));
        assertTrue(controller.iterations("external-project").isEmpty());
        UUID iteration = UUID.randomUUID();
        UUID task = db.queryForObject("""
            SELECT work_item_id FROM planning_binding
            WHERE project_external_id='external-project' AND external_id='task-1'
            """, UUID.class);
        db.update("INSERT INTO iteration(id,name,start_date,end_date,state,created_at) VALUES(?,'First',current_date,current_date,'PLANNED',now())", iteration);
        db.update("INSERT INTO work_item_iteration(id,iteration_id,work_item_id,added_at) VALUES(?,?,?,now())", UUID.randomUUID(), iteration, task);
        var first = controller.iterations("external-project").getFirst();
        assertEquals(iteration, first.get("id"));
        assertEquals(List.of("task-1"), first.get("plannedWorkExternalIds"));
        assertEquals(1L, first.get("sourceRevision"));
        assertTrue(controller.iterations("other-project").isEmpty());
        db.update("UPDATE iteration SET name='Renamed' WHERE id=?", iteration);
        var renamed = controller.iterations("external-project").getFirst();
        assertEquals("Renamed", renamed.get("name"));
        assertEquals(2L, renamed.get("sourceRevision"));
        var reduced = plan(2);
        reduced.put("epics", List.of(Map.of("externalId", "epic-1", "title", "Epic", "tasks", List.of())));
        publish(reduced);
        assertEquals(List.of(), controller.iterations("external-project").getFirst().get("plannedWorkExternalIds"));
        publish(plan(3));
        assertEquals(List.of("task-1"), controller.iterations("external-project").getFirst().get("plannedWorkExternalIds"));
        db.update("UPDATE work_item_iteration SET removed_at=now() WHERE iteration_id=?", iteration);
        assertTrue(controller.iterations("external-project").isEmpty());
    }
    @Test void replacementKeepsOldTimeLogsAndFactsExposeDailyBreakdown() {
        publish(plan(1));
        UUID oldTask=db.queryForObject("SELECT work_item_id FROM planning_binding WHERE external_id='task-1'",UUID.class);
        db.update("INSERT INTO time_log_entry(id,work_item_id,external_user_id,logged_date,hours,created_at) VALUES(?,?,'member',current_date,6,now())",UUID.randomUUID(),oldTask);
        var next=plan(2);
        next.put("epics",List.of(Map.of("externalId","epic-1","title","Epic","tasks",List.of(Map.of("externalId","task-new-person","title","Remaining work","description","Transferred remaining effort","plannedHours",10)))));
        publish(next);
        assertEquals(2,db.queryForObject("SELECT count(*) FROM work_item WHERE type='TASK'",Integer.class));
        assertEquals(1,db.queryForObject("SELECT count(*) FROM time_log_entry",Integer.class));
        assertTrue(db.queryForObject("SELECT retired FROM planning_binding WHERE external_id='task-1'",Boolean.class));
        UUID newTask=db.queryForObject("SELECT work_item_id FROM planning_binding WHERE external_id='task-new-person'",UUID.class);
        assertEquals("Transferred remaining effort",items.raw(newTask).get("description"));
        var facts=(Map<?,?>)controller.facts("external-project",Map.of("type","TASK"));
        var rows=(List<?>)facts.get("items");
        var old=rows.stream().map(x->(Map<?,?>)x).filter(x->x.get("id").equals(oldTask)).findFirst().orElseThrow();
        var days=(List<?>)old.get("dailyActuals");
        assertEquals(1,days.size());
        assertEquals(0,new java.math.BigDecimal("6").compareTo((java.math.BigDecimal)((Map<?,?>)days.getFirst()).get("hours")));
        assertEquals("already-applied",publish(next).get("status"));
    }

    @Test void omittedLegacyOwnersPreserveLiveAssignmentsAndExplicitNullClearsOnlyEpic() {
        db.update("UPDATE directory_meta SET last_success_at=now()");
        for (String user : List.of("old-owner", "irina", "maria")) {
            db.update("INSERT INTO user_cache(external_user_id,display_name,active,synced_at) VALUES(?,?,true,now())", user, user);
        }
        var task = Map.of("externalId","task-1","title","Task","assigneeId","maria","plannedHours",8);
        var epic = new LinkedHashMap<String,Object>();
        epic.put("externalId","epic-1");
        epic.put("title","Epic");
        epic.put("tasks",List.of(task));
        epic.put("assigneeId","old-owner");
        var first = plan(1);
        first.put("assigneeId","old-owner");
        first.put("epics",List.of(epic));
        var projectId = (UUID)publish(first).get("id");
        var epicId = db.queryForObject("SELECT work_item_id FROM planning_binding WHERE external_id='epic-1'", UUID.class);
        var taskId = db.queryForObject("SELECT work_item_id FROM planning_binding WHERE external_id='task-1'", UUID.class);
        tx.executeWithoutResult(s -> update.execute(epicId, Map.of("assigneeId","irina"), "lead", null));
        epic.remove("assigneeId");
        var second = plan(2);
        second.put("epics",List.of(epic));
        publish(second);
        assertEquals("old-owner",items.view(projectId).get("assigneeId"));
        assertEquals("irina",items.view(epicId).get("assigneeId"));
        assertEquals("maria",items.view(taskId).get("assigneeId"));
        epic.put("assigneeId",null);
        var third = plan(3);
        third.put("epics",List.of(epic));
        publish(third);
        assertNull(items.view(epicId).get("assigneeId"));
        assertEquals("maria",items.view(taskId).get("assigneeId"));
    }

    @Test void operationalFieldsSurvivePublicationAndSnapshotCountsNestedWorkOnce() {
        var project = (UUID)publish(plan(1)).get("id");
        var epic = db.queryForObject("SELECT work_item_id FROM planning_binding WHERE external_id='epic-1'", UUID.class);
        var task = db.queryForObject("SELECT work_item_id FROM planning_binding WHERE external_id='task-1'", UUID.class);
        db.update("UPDATE directory_meta SET last_success_at=now()");
        db.update("INSERT INTO user_cache(external_user_id,display_name,active,synced_at) VALUES('member','Member',true,now())");
        var changes = Map.<String,Object>of("assigneeId","member", "statusId","00000000-0000-0000-0000-000000000102",
            "priorityId","00000000-0000-0000-0000-000000000202", "plannedHours","12.50");
        for (var id : List.of(project, epic, task)) {
            var result = tx.execute(s -> update.execute(id, changes, "lead", null));
            assertEquals(new java.math.BigDecimal("12.50"), result.get("plannedHours"));
        }
        var child = tx.execute(s -> items.create(Map.of("type","SUBTASK","parentId",task,"title","Step","plannedHours",4)));
        db.update("INSERT INTO time_log_entry(id,work_item_id,external_user_id,logged_date,hours,created_at) VALUES(?,?,'member',current_date,2,now())",
            UUID.randomUUID(), child.get("id"));
        var second = plan(2);
        second.put("startDate","2026-12-01");
        second.put("dueDate","2026-12-31");
        second.put("epics",List.of(Map.of("externalId","epic-1","title","Epic","tasks",
            List.of(Map.of("externalId","task-1","title","Task","plannedHours",8.0)))));
        publish(second);
        tx.execute(s -> controller.publish("other-project", plan(1)));
        var rows = (List<?>)controller.snapshot("external-project").get("items");
        assertEquals(4, rows.size());
        for (var entry : rows) {
            var row = (Map<?,?>)entry;
            assertEquals(2, ((Number)row.get("actualHours")).intValue());
            assertEquals(1, ((List<?>)row.get("dailyActuals")).size());
            if ("PROJECT".equals(row.get("type"))) {
                assertEquals("2026-12-01", row.get("startDate"));
                assertEquals("2026-12-31", row.get("dueDate"));
            }
            if ("SUBTASK".equals(row.get("type"))) continue;
            assertEquals("member", row.get("assigneeId"));
            assertEquals("В работе", row.get("status"));
            assertEquals("Высокий", row.get("priority"));
            assertEquals(new java.math.BigDecimal("12.50"), row.get("plannedHours"));
        }
        for (var id : List.of(project,epic,task))
            tx.executeWithoutResult(s -> update.execute(id, Collections.singletonMap("plannedHours",null),"lead",null));
        assertEquals(4, ((Number)items.view(project).get("plannedHours")).intValue());
        assertThrows(org.springframework.dao.DataIntegrityViolationException.class,
            () -> tx.execute(s -> db.update("UPDATE work_item SET description='Forbidden' WHERE id=?",epic)));
    }
}
