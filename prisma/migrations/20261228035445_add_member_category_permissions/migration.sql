-- AlterTable
ALTER TABLE "member_permissions" ADD COLUMN     "allowed_category_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "is_category_restricted" BOOLEAN NOT NULL DEFAULT false;
