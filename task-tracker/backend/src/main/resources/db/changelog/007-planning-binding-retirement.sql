ALTER TABLE planning_binding ADD COLUMN retired boolean NOT NULL DEFAULT false;

UPDATE planning_binding b
SET retired = p.retired OR NOT (
  b.external_id = p.external_id OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p.document->'epics') epic
    WHERE epic->>'externalId' = b.external_id OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(epic->'tasks') task
      WHERE task->>'externalId' = b.external_id
    )
  )
)
FROM planning_publication p
WHERE p.external_id = b.project_external_id;
