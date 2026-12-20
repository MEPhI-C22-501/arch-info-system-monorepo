CREATE OR REPLACE FUNCTION protect_planning_item() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM planning_binding WHERE work_item_id=OLD.id)
     AND current_setting('app.planning_write', true) IS DISTINCT FROM 'true' THEN
    IF TG_OP='DELETE' THEN
      RAISE EXCEPTION 'planning_bound_item' USING ERRCODE='23514';
    END IF;
    IF ROW(NEW.title,NEW.parent_id,NEW.start_date,NEW.due_date)
       IS DISTINCT FROM ROW(OLD.title,OLD.parent_id,OLD.start_date,OLD.due_date)
       OR (OLD.type IN ('PROJECT','EPIC') AND NEW.description
           IS DISTINCT FROM OLD.description) THEN
      RAISE EXCEPTION 'planning_owned_fields' USING ERRCODE='23514';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
