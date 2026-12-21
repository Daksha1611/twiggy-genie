ALTER TABLE "dishes" ALTER COLUMN "rating" SET DATA TYPE numeric;--> statement-breakpoint
ALTER TABLE "restaurants" ALTER COLUMN "rating" SET DATA TYPE numeric;--> statement-breakpoint
ALTER TABLE "dishes" ADD CONSTRAINT "dishes_allergens_canonical" CHECK ("dishes"."allergens" <@ ARRAY['peanut','tree_nut','dairy','gluten','soy','egg','shellfish','fish','sesame','mustard']::text[]);