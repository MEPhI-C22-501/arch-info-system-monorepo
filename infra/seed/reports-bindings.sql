INSERT INTO app.entity_link (kind, source_id, target_id) VALUES
    ('planning-project', '10000000-0000-4000-8000-000000000002', 'dddddddd-0000-0000-0000-000000000001')
ON CONFLICT DO NOTHING;

INSERT INTO app.user_scope (subject, role, project_id) VALUES
    ('22222222-2222-2222-2222-222222222222', 'reports-project-manager', 'dddddddd-0000-0000-0000-000000000001')
ON CONFLICT DO NOTHING;
