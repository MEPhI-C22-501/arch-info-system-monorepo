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
    @BeforeAll static void schema() throws Exception {
        var source=new DriverManagerDataSource(POSTGRES.getJdbcUrl(),POSTGRES.getUsername(),POSTGRES.getPassword());
        db=new JdbcTemplate(source);tx=new TransactionTemplate(new DataSourceTransactionManager(source));
        try(var connection=source.getConnection();var statement=connection.createStatement()) {
            for(String file:List.of("001-initial.sql","002-review.sql","003-planning.sql", "004-review.sql", "005-qa-feedback.sql", "006-iteration-projection.sql", "007-planning-binding-retirement.sql")) statement.execute(new ClassPathResource("db/changelog/"+file).getContentAsString(StandardCharsets.UTF_8));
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
        var update=new UpdateWorkItem(repo,new JdbcStatusRepository(db),new JdbcPriorityRepository(db),new JdbcUserDirectoryRepository(db),permissions,events,view);
        controller=new PlanningController(db,access,items,create,update,changes,new IntegrationController(db,access,items,changes,create));
    }
    Map<String,Object> plan(long version) {
        return new LinkedHashMap<>(Map.of("version",version,"title","Published project","epics",List.of(Map.of("externalId","epic-1","title","Epic","tasks",List.of(Map.of("externalId","task-1","title","Task","plannedHours",8))))));
    }
    Map<?,?> publish(Map<String,Object> body) {return (Map<?,?>)tx.execute(s->controller.publish("external-project",body));}
    @Test void localAndPublishedProjectsCoexistAndRetriesAreIdempotent() {
        var local=tx.execute(s->items.createAs(Map.of("type","PROJECT","title","Local project"),"lead",null));
        var first=publish(plan(1));
        assertEquals("applied",first.get("status"));
        assertEquals("already-applied",publish(plan(1)).get("status"));
        assertEquals(4,db.queryForObject("SELECT count(*) FROM work_item",Integer.class));
        assertNotEquals(local.get("id"),first.get("id"));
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
    @Test void onlyPlanningServiceCanPublishOrRetire() {
        when(access.clientRole("planning-service")).thenReturn(false);
        assertThrows(ApiException.class,()->publish(plan(1)));
        assertThrows(ApiException.class,()->controller.retire("external-project",2));
        assertThrows(ApiException.class,()->controller.facts("external-project",Map.of()));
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

}
