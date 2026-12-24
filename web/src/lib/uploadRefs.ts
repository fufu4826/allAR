import "server-only";
import { eq, or } from "drizzle-orm";
import { db } from "@/db";
import { collections, communities, galleryImages, items, news } from "@/db/schema";
import { deleteUpload } from "./uploads";

/**
 * Is this uploaded file still shown anywhere? One file can serve several rows: the imported
 * content often uses a model's picture as its category's cover too.
 */
async function uploadInUse(file: string): Promise<boolean> {
  const found = await Promise.all([
    db.select({ id: communities.id }).from(communities).where(or(eq(communities.coverPath, file), eq(communities.videoPath, file))).limit(1),
    db.select({ id: collections.id }).from(collections).where(eq(collections.imagePath, file)).limit(1),
    db.select({ id: items.id }).from(items).where(or(eq(items.modelPath, file), eq(items.usdzPath, file), eq(items.thumbnailPath, file), eq(items.audioPath, file))).limit(1),
    db.select({ id: galleryImages.id }).from(galleryImages).where(eq(galleryImages.imagePath, file)).limit(1),
    db.select({ id: news.id }).from(news).where(eq(news.coverPath, file)).limit(1),
  ]);
  return found.some((rows) => rows.length > 0);
}

/**
 * Delete files that a saved change no longer uses. Call it after the database change, and only
 * for files that were in use before it: a file another row still shows is kept. Best effort, so
 * a file that cannot be removed never turns a saved change into an error.
 */
export async function deleteUnusedUploads(files: (string | null | undefined)[]) {
  for (const file of new Set(files.filter((f): f is string => !!f))) {
    try {
      if (!(await uploadInUse(file))) await deleteUpload(file);
    } catch (error) {
      console.error("Could not remove an unused upload", error instanceof Error ? error.message : error);
    }
  }
}
