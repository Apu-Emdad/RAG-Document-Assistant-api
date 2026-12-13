-- CreateTable
CREATE TABLE "cached_answers" (
    "id" BIGSERIAL NOT NULL,
    "embedding" vector(768) NOT NULL,
    "answer" TEXT NOT NULL,
    "sources" JSONB NOT NULL,
    "last_used_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cached_answers_pkey" PRIMARY KEY ("id")
);
