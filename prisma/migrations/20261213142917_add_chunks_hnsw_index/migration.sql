-- CreateIndex
-- Prisma can't describe an HNSW index, so this line is written by hand.
-- vector_cosine_ops matches the <=> operator that /search uses.
CREATE INDEX "chunks_embedding_hnsw_idx" ON "chunks" USING hnsw ("embedding" vector_cosine_ops);
