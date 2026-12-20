package ru.mephi.arch.tasktracker.infrastructure.security;

import ru.mephi.arch.tasktracker.domain.workitem.WorkItem;

import org.springframework.stereotype.Component;
import ru.mephi.arch.tasktracker.AccessService;
import ru.mephi.arch.tasktracker.application.port.PermissionPort;

import java.util.Collections;

/** Strangler-fig adapter: wraps the untouched {@link AccessService} rather than reimplementing
 * RBAC — that model is deliberately staying as-is (see CLAUDE.md). */
@Component
public class PermissionPortAdapter implements PermissionPort {
    private final AccessService access;
    public PermissionPortAdapter(AccessService access) { this.access = access; }

    @Override public String currentSubject() { return access.subject(); }
    @Override public boolean canLogForOthers() {
        return access.clientRole("LEAD") && !access.ownOnly("time.create");
    }
    @Override public boolean ownOnly(String permission) { return access.ownOnly(permission); }
    @Override public void require(String permission) { access.require(permission); }
    @Override public void requireIterationCatalog() {
        if (!access.clientRole("qa-iteration-reader")) PermissionPort.super.requireIterationCatalog();
    }

    @Override public void requireItemReadable(String assigneeExternalId) {
        access.itemRead(Collections.singletonMap("assignee_external_id", assigneeExternalId));
    }

    @Override public boolean requireItemReadableOrQa(WorkItem item) {
        return access.itemReadOrQa(item);
    }

    @Override public void requireItemWritable(String assigneeExternalId) {
        access.itemWrite(Collections.singletonMap("assignee_external_id", assigneeExternalId));
    }
}
