-- AlterTable
ALTER TABLE "chunks" ADD COLUMN     "content_tsv" tsvector;

-- CreateIndex
CREATE INDEX "chunks_content_tsv_idx" ON "chunks" USING GIN ("content_tsv");
