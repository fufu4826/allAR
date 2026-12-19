CREATE TABLE `review_links` (
	`token` varchar(64) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`revoked_at` timestamp,
	CONSTRAINT `review_links_token` PRIMARY KEY(`token`)
);
--> statement-breakpoint
CREATE TABLE `review_notes` (
	`key` varchar(191) NOT NULL,
	`section` varchar(64) NOT NULL,
	`page` varchar(255) NOT NULL,
	`label` varchar(255) NOT NULL,
	`original` text NOT NULL,
	`suggestion` text,
	`note` text,
	`approved` boolean NOT NULL DEFAULT false,
	`status` varchar(16) NOT NULL DEFAULT 'new',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `review_notes_key` PRIMARY KEY(`key`)
);
