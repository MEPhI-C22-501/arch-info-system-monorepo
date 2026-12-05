package ru.mephi.arch.tasktracker.application.port;

import ru.mephi.arch.tasktracker.domain.workitem.WorkItem;

public interface PermissionPort {
    String currentSubject();
    boolean ownOnly(String permission);
    void require(String permission);
    void requireItemReadable(String assigneeExternalId);
    boolean requireItemReadableOrQa(WorkItem item);
    void requireItemWritable(String assigneeExternalId);
}
