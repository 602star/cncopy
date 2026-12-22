-- Tickets remain authoritative even after analytics retention deletes a visit.
DROP INDEX download_tickets_conversion_idx;
--> statement-breakpoint
ALTER TABLE download_tickets ADD COLUMN attribution integer;
--> statement-breakpoint
UPDATE download_tickets SET attribution=conversion_visit_id WHERE conversion_visit_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE download_tickets DROP COLUMN conversion_visit_id;
--> statement-breakpoint
ALTER TABLE download_tickets RENAME COLUMN attribution TO conversion_visit_id;
--> statement-breakpoint
CREATE INDEX download_tickets_conversion_idx ON download_tickets(conversion_visit_id);
--> statement-breakpoint
-- Empty in portable backups. A live pair shares one installation ID.
CREATE TABLE cncopy_storage (id TEXT PRIMARY KEY NOT NULL);
--> statement-breakpoint
CREATE TRIGGER detach_conversion AFTER DELETE ON conversion_visits BEGIN
  UPDATE download_tickets SET conversion_visit_id=NULL WHERE conversion_visit_id=OLD.id;
END;
