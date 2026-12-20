package ru.mephi.arch.tasktracker;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import ru.mephi.arch.tasktracker.application.workitem.CreateWorkItem;
import ru.mephi.arch.tasktracker.application.workitem.UpdateWorkItem;
import java.time.OffsetDateTime;
import java.util.*;

/** Only Planning publishes projects. Explicit IDs can adopt existing local items. */
@RestController
@RequestMapping("/api/v1/planning/projects")
public class PlanningController {
    private final JdbcTemplate db;
    private final AccessService access;
    private final WorkItemService items;
    private final CreateWorkItem create;
    private final UpdateWorkItem update;
    private final ChangeRecorder json;
    private final IntegrationController reports;
    public PlanningController(JdbcTemplate db, AccessService access, WorkItemService items, CreateWorkItem create,
                              UpdateWorkItem update, ChangeRecorder json, IntegrationController reports) {
        this.db=db; this.access=access; this.items=items; this.create=create; this.update=update; this.json=json; this.reports=reports;
    }
    private void authorize() {
        if (!access.clientRole("planning-service")) throw new ApiException(403,"scope","insufficient_scope");
    }
    private void lock(String externalId) {
        if (externalId.isBlank() || externalId.contains(":")) throw ApiException.invalid("externalId","invalid");
        db.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,31))",Object.class,externalId);
    }
    private List<Map<String,Object>> publication(String externalId) {
        return db.queryForList("SELECT * FROM planning_publication WHERE external_id=?",externalId);
    }
    private long version(Object input) {
        long value=Values.version(input);
        if(value==0) throw ApiException.invalid("version","must_be_positive");
        return value;
    }
    private List<Map<String,Object>> children(Map<String,Object> input,String field) {
        if (!(input.get(field) instanceof List<?> rows)) throw ApiException.invalid(field,"required_array");
        var result=new ArrayList<Map<String,Object>>();
        for(Object row:rows) {
            if(!(row instanceof Map<?,?> map)) throw ApiException.invalid(field,"invalid_object");
            Map<String,Object> entry=new LinkedHashMap<>();
            map.forEach((k,v)->entry.put(k.toString(),v)); result.add(entry);
        }
        return result;
    }
    @PutMapping("/{externalId}") @Transactional
    public Object publish(@PathVariable String externalId,@RequestBody Map<String,Object> body) {
        authorize(); lock(externalId);
        long version=version(body.get("version"));
        String document=json.json(body);
        var previous=publication(externalId);
        if(!previous.isEmpty()) {
            var old=previous.getFirst(); long oldVersion=((Number)old.get("version")).longValue();
            boolean identical=Boolean.TRUE.equals(db.queryForObject("SELECT document=CAST(? AS jsonb) FROM planning_publication WHERE external_id=?",Boolean.class,document,externalId));
            if(version==oldVersion && identical && !Boolean.TRUE.equals(old.get("retired"))) return receipt(externalId,old.get("work_item_id"),version,"already-applied");
            if(version<=oldVersion) throw ApiException.conflict("version","stale_or_conflicting_publication");
        }
        db.queryForObject("SELECT set_config('app.planning_write','true',true)",String.class);
        Map<String,Map<String,Object>> prior = new HashMap<>();
        if (!previous.isEmpty()) {
            var documentBefore = json.parseMap(previous.getFirst().get("document"));
            prior.put(externalId, documentBefore);
            for (var epic : children(documentBefore, "epics")) {
                prior.put((String)epic.get("externalId"), epic);
                for (var task : children(epic, "tasks")) prior.put((String)task.get("externalId"), task);
            }
        }
        Set<String> externalIds=new HashSet<>();
        UUID project=apply(externalId,externalId,"PROJECT",null,body,externalIds,prior);
        if(previous.isEmpty()) db.update("INSERT INTO planning_publication(external_id,work_item_id,version,document) VALUES(?,?,?,CAST(? AS jsonb))",externalId,project,version,document);
        else db.update("UPDATE planning_publication SET version=?,document=CAST(? AS jsonb),retired=false WHERE external_id=?",version,document,externalId);
        db.update("UPDATE planning_binding SET retired=true WHERE project_external_id=?", externalId);
        bind(externalId,externalId,project);
        for(var epic:children(body,"epics")) {
            String epicId=Values.str(epic,"externalId",true);
            UUID localEpic=apply(externalId,epicId,"EPIC",project,epic,externalIds,prior);
            bind(externalId,epicId,localEpic);
            for(var task:children(epic,"tasks")) {
                String taskId=Values.str(task,"externalId",true);
                UUID localTask=apply(externalId,taskId,"TASK",localEpic,task,externalIds,prior);
                bind(externalId,taskId,localTask);
            }
        }
        db.queryForObject("SELECT set_config('app.planning_write','false',true)",String.class);
        return receipt(externalId,project,version,"applied");
    }
    private UUID apply(String project,String external,String type,UUID parent,Map<String,Object> input,Set<String> seen,
                       Map<String,Map<String,Object>> prior) {
        if(external.isBlank() || external.contains(":") || !seen.add(external)) throw ApiException.invalid("externalId","duplicate_or_invalid");
        var existing=db.queryForList("SELECT work_item_id FROM planning_binding WHERE project_external_id=? AND external_id=?",project,external);
        UUID explicit=Values.uuid(input.get("localWorkItemId"),"localWorkItemId");
        UUID id=existing.isEmpty()?explicit:(UUID)existing.getFirst().get("work_item_id");
        if(!existing.isEmpty() && explicit!=null && !explicit.equals(id)) throw ApiException.conflict("localWorkItemId","binding_immutable");
        Map<String,Object> fields=new LinkedHashMap<>();
        fields.put("title",Values.str(input,"title",true)); fields.put("parentId",parent);
        if (input.containsKey("description")) fields.put("description",Values.str(input,"description",false));
        for (String field : List.of("startDate","dueDate")) fields.put(field,input.get(field));
        // Replaying an unchanged assignment or estimate must not undo an operational edit.
        var last = prior.get(external);
        // Older packages included owners for containers. Omitting them now is not an unassignment.
        boolean assignmentProvided = input.containsKey("assigneeId");
        if (("TASK".equals(type) || assignmentProvided)
                && (last == null || (assignmentProvided && !last.containsKey("assigneeId"))
                    || !Objects.equals(last.get("assigneeId"), input.get("assigneeId")))) {
            fields.put("assigneeId", input.get("assigneeId"));
        }
        if ("TASK".equals(type)) {
            var next = Values.hours(input.get("plannedHours"), "plannedHours", false);
            var old = last == null ? null : Values.hours(last.get("plannedHours"), "plannedHours", false);
            if (last == null || (next == null ? old != null : old == null || next.compareTo(old) != 0))
                fields.put("plannedHours", next);
        }
        if(id==null) {
            fields.put("type",type);
            return (UUID)create.execute(fields,access.subject(),"planning-system").get("id");
        }
        if (db.queryForList("SELECT id FROM work_item WHERE id=? FOR UPDATE", id).isEmpty()) {
            throw ApiException.missing("localWorkItemId");
        }
        var other=db.queryForList("SELECT project_external_id,external_id FROM planning_binding WHERE work_item_id=?",id);
        if(!other.isEmpty() && (!project.equals(other.getFirst().get("project_external_id")) || !external.equals(other.getFirst().get("external_id")))) throw ApiException.conflict("localWorkItemId","already_bound");
        var item=items.raw(id);
        if(!type.equals(item.get("type"))) throw ApiException.invalid("localWorkItemId","wrong_type");
        fields.put("version",item.get("version"));
        update.execute(id,fields,access.subject(),"planning-system");
        return id;
    }
    private void bind(String project,String external,UUID local) {
        db.update("""
            INSERT INTO planning_binding(project_external_id,external_id,work_item_id) VALUES(?,?,?)
            ON CONFLICT(project_external_id,external_id) DO UPDATE SET retired=false
            """, project, external, local);
    }
    private Map<String,Object> receipt(String external,Object id,long version,String status) {
        return Map.of("id",id,"externalProjectId",external,"version",version,"status",status);
    }
    // The project can be renamed independently of a frozen plan publication.
    @PutMapping("/{externalId}/title") @Transactional
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    public void renameProject(@PathVariable String externalId, @RequestBody Map<String,Object> body) {
        authorize();
        if (!body.keySet().equals(Set.of("title", "version")) || !(body.get("title") instanceof String))
            throw ApiException.invalid("title", "invalid_payload");
        var fields = Map.<String,Object>of("title", Values.str(body, "title", true),
                "version", Values.version(body.get("version")));
        lock(externalId);
        var rows = publication(externalId);
        if (rows.isEmpty() || Boolean.TRUE.equals(rows.getFirst().get("retired")))
            throw ApiException.missing("externalId");
        var id = (UUID) rows.getFirst().get("work_item_id");
        db.queryForObject("SELECT set_config('app.planning_write','true',true)", String.class);
        update.execute(id, fields, access.subject(), "planning-system");
        db.queryForObject("SELECT set_config('app.planning_write','false',true)", String.class);
    }

    @DeleteMapping("/{externalId}") @Transactional
    public Object retire(@PathVariable String externalId,@RequestParam long version) {
        authorize(); lock(externalId); version(version);
        var rows=publication(externalId);
        if(rows.isEmpty()) throw ApiException.missing("externalId");
        var old=rows.getFirst(); long current=((Number)old.get("version")).longValue();
        if(version==current && Boolean.TRUE.equals(old.get("retired"))) return receipt(externalId,old.get("work_item_id"),version,"already-applied");
        if(version<=current) throw ApiException.conflict("version","stale_or_conflicting_publication");
        db.update("UPDATE planning_publication SET retired=true,version=? WHERE external_id=?",version,externalId);
        db.update("UPDATE planning_binding SET retired=true WHERE project_external_id=?", externalId);
        return receipt(externalId,old.get("work_item_id"),version,"applied");
    }
    @GetMapping("/{externalId}/facts")
    @Transactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Object facts(@PathVariable String externalId,@RequestParam Map<String,String> filters) {
        authorize(); var rows=publication(externalId);
        if(rows.isEmpty()) throw ApiException.missing("externalId");
        var selection=new HashMap<>(filters); selection.put("projectId",rows.getFirst().get("work_item_id").toString());
        return reports.workItemPage(selection, externalId);
    }

    /** One consistent project tree per poll, including unbound descendants and pre-split time logs. */
    @GetMapping("/{externalId}/snapshot")
    @Transactional(readOnly=true, isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Map<String,Object> snapshot(@PathVariable String externalId) {
        authorize();
        var rows = publication(externalId);
        if (rows.isEmpty()) throw ApiException.missing("externalId");
        var items = db.queryForList("""
            WITH RECURSIVE tree AS (
                SELECT id, parent_id, planned_hours FROM work_item WHERE id=?
                UNION ALL
                SELECT w.id, w.parent_id, w.planned_hours FROM work_item w JOIN tree t ON w.parent_id=t.id
            ), subtree AS (
                SELECT id AS root, id, planned_hours, false AS covered FROM tree
                UNION ALL
                SELECT s.root, t.id, t.planned_hours, s.covered OR s.planned_hours IS NOT NULL
                FROM subtree s JOIN tree t ON t.parent_id=s.id
            ), estimates AS (
                SELECT root, COALESCE(SUM(planned_hours) FILTER (WHERE NOT covered), 0) AS planned
                FROM subtree GROUP BY root
            ), daily AS (
                SELECT s.root, l.logged_date, SUM(l.hours) AS hours FROM subtree s
                JOIN time_log_entry l ON l.work_item_id=s.id GROUP BY s.root, l.logged_date
            ), totals AS (
                SELECT root, SUM(hours) AS actual, jsonb_object_agg(logged_date::text,hours)::text AS days
                FROM daily GROUP BY root
            )
            SELECT w.id, w.parent_id AS "parentId", w.type, w.title, w.version, w.updated_at AS "updatedAt",
                   b.external_id AS "externalId", COALESCE(b.retired,false) AS "planningRetired",
                   w.assignee_external_id AS "assigneeId", u.display_name AS "assigneeName",
                   st.name AS status, p.name AS priority, e.planned AS "plannedHours",
                   COALESCE(t.actual,0) AS "actualHours", e.planned-COALESCE(t.actual,0) AS "remainingHours",
                   t.days, w.start_date::text AS "startDate", w.due_date::text AS "dueDate"
            FROM estimates e JOIN work_item w ON w.id=e.root
            JOIN status st ON st.id=w.status_id JOIN priority p ON p.id=w.priority_id
            LEFT JOIN user_cache u ON u.external_user_id=w.assignee_external_id
            LEFT JOIN totals t ON t.root=w.id
            LEFT JOIN planning_binding b ON b.work_item_id=w.id AND b.project_external_id=?
            ORDER BY w.id
            """, rows.getFirst().get("work_item_id"), externalId);
        for (var item : items) {
            var days = new TreeMap<>(json.parseMap(item.remove("days")));
            item.put("dailyActuals", days.entrySet().stream()
                .map(day -> Map.of("date",day.getKey(),"hours",day.getValue())).toList());
        }
        return Map.of("items", items, "total", items.size(), "page", 1, "totalPages", 1);
    }

    @GetMapping("/{externalId}/iterations")
    @Transactional(readOnly = true, isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public List<Map<String,Object>> iterations(@PathVariable String externalId) {
        authorize();
        var rows = publication(externalId);
        if (rows.isEmpty() || Boolean.TRUE.equals(rows.getFirst().get("retired"))) {
            throw ApiException.missing("externalId");
        }
        return db.query("""
            WITH RECURSIVE project_items(id) AS (
                SELECT ?::uuid UNION ALL
                SELECT w.id FROM work_item w JOIN project_items p ON p.id = w.parent_id
            )
            SELECT i.id, i.name, i.start_date, i.end_date, i.source_revision, i.updated_at,
                   ARRAY(SELECT DISTINCT b.external_id
                         FROM work_item_iteration member JOIN planning_binding b ON b.work_item_id = member.work_item_id
                         WHERE member.iteration_id = i.id AND member.removed_at IS NULL
                           AND b.project_external_id = ? AND NOT b.retired
                         ORDER BY b.external_id) AS planned_work
            FROM project_items p JOIN work_item_iteration m ON m.work_item_id = p.id
            JOIN iteration i ON i.id = m.iteration_id
            WHERE m.removed_at IS NULL
            GROUP BY i.id
            ORDER BY i.start_date, i.id
            """, (row, index) -> Map.of(
                "id", row.getObject("id", UUID.class),
                "name", row.getString("name"),
                "startDate", row.getDate("start_date").toLocalDate(),
                "endDate", row.getDate("end_date").toLocalDate(),
                "sourceRevision", row.getLong("source_revision"),
                "dataAsOf", row.getObject("updated_at", OffsetDateTime.class),
                "plannedWorkExternalIds", Arrays.asList((String[]) row.getArray("planned_work").getArray())
            ), rows.getFirst().get("work_item_id"), externalId);
    }
}
