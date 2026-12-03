ALTER TABLE `scores` ADD `coverage` text DEFAULT 'no_evidence' NOT NULL;--> statement-breakpoint
ALTER TABLE `scores` ADD `pathways_json` text;