ALTER TABLE work_item ADD COLUMN qa_status text,
    ADD COLUMN qa_status_updated_at timestamptz,
    ADD CHECK ((qa_status IS NULL) = (qa_status_updated_at IS NULL));
ALTER TABLE comment ADD COLUMN external_comment_id text,
    ADD UNIQUE (work_item_id, external_comment_id);
