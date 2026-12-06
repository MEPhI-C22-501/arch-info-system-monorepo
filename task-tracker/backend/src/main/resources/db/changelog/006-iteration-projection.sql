ALTER TABLE iteration ADD COLUMN source_revision bigint NOT NULL DEFAULT 1;
ALTER TABLE iteration ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

CREATE FUNCTION revise_iteration_projection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF ROW(NEW.name, NEW.start_date, NEW.end_date) IS DISTINCT FROM ROW(OLD.name, OLD.start_date, OLD.end_date) THEN
        NEW.source_revision := OLD.source_revision + 1;
        NEW.updated_at := clock_timestamp();
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER iteration_projection_revision BEFORE UPDATE ON iteration
    FOR EACH ROW EXECUTE FUNCTION revise_iteration_projection();
