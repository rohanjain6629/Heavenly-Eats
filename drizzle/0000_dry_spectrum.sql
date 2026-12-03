CREATE TABLE `crawl_attempts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`restaurant_id` integer NOT NULL,
	`run_id` text NOT NULL,
	`status` text NOT NULL,
	`detail` text,
	`at` text NOT NULL,
	FOREIGN KEY (`restaurant_id`) REFERENCES `restaurants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `crawl_attempts_restaurant_idx` ON `crawl_attempts` (`restaurant_id`,`run_id`);--> statement-breakpoint
CREATE TABLE `dishes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`restaurant_id` integer NOT NULL,
	`dish_key` text NOT NULL,
	`name` text NOT NULL,
	`menu_section` text,
	`category` text NOT NULL,
	`cooking_methods` text NOT NULL,
	`gf_marked` text NOT NULL,
	`prep_notes` text NOT NULL,
	`evidence_json` text NOT NULL,
	`doc_role` text,
	`first_seen_at` text NOT NULL,
	`last_seen_at` text NOT NULL,
	`is_current` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`restaurant_id`) REFERENCES `restaurants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dishes_key_current_uq` ON `dishes` (`dish_key`,`is_current`);--> statement-breakpoint
CREATE INDEX `dishes_restaurant_idx` ON `dishes` (`restaurant_id`,`is_current`);--> statement-breakpoint
CREATE TABLE `evidence_docs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`site_key` text NOT NULL,
	`url` text NOT NULL,
	`kind` text NOT NULL,
	`doc_role` text NOT NULL,
	`http_status` integer,
	`text_sha256` text NOT NULL,
	`text` text NOT NULL,
	`last_modified` text,
	`fetched_at` text NOT NULL,
	`is_current` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `evidence_docs_site_url_uq` ON `evidence_docs` (`site_key`,`url`);--> statement-breakpoint
CREATE INDEX `evidence_docs_site_current_idx` ON `evidence_docs` (`site_key`,`is_current`);--> statement-breakpoint
CREATE TABLE `extraction_errors` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`restaurant_id` integer NOT NULL,
	`error` text NOT NULL,
	`at` text NOT NULL,
	FOREIGN KEY (`restaurant_id`) REFERENCES `restaurants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `extractions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`restaurant_id` integer NOT NULL,
	`model` text NOT NULL,
	`prompt_version` text NOT NULL,
	`input_hash` text NOT NULL,
	`extractor_hash` text NOT NULL,
	`truncated` integer DEFAULT false NOT NULL,
	`input_tokens` integer,
	`output_tokens` integer,
	`facts_json` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`restaurant_id`) REFERENCES `restaurants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `extractions_restaurant_idx` ON `extractions` (`restaurant_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `osm_remaps` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`old_key` text NOT NULL,
	`new_key` text NOT NULL,
	`reason` text NOT NULL,
	`at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `restaurant_docs` (
	`restaurant_id` integer NOT NULL,
	`doc_id` integer NOT NULL,
	`scope` text NOT NULL,
	PRIMARY KEY(`restaurant_id`, `doc_id`),
	FOREIGN KEY (`restaurant_id`) REFERENCES `restaurants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`doc_id`) REFERENCES `evidence_docs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `restaurants` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`osm_type` text,
	`osm_id` integer,
	`overture_id` text,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`address` text,
	`city` text,
	`region_slug` text NOT NULL,
	`cuisine` text,
	`amenity` text,
	`website` text,
	`website_source` text,
	`site_key` text,
	`brand_wikidata` text,
	`phone` text,
	`opening_hours` text,
	`osm_gf` text,
	`status` text DEFAULT 'active' NOT NULL,
	`current_score_ids` text,
	`last_seen_at` text,
	`ingested_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `restaurants_osm_uq` ON `restaurants` (`osm_type`,`osm_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `restaurants_slug_uq` ON `restaurants` (`slug`);--> statement-breakpoint
CREATE INDEX `restaurants_region_idx` ON `restaurants` (`region_slug`);--> statement-breakpoint
CREATE INDEX `restaurants_latlng_idx` ON `restaurants` (`lat`,`lng`);--> statement-breakpoint
CREATE INDEX `restaurants_site_key_idx` ON `restaurants` (`site_key`);--> statement-breakpoint
CREATE TABLE `scores` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`restaurant_id` integer NOT NULL,
	`formula_version` text NOT NULL,
	`profile` text NOT NULL,
	`score` real,
	`label` text,
	`confidence` text,
	`breakdown_json` text NOT NULL,
	`dish_risks_json` text NOT NULL,
	`output_hash` text NOT NULL,
	`computed_at` text NOT NULL,
	FOREIGN KEY (`restaurant_id`) REFERENCES `restaurants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `scores_restaurant_profile_idx` ON `scores` (`restaurant_id`,`profile`,"computed_at" DESC);