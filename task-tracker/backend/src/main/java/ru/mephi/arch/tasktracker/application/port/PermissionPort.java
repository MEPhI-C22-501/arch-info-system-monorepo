package ru.mephi.arch.tasktracker.application.port;

import ru.mephi.arch.tasktracker.domain.workitem.WorkItem;

public interface PermissionPort {
    String currentSubject();
    default boolean canLogForOthers() { return false; }
    boolean ownOnly(String permission);
    void require(String permission);
    default void requireIterationCatalog() { require("iteration.read"); }
    void requireItemReadable(String assigneeExternalId);
    boolean requireItemReadableOrQa(WorkItem item);
    void requireItemWritable(String assigneeExternalId);
}
